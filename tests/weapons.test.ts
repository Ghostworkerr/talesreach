import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import {
  SKILLS,
  SKILL_TOTAL_CAP,
  TRAINING_CAP,
  WEAPONS,
  WEAPON_IDS,
  levelFromXp,
  parseClientMessage,
  parseTiledMap,
  skillTotal,
  xpForLevel,
  xpToNext,
  type GameMap,
} from "@talesreach/shared";
import type { Client } from "@colyseus/core";
import { Combat } from "../server/src/rooms/combat.js";
import { PlayerState, WorldState } from "../server/src/rooms/WorldState.js";
import { openStore, type Account, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";

// Task 2.4: weapons with their own combos and special moves unlocked by practice.
const read = (name: string) => parseTiledMap(JSON.parse(readFileSync(new URL(`../assets/maps/${name}.tmj`, import.meta.url), "utf8")));
const maps: Record<string, GameMap> = { inn: read("inn"), crossroads: read("crossroads") };
const region = maps.crossroads!;
const rack = region.points.find((p) => p.type === "weapon_rack")!;

describe("skills and weapons (shared rules)", () => {
  it("levels need a little more practice each time, from 1 to 100", () => {
    expect(levelFromXp(0)).toBe(1);
    expect(levelFromXp(xpToNext(1))).toBe(2);
    expect(levelFromXp(xpForLevel(50))).toBe(50);
    expect(levelFromXp(xpForLevel(50) - 1)).toBe(49);
    expect(levelFromXp(1e12)).toBe(100);
    for (let l = 1; l < 99; l++) expect(xpToNext(l + 1)).toBeGreaterThanOrEqual(xpToNext(l));
    expect(SKILLS.length).toBeGreaterThanOrEqual(25);
    expect(skillTotal({ swords: xpForLevel(30), bows: xpForLevel(11) })).toBe(29 + 10);
  });

  it("every weapon has a combo, three specials unlocked by its skill, and sensible numbers", () => {
    for (const id of WEAPON_IDS) {
      const w = WEAPONS[id];
      expect(w.combo.length).toBeGreaterThan(0);
      expect(w.specials).toHaveLength(3);
      expect(w.specials[0].unlockLevel!).toBeLessThan(w.specials[1].unlockLevel!);
      expect(w.specials[1].unlockLevel!).toBeLessThan(w.specials[2].unlockLevel!);
      for (const m of [...w.combo, ...w.specials]) {
        expect(m.stamina).toBeGreaterThan(0);
        expect(m.windupMs).toBeGreaterThan(0);
        if (m.kind === "projectile") expect(m.projectile).toBeTruthy();
      }
      for (const m of w.specials) expect(m.cooldownMs!).toBeGreaterThan(0);
    }
    // A shield blocks better than anything else.
    for (const id of WEAPON_IDS) if (id !== "sword") expect(WEAPONS.sword.guard.damageTaken).toBeLessThan(WEAPONS[id].guard.damageTaken);
  });

  it("abuse: equip and special accept only a known weapon / slot and a direction", () => {
    const bad: [string, unknown][] = [
      ["equip", { weapon: "dragonslayer" }],
      ["equip", { weapon: "sword", damage: 99 }],
      ["equip", {}],
      ["special", { slot: 4, aim: { x: 1, y: 0 } }],
      ["special", { slot: 0, aim: { x: 1, y: 0 } }],
      ["special", { slot: "1", aim: { x: 1, y: 0 } }],
      ["special", { slot: 1, aim: { x: 9, y: 0 } }],
      ["special", { slot: 1, aim: { x: 1, y: 0 }, move: "fireball" }],
      ["special", { slot: 1 }],
    ];
    for (const [type, payload] of bad) expect(parseClientMessage(type, payload), JSON.stringify(payload)).toMatchObject({ ok: false });
    expect(parseClientMessage("equip", { weapon: "bow" }).ok).toBe(true);
    expect(parseClientMessage("special", { slot: 2, aim: { x: 0, y: -1 } }).ok).toBe(true);
  });
});

// ---------------------------------------------------------------------------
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
let rejections: { sid: string; reason: string }[];
let events: { type: string; msg: Record<string, unknown> }[];
let fire: number;
let T: number;

beforeEach(async () => {
  store = (await openStore("")).store;
  setAccountStore(store);
  state = new WorldState();
  clients = new Map();
  accounts = new Map();
  rejections = [];
  events = [];
  fire = 1;
  T = 1_000_000;
  combat = new Combat(
    {
      state,
      maps,
      account: (sid) => accounts.get(sid),
      client: (sid) => clients.get(sid) as unknown as Client,
      reject: (c, reason) => rejections.push({ sid: c.sessionId, reason }),
      weatherFire: () => fire,
      notifyNear: (_m, _x, _y, type, msg) => events.push({ type, msg: msg as Record<string, unknown> }),
      wake: async () => undefined,
      sendWallet: async () => undefined,
    },
    () => 0.1, // status chances always succeed
  );
});

async function addPlayer(sid: string, at: { x: number; y: number }, face = { x: 1, y: 0 }) {
  const { account } = await store.createGuest("1990-01-01");
  accounts.set(sid, account);
  const c: FakeClient = { sessionId: sid, sent: [], send(type, msg) { this.sent.push({ type, msg: msg as Record<string, unknown> }); } };
  clients.set(sid, c);
  const p = new PlayerState();
  Object.assign(p, { map: "crossroads", x: at.x, y: at.y, faceX: face.x * 100, faceY: face.y * 100, pid: sid.padEnd(12, "0").slice(0, 12) });
  state.players.set(sid, p);
  combat.addPlayer(sid, p);
  return { c: c as unknown as Client, fc: c, p };
}
function run(ms: number) {
  for (let t = 0; t < ms; t += 50) {
    T += 50;
    combat.update(T, 0.05);
  }
}
const mob = (id: string) => state.mobs.get(id)!;
const reasons = (sid: string) => rejections.filter((r) => r.sid === sid).map((r) => r.reason);
/** Stand next to the rack and take a weapon. */
async function armed(sid: string, weapon: (typeof WEAPON_IDS)[number], at?: { x: number; y: number }) {
  const pl = await addPlayer(sid, { x: rack.x + 16, y: rack.y });
  combat.equip(pl.c, { weapon }, T);
  if (at) Object.assign(pl.p, at);
  return pl;
}

describe("weapons on the server", () => {
  it("you can only take a weapon while standing at the rack", async () => {
    const far = await addPlayer("far", { x: rack.x + 200, y: rack.y });
    combat.equip(far.c, { weapon: "sword" }, T);
    expect(reasons("far")).toEqual(["too far"]);
    expect(far.p.weapon).toBe("unarmed");
    const near = await addPlayer("near", { x: rack.x + 16, y: rack.y });
    combat.equip(near.c, { weapon: "sword" }, T);
    expect(near.p.weapon).toBe("sword");
    expect(near.fc.sent.find((m) => m.type === "weapon")?.msg).toMatchObject({ weapon: "sword", skill: "swords", level: 1 });
  });

  it("the rack's menu lists every weapon (and only opens when you are there)", async () => {
    const pl = await addPlayer("a", { x: rack.x + 16, y: rack.y });
    combat.openRack(pl.c, rack.name);
    const dialog = pl.fc.sent.find((m) => m.type === "dialog")!.msg as { options: { id: string }[] };
    expect(dialog.options.map((o) => o.id)).toEqual([...WEAPON_IDS.map((w) => `equip:${w}`), "bye"]);
    pl.p.x += 300;
    combat.openRack(pl.c, rack.name);
    expect(reasons("a")).toEqual(["too far"]);
  });

  it("the sword combo slashes (and its thrust makes foes bleed)", async () => {
    const d = mob("dummy_1");
    const { c } = await armed("a", "sword", { x: d.x - 16, y: d.y });
    const start = d.hp;
    for (let i = 0; i < 3; i++) {
      combat.attack(c, { aim: { x: 1, y: 0 } }, T);
      run(WEAPONS.sword.combo[i]!.windupMs + WEAPONS.sword.combo[i]!.recoverMs + 50);
    }
    const hits = events.filter((e) => e.type === "hit" && e.msg.id === "dummy_1");
    expect(hits.map((h) => h.msg.type)).toEqual(["slash", "slash", "pierce"]);
    expect(hits[2]!.msg.status).toBe("bleed");
    expect(d.hp).toBeLessThan(start);
  });

  it("special moves are locked until the weapon's skill is high enough, then have a cooldown", async () => {
    const d = mob("dummy_1");
    const { c } = await armed("a", "sword", { x: d.x - 16, y: d.y });
    combat.special(c, { slot: 1, aim: { x: 1, y: 0 } }, T);
    expect(reasons("a")).toEqual(["locked"]);
    combat.debugPlayer("a")!.skills.swords = xpForLevel(5);
    combat.special(c, { slot: 1, aim: { x: 1, y: 0 } }, T);
    run(WEAPONS.sword.specials[0].windupMs + 50);
    expect(events.some((e) => e.type === "hit" && e.msg.id === "dummy_1" && e.msg.status === "stun")).toBe(true);
    run(800);
    combat.special(c, { slot: 1, aim: { x: 1, y: 0 } }, T);
    expect(reasons("a")).toEqual(["locked", "cooldown"]);
    combat.special(c, { slot: 2, aim: { x: 1, y: 0 } }, T); // Whirlwind needs level 15
    expect(reasons("a")).toEqual(["locked", "cooldown", "locked"]);
    run(WEAPONS.sword.specials[0].cooldownMs!);
    const before = rejections.length;
    combat.special(c, { slot: 1, aim: { x: 1, y: 0 } }, T);
    expect(rejections.length).toBe(before);
  });

  it("practice raises the skill, a level-up is announced, and straw targets only teach up to level 10", async () => {
    const d = mob("dummy_1");
    const { c } = await armed("a", "sword", { x: d.x - 16, y: d.y });
    const f = combat.debugPlayer("a")!;
    for (let i = 0; i < 8; i++) {
      combat.attack(c, { aim: { x: 1, y: 0 } }, T);
      run(700);
      f.stamina = 100;
    }
    expect(f.skills.swords).toBeGreaterThan(0);
    expect(events.some((e) => e.type === "levelUp" && e.msg.skill === "swords")).toBe(true);
    f.skills.swords = xpForLevel(TRAINING_CAP);
    combat.attack(c, { aim: { x: 1, y: 0 } }, T);
    run(700);
    expect(f.skills.swords).toBe(xpForLevel(TRAINING_CAP));
  });

  it("the total skill cap stops all gains", async () => {
    const d = mob("dummy_1");
    const { c } = await armed("a", "sword", { x: d.x - 16, y: d.y });
    const f = combat.debugPlayer("a")!;
    // Spread a full cap over many skills (each below the training cap, so only the total cap applies).
    let total = 0;
    for (const s of SKILLS) {
      if (total >= SKILL_TOTAL_CAP) break;
      if (s === "swords") continue;
      f.skills[s] = xpForLevel(100);
      total += 99;
    }
    f.skills.swords = 0;
    total = skillTotal(f.skills);
    expect(total).toBeGreaterThanOrEqual(SKILL_TOTAL_CAP);
    combat.attack(c, { aim: { x: 1, y: 0 } }, T);
    run(700);
    expect(f.skills.swords).toBe(0);
  });

  it("arrows fly over time and hit what's in their path; walls stop them", async () => {
    const d = mob("dummy_1");
    const { c } = await armed("a", "bow", { x: d.x - 100, y: d.y - 6 });
    const start = d.hp;
    combat.attack(c, { aim: { x: 1, y: 0 } }, T);
    run(WEAPONS.bow.combo[0]!.windupMs + 50);
    const shot = events.find((e) => e.type === "shot");
    expect(shot?.msg).toMatchObject({ look: "arrow" });
    expect(d.hp).toBe(start); // still flying
    run(400);
    expect(d.hp).toBeLessThan(start);
    expect(events.some((e) => e.type === "shotEnd" && e.msg.id === shot!.msg.id)).toBe(true);
    // Into a wall: the arrow ends there and hurts nobody.
    events = [];
    const p = state.players.get("a")!;
    const wallTile = findWallWithOpenLeft();
    Object.assign(p, { x: wallTile.x - 40, y: wallTile.y });
    combat.debugPlayer("a")!.stamina = 100;
    run(600);
    combat.attack(c, { aim: { x: 1, y: 0 } }, T);
    run(1000);
    const end = events.find((e) => e.type === "shotEnd")!;
    expect(end).toBeTruthy();
    expect(Number(end.msg.x)).toBeLessThan(wallTile.x + 16);
  });

  it("a power shot pierces through several targets; a volley fires five arrows", async () => {
    const d1 = mob("dummy_1");
    const d2 = mob("dummy_2");
    const { c } = await armed("a", "bow", { x: d1.x - 60, y: d1.y - 6 });
    combat.debugPlayer("a")!.skills.bows = xpForLevel(15);
    const h1 = d1.hp;
    const h2 = d2.hp;
    combat.special(c, { slot: 1, aim: { x: 1, y: 0 } }, T);
    run(1500);
    expect(d1.hp).toBeLessThan(h1);
    expect(d2.hp).toBeLessThan(h2);
    events = [];
    combat.debugPlayer("a")!.stamina = 100;
    combat.special(c, { slot: 2, aim: { x: 1, y: 0 } }, T);
    run(WEAPONS.bow.specials[1].windupMs + 50);
    expect(events.filter((e) => e.type === "shot")).toHaveLength(5);
  });

  it("firebolts burn, and rain weakens fire", async () => {
    const d = mob("dummy_1");
    const { c } = await armed("a", "staff", { x: d.x - 60, y: d.y - 6 });
    combat.attack(c, { aim: { x: 1, y: 0 } }, T);
    run(1000);
    const dry = events.find((e) => e.type === "hit" && e.msg.id === "dummy_1")!;
    expect(dry.msg).toMatchObject({ type: "fire", status: "burn" });
    events = [];
    fire = 0.5; // a storm
    combat.debugPlayer("a")!.stamina = 100;
    combat.attack(c, { aim: { x: 1, y: 0 } }, T);
    run(1000);
    const wet = events.find((e) => e.type === "hit" && e.msg.id === "dummy_1")!;
    expect(Number(wet.msg.amount)).toBeLessThan(Number(dry.msg.amount));
  });

  it("frost nova chills everything around you; a fireball bursts", async () => {
    const d = mob("dummy_2");
    const { c } = await armed("a", "staff", { x: d.x, y: d.y + 20 });
    combat.debugPlayer("a")!.skills.fire = xpForLevel(15);
    combat.special(c, { slot: 1, aim: { x: 0, y: -1 } }, T);
    run(WEAPONS.staff.specials[0].windupMs + 50);
    const hits = events.filter((e) => e.type === "hit" && e.msg.status === "chill").map((e) => e.msg.id);
    expect(hits).toContain("dummy_2");
    // The nova is frost magic: it trains Frost, not Fire.
    expect(combat.debugPlayer("a")!.skills.frost).toBeGreaterThan(0);
    events = [];
    run(1000);
    combat.debugPlayer("a")!.stamina = 100;
    // From above into the middle dummy, with another dummy just beside it: the blast reaches both.
    mob("dummy_3").x = d.x + 14;
    Object.assign(state.players.get("a")!, { x: d.x, y: d.y - 60 });
    combat.special(c, { slot: 2, aim: { x: 0, y: 1 } }, T);
    run(1500);
    const end = events.find((e) => e.type === "shotEnd");
    expect(Number(end?.msg.burst)).toBeGreaterThan(0);
    expect(events.filter((e) => e.type === "hit" && e.msg.type === "fire").length).toBeGreaterThanOrEqual(2); // burst hits neighbours
  });

  it("a shield blocks far more than bare hands", async () => {
    const sc = mob("sparring_1");
    const blocked: Record<string, number> = {};
    for (const weapon of ["unarmed", "sword"] as const) {
      const sid = `g${weapon}`;
      const { c, p } = await armed(sid, weapon, { x: sc.x - 20, y: sc.y });
      Object.assign(p, { faceX: 100, faceY: 0 });
      // Wait for the scarecrow's wind-up, then guard (late, so it's a block, not a parry).
      for (let i = 0; i < 100 && !(sc.telegraph && sc.teleAt - T < 150); i++) run(50);
      combat.guard(c, { on: true }, T - 400);
      const before = p.hp;
      run(sc.teleAt - T + 50);
      blocked[weapon] = before - p.hp;
      combat.guard(c, { on: false }, T);
      state.players.delete(sid);
      combat.removePlayer(sid);
      run(3000);
    }
    expect(blocked.sword).toBeLessThan(blocked.unarmed!);
  });

  it("abuse: weapon swaps and specials are refused while knocked down", async () => {
    const { c } = await armed("a", "bow");
    const f = combat.debugPlayer("a")!;
    f.hp = 0;
    f.statuses.push({ name: "bleed", until: T + 4000, stacks: 1 });
    run(100);
    combat.equip(c, { weapon: "sword" }, T);
    combat.special(c, { slot: 1, aim: { x: 1, y: 0 } }, T);
    expect(reasons("a")).toEqual(["downed", "downed"]);
    expect(state.players.get("a")!.weapon).toBe("bow");
  });
});

/** A wall tile in the region with a few open tiles to its left (arrows fired right hit it). */
function findWallWithOpenLeft() {
  const g = region.grid;
  for (let ty = 70; ty < 120; ty++) {
    for (let tx = 10; tx < 120; tx++) {
      const blocked = (x: number, y: number) => g.blocked[y * g.width + x] === 1;
      if (blocked(tx, ty) && [1, 2, 3, 4].every((d) => !blocked(tx - d, ty))) return { x: tx * 16, y: ty * 16 + 8 };
    }
  }
  throw new Error("no wall");
}
