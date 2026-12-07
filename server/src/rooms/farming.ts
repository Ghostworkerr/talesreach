import type { Client } from "@colyseus/core";
import {
  CROPS,
  CROP_IDS,
  PLOT_H,
  PLOT_REACH,
  policy,
  PLOT_RENT_MS,
  PLOT_TILES,
  PLOT_W,
  RIPE,
  WATER_MS,
  formatTiles,
  inSeason,
  isBagPlace,
  stageOf,
  worldTime,
  type ClientMessage,
  type CropId,
  type GameMap,
  type WeatherKind,
} from "@talesreach/shared";
import { getAccountStore } from "../services.js";
import { treasury } from "../treasury.js";
import type { Account } from "../db/store.js";
import type { Grant } from "../db/inventory.js";
import { HARVEST_MS, PLANT_MS, PLANT_XP, WATER_TIME_MS, WATER_XP, YIELDS } from "../world/farming.js";
import type { Combat } from "./combat.js";
import { PlotState, type WorldState } from "./WorldState.js";

export interface FarmHooks {
  /** Task 5.2: festivals make crops grow faster. */
  growthBonus?(): number;
  state: WorldState;
  maps: Record<string, GameMap>;
  account(sessionId: string): Account | undefined;
  client(sessionId: string): Client | undefined;
  /** The session of an account that's in the world now (crops only grow while you're here). */
  sessionOf(accountId: string): string | undefined;
  reject(client: Client, reason: string): void;
  combat(): Combat | null;
  weather(): WeatherKind;
  sendWallet(client: Client): Promise<unknown>;
  refreshInventory(sessionId: string): Promise<unknown>;
  notifyNear(map: string, x: number, y: number, type: string, msg: unknown): void;
  random?: () => number;
  /** The time (tests set it). */
  now?: () => number;
  /** A harvest raises standing with the Farmers' Commons (task 3.3). */
  deed?(sessionId: string, deed: "harvest"): void;
}

interface Tile {
  crop: CropId | null;
  /** Growing time so far (ms). */
  grown: number;
  /** Watered growing time left (ms). */
  water: number;
}

interface Plot {
  id: string;
  map: string;
  x: number;
  y: number;
  accountId: string | null;
  ownerName: string;
  until: number;
  tiles: Tile[];
  dirty: boolean;
}

const emptyTiles = (): Tile[] => Array.from({ length: PLOT_TILES }, () => ({ crop: null, grown: 0, water: 0 }));

/** Saved crops (JSON) back into squares; anything odd becomes bare earth. */
export function parseCrops(raw: string): Tile[] {
  const tiles = emptyTiles();
  try {
    const list = JSON.parse(raw) as unknown;
    if (!Array.isArray(list)) return tiles;
    list.slice(0, PLOT_TILES).forEach((t, i) => {
      const v = t as Partial<Tile>;
      if (typeof v?.crop !== "string" || !(CROP_IDS as readonly string[]).includes(v.crop)) return;
      const crop = v.crop as CropId;
      tiles[i] = { crop, grown: Math.max(0, Math.min(CROPS[crop].growMs, Number(v.grown) || 0)), water: Math.max(0, Math.min(WATER_MS, Number(v.water) || 0)) };
    });
  } catch {
    // keep bare earth
  }
  return tiles;
}

/**
 * Farm plots (task 2.11). Plots come from the map (`farm_plot` points); renting, planting,
 * watering, growing and harvesting all happen here. Rent and harvests go through the store in
 * one transaction each (logged); crops grow only in season, only while watered (rain counts)
 * and only while the renter is in the world.
 */
export class Farming {
  private readonly plots = new Map<string, Plot>();
  private readonly inFlight = new Set<string>();
  private readonly random: () => number;
  private lastTick = 0;
  private readonly now: () => number;

