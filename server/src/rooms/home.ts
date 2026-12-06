import type { Client } from "@colyseus/core";
import {
  CHEST_RANGE, HOMEWARD_CAST_MS, HOMEWARD_COOLDOWN_MS, ITEMS, RESTED_BONUS, RESTED_MS, RESTED_SLEEP_MS, TILE_SIZE, isChestPlace,
  type ClientMessage, type CollisionGrid, type FurniturePiece, type GameMap, type ItemView,
} from "@talesreach/shared";
import { getAccountStore } from "../services.js";
import type { Account } from "../db/store.js";
import { PARCEL_PLACE } from "../db/market.js";
import { placedOf, planChestPut, planChestTake, planMoveOut, planPickup, planPlace, type Placed } from "../db/home.js";
import { FurnitureState, type PlayerState, type WorldState } from "./WorldState.js";

const HOUSE_MAP = "house";
/** Rest point meaning "your own home" (inn beds use their point names). */
export const HOME_SPAWN = "home";

export interface HomeHooks {
  state(): WorldState;
  houseMap: GameMap;
  account(sid: string): Account | undefined;
  client(sid: string): Client | undefined;
  player(sid: string): PlayerState | undefined;
  sessions(): string[];
  reject(client: Client, reason: string): void;
  refreshInventory(sid: string): Promise<unknown>;
  notifyNear(sid: string, type: string, msg: unknown): void;
  /** Which house the player is in (undefined outside). */
  instance(sid: string): number | undefined;
  /** The plot of the player's own house, if they're inside it. */
  atHome(sid: string): number | undefined;
  /** In your spouse's cottage (task 3.7b): its plot and owner, so you can share the barrel. */
  household?(sid: string): { plot: number; ownerId: string } | undefined;
  ownerOf(plot: number): string | undefined;
  goHome(sid: string): "ok" | "no house" | "dormant";
  /** The player's own house, if any. */
  myHouse(sid: string): { dormant: boolean } | undefined;
  /** Seated / lying, and on what (task 3.6c: sleeping in your own bed). */
  seat(sid: string): { target: string; pose: string } | undefined;
  /** Can't travel: Wanted, held, downed, or in a fight. */
  blocked(sid: string): string | null;
  cast(sid: string): boolean;
  now?(): number;
}

interface HouseFurniture {
  owner: string;
  pieces: Placed[];
  grid: CollisionGrid;
  /** State key → item id. */
  keys: Map<string, string>;
}

/**
 * Build mode, the house chest, Rested and the Homeward charm (task 3.6c). Placed furniture is the
 * owner's items (`home:x,y`); this keeps a picture of each occupied house for everyone inside —
 * what to draw (state, filtered to that house) and where you can't walk (a collision grid per
 * house, used for movement in that house only).
 */
export class Home {
  private readonly houses = new Map<number, HouseFurniture>();
  private readonly loading = new Set<number>();
  private seq = 0;
  private readonly sleeping = new Map<string, number>();
  /** Account id → Rested until. */
  private readonly rested = new Map<string, number>();
  /** Account id → charm ready again at. */
  private readonly charmReady = new Map<string, number>();
  private readonly busy = new Set<string>();
  /** Already checked "this is your bed now" for this lie-down. */
  private readonly spawnChecked = new Set<string>();
  /** Last "you're at home" told to each player (the 🔨 Build button). */
  private readonly homeShown = new Map<string, number>();

  constructor(private readonly h: HomeHooks) {}

  private now() {
    return this.h.now?.() ?? Date.now();
  }

  // ------------------------------------------------------------------ what's in each house
  /** Movement inside a house uses its own grid (furniture blocks you). */
  gridFor(sid: string, map: string): CollisionGrid | undefined {
    if (map !== HOUSE_MAP) return undefined;
    const plot = this.h.instance(sid);
    return plot === undefined ? undefined : this.houses.get(plot)?.grid;
  }

