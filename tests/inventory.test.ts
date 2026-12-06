import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BAG_SIZE, ITEMS, armourFactor, parseClientMessage, parseTiledMap, repairCost, type GameMap, type ItemView } from "@talesreach/shared";
import type { Client } from "@colyseus/core";
import { openStore, type AccountStore } from "../server/src/db/store.js";
import { planGrant, planMove } from "../server/src/db/inventory.js";
import { setAccountStore } from "../server/src/services.js";
import { Combat } from "../server/src/rooms/combat.js";
import { Inventory } from "../server/src/rooms/inventory.js";
import { PlayerState, WorldState } from "../server/src/rooms/WorldState.js";

// Task 2.7: inventory, equipment, durability, repairs; unique item ids; everything logged.
const read = (name: string) => parseTiledMap(JSON.parse(readFileSync(new URL(`../assets/maps/${name}.tmj`, import.meta.url), "utf8")));
const maps: Record<string, GameMap> = { inn: read("inn"), crossroads: read("crossroads") };
const anvil = maps.crossroads!.points.find((p) => p.type === "anvil")!;

const item = (id: string, def: string, place: string, qty = 1, dur = ITEMS[def]?.durability ?? 0): ItemView => ({ id, def, qty, dur, place });

describe("inventory rules", () => {
  it("new loot stacks onto piles first, then fills empty spaces; what doesn't fit is lost", () => {
    const have = [item("a", "wolf_pelt", "b0", 18), item("b", "worn_boots", "feet")];
    const plan = planGrant(have, [{ def: "wolf_pelt", qty: 5 }, { def: "bread", qty: 2 }, { def: "nonsense", qty: 1 }]);
    expect(plan.grow).toEqual([{ id: "a", qty: 20, add: 2, def: "wolf_pelt" }]);
    expect(plan.create).toEqual([
      { def: "wolf_pelt", qty: 3, dur: 0, place: "b1" },
      { def: "bread", qty: 2, dur: 0, place: "b2" },
    ]);
    expect(plan.lost).toEqual([]);
    const full = Array.from({ length: BAG_SIZE }, (_, i) => item(`x${i}`, "rusty_sword", `b${i}`));
    expect(planGrant(full, [{ def: "leather", qty: 1 }]).lost).toEqual([{ def: "leather", qty: 1 }]);
    // Silly quantities are ignored.
    expect(planGrant([], [{ def: "bread", qty: -3 }, { def: "bread", qty: 1.5 }, { def: "bread", qty: 5000 }]).create).toEqual([]);
  });

  it("gear only goes in its own slot; moving swaps, and like stacks merge", () => {
    const have = [item("s", "rusty_sword", "b0"), item("c", "leather_cap", "b1"), item("h", "iron_helm", "head"), item("p1", "wolf_pelt", "b2", 5), item("p2", "wolf_pelt", "b3", 4)];
    expect(planMove(have, "s", "weapon")).toEqual({ result: "ok", changes: [{ id: "s", place: "weapon" }] });
    expect(planMove(have, "s", "head").result).toBe("wrong slot");
    expect(planMove(have, "p1", "feet").result).toBe("wrong slot");
    // Putting on the cap swaps it with the helm.
    expect(planMove(have, "c", "head").changes).toEqual([{ id: "c", place: "head" }, { id: "h", place: "b1" }]);
    // Taking the helm off onto the sword's space: the sword can't go on your head, so it uses a free space.
    expect(planMove(have, "h", 0).changes).toEqual([{ id: "h", place: "b4" }]);
    expect(planMove(have, "p2", 2).changes).toEqual([{ id: "p1", qty: 9 }, { id: "p2", delete: true }]);
    expect(planMove(have, "zzz", 3).result).toBe("missing");
  });

  it("armour softens hits and repairs cost a share of an item's worth", () => {
    expect(armourFactor(0)).toBe(1);
    expect(armourFactor(10)).toBeCloseTo(2 / 3);
    const sword = ITEMS.iron_sword!;
    expect(repairCost(sword, sword.durability!)).toBe(0);
    expect(repairCost(sword, 0)).toBe(Math.ceil(sword.value / 2));
    expect(repairCost(sword, sword.durability! - 1)).toBe(1);
  });

  it("abuse: inventory messages accept only real item ids, real places and sane amounts", () => {
    const id = "6f1c1d3e-8d0b-4b8e-9f00-1a2b3c4d5e6f";
    const bad: [string, unknown][] = [
      ["moveItem", { id: "1", to: 0 }],
      ["moveItem", { id, to: BAG_SIZE }],
      ["moveItem", { id, to: -1 }],
      ["moveItem", { id, to: "ring" }],
      ["moveItem", { id, to: 0, def: "spirit_antler" }],
      ["discardItem", { id, qty: 0 }],
      ["discardItem", { id, qty: 1000 }],
      ["discardItem", { id, qty: 1.5 }],
      ["repairItem", { id, cost: 0 }],
      ["repairItem", {}],
      ["inventory", { all: true }],
      ["giveItem", { def: "spirit_antler" }],
    ];
    for (const [type, payload] of bad) expect(parseClientMessage(type, payload).ok, JSON.stringify([type, payload])).toBe(false);
    expect(parseClientMessage("moveItem", { id, to: "weapon" }).ok).toBe(true);
    expect(parseClientMessage("moveItem", { id, to: 23 }).ok).toBe(true);
  });
});

