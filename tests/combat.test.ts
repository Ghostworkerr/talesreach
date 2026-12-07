import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import {
  DEATH_COIN_SHARE,
  DODGE,
  JUMP,
  DOWNED_MS,
  GUARD,
  MAX_STAMINA,
  REVIVE_MS,
  REVIVED_HP,
  STATUS_DEFS,
  UNARMED_COMBO,
  WAKE_HP,
  addStatus,
  canHurtPlayer,
  computeDamage,
  dangerAt,
  deathCoinLoss,
  inArc,
  isBlockedTile,
  parseClientMessage,
  parseTiledMap,
  type GameMap,
} from "@talesreach/shared";
import { ATTACK_MOVE_FACTOR } from "@talesreach/shared";
import type { Client } from "@colyseus/core";
import { Combat } from "../server/src/rooms/combat.js";
import { PlayerState, WorldState } from "../server/src/rooms/WorldState.js";
import { openStore, type Account, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";

const read = (name: string) => parseTiledMap(JSON.parse(readFileSync(new URL(`../assets/maps/${name}.tmj`, import.meta.url), "utf8")));
const maps: Record<string, GameMap> = { inn: read("inn"), crossroads: read("crossroads") };
const region = maps.crossroads!;
const point = (name: string) => region.points.find((p) => p.name === name)!;

/** An open spot in a zone of the given danger (for PvP tests). */
function openSpot(danger: "safe" | "lawless") {
  for (let ty = 2; ty < 126; ty++) {
    for (let tx = 2; tx < 126; tx++) {
      const x = tx * 16 + 8;
      const y = ty * 16 + 8;
      const clear = [0, 1, 2, 3].every((dx) => !isBlockedTile(region.grid, tx + dx, ty) && !isBlockedTile(region.grid, tx + dx, ty + 1));
      if (clear && dangerAt(region, x, y) === danger && dangerAt(region, x + 48, y) === danger) return { x, y };
    }
  }
  throw new Error("no spot");
}

// ---------------------------------------------------------------------------
describe("combat rules (shared)", () => {
  it("damage: resistances, weakness, weather and guarding", () => {
    expect(computeDamage(10, { type: "blunt" })).toBe(10);
    expect(computeDamage(10, { type: "fire", resist: { fire: 1.5 } })).toBe(15);
    expect(computeDamage(10, { type: "blunt", weakened: true })).toBe(8);
    expect(computeDamage(10, { type: "fire", weatherFire: 0.5 })).toBe(5); // a storm weakens fire
    expect(computeDamage(10, { type: "slash", weatherFire: 0.5 })).toBe(10); // ...but not blades
    expect(computeDamage(10, { type: "blunt", guarded: true })).toBe(2);
    expect(computeDamage(1, { type: "blunt", resist: { blunt: 0.1 } })).toBe(1); // at least 1
  });

  it("swings reach a cone in front of you, not behind", () => {
    const me = { x: 100, y: 100 };
    expect(inArc(me, { x: 1, y: 0 }, { x: 118, y: 100 }, 22, 100)).toBe(true);
    expect(inArc(me, { x: 1, y: 0 }, { x: 82, y: 100 }, 22, 100)).toBe(false); // behind
    expect(inArc(me, { x: 1, y: 0 }, { x: 130, y: 100 }, 22, 100)).toBe(false); // too far
    expect(inArc(me, { x: 1, y: 0 }, { x: 100, y: 80 }, 22, 360)).toBe(true); // a full circle sweep
  });

  it("status effects are short and stacks are capped", () => {
    const list: { name: "bleed" | "burn" | "chill" | "stun" | "poison" | "weakened"; until: number; stacks: number }[] = [];
    for (let i = 0; i < 10; i++) addStatus(list, "bleed", 1000 + i);
    expect(list).toEqual([{ name: "bleed", until: 1009 + STATUS_DEFS.bleed.durationMs, stacks: STATUS_DEFS.bleed.maxStacks }]);
    addStatus(list, "stun", 0);
    addStatus(list, "stun", 0);
    expect(list.find((s) => s.name === "stun")!.stacks).toBe(1);
    for (const def of Object.values(STATUS_DEFS)) expect(def.durationMs).toBeLessThanOrEqual(6000);
  });

  it("places: the town and the inn are safe, the forest is dangerous, the marsh is lawless", () => {
    const well = point("well_square");
    expect(dangerAt(region, well.x, well.y)).toBe("safe");
    const grove = point("grove_heart");
    expect(dangerAt(region, grove.x, grove.y)).toBe("dangerous");
    expect(dangerAt(region, 20 * 16, 110 * 16)).toBe("lawless");
    const hall = maps.inn!.points.find((p) => p.name === "inn_entry")!;
    expect(dangerAt(maps.inn!, hall.x, hall.y)).toBe("safe");
  });

  it("player versus player only in lawless land; what you lose depends on where you fall", () => {
    expect(canHurtPlayer("lawless", "lawless")).toBe(true);
    expect(canHurtPlayer("lawless", "safe")).toBe(false);
    expect(canHurtPlayer("dangerous", "dangerous")).toBe(false);
    expect(deathCoinLoss("safe", 100)).toBe(0);
    expect(deathCoinLoss("dangerous", 100)).toBe(10);
    expect(deathCoinLoss("lawless", 100)).toBe(15);
    expect(deathCoinLoss("dangerous", -5)).toBe(0);
  });

  it("abuse: combat messages accept only directions and switches — never targets, damage or positions", () => {
    const bad: [string, unknown][] = [
      ["attack", {}],
      ["attack", { aim: { x: 5, y: 0 } }],
      ["attack", { aim: { x: 1, y: 0 }, damage: 999 }],
      ["attack", { aim: { x: "1", y: 0 } }],
      ["attack", { aim: { x: 1, y: 0, z: 1 } }],
      ["attack", { target: "dummy_1" }],
      ["dodge", { dir: { x: Number.NaN, y: 0 } }],
      ["dodge", { dir: { x: 0, y: 0 }, distance: 400 }],
      ["dodge", { x: 900, y: 900 }],
      ["jump", { height: 999 }],
      ["jump", { x: 10, y: 10 }],
      ["jump", null],
      ["guard", { on: "yes" }],
      ["guard", { on: true, perfect: true }],
      ["revive", { pid: "../../etc" }],
      ["revive", { pid: "abc", instant: true }],
      ["respawn", { x: 10, y: 10 }],
      ["respawn", { map: "crossroads" }],
    ];
    for (const [type, payload] of bad) expect(parseClientMessage(type, payload), `${type} ${JSON.stringify(payload)}`).toMatchObject({ ok: false });
    expect(parseClientMessage("attack", { aim: { x: 0.6, y: -0.8 } }).ok).toBe(true);
    expect(parseClientMessage("dodge", { dir: { x: -1, y: 0 } }).ok).toBe(true);
    expect(parseClientMessage("guard", { on: false }).ok).toBe(true);
    expect(parseClientMessage("jump", {}).ok).toBe(true);
    expect(parseClientMessage("revive", { pid: "0123456789ab" }).ok).toBe(true);
    expect(parseClientMessage("respawn", {}).ok).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// The server combat system on its own, with exact timestamps (no real time passes).
interface FakeClient {
  sessionId: string;
  sent: { type: string; msg: unknown }[];
  send(type: string, msg: unknown): void;
}
let store: AccountStore;
let state: WorldState;
let combat: Combat;
let clients: Map<string, FakeClient>;
let accounts: Map<string, Account>;
let rejections: { sid: string; reason: string }[];
let events: { type: string; msg: Record<string, unknown> }[];
let woken: string[];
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
  woken = [];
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
      wake: async (sid) => {
        woken.push(sid);
      },
      sendWallet: async () => undefined,
    },
    () => 0.5,
  );
});

async function addPlayer(sid: string, at: { x: number; y: number }, map = "crossroads", face = { x: 1, y: 0 }) {
  const { account } = await store.createGuest("1990-01-01");
  accounts.set(sid, account);
  const c: FakeClient = { sessionId: sid, sent: [], send(type, msg) { this.sent.push({ type, msg }); } };
  clients.set(sid, c);
  const p = new PlayerState();
  Object.assign(p, { map, x: at.x, y: at.y, faceX: face.x * 100, faceY: face.y * 100, pid: `${sid.padEnd(12, "0")}`.slice(0, 12) });
  state.players.set(sid, p);
  combat.addPlayer(sid, p);
  return { c: c as unknown as Client, p, account };
}

/** Advance the fake clock in server ticks. */
function run(ms: number) {
  for (let t = 0; t < ms; t += 50) {
    T += 50;
    combat.update(T, 0.05);
  }
}
const mob = (id: string) => state.mobs.get(id)!;
const reasons = (sid: string) => rejections.filter((r) => r.sid === sid).map((r) => r.reason);

describe("the server's combat", () => {
  it("the training yard has dummies and a sparring scarecrow", () => {
    expect([...state.mobs.keys()].sort()).toEqual(["dummy_1", "dummy_2", "dummy_3", "sparring_1"]);
    expect(mob("sparring_1").kind).toBe("scarecrow");
  });

  it("attacks cost stamina and chain into a combo; the finisher stuns; spamming does nothing", async () => {
    const d = mob("dummy_1");
    const { c, p } = await addPlayer("a", { x: d.x - 16, y: d.y });
    const full = d.hp;
    const seenSteps: string[] = [];
    for (let i = 0; i < 3; i++) {
      combat.attack(c, { aim: { x: 1, y: 0 } }, T);
      seenSteps.push(p.action);
      combat.attack(c, { aim: { x: 1, y: 0 } }, T); // spam during the swing
      run(UNARMED_COMBO[i]!.windupMs + UNARMED_COMBO[i]!.recoverMs + 50);
    }
    expect(seenSteps).toEqual(["attack1", "attack2", "attack3"]);
    expect(reasons("a").filter((r) => r === "busy")).toHaveLength(3);
    const expected = UNARMED_COMBO.reduce((sum, s) => sum + Math.round(s.damage * 0.9), 0);
    expect(full - d.hp).toBe(expected);
    expect(events.find((e) => e.type === "hit" && e.msg.status === "stun")).toBeTruthy();
    // After the window the combo starts over.
    run(1000);
    combat.attack(c, { aim: { x: 1, y: 0 } }, T);
    expect(p.action).toBe("attack1");
  });

  it("jumping: a hop that lands by itself; spam, jumping while down or seated is refused", async () => {
    const { c, p } = await addPlayer("a", { x: 100, y: 100 });
    const x0 = p.x;
    combat.jump(c, T);
    expect(p.action).toBe("jump");
    combat.jump(c, T + 100); // spam mid-air
    expect(reasons("a")).toEqual(["busy"]);
    run(JUMP.durationMs + 50);
    expect(p.action).toBe("");
    expect(p.x).toBe(x0); // a jump never moves you
    combat.jump(c, T); // landed, but still on cooldown
    expect(reasons("a")).toEqual(["busy", "busy"]);
    run(JUMP.cooldownMs + 50);
    combat.jump(c, T);
    expect(p.action).toBe("jump");
    run(JUMP.durationMs + 50);
    p.action = "sitting";
    run(JUMP.cooldownMs + 50);
    combat.jump(c, T);
    expect(reasons("a")).toContain("seated");
    expect(p.action).toBe("sitting");
    p.action = "";
    combat.debugPlayer("a")!.downedUntil = T + 10_000;
    combat.jump(c, T);
    expect(reasons("a")).toContain("downed");
  });

  it("you can't swing when out of stamina", async () => {
    const { c } = await addPlayer("a", { x: 100, y: 100 });
    combat.debugPlayer("a")!.stamina = 5;
    combat.attack(c, { aim: { x: 1, y: 0 } }, T);
    expect(reasons("a")).toEqual(["tired"]);
  });

  it("a swing behind you misses", async () => {
    const d = mob("dummy_1");
    const { c } = await addPlayer("a", { x: d.x - 16, y: d.y });
    const before = d.hp;
    combat.attack(c, { aim: { x: -1, y: 0 } }, T);
    run(400);
    expect(d.hp).toBe(before);
  });

  it("the scarecrow telegraphs before it hits: the red marker comes first, damage only when it lands", async () => {
    const s = mob("sparring_1");
    const { p } = await addPlayer("a", { x: s.x + 20, y: s.y }, "crossroads", { x: -1, y: 0 });
    run(100);
    expect(s.telegraph).not.toBe("");
    expect(s.teleAt).toBeGreaterThan(T + 300);
    const hp = p.hp;
    run(s.teleAt - T - 100);
    expect(p.hp).toBe(hp); // still winding up
    run(300);
    expect(p.hp).toBeLessThan(hp);
    expect(s.telegraph).toBe("");
  });

  it("dodging through the telegraphed hit takes no damage; the roll moves you and costs stamina", async () => {
    const s = mob("sparring_1");
    const { c, p } = await addPlayer("a", { x: s.x + 20, y: s.y });
    run(100);
    const hp = p.hp;
    run(s.teleAt - T - 60); // roll at the last moment: still inside the swing, but untouchable
    const y0 = p.y;
    combat.dodge(c, { dir: { x: 0, y: -1 } }, T);
    run(400);
    expect(p.hp).toBe(hp);
    expect(events.some((e) => e.type === "dodged")).toBe(true);
    expect(y0 - p.y).toBeGreaterThan(DODGE.distance * 0.8);
    expect(combat.debugPlayer("a")!.stamina).toBeLessThan(MAX_STAMINA);
  });

  it("guarding softens a hit (costs stamina); guarding just in time is a parry that stuns the scarecrow", async () => {
    const s = mob("sparring_1");
    const { c, p } = await addPlayer("a", { x: s.x + 20, y: s.y }, "crossroads", { x: -1, y: 0 });
    run(100);
    combat.guard(c, { on: true }, T); // far too early: a normal guard
    const hp = p.hp;
    run(s.teleAt - T + 50);
    expect(hp - p.hp).toBe(Math.round(12 * GUARD.damageTaken));
    expect(combat.debugPlayer("a")!.stamina).toBeLessThan(MAX_STAMINA);
    combat.guard(c, { on: false }, T);

    // Next swing: raise the guard right before it lands.
    for (let i = 0; i < 100 && s.telegraph === ""; i++) run(50);
    expect(s.telegraph).not.toBe("");
    run(s.teleAt - T - 100);
    combat.guard(c, { on: true }, T);
    const hp2 = p.hp;
    run(200);
    expect(p.hp).toBe(hp2);
    expect(events.some((e) => e.type === "parry")).toBe(true);
    expect(s.statuses).toContain("stun");
    expect(s.telegraph).toBe("");
  });

  it("a guard facing the wrong way doesn't help", async () => {
    const s = mob("sparring_1");
    const { c, p } = await addPlayer("a", { x: s.x + 20, y: s.y }, "crossroads", { x: 1, y: 0 }); // back turned
    run(100);
    combat.guard(c, { on: true }, T);
    const hp = p.hp;
    run(s.teleAt - T + 50);
    expect(hp - p.hp).toBe(12);
  });

  it("player versus player: harmless in town, real in lawless land", async () => {
    const town = openSpot("safe");
    const a = await addPlayer("a", town);
    const b = await addPlayer("b", { x: town.x + 14, y: town.y });
    combat.attack(a.c, { aim: { x: 1, y: 0 } }, T);
    run(400);
    expect(b.p.hp).toBe(100);

    const marsh = openSpot("lawless");
    Object.assign(a.p, marsh);
    Object.assign(b.p, { x: marsh.x + 14, y: marsh.y });
    run(800);
    combat.attack(a.c, { aim: { x: 1, y: 0 } }, T);
    run(400);
    expect(b.p.hp).toBeLessThan(100);
  });

  it("owner request: you can walk while swinging, at half speed; chores still root you", async () => {
    const town = openSpot("safe");
    const a = await addPlayer("sw", town);
    expect(combat.moveFactor("sw", T)).toBe(1);
    combat.attack(a.c, { aim: { x: 1, y: 0 } }, T);
    expect(combat.canMove("sw", T + 10)).toBe(true);
    expect(combat.moveFactor("sw", T + 10)).toBe(ATTACK_MOVE_FACTOR);
    run(2000);
    expect(combat.moveFactor("sw", T)).toBe(1);
    expect(combat.perform("sw", "eating", 1500, T)).toBe(true);
    expect(combat.canMove("sw", T + 10)).toBe(false);
  });

  it("falling: downed for 30 s, can't act, a friend revives you by staying close for 3 s", async () => {
    const town = openSpot("safe");
    const a = await addPlayer("a", town);
    const friend = await addPlayer("f", { x: town.x + 12, y: town.y });
    combat.debugPlayer("a")!.hp = 1;
    combat.debugPlayer("a")!.statuses.push({ name: "burn", until: T + 3000, stacks: 1 });
    run(1000);
    expect(a.p.action).toBe("downed");
    expect(a.p.downedUntil).toBeGreaterThan(T + DOWNED_MS - 2000);
    expect(combat.canMove("a", T)).toBe(false);
    combat.attack(a.c, { aim: { x: 1, y: 0 } }, T);
    combat.dodge(a.c, { dir: { x: 1, y: 0 } }, T);
    expect(reasons("a")).toEqual(["downed", "downed"]);

    combat.revive(friend.c, { pid: a.p.pid }, T);
    expect(friend.p.action).toBe("reviving");
    run(REVIVE_MS - 200);
    expect(a.p.action).toBe("downed");
    run(400);
    expect(a.p.action).toBe("");
    expect(a.p.hp).toBe(REVIVED_HP);
    expect(events.some((e) => e.type === "revived")).toBe(true);
  });

  it("moving away cancels a revive; reviving yourself, someone standing, far away or on another map is refused", async () => {
    const town = openSpot("safe");
    const a = await addPlayer("a", town);
    const f = await addPlayer("f", { x: town.x + 12, y: town.y });
    const far = await addPlayer("x", { x: town.x + 300, y: town.y });
    const inside = await addPlayer("i", { x: town.x + 10, y: town.y }, "inn");
    combat.revive(f.c, { pid: a.p.pid }, T);
    expect(reasons("f")).toEqual(["not downed"]);
    combat.debugPlayer("a")!.hp = 0;
    combat.debugPlayer("a")!.statuses.push({ name: "poison", until: T + 6000, stacks: 1 });
    run(100);
    combat.revive(a.c, { pid: a.p.pid }, T);
    combat.revive(far.c, { pid: a.p.pid }, T);
    combat.revive(inside.c, { pid: a.p.pid }, T);
    combat.revive(f.c, { pid: "ffffffffffff" }, T);
    expect(reasons("a")).toEqual(["downed"]);
    expect(reasons("x")).toEqual(["too far"]);
    expect(reasons("i")).toEqual(["too far"]);
    expect(reasons("f")).toContain("no one to revive");
    combat.revive(f.c, { pid: a.p.pid }, T);
    run(1000);
    f.p.x += 20; // walked off
    run(3000);
    expect(a.p.action).toBe("downed");
    expect(f.p.action).toBe("");
  });

  it("waking after a fall: safe places cost nothing; the wilds take a share of carried coins", async () => {
    const town = openSpot("safe");
    const a = await addPlayer("a", town);
    combat.debugPlayer("a")!.hp = 0;
    combat.debugPlayer("a")!.statuses.push({ name: "bleed", until: T + 4000, stacks: 1 });
    run(100);
    await combat.respawn(a.c);
    expect(woken).toEqual(["a"]);
    expect(a.p.hp).toBe(WAKE_HP);
    expect((await store.wallet(a.account.id)).coins).toBe(20);

    const grove = point("grove_heart");
    Object.assign(a.p, { x: grove.x, y: grove.y });
    combat.debugPlayer("a")!.hp = 0;
    combat.debugPlayer("a")!.statuses.push({ name: "bleed", until: T + 4000, stacks: 1 });
    run(100);
    run(DOWNED_MS + 100); // nobody came: wake by yourself
    await new Promise((r) => setTimeout(r, 20));
    expect(woken).toEqual(["a", "a"]);
    expect((await store.wallet(a.account.id)).coins).toBe(20 - Math.floor(20 * DEATH_COIN_SHARE.dangerous));
    expect((await store.economyLog(a.account.id)).at(-1)?.reason).toBe("death_loss");
  });

  it("in lawless land the player who downed you takes the share (both sides logged)", async () => {
    const marsh = openSpot("lawless");
    const a = await addPlayer("a", marsh);
    const b = await addPlayer("b", { x: marsh.x + 14, y: marsh.y });
    combat.debugPlayer("b")!.hp = 3;
    combat.attack(a.c, { aim: { x: 1, y: 0 } }, T);
    run(400);
    expect(b.p.action).toBe("downed");
    await combat.respawn(b.c);
    const lost = Math.floor(20 * DEATH_COIN_SHARE.lawless);
    expect((await store.wallet(b.account.id)).coins).toBe(20 - lost);
    expect((await store.wallet(a.account.id)).coins).toBe(20 + lost);
    expect((await store.economyLog(a.account.id)).at(-1)?.reason).toBe("pvp_loot");
    expect((await store.economyLog(b.account.id)).at(-1)?.reason).toBe("death_robbed");
    // Respawning again (not downed) is refused and changes nothing.
    await combat.respawn(b.c);
    expect(reasons("b")).toContain("not downed");
    expect((await store.wallet(b.account.id)).coins).toBe(20 - lost);
  });

  it("statuses: weakened hits softer; burning is weaker in the rain; stun stops you acting", async () => {
    const d = mob("dummy_2");
    const { c } = await addPlayer("a", { x: d.x - 16, y: d.y });
    combat.debugPlayer("a")!.statuses.push({ name: "weakened", until: T + 5000, stacks: 1 });
    const before = d.hp;
    combat.attack(c, { aim: { x: 1, y: 0 } }, T);
    run(400);
    expect(before - d.hp).toBe(Math.round(UNARMED_COMBO[0]!.damage * 0.9 * 0.75));

    const b = await addPlayer("b", openSpot("safe"));
    const fb = combat.debugPlayer("b")!;
    fb.statuses.push({ name: "burn", until: T + 1000, stacks: 1 });
    run(1000);
    const dry = 100 - fb.hp;
    fb.hp = 100;
    fire = 0.5;
    fb.statuses.push({ name: "burn", until: T + 1000, stacks: 1 });
    run(1000);
    expect(100 - fb.hp).toBeCloseTo(dry * 0.5, 0);

    fb.statuses.push({ name: "stun", until: T + 1000, stacks: 1 });
    combat.attack(b.c, { aim: { x: 1, y: 0 } }, T);
    expect(reasons("b")).toEqual(["stunned"]);
    expect(combat.canMove("b", T)).toBe(false);
  });
});