  /** A placed chair or bed to sit on, as a seat point (names are the state keys). */
  seatPoint(sid: string, map: string, target: string): { name: string; type: string; x: number; y: number } | undefined {
    const plot = map === HOUSE_MAP ? this.h.instance(sid) : undefined;
    const house = plot === undefined ? undefined : this.houses.get(plot);
    const itemId = house?.keys.get(target);
    const p = itemId ? house!.pieces.find((q) => q.id === itemId) : undefined;
    if (!p || (p.piece.use !== "seat" && p.piece.use !== "bed")) return undefined;
    return { name: target, type: p.piece.use === "bed" ? "bed" : "seat_s", x: p.x * TILE_SIZE + 8, y: p.y * TILE_SIZE + 8 };
  }

  /** Is there a workstation of this kind placed near the player (in the house they're in)? */
  stationNear(p: PlayerState, sid: string, station: string, range: number): boolean {
    if (p.map !== HOUSE_MAP) return false;
    const plot = this.h.instance(sid);
    const house = plot === undefined ? undefined : this.houses.get(plot);
    return !!house?.pieces.some((q) => q.piece.use === station && Math.hypot(this.centre(q).x - p.x, this.centre(q).y - p.y) <= range + 8);
  }

  private centre(q: Placed) {
    return { x: (q.x + q.piece.w / 2) * TILE_SIZE, y: (q.y + q.piece.h / 2) * TILE_SIZE };
  }

  /** Load (or reload) a house's furniture from its owner's items. */
  async loadHouse(plot: number) {
    const owner = this.h.ownerOf(plot);
    if (!owner) return this.drop(plot);
    this.loading.add(plot);
    try {
      const items = await getAccountStore().inventory(owner);
      this.show(plot, owner, placedOf(items));
    } finally {
      this.loading.delete(plot);
    }
  }

  private drop(plot: number) {
    const house = this.houses.get(plot);
    if (!house) return;
    for (const key of house.keys.keys()) this.h.state().furniture.delete(key);
    this.houses.delete(plot);
  }

  private show(plot: number, owner: string, pieces: Placed[]) {
    const old = this.houses.get(plot);
    const keys = new Map<string, string>();
    // Keep the keys of pieces that didn't move, so clients don't redraw everything.
    const oldByItem = new Map([...(old?.keys ?? new Map<string, string>())].map(([k, id]) => [id, k]));
    for (const p of pieces) {
      let key = oldByItem.get(p.id);
      const s = key ? this.h.state().furniture.get(key) : undefined;
      if (!key || !s) {
        key = `fu_${++this.seq}`;
        const f = new FurnitureState();
        Object.assign(f, { map: HOUSE_MAP, inst: plot, x: p.x * TILE_SIZE, y: p.y * TILE_SIZE, def: p.def });
        this.h.state().furniture.set(key, f);
      } else Object.assign(s, { x: p.x * TILE_SIZE, y: p.y * TILE_SIZE, def: p.def });
      keys.set(key, p.id);
    }
    for (const [key] of old?.keys ?? []) if (!keys.has(key)) this.h.state().furniture.delete(key);
    const base = this.h.houseMap.grid;
    const grid: CollisionGrid = { ...base, blocked: new Uint8Array(base.blocked) };
    for (const p of pieces) {
      if (!p.piece.solid) continue;
      for (let y = p.y; y < p.y + p.piece.h; y++) for (let x = p.x; x < p.x + p.piece.w; x++) grid.blocked[y * grid.width + x] = 1;
    }
    this.houses.set(plot, { owner, pieces, grid, keys });
  }

