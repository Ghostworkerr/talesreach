import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CAMP_MS,
  COOK_MS,
  FULL_NEEDS,
  HUNGER_EMPTY_MINUTES,
  ITEMS,
  needEffects,
  PARCHED_DRAIN,
  SAFE_NEED_FLOOR,
  STARVING_DRAIN,
  dangerAt,
  needStates,
  parseClientMessage,
  parseTiledMap,
  tickNeeds,
  warmthTarget,
  type Climate,
  type GameMap,
} from "@talesreach/shared";
import type { Client } from "@colyseus/core";
import { openStore, parseNeeds, type AccountStore } from "../server/src/db/store.js";
import { planKit } from "../server/src/db/inventory.js";
import { setAccountStore } from "../server/src/services.js";
import { Combat } from "../server/src/rooms/combat.js";
import { Inventory } from "../server/src/rooms/inventory.js";
import { Survival } from "../server/src/rooms/survival.js";
import { PlayerState, WorldState } from "../server/src/rooms/WorldState.js";

// Task 2.8: hunger, thirst, warmth; eating, drinking, cooking at fires, camping.
const read = (name: string) => parseTiledMap(JSON.parse(readFileSync(new URL(`../assets/maps/${name}.tmj`, import.meta.url), "utf8")));
const maps: Record<string, GameMap> = { inn: read("inn"), crossroads: read("crossroads") };
const pt = (type: string) => maps.crossroads!.points.find((p) => p.type === type)!;
const well = pt("well");
const fire = pt("campfire");
const wild = maps.crossroads!.points.find((p) => p.name === "farm_gate")!;
const flush = () => new Promise((r) => setTimeout(r, 15));

const mild: Climate = { indoors: false, darkness: 0, season: "Spring", wet: 0, snow: false, nearFire: false, clothing: 0 };

describe("survival rules", () => {
  it("hunger and thirst run down over time; they never go below zero", () => {
    let n = { ...FULL_NEEDS };
    n = tickNeeds(n, mild, HUNGER_EMPTY_MINUTES * 30);
    expect(n.hunger).toBeCloseTo(50, 0);
    n = tickNeeds(n, mild, 100_000);
    expect(n.hunger).toBe(0);
    expect(n.thirst).toBe(0);
  });

  it("cold comes from night, rain and winter; clothes, fires and the indoors keep you warm", () => {
    const bleak: Climate = { ...mild, season: "Winter", darkness: 1, wet: 1, snow: true };
    expect(warmthTarget(bleak)).toBe(0);
    expect(warmthTarget({ ...bleak, clothing: 40 })).toBe(20);
    expect(warmthTarget({ ...bleak, nearFire: true })).toBe(100);
    expect(warmthTarget({ ...bleak, indoors: true })).toBe(100);
    expect(warmthTarget(mild)).toBeGreaterThan(warmthTarget({ ...mild, darkness: 1 }));
    // Warmth drifts toward the target, faster when warming up.
    const cold = tickNeeds({ ...FULL_NEEDS, warmth: 20 }, { ...mild, nearFire: true }, 10);
    const cooling = tickNeeds({ ...FULL_NEEDS, warmth: 80 }, bleak, 10);
    expect(cold.warmth - 20).toBeGreaterThan(80 - cooling.warmth);
  });

  it("needs slow you and your healing; a full belly helps", () => {
    expect(needStates(FULL_NEEDS)).toEqual(["fed"]);
    expect(needEffects(FULL_NEEDS).health).toBeGreaterThan(1);
    const awful = needEffects({ hunger: 0, thirst: 0, warmth: 0 });
    expect(awful.health).toBe(0);
    expect(awful.speed).toBeGreaterThanOrEqual(0.6);
    expect(awful.speed).toBeLessThan(1);
    expect(needStates({ hunger: 10, thirst: 50, warmth: 20 })).toEqual(["hungry", "cold"]);
  });

  it("old characters get just the new pieces of the starting kit", () => {
    const old = [
      { id: "1", def: "traveller_coat", qty: 1, dur: 60, place: "body" },
      { id: "2", def: "worn_boots", qty: 1, dur: 50, place: "feet" },
      { id: "3", def: "bread", qty: 1, dur: 0, place: "b0" },
    ];
    expect(planKit(old, 1).map((k) => [k.def, k.place])).toEqual([["camp_kit", "b1"], ["apple", "b2"]]);
    expect(planKit(old, 2)).toEqual([]);
  });

  it("saved needs are cleaned up when read", () => {
    expect(parseNeeds("")).toBeNull();
    expect(parseNeeds("not json")).toBeNull();
    expect(parseNeeds('{"hunger":500,"thirst":-4,"warmth":"hot"}')).toEqual({ hunger: 100, thirst: 0, warmth: 100 });
  });

  it("abuse: survival messages carry only an item id (no amounts, no results)", () => {
    const id = "6f1c1d3e-8d0b-4b8e-9f00-1a2b3c4d5e6f";
    const bad: [string, unknown][] = [
      ["useItem", { id: "bread" }],
      ["useItem", { id, qty: 5 }],
      ["useItem", { id, hunger: 100 }],
      ["useItem", {}],
      ["drink", { amount: 100 }],
      ["drink", { x: well.x, y: well.y }],
      ["cook", { id, into: "spirit_antler" }],
      ["cook", { id: 7 }],
      ["setNeeds", { hunger: 100 }],
    ];
    for (const [type, payload] of bad) expect(parseClientMessage(type, payload).ok, JSON.stringify([type, payload])).toBe(false);
    expect(parseClientMessage("useItem", { id }).ok).toBe(true);
    expect(parseClientMessage("drink", {}).ok).toBe(true);
    expect(parseClientMessage("cook", { id }).ok).toBe(true);
  });
});

