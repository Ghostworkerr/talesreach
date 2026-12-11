import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Client as SdkClient, type Room } from "@colyseus/sdk";
import type { Client, Server } from "@colyseus/core";
import { matchMaker } from "@colyseus/core";
import {
  DEFAULT_APPEARANCE, ITEMS, MAP_TITLES, MONSTER_NAMES, RECIPES, SNOWY_MAPS, WAYSTONES, WORLD_MAPS, WORLD_ROOM,
  feetBlocked, parseClientMessage, parseTiledMap, rollWeather, type GameMap,
  INDOOR_MAPS,
} from "@talesreach/shared";
import { Combat, WORLD_BOSS_SHARE } from "../server/src/rooms/combat.js";
import { PlayerState, WorldState } from "../server/src/rooms/WorldState.js";
import { openStore, type Account, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import { MONSTERS, SPAWNS, type MonsterKind } from "../server/src/world/monsters.js";
import { BOUNTIES, HUNTS } from "../server/src/world/questBoard.js";
import { createGameServer } from "../server/src/app.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";

// Task 5.1: new regions (mountains, coast, ruins), their monsters, and the dragon world boss.

const read = (name: string) => parseTiledMap(JSON.parse(readFileSync(new URL(`../assets/maps/${name}.tmj`, import.meta.url), "utf8")));
const maps: Record<string, GameMap> = Object.fromEntries(WORLD_MAPS.map((n) => [n, read(n)]));
const NEW_KINDS: MonsterKind[] = ["harpy", "rock_golem", "frost_giant", "shore_crab", "smuggler", "sea_serpent", "skeleton", "cultist", "elder_wyrm"];
const doorsOf = (n: string) => maps[n]!.zones.filter((z) => z.type === "door").map((z) => String(z.props.to));

describe("the new regions", () => {
  it("Millbrook leads north to Greyspire Pass and east to Saltcove; the Ashen Ruins lie beyond the pass", () => {
    expect(doorsOf("millbrook")).toEqual(expect.arrayContaining(["highpass", "saltcove"]));
    expect(doorsOf("highpass")).toEqual(expect.arrayContaining(["millbrook", "ruins"]));
    expect(doorsOf("saltcove").filter((to) => !INDOOR_MAPS.includes(to))).toEqual(["millbrook"]);
    expect(doorsOf("ruins")).toEqual(["highpass"]);
    for (const n of ["highpass", "saltcove", "ruins"] as const) {
      expect(MAP_TITLES[n]).toBeTruthy();
      expect(maps[n]!.zones.every((z) => z.type !== "zone" || z.props.danger === "dangerous" || z.name === "hamlet"), n).toBe(true);
    }
    expect(SNOWY_MAPS).toEqual(["highpass"]);
    // Waystones in the mountains and on the coast (not in the dragon's ruins).
    for (const id of ["greyspire", "saltcove"]) {
      const w = WAYSTONES.find((x) => x.id === id)!;
      expect(maps[w.map]!.points.some((p) => p.name === w.point)).toBe(true);
    }
    expect(WAYSTONES.some((w) => w.map === "ruins")).toBe(false);
  });

  it("only the mountains can have snow", () => {
    let snowHigh = 0;
    let snowLow = 0;
    for (let i = 0; i < 200; i++) {
      if (rollWeather("Winter", i / 200, true) === "snow") snowHigh++;
      if (rollWeather("Winter", i / 200, false) === "snow") snowLow++;
    }
    expect(snowHigh).toBeGreaterThan(0);
    expect(snowLow).toBe(0);
  });

  it("every new monster is telegraphed, has a weakness, drops real things and lives somewhere walkable", () => {
    for (const k of NEW_KINDS) {
      const def = MONSTERS[k];
      expect(MONSTER_NAMES[k], k).toBe(def.name);
      expect(def.attacks.length).toBeGreaterThan(0);
      for (const a of def.attacks) expect(a.windupMs, `${k}.${a.id}`).toBeGreaterThanOrEqual(400);
      expect(Object.values(def.resist).some((v) => (v ?? 1) > 1), `${k} has a weakness`).toBe(true);
      for (const d of def.drops) expect(ITEMS[d.item], `${k} drops ${d.item}`).toBeDefined();
      const areas = SPAWNS.filter((s) => s.kind === k || s.mix?.kind === k);
      expect(areas.length, k).toBeGreaterThan(0);
      for (const s of areas) {
        const m = maps[s.map]!;
        let open = 0;
        let all = 0;
        for (let y = s.area.y0; y <= s.area.y1; y++) {
          for (let x = s.area.x0; x <= s.area.x1; x++) {
            all++;
            if (!feetBlocked(m.grid, x * 16 + 8, y * 16 + 8)) open++;
          }
        }
        expect(open / all, `${s.id} has room`).toBeGreaterThan(0.3);
      }
    }
    // Each has its counter-play.
    expect(MONSTERS.rock_golem.resist.blunt).toBeGreaterThan(1);
    expect(MONSTERS.frost_giant.resist.frost).toBe(0);
    expect(MONSTERS.frost_giant.resist.fire).toBeGreaterThan(1);
    expect(MONSTERS.skeleton.resist.holy).toBeGreaterThan(1);
    expect(MONSTERS.elder_wyrm).toMatchObject({ worldBoss: true, danger: 5 });
    expect(MONSTERS.elder_wyrm.resist.fire).toBe(0);
    expect(MONSTERS.elder_wyrm.resist.frost).toBeGreaterThan(1);
    expect(MONSTERS.elder_wyrm.attacks.filter((a) => a.phase2).length).toBeGreaterThanOrEqual(2);
    expect(SPAWNS.find((s) => s.kind === "elder_wyrm")).toMatchObject({ map: "ruins", count: 1 });
  });

  it("the new materials feed crafting, and the board posts hunts and bounties out there", () => {
    for (const r of RECIPES) {
      expect(ITEMS[r.output.def], r.id).toBeDefined();
      for (const def of Object.keys(r.inputs)) expect(ITEMS[def], `${r.id} needs ${def}`).toBeDefined();
    }
    const used = new Set(RECIPES.flatMap((r) => Object.keys(r.inputs)));
    for (const m of ["frost_shard", "serpent_scale", "golem_core", "dragon_scale", "harpy_feather"]) expect(used.has(m), m).toBe(true);
    for (const k of ["harpy", "skeleton", "cultist", "smuggler", "shore_crab"] as const) expect(HUNTS[k]).toBeDefined();
    expect(BOUNTIES.find((b) => b.id === "bounty_wyrm")?.objectives).toEqual([{ type: "kill", monster: "elder_wyrm", count: 1 }]);
  });

  it("abuse: no new messages let a client summon, hit or loot a boss; waystones only go to real places", () => {
    for (const [type, payload] of [
      ["spawn", { kind: "elder_wyrm" }],
      ["worldBoss", { event: "slain" }],
      ["loot", { id: "ar_wyrm_1", items: ["dragon_heart"] }],
    ] as const) {
      expect(parseClientMessage(type, payload).ok, type).toBe(false);
    }
    expect(parseClientMessage("waystoneTravel", { to: "greyspire" }).ok).toBe(true);
    expect(parseClientMessage("waystoneTravel", { to: "saltcove" }).ok).toBe(true);
    expect(parseClientMessage("waystoneTravel", { to: "ruins" }).ok).toBe(false);
    expect(parseClientMessage("waystoneTravel", { to: "greyspire", map: "ruins", x: 600, y: 200 }).ok).toBe(false);
  });
});

// ------------------------------------------------------------------ the dragon, in the fight code
interface FakeClient {
  sessionId: string;
  sent: { type: string; msg: Record<string, unknown> }[];
  send(type: string, msg: unknown): void;
}
let store: AccountStore;
let state: WorldState;
let combat: Combat;
let clients: Map<string, FakeClient>;
let accounts: Map<string, Account>;
let loot: { sid: string; items: string[] }[];
let bossNews: { event: string; name: string; map: string; heroes: string[] }[];
let phases: string[];
let T: number;

beforeEach(async () => {
  store = (await openStore("")).store;
  setAccountStore(store);
  state = new WorldState();
  clients = new Map();
  accounts = new Map();
  loot = [];
  bossNews = [];
  phases = [];
  T = 1_000_000;
  let seed = 11;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  combat = new Combat(
    {
      state,
      maps,
      account: (sid) => accounts.get(sid),
      client: (sid) => clients.get(sid) as unknown as Client,
      reject: () => undefined,
      weatherFire: () => 1,
      notifyNear: (_m, _x, _y, type, msg) => {
        if (type === "phase") phases.push(String((msg as { text: string }).text));
      },
      wake: async () => undefined,
      sendWallet: async () => undefined,
      isNight: () => false,
      onLoot: (sid, _acc, items) => loot.push({ sid, items }),
      onWorldBoss: (event, name, map, heroes) => bossNews.push({ event, name, map, heroes }),
    },
    () => rnd(),
  );
  run(50);
});
function run(ms: number) {
  for (let t = 0; t < ms; t += 50) {
    T += 50;
    combat.update(T, 0.05);
  }
}
async function addPlayer(sid: string, at: { x: number; y: number }) {
  const { account } = await store.createGuest("1990-01-01");
  accounts.set(sid, account);
  const c: FakeClient = { sessionId: sid, sent: [], send(type, msg) { this.sent.push({ type, msg: msg as Record<string, unknown> }); } };
  clients.set(sid, c);
  const p = new PlayerState();
  Object.assign(p, { map: "ruins", name: `Hero ${sid}`, x: at.x, y: at.y, faceX: -100, faceY: 0, pid: sid.padEnd(12, "0").slice(0, 12) });
  state.players.set(sid, p);
  combat.addPlayer(sid, p);
  return { c: c as unknown as Client, fc: c, p, account };
}
const wyrm = () => [...state.mobs.entries()].find(([, m]) => m.kind === "elder_wyrm")!;

describe("Ashmaw the Elder Wyrm (world boss)", () => {
  it("wakes for everyone to hear, burns in a second phase, and rewards every hero who did their share", async () => {
    expect(bossNews[0]).toMatchObject({ event: "awake", name: "Ashmaw the Elder Wyrm", map: "ruins", heroes: [] });
    const [id] = wyrm();
    const f = combat.debugMob(id)!;
    const a = await addPlayer("a", { x: f.state.x + 20, y: f.state.y });
    const b = await addPlayer("b", { x: f.state.x - 120, y: f.state.y });
    const c = await addPlayer("c", { x: f.state.x - 140, y: f.state.y });
    run(100);
    // The second phase.
    f.hp = f.maxHp * 0.5 + 2;
    a.p.x = f.state.x + 20;
    a.p.y = f.state.y;
    combat.attack(a.c, { aim: { x: -1, y: 0 } }, T);
    run(400);
    expect(phases).toContain("Ashmaw rears up and the sky burns!");
    // B did a real share; C only a scratch.
    const brain = f.brain!;
    brain.threat.set("b", f.maxHp * WORLD_BOSS_SHARE * 3);
    brain.accounts.set("b", b.account.id);
    brain.threat.set("c", 1);
    brain.accounts.set("c", c.account.id);
    brain.threat.set("a", f.maxHp * WORLD_BOSS_SHARE * 2);
    // The last blow.
    run(2000);
    f.hp = 1;
    a.p.x = f.state.x + 20;
    a.p.y = f.state.y;
    combat.attack(a.c, { aim: { x: -1, y: 0 } }, T + 1000);
    run(1600);
    expect(f.brain!.mode).toBe("dead");
    expect(bossNews.at(-1)).toMatchObject({ event: "slain", map: "ruins" });
    expect([...bossNews.at(-1)!.heroes].sort()).toEqual(["a", "b"]);
    // Each hero gets their own loot (a dragon scale always), C gets nothing.
    expect(loot.map((l) => l.sid).sort()).toEqual(["a", "b"]);
    for (const l of loot) expect(l.items).toContain("dragon_scale");
    await new Promise((r) => setTimeout(r, 50));
    expect(a.fc.sent.some((m) => m.type === "loot")).toBe(true);
    expect(b.fc.sent.some((m) => m.type === "loot")).toBe(true);
    expect(c.fc.sent.some((m) => m.type === "loot")).toBe(false);
    for (const acc of [a.account, b.account]) {
      const log = await store.economyLog(acc.id);
      expect(log.some((e) => e.reason === "loot:elder_wyrm" && e.coinsDelta >= 200)).toBe(true);
    }
  });
});

// ------------------------------------------------------------------ through a real server
const PORT = 2642;
let server: Server;
let liveStore: AccountStore;
beforeAll(async () => {
  liveStore = (await openStore("")).store;
  server = createGameServer({ store: liveStore, rateLimits: { general: 10_000, login: 10_000 }, newsSink: null });
  await server.listen(PORT, "127.0.0.1");
});
afterAll(async () => {
  await server.gracefullyShutdown(false);
});
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function post(path: string, body: unknown, token?: string) {
  const res = await fetch(`http://127.0.0.1:${PORT}/api${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return (await res.json()) as { token: string };
}
let n = 0;
async function join(dob: string) {
  setAccountStore(liveStore);
  const name = `Wyld${"abcdefghij"[n++]}`;
  const { token } = await post("/guest", { dob });
  await post("/profile", { name, appearance: DEFAULT_APPEARANCE }, token);
  const room: Room = await new SdkClient(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
  const inbox: { type: string; msg: Record<string, unknown> | null }[] = [];
  room.onMessage("*", (type, msg) => inbox.push({ type: String(type), msg: (msg ?? null) as Record<string, unknown> | null }));
  await wait(250);
  const wr = matchMaker.getLocalRoomById(room.roomId) as unknown as WorldRoom;
  return { room, wr, inbox, name, sid: room.sessionId };
}

describe("the realm hears of the wyrm (task 5.1)", () => {
  it("everyone online is told; the Herald names adult heroes only; heroes gain Fame; the mountains have their own sky", async () => {
    const adult = await join("1985-05-05");
    const kid = await join("2011-02-02");
    const other = await join("1990-01-01");
    const wr = adult.wr as unknown as {
      worldBoss(e: string, name: string, map: string, heroes: string[]): void;
      reps: { reps: Map<string, { fame: number }> };
      state: { peakWeather: string; weather: string };
      peakWeather: { kind: string };
      weatherAt(map: string): { kind: string };
    };
    const fame = wr.reps.reps.get(adult.sid)!.fame;
    wr.worldBoss("slain", "Ashmaw the Elder Wyrm", "ruins", [adult.sid, kid.sid]);
    await wait(300);
    const msg = other.inbox.find((m) => m.type === "worldBoss")?.msg;
    expect(msg).toMatchObject({ event: "slain", where: "The Ashen Ruins", heroes: [adult.name, kid.name] });
    const news = (await liveStore.news(5)).map((x) => x.text).join("\n");
    expect(news).toContain("Ashmaw the Elder Wyrm has fallen");
    expect(news).toContain(adult.name);
    expect(news).not.toContain(kid.name);
    expect(news).toContain("a young adventurer");
    expect(wr.reps.reps.get(adult.sid)!.fame).toBe(fame + 25);
    // Weather: the pass reads the mountain sky; the valley its own.
    expect(wr.weatherAt("highpass")).toBe(wr.peakWeather);
    expect(wr.state.peakWeather).toBe(wr.peakWeather.kind);
    expect(wr.weatherAt("millbrook").kind).toBe(wr.state.weather);
    for (const p of [adult, kid, other]) await p.room.leave();
  }, 20_000);
});