  /** Once a second: load houses people are in; forget empty ones; Rested from sleeping at home. */
  update() {
    const occupied = new Set<number>();
    for (const sid of this.h.sessions()) {
      const plot = this.h.instance(sid);
      if (plot !== undefined) occupied.add(plot);
    }
    for (const plot of occupied) {
      const house = this.houses.get(plot);
      if ((!house || house.owner !== this.h.ownerOf(plot)) && !this.loading.has(plot)) void this.loadHouse(plot).catch(() => undefined);
    }
    for (const plot of [...this.houses.keys()]) if (!occupied.has(plot)) this.drop(plot);
    for (const sid of this.h.sessions()) {
      const home = this.h.atHome(sid) !== undefined;
      const shared = !home && this.h.household?.(sid) !== undefined;
      const key = home ? 1 : shared ? 2 : 0;
      if (this.homeShown.get(sid) === key) continue;
      this.homeShown.set(sid, key);
      this.h.client(sid)?.send("atHome", { home, shared });
    }
    this.sleep();
  }

  // ------------------------------------------------------------------ build mode
  /** Can this piece go at (x, y) in this house? */
  private fits(plot: number, piece: FurniturePiece, x: number, y: number, placed: Placed[], ignore?: string): boolean {
    const map = this.h.houseMap;
    const g = map.grid;
    const blocked = (tx: number, ty: number) => tx < 0 || ty < 0 || tx >= g.width || ty >= g.height || g.blocked[ty * g.width + tx] === 1;
    const tiles: [number, number][] = [];
    for (let ty = y; ty < y + piece.h; ty++) for (let tx = x; tx < x + piece.w; tx++) tiles.push([tx, ty]);
    const T = TILE_SIZE;
    const pointOn = (tx: number, ty: number) => map.points.some((pt) => Math.floor(pt.x / T) === tx && Math.floor(pt.y / T) === ty);
    const entry = map.points.find((pt) => pt.name === "house_entry");
    const ex = entry ? Math.floor(entry.x / T) : -1;
    const ey = entry ? Math.floor(entry.y / T) : -1;
    for (const [tx, ty] of tiles) {
      if (piece.layer === "wall") {
        // On the wall face just above the floor.
        if (!blocked(tx, ty) || blocked(tx, ty + 1)) return false;
      } else {
        if (blocked(tx, ty) || pointOn(tx, ty)) return false;
        // Keep the way in clear.
        if (Math.abs(tx - ex) <= 1 && ty >= ey - 1) return false;
      }
    }
    const overlaps = (q: Placed) =>
      q.id !== ignore && q.piece.layer === piece.layer && x < q.x + q.piece.w && q.x < x + piece.w && y < q.y + q.piece.h && q.y < y + piece.h;
    if (placed.some(overlaps)) return false;
    // Nobody standing where something solid would go.
    if (piece.solid) {
      for (const sid of this.h.sessions()) {
        const p = this.h.player(sid);
        if (!p || p.map !== HOUSE_MAP || this.h.instance(sid) !== plot) continue;
        if (tiles.some(([tx, ty]) => Math.floor(p.x / T) === tx && Math.floor(p.y / T) === ty)) return false;
      }
    }
    return true;
  }

  async place(client: Client, msg: ClientMessage<"furniturePlace">) {
    const sid = client.sessionId;
    const account = this.h.account(sid);
    const plot = this.h.atHome(sid);
    if (!account) return;
    if (plot === undefined) return this.h.reject(client, "not your home");
    if (this.busy.has(sid)) return this.h.reject(client, "busy");
    this.busy.add(sid);
    try {
      const result = await getAccountStore().rearrange(account.id, (have) => planPlace(account.id, have, msg.item, msg.x, msg.y, (piece, x, y, placed) => this.fits(plot, piece, x, y, placed)));
      if (result !== "ok") return this.h.reject(client, result === "blocked" ? "can't place there" : result);
      await this.loadHouse(plot);
      await this.h.refreshInventory(sid);
      const key = [...(this.houses.get(plot)?.keys ?? [])].find(([, id]) => {
        const p = this.houses.get(plot)!.pieces.find((q) => q.id === id);
        return p && p.x === msg.x && p.y === msg.y;
      })?.[0];
      this.h.notifyNear(sid, "placed", { key, by: sid });
    } finally {
      this.busy.delete(sid);
    }
  }

