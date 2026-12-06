import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CROPS, CROP_IDS, ITEMS, JOBS, JOB_DAILY_CAP, JOB_RESULT_MS, QUALITY_MULT, RECIPES, RECIPE_BY_ID, SHIFTS_PER_RANK, STATIONS,
  itemLabel, maxDurability, parseClientMessage, parseTiledMap, rankPay, repairCost, rollQuality, xpForLevel,
  type GameMap,
} from "@talesreach/shared";
import type { Client } from "@colyseus/core";
import { openStore, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import { Combat } from "../server/src/rooms/combat.js";
import { Inventory } from "../server/src/rooms/inventory.js";
import { Survival } from "../server/src/rooms/survival.js";
import { Crafting } from "../server/src/rooms/crafting.js";
import { Jobs } from "../server/src/rooms/jobs.js";
import { YIELDS } from "../server/src/world/farming.js";
import { VENDOR_DEFS } from "../server/src/world/vendors.js";
import { makeTask } from "../server/src/world/jobs.js";
import { PlayerState, WorldState } from "../server/src/rooms/WorldState.js";

// Task 3.2: crafting chains across professions, quality tiers, potions and NPC jobs.
const read = (name: string) => parseTiledMap(JSON.parse(readFileSync(new URL(`../assets/maps/${name}.tmj`, import.meta.url), "utf8")));
const maps: Record<string, GameMap> = { inn: read("inn"), crossroads: read("crossroads") };
const point = (type: string) => maps.crossroads!.points.find((p) => p.type === type)!;
const flush = () => new Promise((r) => setTimeout(r, 15));

describe("chains, stations and quality (shared rules)", () => {
  it("every recipe uses real things at a real station, and each chain is complete", () => {
    for (const r of RECIPES) {
      expect(STATIONS).toContain(r.station);
      expect(ITEMS[r.output.def], r.id).toBeTruthy();
      for (const def of Object.keys(r.inputs)) expect(ITEMS[def], `${r.id}:${def}`).toBeTruthy();
    }
    const makes = (def: string) => RECIPES.filter((r) => r.output.def === def).map((r) => Object.keys(r.inputs));
    expect(makes("flour")).toEqual([["wheat"]]);
    expect(makes("bread")).toEqual([["flour"]]);
    expect(makes("ale")[0]).toEqual(["barley", "hops"]);
    expect(makes("linen")).toEqual([["flax"]]);
    expect(makes("padded_tunic")[0]).toEqual(["linen", "leather"]);
    expect(makes("oak_bow")[0]).toEqual(["planks", "leather"]);
    expect(makes("healing_draught")[0]).toEqual(["herbs", "berries"]);
    // Every station is on the map; new crops can be bought as seeds and harvested.
    for (const s of ["workbench", "loom", "alchemy", "brewery"]) expect(point(s), s).toBeTruthy();
    for (const c of CROP_IDS) {
      expect(VENDOR_DEFS.trader.stock[CROPS[c].seed], c).toBeGreaterThan(0);
      expect(YIELDS[c].max).toBeGreaterThanOrEqual(YIELDS[c].min);
    }
  });

  it("quality: rough at the level needed, finer with mastery; better pieces last longer and cost more to mend", () => {
    expect(rollQuality(0, 0.05)).toBe(2);
    expect(rollQuality(0, 0.2)).toBe(0);
    expect(rollQuality(0, 0.9)).toBe(1);
    expect(rollQuality(30, 0.05)).toBe(3);
    expect(rollQuality(30, 0.3)).toBe(2);
    expect(rollQuality(30, 0.9)).toBe(1);
    // Masterwork never happens until well past the level needed.
    for (let m = 0; m <= 15; m++) expect(rollQuality(m, 0)).not.toBe(3);
    const helm = ITEMS.iron_helm!;
    expect(maxDurability(helm, 3)).toBeGreaterThan(maxDurability(helm, 1));
    expect(maxDurability(helm, 0)).toBeLessThan(maxDurability(helm, 1));
    expect(repairCost(helm, 0, 3)).toBeGreaterThanOrEqual(repairCost(helm, 0, 1));
    expect(itemLabel({ def: "iron_helm", quality: 3 })).toBe("Masterwork iron helm");
    expect(itemLabel({ def: "iron_helm" })).toBe("Iron helm");
    expect(QUALITY_MULT[3]).toBeGreaterThan(QUALITY_MULT[1]);
  });

  it("abuse: job and craft messages can't name results, pay or made-up jobs", () => {
    const bad: [string, unknown][] = [
      ["jobStart", { job: "king" }],
      ["jobStart", { job: "inn_server", pay: 100 }],
      ["jobAnswer", { n: 1, choice: 4 }],
      ["jobAnswer", { n: 0, choice: 1 }],
      ["jobAnswer", { n: 1, choice: 1, right: true }],
      ["craft", { recipe: "brew_ale", quality: 3 }],
      ["craft", { recipe: "forge_crown" }],
    ];
    for (const [type, payload] of bad) expect(parseClientMessage(type, payload).ok, JSON.stringify([type, payload])).toBe(false);
  });

  it("every job task has four different choices and one right answer", () => {
    let r = 0.123;
    const rand = () => (r = (r * 9301 + 49297) % 233280 / 233280);
    for (const job of Object.keys(JOBS) as (keyof typeof JOBS)[]) {
      for (let n = 1; n <= 30; n++) {
        const t = makeTask(job, n, rand);
        expect(t.choices).toHaveLength(4);
        expect(new Set(t.choices).size).toBe(4);
        expect(t.answer).toBeGreaterThanOrEqual(0);
        expect(t.answer).toBeLessThan(4);
        if (job === "scribe") expect(t.prompt.endsWith(t.choices[t.answer]!)).toBe(true);
      }
    }
  });
});

async function setup(random: () => number = () => 0.5) {
  const store = (await openStore("")).store;
  setAccountStore(store);
  const state = new WorldState();
  const { account } = await store.createGuest("1990-01-01");
  const sent: { type: string; msg: Record<string, unknown> }[] = [];
  const rejected: string[] = [];
  const client = { sessionId: "a", send: (type: string, msg: unknown) => sent.push({ type, msg: msg as Record<string, unknown> }) } as unknown as Client;
  const combat = new Combat({
    state, maps, account: () => account, client: () => client, reject: (_c, r) => rejected.push(r), weatherFire: () => 1,
    notifyNear: () => undefined, wake: async () => undefined, sendWallet: async () => undefined, noMonsters: true,
  });
  const p = new PlayerState();
  Object.assign(p, { name: "Ada", map: "crossroads", x: 100, y: 100 });
  state.players.set("a", p);
  combat.addPlayer("a", p);
  const inventory = new Inventory({
    account: () => account, client: () => client, player: () => p, combat: () => combat, maps,
    reject: (_c, r) => rejected.push(r), sendWallet: async () => undefined,
  });
  const survival = new Survival({
    state, maps, account: () => account, client: () => client, reject: (_c, r) => rejected.push(r), combat: () => combat,
    weather: () => "clear", refreshInventory: (sid) => inventory.refresh(sid), notifyNear: () => undefined,
  });
  await survival.join("a");
  const crafting = new Crafting({
    state, maps, account: () => account, client: () => client, reject: (_c, r) => rejected.push(r), combat: () => combat,
    fireNear: () => false, refreshInventory: (sid) => inventory.refresh(sid), notifyNear: () => undefined, random, nameOf: () => "Ada",
  });
  const at = (type: string) => {
    const pt = point(type);
    Object.assign(p, { x: pt.x + 16, y: pt.y + 4 });
  };
  const count = async (def: string) => (await store.inventory(account.id)).filter((i) => i.def === def).reduce((n, i) => n + i.qty, 0);
  const make = async (recipe: string) => {
    combat.debugPlayer("a")!.busyUntil = 0;
    await crafting.craft(client, { recipe });
    crafting.update(Date.now() + RECIPE_BY_ID[recipe]!.ms + 5);
    await flush();
  };
  return { store, state, account, combat, inventory, survival, crafting, client, p, sent, rejected, at, count, make };
}

describe("professions at the craft yard", () => {
  it("flax → linen at the loom → a padded tunic; only at the loom; a master's piece is signed", async () => {
    const t = await setup(() => 0.01); // never botches far past the level; rolls the best quality
    await t.store.grantItems(t.account.id, [{ def: "flax", qty: 9 }, { def: "leather", qty: 1 }], "test");
    await t.make("spin_linen");
    expect(t.rejected).toContain("no loom");
    t.at("loom");
    t.combat.debugPlayer("a")!.skills.tailoring = xpForLevel(40);
    for (let i = 0; i < 3; i++) await t.make("spin_linen");
    expect(await t.count("linen")).toBe(3);
    expect(t.p.action === "tailoring" || t.p.action === "").toBe(true);
    await t.make("sew_tunic");
    const tunic = (await t.store.inventory(t.account.id)).find((i) => i.def === "padded_tunic")!;
    expect(tunic).toMatchObject({ quality: 3, maker: "Ada", dur: maxDurability(ITEMS.padded_tunic!, 3) });
    expect(t.sent.filter((m) => m.type === "crafted").at(-1)?.msg).toMatchObject({ ok: true, quality: 3, qualityName: "Masterwork" });
    expect((await t.store.itemLog(t.account.id)).some((l) => l.reason === "craft:sew_tunic")).toBe(true);
  });

  it("a new crafter makes rough gear; stackable goods have no quality", async () => {
    const t = await setup(() => 0.5);
    t.at("workbench");
    await t.store.grantItems(t.account.id, [{ def: "logs", qty: 8 }, { def: "wheat", qty: 2 }], "test");
    await t.make("saw_planks");
    await t.make("grind_flour");
    expect(await t.count("planks")).toBe(2);
    expect(await t.count("flour")).toBe(1);
    expect((await t.store.inventory(t.account.id)).find((i) => i.def === "planks")!.quality).toBeUndefined();
    await t.make("carve_bow");
    expect(t.rejected).toContain("skill too low");
  });

  it("a healing draught heals at once; with full health it's refused (nothing wasted)", async () => {
    const t = await setup();
    await t.store.grantItems(t.account.id, [{ def: "healing_draught", qty: 1 }], "test");
    const potion = (await t.store.inventory(t.account.id)).find((i) => i.def === "healing_draught")!;
    // Full thirst too, so only healing would help.
    t.survival.setNeeds("a", { hunger: 100, thirst: 100, warmth: 100 });
    await t.survival.useItem(t.client, { id: potion.id });
    expect(t.rejected).toContain("not hungry");
    const f = t.combat.debugPlayer("a")!;
    f.hp = 20;
    f.busyUntil = 0;
    await t.survival.useItem(t.client, { id: potion.id });
    t.survival.update(Date.now() + 5000);
    await flush();
    t.combat.update(Date.now() + 5000, 0.05);
    await flush();
    expect(f.hp).toBeGreaterThanOrEqual(60);
    expect(await t.count("healing_draught")).toBe(0);
  });
});

describe("NPC jobs", () => {
  async function jobSetup() {
    const store: AccountStore = (await openStore("")).store;
    setAccountStore(store);
    const { account } = await store.createGuest("1990-01-01");
    const sent: { type: string; msg: Record<string, unknown> }[] = [];
    const rejected: string[] = [];
    const client = { sessionId: "a", send: (type: string, msg: unknown) => sent.push({ type, msg: msg as Record<string, unknown> }) } as unknown as Client;
    let now = Date.now();
    let near = true;
    const practised: number[] = [];
    const jobs = new Jobs({
      account: () => account, client: () => client, reject: (_c, r) => rejected.push(r), nearNpc: () => near,
      practise: (_s, _k, n) => practised.push(n), sendWallet: async () => undefined, busy: () => false, notifyNear: () => undefined,
      random: () => 0.42, now: () => now,
    });
    const task = () => sent.filter((m) => m.type === "jobTask").at(-1)!.msg as { n: number; choices: string[] };
    const answerOf = () => (jobs as unknown as { shifts: Map<string, { task: { answer: number } }> }).shifts.get("a")!.task.answer;
    const tick = (ms: number) => (now += ms);
    const walk = (on: boolean) => (near = on);
    return { store, account, jobs, client, sent, rejected, practised, task, answerOf, tick, walk };
  }

  it("a shift: right answers earn wages and practice; too-quick, late or wrong ones don't; pay is logged", async () => {
    const t = await jobSetup();
    await t.jobs.start(t.client, { job: "inn_server" });
    expect(t.sent.find((m) => m.type === "jobStarted")?.msg).toMatchObject({ rankName: "Apprentice", of: JOBS.inn_server.tasks });
    // 1: answered instantly (a bot) → wrong.
    t.jobs.answer(t.client, { n: 1, choice: t.answerOf() });
    // 2: answered for the wrong task number → refused.
    t.jobs.answer(t.client, { n: 7, choice: 0 });
    expect(t.rejected).toContain("wrong task");
    // 2..7: right, at a human pace.
    for (let n = 2; n <= 7; n++) {
      t.tick(900);
      t.jobs.answer(t.client, { n, choice: t.answerOf() });
    }
    // 8: never answered → times out.
    t.tick(JOBS.inn_server.taskMs + JOB_RESULT_MS + 1000);
    t.jobs.update();
    await flush();
    const done = t.sent.find((m) => m.type === "jobDone")!.msg;
    expect(done).toMatchObject({ good: 6, of: 8, pay: 6 * JOBS.inn_server.pay, promoted: false });
    expect(t.practised).toHaveLength(6);
    expect((await t.store.economyLog(t.account.id)).at(-1)?.reason).toBe("wage:inn_server");
    expect(t.sent.filter((m) => m.type === "jobResult").map((m) => m.msg.right)).toEqual([false, true, true, true, true, true, true, false]);
  });

  it("abuse: from afar, twice at once, or answering with no shift is refused; walking off ends it", async () => {
    const t = await jobSetup();
    t.walk(false);
    await t.jobs.start(t.client, { job: "scribe" });
    expect(t.rejected).toContain("too far");
    t.jobs.answer(t.client, { n: 1, choice: 0 });
    expect(t.rejected).toContain("not working");
    t.walk(true);
    await t.jobs.start(t.client, { job: "scribe" });
    await t.jobs.start(t.client, { job: "scribe" });
    expect(t.rejected).toContain("already working");
    t.walk(false);
    t.jobs.update();
    await flush();
    expect(t.sent.find((m) => m.type === "jobDone")?.msg).toMatchObject({ early: true, pay: 0 });
  });

  it("promotions every few paid shifts raise the pay; wages stop at the daily cap", async () => {
    const t = await jobSetup();
    const shift = async () => {
      await t.jobs.start(t.client, { job: "stablehand" });
      for (let n = 1; n <= JOBS.stablehand.tasks; n++) {
        t.tick(1000);
        t.jobs.answer(t.client, { n, choice: t.answerOf() });
      }
      await flush();
      return t.sent.filter((m) => m.type === "jobDone").at(-1)!.msg as { pay: number; promoted: boolean; rankName: string; capped: boolean };
    };
    // Wages stop at the daily cap: a few full shifts in one day, then no more work today.
    let today = 0;
    for (let i = 0; i < 4; i++) today += (await shift()).pay;
    expect(today).toBe(JOB_DAILY_CAP);
    await t.jobs.start(t.client, { job: "stablehand" });
    expect(t.rejected).toContain("worked enough today");
    // Over the next days: a promotion after every few paid shifts.
    let promoted = false;
    for (let i = 4; i < SHIFTS_PER_RANK; i++) {
      t.tick(86_400_000);
      promoted ||= (await shift()).promoted;
    }
    expect(promoted).toBe(true);
    t.tick(86_400_000);
    const next = await shift();
    expect(next.rankName).toBe("Hand");
    expect(next.pay).toBe(Math.round(JOBS.stablehand.tasks * JOBS.stablehand.pay * rankPay(1)));
  });
});