  constructor(private readonly h: FarmHooks) {
    this.random = h.random ?? Math.random;
    this.now = h.now ?? Date.now;
    for (const [map, m] of Object.entries(h.maps)) {
      for (const p of m.points) {
        if (p.type !== "farm_plot") continue;
        this.plots.set(p.name, { id: p.name, map, x: p.x, y: p.y, accountId: null, ownerName: "", until: 0, tiles: emptyTiles(), dirty: false });
        const s = new PlotState();
        Object.assign(s, { map, x: p.x, y: p.y });
        h.state.plots.set(p.name, s);
      }
    }
  }

  /** Read who rents what (server start). */
  async load(now = this.now()) {
    for (const row of await getAccountStore().plots()) {
      const plot = this.plots.get(row.id);
      if (!plot) continue;
      if (row.until <= now) {
        await getAccountStore().releasePlot(row.id, row.accountId);
        continue;
      }
      Object.assign(plot, { accountId: row.accountId, ownerName: row.ownerName, until: row.until, tiles: parseCrops(row.crops) });
      this.publish(plot, now);
    }
  }

  isPlot(target: string): boolean {
    return this.plots.has(target);
  }

  plotOf(accountId: string): string | null {
    for (const p of this.plots.values()) if (p.accountId === accountId) return p.id;
    return null;
  }

  /** The middle of a plot. */
  private middle(p: Plot) {
    return { x: p.x + ((PLOT_W - 1) * 16) / 2, y: p.y + ((PLOT_H - 1) * 16) / 2 };
  }

  private near(sid: string, p: Plot): boolean {
    const me = this.h.state.players.get(sid);
    if (!me || me.map !== p.map) return false;
    const mid = this.middle(p);
    return Math.hypot(me.x - mid.x, me.y - mid.y) <= PLOT_REACH;
  }

  /** Is it yours, paid up, and are you standing at it? Rejects (and returns null) if not. */
  private mine(client: Client, id: string): { plot: Plot; account: Account } | null {
    const account = this.h.account(client.sessionId);
    const plot = this.plots.get(id);
    if (!account || !plot) {
      if (account) this.h.reject(client, "nothing there");
      return null;
    }
    if (plot.accountId !== account.id || plot.until <= this.now()) {
      this.h.reject(client, "not your plot");
      return null;
    }
    if (!this.near(client.sessionId, plot)) {
      this.h.reject(client, "too far");
      return null;
    }
    return { plot, account };
  }

  private publish(p: Plot, now: number) {
    const s = this.h.state.plots.get(p.id);
    if (!s) return;
    const season = worldTime(now).season;
    const tiles = p.tiles.map((t) => ({ crop: t.crop, stage: t.crop ? stageOf(t.crop, t.grown) : 0, wet: !!t.crop && t.water > 0 }));
    const crops = formatTiles(tiles);
    if (s.crops !== crops) s.crops = crops;
    if (s.owner !== p.ownerName) s.owner = p.ownerName;
    if (s.until !== p.until) s.until = p.until;
    const growing = p.tiles.some((t) => t.crop && stageOf(t.crop, t.grown) < RIPE);
    const resting = growing && (!p.accountId || !this.h.sessionOf(p.accountId) || p.tiles.every((t) => !t.crop || !inSeason(t.crop, season)));
    if (s.resting !== resting) s.resting = resting;
  }

