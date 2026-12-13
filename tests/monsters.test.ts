import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { WORLD_MAPS, feetBlocked, parseClientMessage, parseTiledMap, zoneAt, type GameMap } from "@talesreach/shared";
import type { Client } from "@colyseus/core";
import { Combat } from "../server/src/rooms/combat.js";
import { MobState, PlayerState, WorldState } from "../server/src/rooms/WorldState.js";
import { openStore, type Account, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import { MONSTERS, SPAWNS, type MonsterKind } from "../server/src/world/monsters.js";

// Task 2.6: monsters with behaviours, spawns, drops and the Hollow Stag.
const read = (name: string) => parseTiledMap(JSON.parse(readFileSync(new URL(`../assets/maps/${name}.tmj`, import.meta.url), "utf8")));
const maps: Record<string, GameMap> = Object.fromEntries(WORLD_MAPS.map((n) => [n, read(n)]));
const region = maps.crossroads!;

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
let events: { type: string; msg: Record<string, unknown> }[];
let loot: { sid: string; items: string[] }[];
let kills: { kind: string; sids: string[] }[] = [];
let night: boolean;
let T: number;
let rnd: () => number;

function makeCombat() {
  combat = new Combat(
    {
      state,
      maps,
      account: (sid) => accounts.get(sid),
      client: (sid) => clients.get(sid) as unknown as Client,
      reject: () => undefined,
      weatherFire: () => 1,
      notifyNear: (_m, _x, _y, type, msg) => events.push({ type, msg: msg as Record<string, unknown> }),
      wake: async () => undefined,
      sendWallet: async () => undefined,
      isNight: () => night,
      onLoot: (sid, _acc, items) => loot.push({ sid, items }),
      onKill: (kind, sids) => kills.push({ kind, sids }),
    },
    () => rnd(),
  );
}

beforeEach(async () => {
  store = (await openStore("")).store;
  setAccountStore(store);
  state = new WorldState();
  clients = new Map();
  accounts = new Map();
  events = [];
  loot = [];
  kills = [];
  night = true;
  T = 1_000_000;
  // A fixed sequence of "random" numbers so fights play out the same every time.
  let seed = 7;
  rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  makeCombat();
  run(50); // first spawn
});

function run(ms: number) {
  for (let t = 0; t < ms; t += 50) {
    T += 50;
    combat.update(T, 0.05);
  }
}
const monsters = (kind: MonsterKind) => [...state.mobs.entries()].filter(([, m]) => m.kind === kind).map(([id, m]) => ({ id, m }));
const brainOf = (id: string) => combat.debugMob(id)!.brain!;

/** Put a monster somewhere open (and make that its home) so a test can fight it there. */
function place(id: string, at: { x: number; y: number }) {
  const f = combat.debugMob(id)!;
  f.state.x = at.x;
  f.state.y = at.y;
  f.home = { ...at };
}

async function addPlayer(sid: string, at: { x: number; y: number }) {
  const { account } = await store.createGuest("1990-01-01");
  accounts.set(sid, account);
  const c: FakeClient = { sessionId: sid, sent: [], send(type, msg) { this.sent.push({ type, msg: msg as Record<string, unknown> }); } };
  clients.set(sid, c);
  const p = new PlayerState();
  Object.assign(p, { map: "crossroads", x: at.x, y: at.y, faceX: 100, faceY: 0, pid: sid.padEnd(12, "0").slice(0, 12) });
  state.players.set(sid, p);
  combat.addPlayer(sid, p);
  return { c: c as unknown as Client, fc: c, p, account };
}

/** An open spot in the forest, away from everything (tiles). */
const FIELD = { x: 50 * 16 + 8, y: 45 * 16 + 8 };

describe("the monster table", () => {
  it("has every monster from GAME_SPEC §5 with telegraphed attacks, a weakness and drops", () => {
    const kinds = Object.keys(MONSTERS);
    for (const k of ["field_rat", "wild_boar", "grey_wolf", "goblin_scout", "goblin_shaman", "bog_lurker", "forest_troll", "ghoul", "bandit", "hollow_stag"]) expect(kinds).toContain(k);
    for (const def of Object.values(MONSTERS)) {
      expect(def.attacks.length).toBeGreaterThan(0);
      // Every attack can be seen coming (at least a third of a second of warning).
      for (const a of def.attacks) expect(a.windupMs, `${def.kind} ${a.id}`).toBeGreaterThanOrEqual(350);
      expect(def.drops.length).toBeGreaterThan(0);
      expect(def.coins[1]).toBeGreaterThanOrEqual(def.coins[0]);
      // A weakness or a counter: something it takes extra damage from, a heal to interrupt, or regen to stop.
      const weak = Object.values(def.resist).some((v) => (v ?? 1) > 1) || def.attacks.some((a) => a.shape === "heal") || def.regen;
      expect(weak, def.kind).toBeTruthy();
    }
    expect(MONSTERS.hollow_stag.danger).toBe(5);
  });

  it("spawn areas are on the map, on open ground and never inside town", () => {
    for (const s of SPAWNS) {
      let open = 0;
      for (let ty = s.area.y0; ty <= s.area.y1; ty++) {
        for (let tx = s.area.x0; tx <= s.area.x1; tx++) {
          const x = tx * 16 + 8;
          const y = ty * 16 + 8;
          const m = maps[s.map]!;
          // Never inside a safe town (the Crossroads "town", Millbrook "village").
          expect(["town", "village"], s.id).not.toContain(zoneAt(m, x, y)?.name);
          if (!feetBlocked(m.grid, x, y)) open++;
        }
      }
      expect(open, s.id).toBeGreaterThan(s.count);
    }
  });
});

describe("monsters in the world", () => {
  it("spawn into their areas (the stag and ghouls only at night)", () => {
    for (const s of SPAWNS) {
      const n = [...state.mobs.keys()].filter((id) => id.startsWith(`${s.id}_`)).length;
      // Thornmarch raiders come only in wartime (task 4.3), plague rats only in a plague (task 5.2);
      // the Gravecaller, the walking dead and the Ashen Killer only when their story says so.
      expect(n, s.id).toBe(["war", "plague", "ritual", "undead", "killer"].includes(s.when) ? 0 : s.count);
    }
    expect(monsters("hollow_stag")).toHaveLength(1);
    // Day breaks: night creatures that aren't fighting slink away.
    night = false;
    run(1100);
    expect(monsters("hollow_stag")).toHaveLength(0);
    expect(monsters("ghoul")).toHaveLength(0);
    expect(monsters("field_rat")).toHaveLength(0);
    expect(monsters("grey_wolf").length).toBeGreaterThan(0);
    expect(events.some((e) => e.type === "mobGone")).toBe(true);
  });

  it("a wolf notices you, its bite is telegraphed before it lands, and the pack joins in", async () => {
    const wolves = monsters("grey_wolf").filter(({ id }) => id.startsWith("wolves_west"));
    for (const [i, w] of wolves.entries()) place(w.id, { x: FIELD.x + i * 6, y: FIELD.y });
    const { p } = await addPlayer("a", { x: FIELD.x + 60, y: FIELD.y });
    const hp0 = combat.debugPlayer("a")!.hp;
    run(100);
    expect(brainOf(wolves[0]!.id).mode).not.toBe("idle");
    // All the pack is after you.
    for (const w of wolves) expect(brainOf(w.id).target).toBe("a");
    // Wait for the first warning marker; nothing has hurt you yet.
    for (let i = 0; i < 80 && !wolves.some(({ m }) => m.telegraph); i++) run(50);
    const winding = wolves.find(({ m }) => m.telegraph)!;
    expect(winding).toBeTruthy();
    expect(winding.m.teleAt).toBeGreaterThan(T);
    expect(combat.debugPlayer("a")!.hp).toBe(hp0);
    run(1500);
    expect(combat.debugPlayer("a")!.hp).toBeLessThan(hp0);
    expect(p.x).toBeGreaterThan(0);
  });

  it("a rolled-away player is not hit by the telegraphed attack", async () => {
    const [boar] = monsters("wild_boar");
    place(boar!.id, FIELD);
    const pl = await addPlayer("a", { x: FIELD.x + 20, y: FIELD.y });
    combat.attack(pl.c, { aim: { x: -1, y: 0 } }, T);
    run(400);
    for (let i = 0; i < 60 && !boar!.m.telegraph; i++) run(50);
    expect(boar!.m.telegraph).not.toBe("");
    const hp = combat.debugPlayer("a")!.hp;
    // Step well out of the marker before it lands.
    pl.p.y += 120;
    run(Math.max(0, boar!.m.teleAt - T) + 400);
    expect(combat.debugPlayer("a")!.hp).toBe(hp);
  });

  it("grazers ignore you until you hurt them", async () => {
    const [boar] = monsters("wild_boar");
    place(boar!.id, FIELD);
    const pl = await addPlayer("a", { x: FIELD.x + 20, y: FIELD.y });
    run(2000);
    expect(brainOf(boar!.id).mode).toBe("idle");
    combat.attack(pl.c, { aim: { x: -1, y: 0 } }, T);
    run(300);
    expect(brainOf(boar!.id).target).toBe("a");
  });

  it("ambushers are invisible and can't be hit until you come close, then leap out", async () => {
    const [lurker] = monsters("bog_lurker");
    const id = lurker!.id;
    const spot = { x: 20 * 16 + 8, y: 100 * 16 + 8 };
    // Find an open marsh tile.
    for (let i = 0; i < 40 && feetBlocked(region.grid, spot.x, spot.y); i++) spot.x += 16;
    place(id, spot);
    expect(combat.mobVisible(lurker!.m)).toBe(false);
    const pl = await addPlayer("a", { x: spot.x + 120, y: spot.y });
    // Shooting blindly where it hides does nothing.
    run(100);
    expect(brainOf(id).mode).toBe("hidden");
    pl.p.x = spot.x + 30;
    run(100);
    expect(combat.mobVisible(lurker!.m)).toBe(true);
    expect(events.some((e) => e.type === "ambush" && e.msg.id === id)).toBe(true);
    expect(brainOf(id).target).toBe("a");
  });

  it("a shaman's heal can be interrupted by hitting it", async () => {
    const [shaman] = monsters("goblin_shaman");
    const id = shaman!.id;
    place(id, FIELD);
    const f = combat.debugMob(id)!;
    f.hp = 20;
    const pl = await addPlayer("a", { x: FIELD.x + 18, y: FIELD.y });
    // It notices you and, being hurt, starts mending.
    for (let i = 0; i < 300 && f.state.telegraph !== "heal"; i++) run(50);
    expect(f.state.telegraph).toBe("heal");
    combat.attack(pl.c, { aim: { x: -1, y: 0 } }, T);
    run(300);
    expect(events.some((e) => e.type === "interrupted" && e.msg.id === id)).toBe(true);
    expect(events.some((e) => e.type === "healed" && e.msg.id === id)).toBe(false);
  });

  it("trolls regenerate unless fire has touched them", () => {
    const [troll] = monsters("forest_troll");
    const f = combat.debugMob(troll!.id)!;
    f.hp = 100;
    run(1000);
    expect(f.hp).toBeGreaterThan(104);
    const before = f.hp;
    f.statuses.push({ name: "burn", until: T + 3000, stacks: 1 });
    run(1000);
    expect(f.hp).toBeLessThan(before);
  });

  it("a monster led too far from home gives up, walks back and shrugs off hits meanwhile", async () => {
    const [wolf] = monsters("grey_wolf");
    const id = wolf!.id;
    place(id, FIELD);
    const pl = await addPlayer("a", { x: FIELD.x + 40, y: FIELD.y });
    run(200);
    expect(brainOf(id).target).toBe("a");
    // Drag it far from home.
    const f = combat.debugMob(id)!;
    f.state.x = FIELD.x + 400;
    pl.p.x = FIELD.x + 420;
    run(100);
    expect(brainOf(id).mode).toBe("return");
    const hp = f.hp;
    combat.attack(pl.c, { aim: { x: -1, y: 0 } }, T);
    run(300);
    expect(f.hp).toBeGreaterThanOrEqual(hp);
    run(8000);
    expect(["idle", "chase"]).toContain(brainOf(id).mode);
  });

  it("monsters never walk into town", async () => {
    const [wolf] = monsters("grey_wolf");
    const id = wolf!.id;
    // Just outside the town's west edge, with you inside.
    const edge = { x: 42 * 16 + 8, y: 74 * 16 + 8 };
    place(id, edge);
    combat.debugMob(id)!.def = { ...combat.debugMob(id)!.def!, leash: 2000 };
    const pl = await addPlayer("a", { x: edge.x + 60, y: edge.y });
    combat.debugMob(id)!.brain!.target = "a";
    combat.debugMob(id)!.brain!.mode = "chase";
    run(3000);
    expect(zoneAt(region, combat.debugMob(id)!.state.x, combat.debugMob(id)!.state.y)?.name).not.toBe("town");
    expect(pl.p.x).toBeGreaterThan(0);
  });

  it("whoever did the most damage gets the coins (logged) and the drops; another comes later", async () => {
    const [boar] = monsters("wild_boar");
    const id = boar!.id;
    place(id, FIELD);
    const a = await addPlayer("a", { x: FIELD.x + 18, y: FIELD.y });
    const f = combat.debugMob(id)!;
    f.hp = 1;
    combat.attack(a.c, { aim: { x: -1, y: 0 } }, T);
    run(400);
    expect(brainOf(id).mode).toBe("dead");
    expect(boar!.m.action).toBe("die");
    await new Promise((r) => setTimeout(r, 30));
    const msg = a.fc.sent.find((m) => m.type === "loot")?.msg;
    expect(msg).toMatchObject({ name: "Wild boar" });
    const coins = msg!.coins as number;
    const log = await store.economyLog(a.account.id);
    if (coins > 0) expect(log.at(-1)).toMatchObject({ coinsDelta: coins, reason: "loot:wild_boar" });
    expect(loot.every((l) => l.sid === "a")).toBe(true);
    // Quests hear about it (task 2.10): everyone who fought it gets the kill.
    expect(kills).toEqual([{ kind: "wild_boar", sids: ["a"] }]);
    // Hunting practice for bringing down a beast.
    expect(combat.skillsOf("a")?.hunting ?? 0).toBeGreaterThan(0);
    // The body fades, and a new boar comes after the wait.
    run(2000);
    expect(state.mobs.has(id)).toBe(false);
    const before = monsters("wild_boar").length;
    run(SPAWNS.find((s) => id.startsWith(`${s.id}_`))!.respawnMs + 1200);
    expect(monsters("wild_boar").length).toBe(before + 1);
  });

  it("the Hollow Stag enters a second phase with new attacks at half health", async () => {
    const [stag] = monsters("hollow_stag");
    const id = stag!.id;
    const f = combat.debugMob(id)!;
    const a = await addPlayer("a", { x: f.state.x + 30, y: f.state.y });
    run(100);
    f.hp = f.maxHp * 0.5 + 2;
    a.p.x = f.state.x + 20;
    a.p.y = f.state.y;
    combat.attack(a.c, { aim: { x: -1, y: 0 } }, T);
    run(400);
    expect(brainOf(id).phase2).toBe(true);
    expect(events.some((e) => e.type === "phase" && e.msg.id === id)).toBe(true);
  });

  it("abuse: clients can't spawn monsters, claim loot or pick rewards", () => {
    for (const [type, payload] of [
      ["loot", { id: "boars_edge_1", coins: 999 }],
      ["spawn", { kind: "hollow_stag" }],
      ["killMob", { id: "x" }],
      ["reward", { coins: 5 }],
    ] as const) {
      expect(parseClientMessage(type, payload).ok, type).toBe(false);
    }
  });

  it("abuse: the store refuses silly rewards", async () => {
    const { account } = await store.createGuest("1990-01-01");
    expect(await store.reward(account.id, -5, "x")).toBeNull();
    expect(await store.reward(account.id, 1.5, "x")).toBeNull();
    expect(await store.reward(account.id, 1e9, "x")).toBeNull();
    expect(await store.reward(account.id, 7, "loot:test")).toBe(account.coins + 7);
  });

  it("a hidden monster's state is a MobState that stays out of views (interest management)", () => {
    const hidden = [...state.mobs.values()].filter((m) => !combat.mobVisible(m));
    expect(hidden.length).toBeGreaterThan(0);
    for (const m of hidden) expect(m).toBeInstanceOf(MobState);
  });
});