async function setup() {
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
  Object.assign(p, { name: "Ada", map: "crossroads", x: wild.x, y: wild.y });
  state.players.set("a", p);
  combat.addPlayer("a", p);
  const inventory = new Inventory({
    account: () => account, client: () => client, player: () => p, combat: () => combat, maps,
    reject: (_c, r) => rejected.push(r), sendWallet: async () => undefined,
  });
  let weather: "clear" | "snow" = "clear";
  const survival = new Survival({
    state, maps, account: () => account, client: () => client, reject: (_c, r) => rejected.push(r), combat: () => combat,
    weather: () => weather, refreshInventory: (sid) => inventory.refresh(sid), notifyNear: () => undefined,
  });
  await inventory.join("a");
  await survival.join("a");
  const ready = () => (combat.debugPlayer("a")!.busyUntil = 0);
  const find = async (def: string) => (await store.inventory(account.id)).find((i) => i.def === def);
  const setWeather = (w: "clear" | "snow") => (weather = w);
  return { store, state, account, combat, inventory, survival, client, p, sent, rejected, ready, find, setWeather };
}

describe("survival in the world", () => {
  it("eating bread fills you up, uses one loaf (logged) and plays the eating animation", async () => {
    const t = await setup();
    t.survival.setNeeds("a", { hunger: 30, thirst: 100, warmth: 100 });
    const bread = (await t.find("bread"))!;
    await t.survival.useItem(t.client, { id: bread.id });
    expect(t.p.action).toBe("eating");
    expect(t.survival.needsOf("a")!.hunger).toBe(30 + ITEMS.bread!.food!.hunger!);
    expect((await t.find("bread"))!.qty).toBe(bread.qty - 1);
    expect((await t.store.itemLog(t.account.id)).some((l) => l.reason === "eaten" && l.qtyDelta === -1)).toBe(true);
    // You can't keep eating while you're full.
    t.ready();
    t.survival.setNeeds("a", { ...FULL_NEEDS });
    await t.survival.useItem(t.client, { id: bread.id });
    expect(t.rejected).toContain("not hungry");
  });

  it("abuse: you can't eat what you don't own, what you're wearing, or a sword", async () => {
    const t = await setup();
    t.survival.setNeeds("a", { hunger: 10, thirst: 10, warmth: 10 });
    const other = (await t.store.createGuest("1990-01-01")).account;
    await t.store.starterKit(other.id);
    const theirs = (await t.store.inventory(other.id)).find((i) => i.def === "bread")!;
    await t.survival.useItem(t.client, { id: theirs.id });
    const coat = (await t.find("traveller_coat"))!;
    await t.survival.useItem(t.client, { id: coat.id });
    expect(t.rejected, String(t.rejected)).toEqual(["missing", "missing"]);
    expect((await t.store.inventory(other.id)).find((i) => i.def === "bread")!.qty).toBe(theirs.qty);
    await t.store.grantItems(t.account.id, [{ def: "rusty_sword", qty: 1 }], "test");
    await t.survival.useItem(t.client, { id: (await t.find("rusty_sword"))!.id });
    expect(t.rejected).toContain("can't use");
    expect(t.survival.needsOf("a")!.hunger).toBe(10);
  });

  it("you drink only at a well or a pond", async () => {
    const t = await setup();
    t.survival.setNeeds("a", { hunger: 100, thirst: 20, warmth: 100 });
    t.survival.drink(t.client);
    expect(t.rejected).toContain("no water");
    Object.assign(t.p, { x: well.x, y: well.y + 16 });
    t.survival.drink(t.client);
    expect(t.p.action).toBe("drinking");
    expect(t.survival.needsOf("a")!.thirst).toBe(70);
    // Every pond has banks to drink from.
    expect(maps.crossroads!.points.filter((p) => p.type === "water").length).toBeGreaterThan(20);
  });

  it("cooking turns raw meat into a roast at a fire, and gives Cooking practice", async () => {
    const t = await setup();
    await t.store.grantItems(t.account.id, [{ def: "raw_meat", qty: 2 }], "test");
    const meat = (await t.find("raw_meat"))!;
    await t.survival.cook(t.client, { id: meat.id });
    expect(t.rejected).toContain("no fire");
    Object.assign(t.p, { x: fire.x + 18, y: fire.y });
    await t.survival.cook(t.client, { id: meat.id });
    expect(t.p.action).toBe("cooking");
    t.survival.update(Date.now() + COOK_MS + 10);
    await flush();
    expect((await t.find("raw_meat"))!.qty).toBe(1);
    expect((await t.find("cooked_meat"))!.qty).toBe(1);
    expect(t.sent.some((m) => m.type === "cooked")).toBe(true);
    expect(t.combat.debugPlayer("a")!.skills.cooking).toBeGreaterThan(0);
  });

  it("abuse: a hit spoils cooking (nothing lost); bread can't be cooked; full bags keep the meat", async () => {
    const t = await setup();
    Object.assign(t.p, { x: fire.x + 18, y: fire.y });
    await t.store.grantItems(t.account.id, [{ def: "raw_meat", qty: 1 }], "test");
    const meat = (await t.find("raw_meat"))!;
    await t.survival.cook(t.client, { id: meat.id });
    t.combat.debugPlayer("a")!.lastHitAt = Date.now() + 1;
    t.survival.update(Date.now() + COOK_MS + 10);
    await flush();
    expect(t.rejected).toContain("cooking spoiled");
    expect((await t.find("raw_meat"))!.qty).toBe(1);
    t.ready();
    await t.survival.cook(t.client, { id: (await t.find("bread"))!.id });
    expect(t.rejected).toContain("can't cook");
    // A stack of one raw meat always makes room for its roast; the store refuses when there's truly no room.
    const res = await t.store.consumeItem(t.account.id, meat.id, () => false, "test");
    expect(res.result).toBe("wrong");
  });

  it("a camp can't go in town or indoors; in the wild it gives a fire and a place to wake", async () => {
    const t = await setup();
    const kit = (await t.find("camp_kit"))!;
    Object.assign(t.p, { x: well.x, y: well.y + 20 });
    await t.survival.useItem(t.client, { id: kit.id });
    expect(t.rejected).toContain("not in town");
    Object.assign(t.p, { map: "inn", x: 100, y: 100 });
    await t.survival.useItem(t.client, { id: kit.id });
    expect(t.rejected).toContain("not indoors");
    Object.assign(t.p, { map: "crossroads", x: wild.x, y: wild.y });
    await t.survival.useItem(t.client, { id: kit.id });
    expect(t.p.action).toBe("camping");
    expect(t.state.camps.size).toBe(1);
    expect(await t.find("camp_kit")).toBeUndefined();
    expect(t.survival.campSpot(t.account.id)).toMatchObject({ map: "crossroads" });
    expect(t.survival.climate("a", t.p).nearFire).toBe(true);
    expect(t.combat.debugPlayer("a")!.skills.camping).toBeGreaterThan(0);
    // The fire burns out after a while; the camp is packed away.
    t.survival.update(Date.now() + CAMP_MS + 2000);
    expect(t.state.camps.size).toBe(0);
    expect(t.survival.campSpot(t.account.id)).toBeNull();
  });

  it("abuse: camps can't be crowded together", async () => {
    const t = await setup();
    await t.store.grantItems(t.account.id, [{ def: "camp_kit", qty: 1 }], "test");
    const kits = (await t.store.inventory(t.account.id)).filter((i) => i.def === "camp_kit");
    expect(kits.length).toBe(2);
    await t.survival.useItem(t.client, { id: kits[0]!.id });
    t.ready();
    t.p.x += 20;
    await t.survival.useItem(t.client, { id: kits[1]!.id });
    expect(t.rejected).toContain("camp too close");
    expect(t.state.camps.size).toBe(1);
  });

  it("starving and parched hurt: weaker blows, health drains — out cold in the wilds, never below a floor in town", async () => {
    expect(needEffects({ hunger: 0, thirst: 100, warmth: 100 })).toMatchObject({ drain: STARVING_DRAIN, health: 0 });
    expect(needEffects({ hunger: 100, thirst: 0, warmth: 100 }).drain).toBe(PARCHED_DRAIN);
    expect(needEffects({ hunger: 0, thirst: 0, warmth: 100 }).power).toBeLessThan(0.75);
    expect(needEffects({ hunger: 20, thirst: 100, warmth: 100 }).power).toBe(0.9);
    expect(needEffects(FULL_NEEDS)).toMatchObject({ drain: 0, power: 1 });

    const t = await setup();
    const wilds = maps.crossroads!.points.find((p) => dangerAt(maps.crossroads!, p.x, p.y) !== "safe")!;
    Object.assign(t.p, { x: wilds.x, y: wilds.y });
    t.survival.setNeeds("a", { hunger: 0, thirst: 0, warmth: 100 });
    const f = t.combat.debugPlayer("a")!;
    const start = f.hp;
    let now = Date.now();
    t.combat.update(now, 10);
    expect(f.hp).toBeCloseTo(start - (STARVING_DRAIN + PARCHED_DRAIN) * 10, 3);
    for (let i = 0; i < 20 && !t.combat.isDowned("a"); i++) t.combat.update((now += 10_000), 10);
    expect(t.combat.isDowned("a")).toBe(true);
    expect(t.sent.some((m) => m.type === "needsDowned")).toBe(true);

    // In town it wears you down but stops at the floor.
    const t2 = await setup();
    const square = maps.crossroads!.points.find((p) => dangerAt(maps.crossroads!, p.x, p.y) === "safe")!;
    Object.assign(t2.p, { x: square.x, y: square.y });
    t2.survival.setNeeds("a", { hunger: 0, thirst: 0, warmth: 100 });
    let now2 = Date.now();
    for (let i = 0; i < 30; i++) t2.combat.update((now2 += 10_000), 10);
    expect(t2.combat.isDowned("a")).toBe(false);
    expect(t2.combat.debugPlayer("a")!.hp).toBe(SAFE_NEED_FLOOR);
  });

  it("going hungry slows your walk; clothes keep out the snow", async () => {
    const t = await setup();
    t.survival.setNeeds("a", { hunger: 0, thirst: 0, warmth: 0 });
    expect(t.survival.speed("a")).toBeLessThan(1);
    expect(t.p.speed).toBeLessThan(100);
    expect(t.p.needs).toContain("starving");
    t.setWeather("snow");
    const dressed = t.survival.climate("a", t.p);
    expect(dressed.snow).toBe(true);
    expect(dressed.clothing).toBe(ITEMS.traveller_coat!.warmth! + ITEMS.worn_boots!.warmth!);
    t.combat.setGear("a", []);
    expect(t.survival.climate("a", t.p).clothing).toBe(0);
    // The owner hears how they feel.
    expect(t.sent.some((m) => m.type === "needs")).toBe(true);
  });
});