  async pickup(client: Client, msg: ClientMessage<"furniturePickup">) {
    const sid = client.sessionId;
    const account = this.h.account(sid);
    const plot = this.h.atHome(sid);
    if (!account) return;
    if (plot === undefined) return this.h.reject(client, "not your home");
    const itemId = this.houses.get(plot)?.keys.get(msg.id);
    if (!itemId) return this.h.reject(client, "missing");
    if (this.busy.has(sid)) return this.h.reject(client, "busy");
    this.busy.add(sid);
    try {
      const result = await getAccountStore().rearrange(account.id, (have) => planPickup(account.id, have, itemId));
      if (result !== "ok") return this.h.reject(client, result);
      this.h.notifyNear(sid, "pickedUp", { key: msg.id, by: sid });
      await this.loadHouse(plot);
      await this.h.refreshInventory(sid);
    } finally {
      this.busy.delete(sid);
    }
  }

  // ------------------------------------------------------------------ the house chest
  /** The cottage whose barrel this player may use: their own, or their spouse's (task 3.7b). */
  private chestHouse(sid: string): { plot: number; ownerId: string } | undefined {
    const own = this.h.atHome(sid);
    const account = this.h.account(sid);
    if (own !== undefined && account) return { plot: own, ownerId: account.id };
    return this.h.household?.(sid);
  }

  private nearChest(sid: string): boolean {
    const plot = this.chestHouse(sid)?.plot;
    const p = this.h.player(sid);
    const house = plot === undefined ? undefined : this.houses.get(plot);
    return !!p && !!house?.pieces.some((q) => q.piece.use === "chest" && Math.hypot(this.centre(q).x - p.x, this.centre(q).y - p.y) <= CHEST_RANGE);
  }

  async openChest(client: Client) {
    const sid = client.sessionId;
    const account = this.h.account(sid);
    const house = this.chestHouse(sid);
    if (!account) return;
    if (!house) return this.h.reject(client, "not your home");
    if (!this.nearChest(sid)) return this.h.reject(client, "no chest here");
    const items = await getAccountStore().inventory(house.ownerId);
    client.send("houseChest", { items: items.filter((i) => isChestPlace(i.place)).sort((a, b) => chestSlot(a) - chestSlot(b)) });
  }

  async chest(client: Client, msg: ClientMessage<"chestPut"> | ClientMessage<"chestTake">, put: boolean) {
    const sid = client.sessionId;
    const account = this.h.account(sid);
    const house = this.chestHouse(sid);
    if (!account) return;
    if (!house) return this.h.reject(client, "not your home");
    if (!this.nearChest(sid)) return this.h.reject(client, "no chest here");
    if (this.busy.has(sid)) return this.h.reject(client, "busy");
    this.busy.add(sid);
    try {
      const result =
        house.ownerId === account.id
          ? await getAccountStore().rearrange(account.id, (have) => (put ? planChestPut(account.id, have, msg.item) : planChestTake(account.id, have, msg.item)))
          : await getAccountStore().householdChestMove(house.ownerId, account.id, msg.item, put);
      if (result !== "ok") this.h.reject(client, result);
      else client.send("sound", { name: put ? "cloth" : "select" });
      await this.h.refreshInventory(sid);
      await this.openChest(client);
    } finally {
      this.busy.delete(sid);
    }
  }

  /** Giving a house up: furniture and the chest go to your parcels at the Trading Post. */
  async movedOut(ownerId: string, plot: number) {
    await getAccountStore().rearrange(ownerId, (have) => planMoveOut(ownerId, have, PARCEL_PLACE));
    this.drop(plot);
  }