  // ---------- actions ----------
  async rent(client: Client, msg: ClientMessage<"plotRent">) {
    const sid = client.sessionId;
    const account = this.h.account(sid);
    const plot = this.plots.get(msg.plot);
    if (!account) return;
    if (!plot) return this.h.reject(client, "nothing there");
    if (!this.near(sid, plot)) return this.h.reject(client, "too far");
    const now = this.now();
    const yours = plot.accountId === account.id && plot.until > now;
    // Pay at most one week ahead.
    if (yours && plot.until - now > PLOT_RENT_MS) return this.h.reject(client, "paid up");
    if (this.inFlight.has(sid)) return this.h.reject(client, "busy");
    this.inFlight.add(sid);
    try {
      const until = (yours ? plot.until : now) + PLOT_RENT_MS;
      const store = getAccountStore();
      const result = await store.rentPlot(account.id, plot.id, account.name, policy.plotRent, until, now);
      if (result !== "ok") return this.h.reject(client, result === "poor" ? "not enough coins" : result === "has" ? "one plot only" : "taken");
      void treasury().income(policy.plotRent, "plot", account.id).catch(() => undefined);
      if (!yours) plot.tiles = emptyTiles();
      Object.assign(plot, { accountId: account.id, ownerName: account.name, until, dirty: false });
      this.publish(plot, now);
      // Your first plot comes with a watering can.
      const bag = await store.inventory(account.id);
      if (!bag.some((i) => i.def === "watering_can")) await store.exchange(account.id, { give: [{ def: "watering_can", qty: 1 }], reason: "farm:can" });
      client.send("plotRented", { plot: plot.id, until, extended: yours });
      client.send("sound", { name: "coins" });
      await this.h.sendWallet(client);
      await this.h.refreshInventory(sid);
    } finally {
      this.inFlight.delete(sid);
    }
  }

  async plant(client: Client, msg: ClientMessage<"plant">) {
    const got = this.mine(client, msg.plot);
    if (!got) return;
    const { plot, account } = got;
    const sid = client.sessionId;
    const tile = plot.tiles[msg.tile]!;
    if (tile.crop) return this.h.reject(client, "already planted");
    if (!inSeason(msg.crop, worldTime(this.now()).season)) return this.h.reject(client, "out of season");
    if (this.inFlight.has(sid)) return this.h.reject(client, "busy");
    const combat = this.h.combat();
    if (!combat?.perform(sid, "planting", PLANT_MS)) return this.h.reject(client, "busy");
    this.inFlight.add(sid);
    try {
      const result = await getAccountStore().exchange(account.id, { take: [{ def: CROPS[msg.crop].seed, qty: 1 }], reason: `plant:${msg.crop}` });
      if (result !== "ok") return this.h.reject(client, "no seeds");
      if (tile.crop) return; // (can't happen: one action at a time)
      Object.assign(tile, { crop: msg.crop, grown: 0, water: 0 });
      plot.dirty = true;
      combat.practiseSkill(sid, "farming", PLANT_XP);
      this.publish(plot, this.now());
      this.h.notifyNear(plot.map, plot.x, plot.y, "farmed", { id: sid, plot: plot.id, kind: "plant", tile: msg.tile });
      await this.h.refreshInventory(sid);
    } finally {
      this.inFlight.delete(sid);
    }
  }

  async water(client: Client, msg: ClientMessage<"water">) {
    const got = this.mine(client, msg.plot);
    if (!got) return;
    const { plot, account } = got;
    const sid = client.sessionId;
    const thirsty = plot.tiles.filter((t) => t.crop && stageOf(t.crop, t.grown) < RIPE && t.water < WATER_MS / 2);
    if (!thirsty.length) return this.h.reject(client, "nothing to water");
    const bag = await getAccountStore().inventory(account.id);
    if (!bag.some((i) => i.def === "watering_can" && isBagPlace(i.place))) return this.h.reject(client, "no can");
    const combat = this.h.combat();
    if (!combat?.perform(sid, "watering", WATER_TIME_MS)) return this.h.reject(client, "busy");
    for (const t of thirsty) t.water = WATER_MS;
    plot.dirty = true;
    combat.practiseSkill(sid, "farming", WATER_XP * thirsty.length);
    this.publish(plot, this.now());
    this.h.notifyNear(plot.map, plot.x, plot.y, "farmed", { id: sid, plot: plot.id, kind: "water" });
  }

