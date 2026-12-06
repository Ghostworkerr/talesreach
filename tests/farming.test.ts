import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as shared from "@talesreach/shared";
import {
  CROPS, CROP_IDS, ITEMS, PLOT_RENT, PLOT_RENT_MS, PLOT_TILES, RIPE, SEASON_MS, WATER_MS, WORLD_EPOCH_MS,
  formatTiles, parseClientMessage, parseTiledMap, parseTiles, stageOf, worldTime, type GameMap, type WeatherKind,
} from "@talesreach/shared";
import type { Client } from "@colyseus/core";
import { openStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import { Combat } from "../server/src/rooms/combat.js";
import { Farming, parseCrops } from "../server/src/rooms/farming.js";
import { YIELDS } from "../server/src/world/farming.js";
import { VENDOR_DEFS } from "../server/src/world/vendors.js";
import { PlayerState, WorldState } from "../server/src/rooms/WorldState.js";

// Task 2.11: rented farm plots, four crops, watering, seasons.
const read = (name: string) => parseTiledMap(JSON.parse(readFileSync(new URL(`../assets/maps/${name}.tmj`, import.meta.url), "utf8")));
const maps: Record<string, GameMap> = { inn: read("inn"), crossroads: read("crossroads") };
const plotPts = maps.crossroads!.points.filter((p) => p.type === "farm_plot");
const flush = () => new Promise((r) => setTimeout(r, 15));
/** Early spring, and early summer, in world time. */
const SPRING = WORLD_EPOCH_MS + 3_600_000;
const SUMMER = WORLD_EPOCH_MS + SEASON_MS + 3_600_000;
const WINTER = WORLD_EPOCH_MS + 3 * SEASON_MS + 3_600_000;

async function setup(engine: "memory" | "pglite" = "memory") {
  const store = (await openStore("", { engine })).store;
  setAccountStore(store);
  const state = new WorldState();
  const { account } = await store.createGuest("1990-01-01");
  account.name = "Ada";
  await store.reward(account.id, 200, "test");
  const sent: { type: string; msg: Record<string, unknown> }[] = [];
  const rejected: string[] = [];
  const client = { sessionId: "a", send: (type: string, msg: unknown) => sent.push({ type, msg: msg as Record<string, unknown> }) } as unknown as Client;
  const combat = new Combat({
    state, maps, account: () => account, client: () => client, reject: (_c, r) => rejected.push(r), weatherFire: () => 1,
    notifyNear: () => undefined, wake: async () => undefined, sendWallet: async () => undefined, noMonsters: true,
  });
  const plot = plotPts[0]!;
  const p = new PlayerState();
  Object.assign(p, { name: "Ada", map: "crossroads", x: plot.x + 16, y: plot.y + 8 });
  state.players.set("a", p);
  combat.addPlayer("a", p);
  const world = { now: SPRING, weather: "clear" as WeatherKind, online: true };
  const farming = new Farming({
    state, maps, account: () => account, client: () => client, sessionOf: () => (world.online ? "a" : undefined),
    reject: (_c, r) => rejected.push(r), combat: () => combat, weather: () => world.weather,
    sendWallet: async () => undefined, refreshInventory: async () => undefined, notifyNear: () => undefined,
    random: () => 0.99, now: () => world.now,
  });
  const ready = () => (combat.debugPlayer("a")!.busyUntil = 0);
  const count = async (def: string) => (await store.inventory(account.id)).filter((i) => i.def === def).reduce((n, i) => n + i.qty, 0);
  const coins = async () => (await store.wallet(account.id)).coins;
  /** Let `ms` of time pass, one tick a second. */
  const pass = (ms: number) => {
    for (let t = 0; t < ms; t += 1000) {
      world.now += 1000;
      farming.update(world.now);
    }
  };
  farming.update(world.now);
  return { store, state, account, combat, farming, client, p, sent, rejected, world, ready, count, coins, pass, plot: plot.name };
}

describe("farm rules", () => {
  it("eight plots of bare earth in Brightfield, crops with real items, seeds sold by Bram", () => {
    expect(plotPts.length).toBe(8);
    for (const c of CROP_IDS) {
      expect(ITEMS[CROPS[c].seed], c).toBeTruthy();
      expect(ITEMS[CROPS[c].produce], c).toBeTruthy();
      expect(VENDOR_DEFS.trader.stock[CROPS[c].seed]).toBeGreaterThan(0);
      expect(CROPS[c].seasons).not.toContain("Winter");
    }
    expect(VENDOR_DEFS.trader.stock.watering_can).toBeGreaterThan(0);
    expect("YIELDS" in shared).toBe(false);
    expect(Object.keys(YIELDS).sort()).toEqual([...CROP_IDS].sort());
    expect(worldTime(SPRING).season).toBe("Spring");
    expect(worldTime(SUMMER).season).toBe("Summer");
    expect(worldTime(WINTER).season).toBe("Winter");
    // Squares round-trip through the shared text form.
    const tiles = parseTiles("carrot:2:1||wheat:3:0");
    expect(tiles.length).toBe(PLOT_TILES);
    expect(tiles[0]).toEqual({ crop: "carrot", stage: 2, wet: true });
    expect(tiles[1]!.crop).toBeNull();
    expect(parseTiles(formatTiles(tiles))).toEqual(tiles);
    expect(parseTiles("dragonfruit:3:1")[0]!.crop).toBeNull();
    expect(stageOf("carrot", CROPS.carrot.growMs)).toBe(RIPE);
    expect(parseCrops("not json").every((t) => t.crop === null)).toBe(true);
    expect(parseCrops(JSON.stringify([{ crop: "carrot", grown: 1e12, water: -5 }]))[0]).toEqual({ crop: "carrot", grown: CROPS.carrot.growMs, water: 0 });
  });

  it("abuse: farm messages carry no growth, yields, owners or far-off squares", () => {
    const bad: [string, unknown][] = [
      ["plotRent", { plot: "farm_plot_1", price: 0 }],
      ["plotRent", { plot: "farm_plot_1", until: 9e15 }],
      ["plant", { plot: "farm_plot_1", tile: 6, crop: "carrot" }],
      ["plant", { plot: "farm_plot_1", tile: -1, crop: "carrot" }],
      ["plant", { plot: "farm_plot_1", tile: 0, crop: "gold_tree" }],
      ["plant", { plot: "farm_plot_1", tile: 0, crop: "carrot", stage: 3 }],
      ["water", { plot: "farm_plot_1", grown: 99999 }],
      ["harvest", { plot: "farm_plot_1", qty: 50 }],
      ["harvest", { plot: "FARM PLOT" }],
    ];
    for (const [type, payload] of bad) expect(parseClientMessage(type, payload).ok, JSON.stringify([type, payload])).toBe(false);
    expect(parseClientMessage("plant", { plot: "farm_plot_1", tile: 5, crop: "wheat" }).ok).toBe(true);
    expect(parseClientMessage("harvest", { plot: "farm_plot_1" }).ok).toBe(true);
  });
});

describe("a season on the farm", () => {
  it("rent, plant, water, grow while you're here, harvest — all paid and logged", async () => {
    const t = await setup();
    await t.farming.plant(t.client, { plot: t.plot, tile: 0, crop: "carrot" });
    expect(t.rejected).toEqual(["not your plot"]);
    const before = await t.coins();
    await t.farming.rent(t.client, { plot: t.plot });
    expect(await t.coins()).toBe(before - PLOT_RENT);
    expect((await t.store.economyLog(t.account.id)).at(-1)).toMatchObject({ coinsDelta: -PLOT_RENT, reason: `rent:${t.plot}` });
    expect(await t.count("watering_can")).toBe(1); // comes with your first plot
    expect(t.state.plots.get(t.plot)!.owner).toBe("Ada");
    // No seeds yet.
    await t.farming.plant(t.client, { plot: t.plot, tile: 0, crop: "carrot" });
    expect(t.rejected.at(-1)).toBe("no seeds");
    await t.store.grantItems(t.account.id, [{ def: "carrot_seeds", qty: 2 }, { def: "wheat_seeds", qty: 1 }], "test");
    t.ready();
    await t.farming.plant(t.client, { plot: t.plot, tile: 0, crop: "carrot" });
    expect(await t.count("carrot_seeds")).toBe(1);
    t.ready();
    await t.farming.plant(t.client, { plot: t.plot, tile: 0, crop: "carrot" });
    expect(t.rejected.at(-1)).toBe("already planted");
    t.ready();
    await t.farming.plant(t.client, { plot: t.plot, tile: 1, crop: "wheat" });
    expect(t.rejected.at(-1)).toBe("out of season"); // wheat is for summer and autumn
    // Dry earth: nothing grows.
    t.pass(60_000);
    expect(t.farming.debugPlot(t.plot)!.tiles[0]!.grown).toBe(0);
    t.ready();
    await t.farming.water(t.client, { plot: t.plot });
    expect(parseTiles(t.state.plots.get(t.plot)!.crops)[0]).toMatchObject({ crop: "carrot", wet: true });
    t.pass(WATER_MS + 60_000);
    const grown = t.farming.debugPlot(t.plot)!.tiles[0]!.grown;
    expect(grown).toBe(WATER_MS); // stops when the water's used up
    // Away: crops pause (like hunger). Rain waters them, though.
    t.world.online = false;
    t.world.weather = "rain";
    t.pass(60_000);
    expect(t.farming.debugPlot(t.plot)!.tiles[0]!.grown).toBe(grown);
    expect(t.farming.debugPlot(t.plot)!.tiles[0]!.water).toBe(WATER_MS);
    t.world.online = true;
    t.pass(CROPS.carrot.growMs);
    expect(parseTiles(t.state.plots.get(t.plot)!.crops)[0]!.stage).toBe(RIPE);
    t.ready();
    await t.farming.harvest(t.client, { plot: t.plot });
    expect(await t.count("carrot")).toBe(YIELDS.carrot.max);
    expect(parseTiles(t.state.plots.get(t.plot)!.crops)[0]!.crop).toBeNull();
    expect(t.combat.debugPlayer("a")!.skills.farming).toBeGreaterThan(0);
    expect((await t.store.itemLog(t.account.id)).some((l) => l.reason === `harvest:${t.plot}`)).toBe(true);
    t.ready();
    await t.farming.harvest(t.client, { plot: t.plot });
    expect(t.rejected.at(-1)).toBe("nothing ripe");
  });

  it("out of season, crops wait; winter is too cold to sow", async () => {
    const t = await setup();
    t.world.now = SUMMER;
    await t.farming.rent(t.client, { plot: t.plot });
    await t.farming.rent(t.client, { plot: t.plot }); // two weeks: into autumn
    await t.store.grantItems(t.account.id, [{ def: "potato_seeds", qty: 2 }], "test");
    t.ready();
    await t.farming.plant(t.client, { plot: t.plot, tile: 2, crop: "potato" });
    t.world.weather = "rain";
    t.pass(10_000);
    expect(t.farming.debugPlot(t.plot)!.tiles[2]!.grown).toBeGreaterThan(0);
    // Autumn: potatoes are out of season — they wait, and the plot shows as resting.
    t.world.now = WORLD_EPOCH_MS + 2 * SEASON_MS + 3_600_000;
    const g = t.farming.debugPlot(t.plot)!.tiles[2]!.grown;
    t.pass(10_000);
    expect(t.farming.debugPlot(t.plot)!.tiles[2]!.grown).toBe(g);
    expect(t.state.plots.get(t.plot)!.resting).toBe(true);
    t.world.now = WINTER;
    t.farming.update(t.world.now); // the old rent ran out
    await t.farming.rent(t.client, { plot: t.plot });
    t.ready();
    await t.farming.plant(t.client, { plot: t.plot, tile: 3, crop: "potato" });
    expect(t.rejected.at(-1)).toBe("out of season");
  });

  it("abuse: one plot each, nobody else's plot, from afar, or without a can", async () => {
    const t = await setup();
    t.p.x += 300;
    await t.farming.rent(t.client, { plot: t.plot });
    expect(t.rejected).toEqual(["too far"]);
    t.p.x -= 300;
    await t.farming.rent(t.client, { plot: "farm_plot_99" });
    expect(t.rejected.at(-1)).toBe("nothing there");
    await t.farming.rent(t.client, { plot: t.plot });
    // A second plot: refused.
    const other = plotPts[1]!;
    t.p.x = other.x + 16;
    t.p.y = other.y + 8;
    await t.farming.rent(t.client, { plot: other.name });
    expect(t.rejected.at(-1)).toBe("one plot only");
    // Someone else's plot: they can't rent it or touch it.
    const { account: bob } = await t.store.createGuest("1990-01-01");
    await t.store.reward(bob.id, 100, "test");
    expect(await t.store.rentPlot(bob.id, t.plot, "Bob", PLOT_RENT, t.world.now + PLOT_RENT_MS, t.world.now)).toBe("taken");
    // Back at your plot: watering with no can and nothing planted.
    t.p.x = plotPts[0]!.x + 16;
    t.p.y = plotPts[0]!.y + 8;
    await t.farming.water(t.client, { plot: t.plot });
    expect(t.rejected.at(-1)).toBe("nothing to water");
    await t.store.grantItems(t.account.id, [{ def: "carrot_seeds", qty: 1 }], "test");
    t.ready();
    await t.farming.plant(t.client, { plot: t.plot, tile: 0, crop: "carrot" });
    const can = (await t.store.inventory(t.account.id)).find((i) => i.def === "watering_can")!;
    await t.store.exchange(t.account.id, { takeItem: { id: can.id, qty: 1 }, reason: "test" });
    t.ready();
    await t.farming.water(t.client, { plot: t.plot });
    expect(t.rejected.at(-1)).toBe("no can");
    // Paying ahead: one more week, but not two.
    const before = await t.coins();
    await t.farming.rent(t.client, { plot: t.plot });
    expect(await t.coins()).toBe(before - PLOT_RENT);
    await t.farming.rent(t.client, { plot: t.plot });
    expect(t.rejected.at(-1)).toBe("paid up");
    expect(t.farming.debugPlot(t.plot)!.tiles[0]!.crop).toBe("carrot"); // extending keeps your crops
  });

  it("rent runs out: the plot is free again and the crops are gone", async () => {
    const t = await setup();
    await t.farming.rent(t.client, { plot: t.plot });
    t.world.now += PLOT_RENT_MS + 1000;
    t.farming.update(t.world.now);
    expect(t.state.plots.get(t.plot)!.owner).toBe("");
    expect(t.sent.some((m) => m.type === "plotLost")).toBe(true);
    await flush();
    expect(await t.store.plots()).toEqual([]);
  });
});

describe.each([["memory"], ["pglite"]] as const)("plots are saved: %s", (engine) => {
  it("rent and crops survive a restart", async () => {
    const t = await setup(engine);
    await t.farming.rent(t.client, { plot: t.plot });
    await t.store.grantItems(t.account.id, [{ def: "cabbage_seeds", qty: 1 }], "test");
    t.ready();
    await t.farming.plant(t.client, { plot: t.plot, tile: 4, crop: "cabbage" });
    await t.farming.saveDirty();
    const state = new WorldState();
    const again = new Farming({
      state, maps, account: () => t.account, client: () => t.client, sessionOf: () => undefined, reject: () => undefined,
      combat: () => null, weather: () => "clear", sendWallet: async () => undefined, refreshInventory: async () => undefined,
      notifyNear: () => undefined, now: () => t.world.now,
    });
    await again.load(t.world.now);
    expect(state.plots.get(t.plot)!.owner).toBe("Ada");
    expect(parseTiles(state.plots.get(t.plot)!.crops)[4]!.crop).toBe("cabbage");
  });
});
