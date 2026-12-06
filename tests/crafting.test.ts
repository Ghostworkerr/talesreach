import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as shared from "@talesreach/shared";
import { FISH_MS, GATHER_MS, ITEMS, RECIPE_BY_ID, VENDOR_DAILY_CAP, failChance, nodeKind, parseClientMessage, parseTiledMap, type GameMap, type ItemView } from "@talesreach/shared";
import type { Client } from "@colyseus/core";
import { openStore, type AccountStore } from "../server/src/db/store.js";
import { planExchange } from "../server/src/db/inventory.js";
import { setAccountStore } from "../server/src/services.js";
import { Combat } from "../server/src/rooms/combat.js";
import { Inventory } from "../server/src/rooms/inventory.js";
import { Survival } from "../server/src/rooms/survival.js";
import { Crafting } from "../server/src/rooms/crafting.js";
import { Vendors } from "../server/src/rooms/vendor.js";
import { NODES } from "../server/src/world/gathering.js";
import { VENDOR_DEFS, vendorBuyPrice } from "../server/src/world/vendors.js";
import { PlayerState, WorldState } from "../server/src/rooms/WorldState.js";

// Task 2.9: gathering, fishing, crafting (cooking, smithing) and the trader.
const read = (name: string) => parseTiledMap(JSON.parse(readFileSync(new URL(`../assets/maps/${name}.tmj`, import.meta.url), "utf8")));
const maps: Record<string, GameMap> = { inn: read("inn"), crossroads: read("crossroads") };
const points = maps.crossroads!.points;
const anvil = points.find((p) => p.type === "anvil")!;
const herb = points.find((p) => p.name === "node_herb_1")!;
const bank = points.find((p) => p.type === "water")!;
const flush = () => new Promise((r) => setTimeout(r, 15));
const item = (id: string, def: string, place: string, qty = 1): ItemView => ({ id, def, qty, dur: ITEMS[def]?.durability ?? 0, place });