  async harvest(client: Client, msg: ClientMessage<"harvest">) {
    const got = this.mine(client, msg.plot);
    if (!got) return;
    const { plot, account } = got;
    const sid = client.sessionId;
    const ripe = plot.tiles.filter((t) => t.crop && stageOf(t.crop, t.grown) >= RIPE);
    if (!ripe.length) return this.h.reject(client, "nothing ripe");
    if (this.inFlight.has(sid)) return this.h.reject(client, "busy");
    const combat = this.h.combat();
    if (!combat?.perform(sid, "harvesting", HARVEST_MS)) return this.h.reject(client, "busy");
    this.inFlight.add(sid);
    try {
      const level = combat.skillLevel(sid, "farming");
      const give = new Map<string, number>();
      let xp = 0;
      for (const t of ripe) {
        const y = YIELDS[t.crop!];
        let qty = y.min + Math.floor(this.random() * (y.max - y.min + 1));
        for (let l = 20; l <= level; l += 20) if (this.random() < 0.5) qty += 1;
        const def = CROPS[t.crop!].produce;
        give.set(def, (give.get(def) ?? 0) + qty);
        xp += y.xp;
      }
      const grants: Grant[] = [...give.entries()].map(([def, qty]) => ({ def, qty }));
      const result = await getAccountStore().exchange(account.id, { give: grants, reason: `harvest:${plot.id}` });
      if (result !== "ok") return this.h.reject(client, result === "full" ? "bags full" : result);
      for (const t of ripe) Object.assign(t, { crop: null, grown: 0, water: 0 });
      plot.dirty = true;
      combat.practiseSkill(sid, "farming", xp);
      this.publish(plot, this.now());
      client.send("harvested", { items: grants });
      this.h.deed?.(sid, "harvest");
      this.h.notifyNear(plot.map, plot.x, plot.y, "farmed", { id: sid, plot: plot.id, kind: "harvest", items: grants.map((g) => g.def) });
      await this.h.refreshInventory(sid);
    } finally {
      this.inFlight.delete(sid);
    }
  }

  // ---------- growing ----------
  /** Once a second (or so): crops grow, rain waters them, rent runs out. */
  update(now: number) {
    const dt = this.lastTick ? Math.min(5_000, now - this.lastTick) : 0;
    this.lastTick = now;
    const season = worldTime(now).season;
    const kind = this.h.weather();
    const raining = kind === "rain" || kind === "storm";
    for (const p of this.plots.values()) {
      if (!p.accountId) continue;
      if (p.until <= now) {
        const accountId = p.accountId;
        Object.assign(p, { accountId: null, ownerName: "", until: 0, tiles: emptyTiles(), dirty: false });
        void getAccountStore().releasePlot(p.id, accountId).catch(() => undefined);
        const sid = this.h.sessionOf(accountId);
        if (sid) this.h.client(sid)?.send("plotLost", { plot: p.id });
        this.publish(p, now);
        continue;
      }
      const here = !!this.h.sessionOf(p.accountId);
      for (const t of p.tiles) {
        if (!t.crop || stageOf(t.crop, t.grown) >= RIPE) continue;
        if (raining && t.water < WATER_MS) {
          t.water = WATER_MS;
          p.dirty = true;
        }
        if (!here || !inSeason(t.crop, season) || t.water <= 0 || dt <= 0) continue;
        const step = Math.min(dt, t.water);
        t.grown = Math.min(CROPS[t.crop].growMs, t.grown + step * (this.h.growthBonus?.() ?? 1));
        t.water -= step;
        p.dirty = true;
      }
      this.publish(p, now);
    }
  }

  /** Save what's growing in plots that changed. */
  async saveDirty() {
    for (const p of this.plots.values()) {
      if (!p.dirty || !p.accountId) continue;
      p.dirty = false;
      await getAccountStore().savePlotCrops(p.id, JSON.stringify(p.tiles)).catch(() => undefined);
    }
  }

  /** For tests. */
  debugPlot(id: string): Plot | undefined {
    return this.plots.get(id);
  }
}