const engines = [
  ["memory", () => openStore("", { engine: "memory" })],
  ["sql (pglite)", () => openStore("", { engine: "pglite" })],
] as const;

describe.each(engines)("survival store: %s", (_name, open) => {
  const store = async (): Promise<AccountStore> => (await open()).store;

  it("needs are saved and loaded (fresh characters start full)", async () => {
    const s = await store();
    const { account } = await s.createGuest("1990-01-01");
    expect(await s.needs(account.id)).toBeNull();
    await s.saveNeeds(account.id, { hunger: 40, thirst: 55.5, warmth: 12 });
    expect(await s.needs(account.id)).toEqual({ hunger: 40, thirst: 55.5, warmth: 12 });
  });

  it("using up an item is one logged step; cooking swaps raw for roast", async () => {
    const s = await store();
    const { account } = await s.createGuest("1990-01-01");
    await s.grantItems(account.id, [{ def: "raw_meat", qty: 3 }], "test");
    const meat = (await s.inventory(account.id))[0]!;
    expect((await s.consumeItem(account.id, meat.id, (d) => d === "raw_meat", "cooked", "cooked_meat")).result).toBe("ok");
    const inv = await s.inventory(account.id);
    expect(inv.find((i) => i.def === "raw_meat")!.qty).toBe(2);
    expect(inv.find((i) => i.def === "cooked_meat")!.qty).toBe(1);
    expect((await s.consumeItem(account.id, "6f1c1d3e-8d0b-4b8e-9f00-1a2b3c4d5e6f", () => true, "x")).result).toBe("missing");
    const log = (await s.itemLog(account.id)).filter((l) => l.reason === "cooked");
    expect(log.map((l) => l.qtyDelta).sort()).toEqual([-1, 1]);
  });

  it("cooking with bags truly full keeps the raw meat", async () => {
    const s = await store();
    const { account } = await s.createGuest("1990-01-01");
    await s.grantItems(account.id, [{ def: "raw_meat", qty: 2 }, ...Array.from({ length: 23 }, () => ({ def: "rusty_sword", qty: 1 }))], "test");
    const meat = (await s.inventory(account.id)).find((i) => i.def === "raw_meat")!;
    expect((await s.consumeItem(account.id, meat.id, () => true, "cooked", "cooked_meat")).result).toBe("full");
    expect((await s.inventory(account.id)).find((i) => i.def === "raw_meat")!.qty).toBe(2);
  });
});