  // ------------------------------------------------------------------ Rested
  private sleep() {
    const now = this.now();
    for (const sid of this.h.sessions()) {
      const seat = this.h.seat(sid);
      const plot = this.h.atHome(sid);
      const inBed = seat?.pose === "lying" && plot !== undefined;
      if (!inBed) {
        this.sleeping.delete(sid);
        this.spawnChecked.delete(sid);
        continue;
      }
      const since = this.sleeping.get(sid) ?? now;
      if (!this.spawnChecked.has(sid)) {
        this.spawnChecked.add(sid);
        this.setSpawn(sid);
      }
      this.sleeping.set(sid, since);
      if (now - since < RESTED_SLEEP_MS) continue;
      const account = this.h.account(sid);
      if (!account) continue;
      const already = (this.rested.get(account.id) ?? 0) - now > RESTED_MS - 60_000;
      if (already) continue;
      this.rested.set(account.id, now + RESTED_MS);
      this.h.client(sid)?.send("rested", { until: now + RESTED_MS, bonus: RESTED_BONUS });
      this.h.notifyNear(sid, "restedGlow", { id: sid });
    }
  }

  /** Lying down in your own bed makes home where you wake up after falling (owner request). */
  private setSpawn(sid: string) {
    const account = this.h.account(sid);
    if (!account) return;
    void (async () => {
      const store = getAccountStore();
      if ((await store.wallet(account.id)).restPoint === HOME_SPAWN) return;
      await store.setRestPoint(account.id, HOME_SPAWN);
      this.h.client(sid)?.send("notice", { text: "🛏️ This is your bed now: if you fall, you'll wake up here at home." });
    })().catch(() => undefined);
  }

  /** Practice multiplier for a player. */
  bonus(sid: string): number {
    const account = this.h.account(sid);
    return account && (this.rested.get(account.id) ?? 0) > this.now() ? RESTED_BONUS : 1;
  }

  join(sid: string) {
    const account = this.h.account(sid);
    const until = account ? (this.rested.get(account.id) ?? 0) : 0;
    if (until > this.now()) this.h.client(sid)?.send("rested", { until, bonus: RESTED_BONUS });
  }

  leave(sid: string) {
    this.homeShown.delete(sid);
    this.spawnChecked.delete(sid);
    this.sleeping.delete(sid);
    this.busy.delete(sid);
  }

  // ------------------------------------------------------------------ the Homeward charm
  /** Used from the bags (the item stays: it needs a rest between uses). */
  homeward(client: Client, item: ItemView) {
    const sid = client.sessionId;
    const account = this.h.account(sid);
    if (!account || ITEMS[item.def]?.use !== "homeward") return;
    const now = this.now();
    const ready = this.charmReady.get(account.id) ?? 0;
    if (ready > now) return client.send("homewardWait", { ms: ready - now });
    const house = this.h.myHouse(sid);
    if (!house) return this.h.reject(client, "no house");
    if (house.dormant) return this.h.reject(client, "house dormant");
    const why = this.h.blocked(sid);
    if (why) return this.h.reject(client, why);
    if (this.h.atHome(sid) !== undefined) return this.h.reject(client, "already home");
    if (!this.h.cast(sid)) return this.h.reject(client, "busy");
    this.h.notifyNear(sid, "homewardCast", { id: sid });
    this.charmReady.set(account.id, now + HOMEWARD_COOLDOWN_MS);
    setTimeout(() => {
      if (!this.h.player(sid) || this.h.blocked(sid)) return;
      const r = this.h.goHome(sid);
      if (r !== "ok") {
        this.charmReady.delete(account.id);
        return this.h.reject(client, r === "dormant" ? "house dormant" : "no house");
      }
      this.h.notifyNear(sid, "waystoneArrive", { id: sid });
    }, HOMEWARD_CAST_MS);
  }
}

const chestSlot = (i: ItemView) => Number(i.place.split(":")[1]);