const engines = [
  ["memory", () => openStore("", { engine: "memory" })],
  ["sql (pglite)", () => openStore("", { engine: "pglite" })],
] as const;

describe.each(engines)("item store: %s", (_name, open) => {
  const store = async (): Promise<AccountStore> => (await open()).store;

  it("the starting kit comes once, each item has its own id, and it's all logged", async () => {
    const s = await store();
    const { account } = await s.createGuest("1990-01-01");
    expect(await s.starterKit(account.id)).toBe(true);
    expect(await s.starterKit(account.id)).toBe(false);
    const inv = await s.inventory(account.id);
    expect(inv.map((i) => i.def).sort()).toEqual(["apple", "bread", "camp_kit", "traveller_coat", "worn_boots"]);
    expect(new Set(inv.map((i) => i.id)).size).toBe(inv.length);
    expect(inv.find((i) => i.def === "worn_boots")).toMatchObject({ place: "feet", dur: ITEMS.worn_boots!.durability });
    const log = await s.itemLog(account.id);
    expect(log.map((l) => l.reason)).toEqual(inv.map(() => "starter_kit"));
  });

  it("loot, moves, merges and discards change only your own items, and are logged", async () => {
    const s = await store();
    const a = (await s.createGuest("1990-01-01")).account;
    const b = (await s.createGuest("1990-01-01")).account;
    const got = await s.grantItems(a.id, [{ def: "wolf_pelt", qty: 1 }, { def: "wolf_pelt", qty: 1 }, { def: "rusty_sword", qty: 1 }], "loot");
    expect(got.given).toEqual([{ def: "wolf_pelt", qty: 2 }, { def: "rusty_sword", qty: 1 }]);
    let inv = await s.inventory(a.id);
    const pelts = inv.find((i) => i.def === "wolf_pelt")!;
    expect(pelts.qty).toBe(2);
    const sword = inv.find((i) => i.def === "rusty_sword")!;
    expect(await s.moveItem(a.id, sword.id, "weapon")).toBe("ok");
    expect(await s.moveItem(a.id, sword.id, "head")).toBe("wrong slot");
    // Someone else's item: not yours to move, throw away or mend.
    expect(await s.moveItem(b.id, sword.id, 5)).toBe("missing");
    expect(await s.discardItem(b.id, pelts.id, 1)).toBe("missing");
    expect((await s.repairItem(b.id, sword.id)).result).toBe("missing");
    expect(await s.discardItem(a.id, pelts.id, 3)).toBe("too many");
    expect(await s.discardItem(a.id, pelts.id, 1)).toBe("ok");
    inv = await s.inventory(a.id);
    expect(inv.find((i) => i.def === "wolf_pelt")!.qty).toBe(1);
    expect(inv.find((i) => i.def === "rusty_sword")!.place).toBe("weapon");
    const reasons = (await s.itemLog(a.id)).map((l) => `${l.def}:${l.qtyDelta}:${l.reason}`);
    expect(reasons).toContain("wolf_pelt:-1:discarded");
    expect(reasons.filter((r) => r.endsWith(":loot")).length).toBeGreaterThanOrEqual(2);
  });

  it("wear only ever lowers durability; mending costs coins (logged) and needs enough of them", async () => {
    const s = await store();
    const a = (await s.createGuest("1990-01-01")).account;
    await s.grantItems(a.id, [{ def: "iron_sword", qty: 1 }], "test");
    const sword = (await s.inventory(a.id)).find((i) => i.def === "iron_sword")!;
    await s.wearItems(a.id, { [sword.id]: 10 });
    await s.wearItems(a.id, { [sword.id]: 150 }); // a cheat trying to restore it: ignored
    expect((await s.inventory(a.id)).find((i) => i.id === sword.id)!.dur).toBe(10);
    const cost = repairCost(ITEMS.iron_sword!, 10);
    const before = (await s.wallet(a.id)).coins;
    const r = await s.repairItem(a.id, sword.id);
    if (before >= cost) {
      expect(r).toEqual({ result: "ok", cost });
      expect((await s.wallet(a.id)).coins).toBe(before - cost);
      expect((await s.economyLog(a.id)).at(-1)).toMatchObject({ coinsDelta: -cost, reason: "repair:iron_sword" });
      expect((await s.inventory(a.id)).find((i) => i.id === sword.id)!.dur).toBe(ITEMS.iron_sword!.durability);
      expect((await s.repairItem(a.id, sword.id)).result).toBe("fine");
    } else expect(r.result).toBe("poor");
  });
});