describe("exchange rules", () => {
  it("takes by kind across stacks (smallest first), gives into free spaces, refuses when short or full", () => {
    const have = [item("a", "logs", "b0", 1), item("b", "logs", "b1", 5), item("c", "iron_ore", "b2", 3)];
    const plan = planExchange(have, { take: [{ def: "logs", qty: 2 }, { def: "iron_ore", qty: 2 }], give: [{ def: "iron_ingot", qty: 1 }], reason: "t" });
    expect(plan.result).toBe("ok");
    expect(plan.shrink).toEqual([
      { id: "a", def: "logs", qty: 0, delta: -1 },
      { id: "b", def: "logs", qty: 4, delta: -1 },
      { id: "c", def: "iron_ore", qty: 1, delta: -2 },
    ]);
    // The emptied space is reused for the new ingot.
    expect(plan.grant.create).toEqual([{ def: "iron_ingot", qty: 1, dur: 0, place: "b0" }]);
    expect(planExchange(have, { take: [{ def: "logs", qty: 7 }], reason: "t" }).result).toBe("missing");
    const full = Array.from({ length: 24 }, (_, i) => item(`x${i}`, "rusty_sword", `b${i}`));
    expect(planExchange(full, { give: [{ def: "logs", qty: 1 }], reason: "t" }).result).toBe("full");
  });

  it("never takes what you're wearing", () => {
    const have = [item("coat", "traveller_coat", "body")];
    expect(planExchange(have, { take: [{ def: "traveller_coat", qty: 1 }], reason: "t" }).result).toBe("missing");
    expect(planExchange(have, { takeItem: { id: "coat", qty: 1 }, reason: "t" }).result).toBe("missing");
  });

  it("node names, fail chances and prices follow simple rules", () => {
    expect(nodeKind("node_herb_3")).toBe("herb");
    expect(nodeKind("node_dragon_1")).toBeNull();
    expect(nodeKind("anvil_1")).toBeNull();
    const smelt = RECIPE_BY_ID.smelt_iron!;
    expect(failChance(1, smelt)).toBeCloseTo(0.2);
    expect(failChance(11, smelt)).toBe(0);
    expect(vendorBuyPrice(10, 0.4, 0)).toBe(4);
    expect(vendorBuyPrice(10, 0.4, 50)).toBeLessThan(4);
    expect(vendorBuyPrice(0, 0.4, 0)).toBe(0);
    // Every recipe uses real items; the map has spots of every kind.
    for (const r of Object.values(RECIPE_BY_ID)) for (const d of [...Object.keys(r.inputs), r.output.def]) expect(ITEMS[d], `${r.id}: ${d}`).toBeTruthy();
    for (const k of shared.NODE_KINDS) expect(points.some((p) => p.type === `node_${k}`), k).toBe(true);
    expect(points.some((p) => p.name === "trader")).toBe(true);
  });

  it("what gathering spots give and what vendors stock stay on the server", () => {
    expect("NODES" in shared).toBe(false);
    expect("VENDOR_DEFS" in shared).toBe(false);
    expect("FISHING" in shared).toBe(false);
    expect(Object.keys(NODES).sort()).toEqual([...shared.NODE_KINDS].sort());
    for (const def of Object.keys(VENDOR_DEFS.trader.stock)) expect(ITEMS[def]).toBeTruthy();
  });

  it("abuse: crafting and shop messages carry no prices, results or made-up things", () => {
    const id = "6f1c1d3e-8d0b-4b8e-9f00-1a2b3c4d5e6f";
    const bad: [string, unknown][] = [
      ["craft", { recipe: "forge_crown" }],
      ["craft", { recipe: "smelt_iron", qty: 50 }],
      ["craft", { recipe: "smelt_iron", output: "spirit_antler" }],
      ["shopOpen", { vendor: "dragon" }],
      ["buy", { vendor: "trader", def: "bread", qty: 1, price: 0 }],
      ["buy", { vendor: "trader", def: "bread", qty: 0 }],
      ["buy", { vendor: "trader", def: "bread", qty: 21 }],
      ["buy", { vendor: "trader", def: "gold_crown", qty: 1 }],
      ["sell", { vendor: "trader", id, qty: -1 }],
      ["sell", { vendor: "trader", id, qty: 1, price: 9999 }],
      ["sell", { vendor: "trader", def: "spirit_antler", qty: 1 }],
      ["interact", { target: "node_herb_1; give all" }],
    ];
    for (const [type, payload] of bad) expect(parseClientMessage(type, payload).ok, JSON.stringify([type, payload])).toBe(false);
    expect(parseClientMessage("craft", { recipe: "smelt_iron" }).ok).toBe(true);
    expect(parseClientMessage("buy", { vendor: "trader", def: "bread", qty: 3 }).ok).toBe(true);
    expect(parseClientMessage("sell", { vendor: "trader", id, qty: 2 }).ok).toBe(true);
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
  Object.assign(p, { name: "Ada", map: "crossroads", x: herb.x + 16, y: herb.y });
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
  const crafting = new Crafting({
    state, maps, account: () => account, client: () => client, reject: (_c, r) => rejected.push(r), combat: () => combat,
    fireNear: (map, x, y) => survival.fireNear(map, x, y, 48) !== null, refreshInventory: (sid) => inventory.refresh(sid),
    notifyNear: () => undefined, random,
  });
  let atStall = true;
  const vendors = new Vendors({
    account: () => account, reject: (_c, r) => rejected.push(r), nearNpc: () => atStall,
    sendWallet: async () => undefined, refreshInventory: (sid) => inventory.refresh(sid),
  });
  const ready = () => (combat.debugPlayer("a")!.busyUntil = 0);
  const count = async (def: string) => (await store.inventory(account.id)).filter((i) => i.def === def).reduce((n, i) => n + i.qty, 0);
  const leave = (on: boolean) => (atStall = !on);
  return { store, state, account, combat, inventory, crafting, vendors, client, p, sent, rejected, ready, count, leave };
}

describe("gathering and fishing", () => {
  it("picking herbs takes a moment, fills your bag, uses up the patch and teaches Foraging", async () => {
    const t = await setup();
    const node = t.state.nodes.get("node_herb_1")!;
    expect(node.left).toBe(NODES.herb.charges);
    t.crafting.gather(t.client, "node_herb_1");
    expect(t.p.action).toBe("gathering");
    t.crafting.update(Date.now() + GATHER_MS + 5);
    await flush();
    expect(await t.count("herbs")).toBe(1);
    expect(node.left).toBe(NODES.herb.charges - 1);
    expect(t.combat.debugPlayer("a")!.skills.foraging).toBeGreaterThan(0);
    expect((await t.store.itemLog(t.account.id)).some((l) => l.reason === "gather:herb")).toBe(true);
    // Pick it clean, then it grows back.
    for (let i = 1; i < NODES.herb.charges; i++) {
      t.ready();
      t.crafting.gather(t.client, "node_herb_1");
      t.crafting.update(Date.now() + GATHER_MS + 5);
      await flush();
    }
    expect(node.left).toBe(0);
    t.ready();
    t.crafting.gather(t.client, "node_herb_1");
    expect(t.rejected).toContain("picked clean");
    t.crafting.update(Date.now() + NODES.herb.regrowMs + 10);
    expect(node.left).toBe(1);
  });

  it("abuse: gathering from afar or a made-up spot is refused; a hit spoils it", async () => {
    const t = await setup();
    t.p.x += 200;
    t.crafting.gather(t.client, "node_herb_1");
    t.crafting.gather(t.client, "node_gold_1");
    expect(t.rejected).toEqual(["too far", "nothing there"]);
    t.p.x -= 200;
    t.crafting.gather(t.client, "node_herb_1");
    t.combat.debugPlayer("a")!.lastHitAt = Date.now() + 1;
    t.crafting.update(Date.now() + GATHER_MS + 5);
    await flush();
    expect(t.rejected).toContain("interrupted");
    expect(await t.count("herbs")).toBe(0);
  });

  it("fishing at a pond bank: a bite (or not), and Fishing practice either way", async () => {
    const lucky = await setup(() => 0.01);
    Object.assign(lucky.p, { x: bank.x, y: bank.y + 12 });
    lucky.crafting.fish(lucky.client, bank.name);
    expect(lucky.p.action).toBe("fishing");
    lucky.crafting.update(Date.now() + FISH_MS + 5);
    await flush();
    expect(await lucky.count("raw_fish")).toBe(1);
    const unlucky = await setup(() => 0.99);
    Object.assign(unlucky.p, { x: bank.x, y: bank.y + 12 });
    unlucky.crafting.fish(unlucky.client, bank.name);
    unlucky.crafting.update(Date.now() + FISH_MS + 5);
    await flush();
    expect(await unlucky.count("raw_fish")).toBe(0);
    expect(unlucky.combat.debugPlayer("a")!.skills.fishing).toBeGreaterThan(0);
    // Not at the water: no fishing.
    unlucky.ready();
    unlucky.p.y += 300;
    unlucky.crafting.fish(unlucky.client, bank.name);
    expect(unlucky.rejected).toContain("too far");
  });
});

describe("crafting", () => {
  it("smelting at the anvil turns ore and logs into an ingot and teaches Smithing", async () => {
    const t = await setup(() => 0.99); // never fails
    await t.store.grantItems(t.account.id, [{ def: "iron_ore", qty: 2 }, { def: "logs", qty: 1 }], "test");
    await t.crafting.craft(t.client, { recipe: "smelt_iron" });
    expect(t.rejected).toContain("no anvil");
    Object.assign(t.p, { x: anvil.x + 16, y: anvil.y });
    await t.crafting.craft(t.client, { recipe: "smelt_iron" });
    expect(t.p.action).toBe("smithing");
    t.crafting.update(Date.now() + RECIPE_BY_ID.smelt_iron!.ms + 5);
    await flush();
    expect(await t.count("iron_ingot")).toBe(1);
    expect(await t.count("iron_ore")).toBe(0);
    expect(await t.count("logs")).toBe(0);
    expect(t.combat.debugPlayer("a")!.skills.smithing).toBeGreaterThan(0);
    expect(t.sent.find((m) => m.type === "crafted")?.msg).toMatchObject({ ok: true, def: "iron_ingot" });
  });

  it("abuse: no inputs, too little skill or a botched job — nothing is made from nothing", async () => {
    const t = await setup(() => 0); // always botches when it can
    Object.assign(t.p, { x: anvil.x + 16, y: anvil.y });
    await t.crafting.craft(t.client, { recipe: "smelt_iron" });
    expect(t.rejected).toContain("missing");
    await t.store.grantItems(t.account.id, [{ def: "iron_ingot", qty: 3 }, { def: "leather", qty: 1 }, { def: "logs", qty: 1 }, { def: "iron_ore", qty: 2 }], "test");
    await t.crafting.craft(t.client, { recipe: "forge_sword" });
    expect(t.rejected).toContain("skill too low");
    // A botched smelt ruins one ore and gives no ingot.
    t.ready();
    await t.crafting.craft(t.client, { recipe: "smelt_iron" });
    t.crafting.update(Date.now() + 5000);
    await flush();
    expect(await t.count("iron_ore")).toBe(1);
    expect(await t.count("iron_ingot")).toBe(3);
    expect(t.sent.find((m) => m.type === "crafted")?.msg).toMatchObject({ ok: false, ruined: "iron_ore" });
    expect((await t.store.itemLog(t.account.id)).some((l) => l.reason === "craft_failed:smelt_iron")).toBe(true);
  });
});

describe("the trader", () => {
  it("buying costs coins (logged) and lands in your bag; too poor, too far or not for sale is refused", async () => {
    const t = await setup();
    await t.vendors.buy(t.client, { vendor: "trader", def: "bread", qty: 2 });
    expect((await t.store.wallet(t.account.id)).coins).toBe(20 - 2 * VENDOR_DEFS.trader.stock.bread!);
    expect(await t.count("bread")).toBe(2);
    expect((await t.store.economyLog(t.account.id)).some((e) => e.reason === "buy:bread")).toBe(true);
    await t.vendors.buy(t.client, { vendor: "trader", def: "camp_kit", qty: 5 });
    expect(t.rejected).toContain("not enough coins");
    await t.vendors.buy(t.client, { vendor: "trader", def: "spirit_antler", qty: 1 });
    expect(t.rejected).toContain("not sold here");
    t.leave(true);
    await t.vendors.buy(t.client, { vendor: "trader", def: "bread", qty: 1 });
    expect(t.rejected).toContain("too far");
    expect(await t.count("bread")).toBe(2);
  });

  it("selling pays a share of an item's worth, less the more the trader already has, and only up to a daily cap", async () => {
    const t = await setup();
    await t.store.grantItems(t.account.id, [{ def: "grave_ring", qty: 5 }], "test");
    const rings = (await t.store.inventory(t.account.id)).find((i) => i.def === "grave_ring")!;
    const first = t.vendors.buyPrice("trader", "grave_ring");
    await t.vendors.sell(t.client, { vendor: "trader", id: rings.id, qty: 3 });
    expect(await t.count("grave_ring")).toBe(2);
    const coins = (await t.store.wallet(t.account.id)).coins;
    expect(coins).toBeGreaterThan(20);
    expect(coins - 20).toBeLessThan(first * 3); // the price fell as the pile grew
    expect(t.vendors.buyPrice("trader", "grave_ring")).toBeLessThan(first);
    expect(t.sent.some((m) => m.type === "shop")).toBe(true);
    // The daily cap: sell treasure until it stops paying.
    await t.store.grantItems(t.account.id, [{ def: "spirit_antler", qty: 1 }, { def: "troll_club", qty: 1 }], "test");
    for (const it of (await t.store.inventory(t.account.id)).filter((i) => ["spirit_antler", "troll_club", "grave_ring"].includes(i.def))) {
      await t.vendors.sell(t.client, { vendor: "trader", id: it.id, qty: it.qty });
    }
    expect(await t.store.vendorEarnings(t.account.id, 0)).toBeLessThanOrEqual(VENDOR_DAILY_CAP);
    expect(t.rejected).toContain("vendor cap");
  });

  it("abuse: you can't sell what you're wearing, what isn't yours, or more than you have", async () => {
    const t = await setup();
    await t.inventory.join("a");
    const coat = (await t.store.inventory(t.account.id)).find((i) => i.def === "traveller_coat")!;
    await t.vendors.sell(t.client, { vendor: "trader", id: coat.id, qty: 1 });
    const other = (await t.store.createGuest("1990-01-01")).account;
    await t.store.grantItems(other.id, [{ def: "grave_ring", qty: 1 }], "test");
    const theirs = (await t.store.inventory(other.id))[0]!;
    await t.vendors.sell(t.client, { vendor: "trader", id: theirs.id, qty: 1 });
    const bread = (await t.store.inventory(t.account.id)).find((i) => i.def === "bread")!;
    await t.vendors.sell(t.client, { vendor: "trader", id: bread.id, qty: bread.qty + 1 });
    expect(t.rejected).toEqual(["missing", "missing", "too many"]);
    expect((await t.store.wallet(t.account.id)).coins).toBe(20);
    expect((await t.store.inventory(other.id)).length).toBe(1);
  });
});

const engines = [
  ["memory", () => openStore("", { engine: "memory" })],
  ["sql (pglite)", () => openStore("", { engine: "pglite" })],
] as const;

describe.each(engines)("exchange store: %s", (_name, open) => {
  const store = async (): Promise<AccountStore> => (await open()).store;

  it("swaps items and coins in one go, logs both, and refuses the lot if anything is short", async () => {
    const s = await store();
    const { account } = await s.createGuest("1990-01-01");
    await s.grantItems(account.id, [{ def: "iron_ore", qty: 2 }, { def: "logs", qty: 1 }], "test");
    expect(await s.exchange(account.id, { take: [{ def: "iron_ore", qty: 2 }, { def: "logs", qty: 1 }], give: [{ def: "iron_ingot", qty: 1 }], reason: "craft:smelt_iron" })).toBe("ok");
    const inv = await s.inventory(account.id);
    expect(inv.map((i) => `${i.def}:${i.qty}`)).toEqual(["iron_ingot:1"]);
    expect(await s.exchange(account.id, { give: [{ def: "bread", qty: 1 }], coins: -1000, reason: "buy:bread" })).toBe("poor");
    expect(await s.exchange(account.id, { take: [{ def: "logs", qty: 1 }], give: [{ def: "bread", qty: 1 }], reason: "x" })).toBe("missing");
    expect((await s.inventory(account.id)).length).toBe(1);
    const ingot = (await s.inventory(account.id))[0]!;
    expect(await s.exchange(account.id, { takeItem: { id: ingot.id, qty: 1 }, coins: 5, reason: "sell:iron_ingot" })).toBe("ok");
    expect((await s.wallet(account.id)).coins).toBe(25);
    expect(await s.vendorEarnings(account.id, Date.now() - 60_000)).toBe(5);
    expect(await s.vendorEarnings(account.id, Date.now() + 60_000)).toBe(0);
    const log = await s.itemLog(account.id);
    expect(log.filter((l) => l.reason === "craft:smelt_iron").map((l) => l.qtyDelta).sort((a, b) => a - b)).toEqual([-2, -1, 1]);
  });
});