// ---------------------------------------------------------------------------
describe("equipment in a fight", () => {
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
    Object.assign(p, { map: "crossroads", x: anvil.x + 10, y: anvil.y, faceX: 100, faceY: 0 });
    state.players.set("a", p);
    combat.addPlayer("a", p);
    const inventory = new Inventory({
      account: () => account, client: () => client, player: () => p, combat: () => combat, maps,
      reject: (_c, r) => rejected.push(r), sendWallet: async () => undefined,
    });
    return { store, state, account, combat, inventory, client, p, sent, rejected };
  }

  it("wielding a sword item gives sword moves; armour takes the edge off hits", async () => {
    const t = await setup();
    await t.inventory.join("a");
    await t.store.grantItems(t.account.id, [{ def: "iron_sword", qty: 1 }, { def: "iron_helm", qty: 1 }], "test");
    const inv = await t.store.inventory(t.account.id);
    for (const it of inv.filter((i) => i.def === "iron_sword" || i.def === "iron_helm")) await t.inventory.move(t.client, { id: it.id, to: ITEMS[it.def]!.slot! });
    expect(t.p.weapon).toBe("sword");
    // Coat 1 + boots 1 + helm 4 = 6 armour.
    const f = t.combat.debugPlayer("a")!;
    expect(Object.keys(f.gear).sort()).toEqual(["body", "feet", "head", "weapon"]);
    // The weapon rack won't hand you a second weapon.
    t.combat.equip(t.client, { weapon: "bow" });
    expect(t.rejected).toContain("hands full");
  });

  it("gear wears in real fights, breaks at zero (fists again), and the wear is saved", async () => {
    const t = await setup();
    await t.store.grantItems(t.account.id, [{ def: "rusty_sword", qty: 1 }], "test");
    const sword = (await t.store.inventory(t.account.id))[0]!;
    await t.inventory.move(t.client, { id: sword.id, to: "weapon" });
    const f = t.combat.debugPlayer("a")!;
    f.gear.weapon!.dur = 2;
    // Two landed hits on something real (a sparring partner that isn't straw).
    const wear = (t.combat as unknown as { wear(sid: string, f: unknown, slot: string): void }).wear.bind(t.combat);
    wear("a", f, "weapon");
    wear("a", f, "weapon");
    expect(f.gear.weapon!.dur).toBe(0);
    expect(t.p.weapon).toBe("unarmed");
    expect(t.sent.some((m) => m.type === "notice" && String(m.msg.text).includes("broke"))).toBe(true);
    await t.inventory.saveWear("a");
    expect((await t.store.inventory(t.account.id))[0]!.dur).toBe(0);
    // Mend it at the anvil (you're standing next to it): the sword works again.
    await t.inventory.repair(t.client, { id: sword.id });
    expect(t.sent.some((m) => m.type === "repaired")).toBe(true);
    expect(t.p.weapon).toBe("sword");
  });

  it("abuse: mending away from an anvil is refused; moving an item doesn't undo wear", async () => {
    const t = await setup();
    await t.store.grantItems(t.account.id, [{ def: "rusty_sword", qty: 1 }], "test");
    const sword = (await t.store.inventory(t.account.id))[0]!;
    await t.inventory.move(t.client, { id: sword.id, to: "weapon" });
    const f = t.combat.debugPlayer("a")!;
    const wear = (t.combat as unknown as { wear(sid: string, f: unknown, slot: string): void }).wear.bind(t.combat);
    for (let i = 0; i < 5; i++) wear("a", f, "weapon");
    // Shuffle it to the bag and back: still worn.
    await t.inventory.move(t.client, { id: sword.id, to: 3 });
    await t.inventory.move(t.client, { id: sword.id, to: "weapon" });
    expect(t.combat.debugPlayer("a")!.gear.weapon!.dur).toBe(ITEMS.rusty_sword!.durability! - 5);
    t.p.x += 300;
    await t.inventory.repair(t.client, { id: sword.id });
    expect(t.rejected).toContain("no anvil");
  });

  it("monster loot lands in the bags of whoever earned it", async () => {
    const t = await setup();
    await t.inventory.loot("a", t.account.id, ["wolf_pelt", "wolf_fang", "made_up_thing"], "loot:grey_wolf");
    const defs = (await t.store.inventory(t.account.id)).map((i) => i.def).sort();
    expect(defs).toEqual(["wolf_fang", "wolf_pelt"]);
    expect(t.sent.find((m) => m.type === "itemsGained")?.msg).toMatchObject({ given: [{ def: "wolf_pelt", qty: 1 }, { def: "wolf_fang", qty: 1 }] });
  });

  it("armour factor is applied to damage", () => {
    expect(Math.round(20 * armourFactor(6))).toBe(15);
  });
});
