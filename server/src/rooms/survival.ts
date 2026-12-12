import type { Client } from "@colyseus/core";
import {
  CAMP_MS,
  COOK_MS,
  FIRE_WARM_RANGE,
  FULL_NEEDS,
  INDOOR_MAPS,
  ITEMS,
  RECIPES_COOK,
  isBagPlace,
  needEffects,
  needStates,
  tickNeeds,
  warmthTarget,
  worldTime,
  zoneAt,
  type Climate,
  type ClientMessage,
  type GameMap,
  type ItemView,
  type Needs,
  type WeatherKind,
} from "@talesreach/shared";
import { getAccountStore } from "../services.js";
import type { Account } from "../db/store.js";
import type { Combat } from "./combat.js";
import { CampState, type PlayerState, type WorldState } from "./WorldState.js";

/** How close you must stand to a well or a pond bank to drink. */
export const DRINK_RANGE = 30;
/** How long eating, drinking and pitching a camp take (you stand still). */
export const EAT_MS = 1200;
export const DRINK_MS = 1500;
export const PITCH_MS = 2500;
/** While learning the controls, needs never drop below this (but a need already lower doesn't jump up). */
export const LEARNING_FLOOR = 50;
/** A drink from a well or pond quenches this much thirst. */
export const DRINK_AMOUNT = 50;
/** Camps can't be pitched this close to another camp. */
export const CAMP_GAP = 96;
/** The camp's fire sits this far to the right of its tent. */
export const CAMP_FIRE_OFFSET = { x: 16, y: 2 };
/** Needs move on once a second; the owner hears about them every two. */
const TICK_MS = 1000;
const SEND_MS = 2000;
/** Practice for cooking one thing and for pitching a camp. */
const COOK_XP = 14;
const CAMP_XP = 20;
/** How wet each weather is (0 = dry). */
const WETNESS: Partial<Record<WeatherKind, number>> = { rain: 0.7, storm: 1, snow: 0.5 };

export interface SurvivalHooks {
  /** Someone ate (the main story's lessons count it). */
  ate?(sessionId: string): void;
  /** Still in the beginner's lessons: hunger and thirst never fall below half (play-test: young players). */
  learning?(sessionId: string): boolean;
  /** The Homeward charm (task 3.6c). */
  homeward?(client: Client, item: ItemView): void;
  /** Riding: how much faster the mount carries you (1 on foot). */
  mountSpeed?(sessionId: string): number;
  state: WorldState;
  maps: Record<string, GameMap>;
  account(sessionId: string): Account | undefined;
  client(sessionId: string): Client | undefined;
  reject(client: Client, reason: string): void;
  combat(): Combat | null;
  weather(map?: string): WeatherKind;
  /** Send the player their fresh bags. */
  refreshInventory(sessionId: string): Promise<unknown>;
  notifyNear(map: string, x: number, y: number, type: string, msg: unknown): void;
}

interface Cooking {
  itemId: string;
  def: string;
  start: number;
  at: number;
}

/**
 * Survival (task 2.8): hunger, thirst and warmth for every player, eating and drinking,
 * cooking at fires and pitching camps. Clients only ask ("eat this", "drink", "cook this",
 * "use my camping kit"); the server checks where they stand and what they own, and decides.
 */
export class Survival {
  private readonly needs = new Map<string, Needs>();
  private readonly lastSent = new Map<string, number>();
  private readonly cooking = new Map<string, Cooking>();
  /** Players with a request in flight (one at a time: no double eating with fast taps). */
  private readonly inFlight = new Set<string>();
  /** Each account's camp (one each; pitching a new one packs the old away). */
  private readonly campOf = new Map<string, string>();
  private nextTick = 0;
  private nextCampId = 1;

  constructor(private readonly h: SurvivalHooks) {}

  // ---------- joining and leaving ----------
  async join(sid: string) {
    const account = this.h.account(sid);
    const saved = account ? await getAccountStore().needs(account.id) : null;
    this.needs.set(sid, { ...(saved ?? FULL_NEEDS) });
    this.apply(sid, Date.now());
  }

  /** The player left: their needs (to save; they pause while logged out). */
  leave(sid: string): Needs | undefined {
    const n = this.needs.get(sid);
    this.needs.delete(sid);
    this.lastSent.delete(sid);
    this.cooking.delete(sid);
    this.inFlight.delete(sid);
    return n;
  }

  needsOf(sid: string): Needs | undefined {
    const n = this.needs.get(sid);
    return n ? { ...n } : undefined;
  }

  /** Set needs directly (tests, and later admin tools). */
  setNeeds(sid: string, n: Needs) {
    if (this.needs.has(sid)) this.needs.set(sid, { ...n });
    this.apply(sid, Date.now());
  }

  /** Walking speed multiplier (1 = normal): needs slow you, a mount speeds you up. */
  speed(sid: string): number {
    const n = this.needs.get(sid);
    return (n ? needEffects(n).speed : 1) * (this.h.mountSpeed?.(sid) ?? 1);
  }

  /** Something changed the speed (got on or off a mount): update the shared state now. */
  refresh(sid: string) {
    this.apply(sid, Date.now());
  }

  /** Everyone's needs, for the periodic save. */
  all(): [string, Needs][] {
    return [...this.needs.entries()].map(([sid, n]) => [sid, { ...n }]);
  }

  // ---------- the clock ----------
  update(now = Date.now()) {
    for (const [sid, c] of this.cooking) if (now >= c.at) void this.finishCooking(sid, c, now);
    if (now < this.nextTick) return;
    const dt = this.nextTick ? Math.min(5, (now - this.nextTick + TICK_MS) / 1000) : 1;
    this.nextTick = now + TICK_MS;
    this.h.state.camps.forEach((camp, id) => {
      if (now >= camp.until) this.removeCamp(id);
    });
    for (const [sid, n] of this.needs) {
      const p = this.h.state.players.get(sid);
      if (!p) continue;
      const next = tickNeeds(n, this.climate(sid, p, now), dt);
      if (this.h.learning?.(sid)) for (const k of ["hunger", "thirst", "warmth"] as const) next[k] = Math.max(next[k], Math.min(n[k], LEARNING_FLOOR));
      this.needs.set(sid, next);
      this.apply(sid, now);
    }
  }

  /** What the weather, the hour, the place and your clothes mean for your warmth. */
  climate(sid: string, p: PlayerState, now = Date.now()): Climate {
    const indoors = INDOOR_MAPS.includes(p.map);
    const t = worldTime(now);
    const kind = this.h.weather(p.map);
    return {
      indoors,
      darkness: t.darkness,
      season: t.season,
      wet: indoors ? 0 : (WETNESS[kind] ?? 0),
      snow: !indoors && kind === "snow",
      nearFire: this.fireNear(p.map, p.x, p.y, FIRE_WARM_RANGE) !== null,
      clothing: this.h.combat()?.clothingWarmth(sid) ?? 0,
    };
  }

  /** Copy needs into the fight code and the shared state; tell the owner now and then. */
  private apply(sid: string, now: number, force = false) {
    const n = this.needs.get(sid);
    const p = this.h.state.players.get(sid);
    if (!n || !p) return;
    const e = needEffects(n);
    this.h.combat()?.setNeedEffects(sid, e);
    p.needs = needStates(n).join(",");
    p.speed = Math.round(this.speed(sid) * 100);
    if (!force && now - (this.lastSent.get(sid) ?? 0) < SEND_MS) return;
    this.lastSent.set(sid, now);
    const c = this.climate(sid, p, now);
    this.h.client(sid)?.send("needs", {
      hunger: Math.round(n.hunger),
      thirst: Math.round(n.thirst),
      warmth: Math.round(n.warmth),
      target: Math.round(warmthTarget(c)),
      fire: c.nearFire,
      water: this.waterNear(p.map, p.x, p.y),
    });
  }

  // ---------- places ----------
  /** The nearest fire (campfire, hearth or a camp's fire) within `range`, or null. */
  fireNear(mapName: string, x: number, y: number, range: number): { x: number; y: number } | null {
    const map = this.h.maps[mapName];
    let best: { x: number; y: number; d: number } | null = null;
    const consider = (fx: number, fy: number) => {
      const d = Math.hypot(fx - x, fy - y);
      if (d <= range && (!best || d < best.d)) best = { x: fx, y: fy, d };
    };
    for (const pt of map?.points ?? []) if (pt.type === "campfire" || pt.name === "fireplace") consider(pt.x, pt.y);
    this.h.state.camps.forEach((c) => {
      if (c.map === mapName) consider(c.x + CAMP_FIRE_OFFSET.x, c.y + CAMP_FIRE_OFFSET.y);
    });
    return best;
  }

  /** Is there a well or a pond bank to drink from here? */
  waterNear(mapName: string, x: number, y: number): boolean {
    const map = this.h.maps[mapName];
    return !!map?.points.some((pt) => (pt.type === "well" || pt.type === "water") && Math.hypot(pt.x - x, pt.y - y) <= DRINK_RANGE);
  }

  /** Where an account's camp is (if it still burns): they wake there after falling. */
  campSpot(accountId: string): { map: string; x: number; y: number } | null {
    const id = this.campOf.get(accountId);
    const camp = id ? this.h.state.camps.get(id) : undefined;
    if (!camp || camp.until <= Date.now()) return null;
    return { map: camp.map, x: camp.x, y: camp.y + 14 };
  }

  /** Why a camp can't go here (or null if it can). */
  campProblem(p: PlayerState): string | null {
    if (INDOOR_MAPS.includes(p.map)) return "not indoors";
    const map = this.h.maps[p.map];
    if (!map) return "not here";
    const zone = zoneAt(map, p.x, p.y);
    if (zone?.name === "town") return "not in town";
    let crowded = false;
    this.h.state.camps.forEach((c) => {
      if (c.map === p.map && Math.hypot(c.x - p.x, c.y - p.y) < CAMP_GAP) crowded = true;
    });
    if (crowded) return "camp too close";
    return null;
  }

  private removeCamp(id: string) {
    const camp = this.h.state.camps.get(id);
    if (!camp) return;
    this.h.notifyNear(camp.map, camp.x, camp.y, "campGone", { id });
    this.h.state.camps.delete(id);
    for (const [acc, cid] of this.campOf) if (cid === id) this.campOf.delete(acc);
  }

  // ---------- messages ----------
  /** Eat or drink something from your bags, or use a tool (pitch a camp). */
  async useItem(client: Client, msg: ClientMessage<"useItem">) {
    const sid = client.sessionId;
    const account = this.h.account(sid);
    const p = this.h.state.players.get(sid);
    const n = this.needs.get(sid);
    if (!account || !p || !n) return;
    if (this.inFlight.has(sid) || this.cooking.has(sid)) return this.h.reject(client, "busy");
    const item = (await getAccountStore().inventory(account.id)).find((i) => i.id === msg.id);
    const def = item ? ITEMS[item.def] : undefined;
    if (!item || !def || !isBagPlace(item.place)) return this.h.reject(client, "missing");
    const combat = this.h.combat();
    if (def.food) {
      const f = def.food;
      const hurt = combat?.needsRestoring(sid, f.heal ?? 0, f.stamina ?? 0) ?? false;
      const helps = (f.hunger && n.hunger < 98) || (f.thirst && n.thirst < 98) || (f.warmth && n.warmth < 98) || hurt;
      if (!helps) return this.h.reject(client, "not hungry");
      if (!combat?.perform(sid, "eating", EAT_MS)) return this.h.reject(client, "busy");
      await this.consume(client, account, item.id, (d) => d === item.def, "eaten", undefined, () => this.nourish(client, item.def));
      return;
    }
    if (def.use === "homeward") return this.h.homeward?.(client, item);
    if (def.use === "camp") {
      const problem = this.campProblem(p);
      if (problem) return this.h.reject(client, problem);
      if (!combat?.perform(sid, "camping", PITCH_MS)) return this.h.reject(client, "busy");
      const spot = { map: p.map, x: p.x, y: p.y };
      await this.consume(client, account, item.id, (d) => ITEMS[d]?.use === "camp", "camp", undefined, () => {
        const old = this.campOf.get(account.id);
        if (old) this.removeCamp(old);
        const id = `camp_${this.nextCampId++}`;
        const camp = new CampState();
        // The tent goes just behind you (you stand in front of it, by the fire).
        Object.assign(camp, { owner: p.name, map: spot.map, x: spot.x - 8, y: spot.y - 14, until: Date.now() + CAMP_MS });
        this.h.state.camps.set(id, camp);
        this.campOf.set(account.id, id);
        combat.practiseSkill(sid, "camping", CAMP_XP);
        this.h.notifyNear(spot.map, spot.x, spot.y, "campPitched", { id, by: sid });
        client.send("sound", { name: "cloth" });
      });
      return;
    }
    this.h.reject(client, "can't use");
  }

  /** One portion's worth of food (from your bags, or a dish served at an inn table). */
  nourish(client: Client, def: string) {
    const sid = client.sessionId;
    const f = ITEMS[def]?.food;
    const now = this.needs.get(sid);
    const p = this.h.state.players.get(sid);
    if (!f || !now || !p) return;
    this.h.ate?.(sid);
    this.needs.set(sid, {
      hunger: Math.min(100, now.hunger + (f.hunger ?? 0)),
      thirst: Math.min(100, now.thirst + (f.thirst ?? 0)),
      warmth: Math.min(100, now.warmth + (f.warmth ?? 0)),
    });
    // Potions (task 3.2): health and stamina come back at once.
    if (f.heal || f.stamina) this.h.combat()?.restore(sid, f.heal ?? 0, f.stamina ?? 0);
    this.h.notifyNear(p.map, p.x, p.y, "ate", { id: sid, def });
    client.send("sound", { name: "eat" });
  }

  /** Not too full to eat this? (Same rule as eating from your bags.) */
  wouldHelp(sid: string, def: string): boolean {
    const f = ITEMS[def]?.food;
    const n = this.needs.get(sid);
    if (!f || !n) return false;
    const hurt = this.h.combat()?.needsRestoring(sid, f.heal ?? 0, f.stamina ?? 0) ?? false;
    return !!((f.hunger && n.hunger < 98) || (f.thirst && n.thirst < 98) || (f.warmth && n.warmth < 98) || hurt);
  }

  /** Drink from the well or pond you're standing at. */
  drink(client: Client) {
    const sid = client.sessionId;
    const p = this.h.state.players.get(sid);
    const n = this.needs.get(sid);
    if (!p || !n) return;
    if (!this.waterNear(p.map, p.x, p.y)) return this.h.reject(client, "no water");
    if (n.thirst >= 98) return this.h.reject(client, "not thirsty");
    if (this.cooking.has(sid) || !this.h.combat()?.perform(sid, "drinking", DRINK_MS)) return this.h.reject(client, "busy");
    this.needs.set(sid, { ...n, thirst: Math.min(100, n.thirst + DRINK_AMOUNT) });
    this.apply(sid, Date.now(), true);
    this.h.notifyNear(p.map, p.x, p.y, "drank", { id: sid });
    client.send("sound", { name: "drink" });
  }

  /** Cook one raw thing at the fire you're standing at (takes a moment; a hit spoils it). */
  async cook(client: Client, msg: ClientMessage<"cook">) {
    const sid = client.sessionId;
    const account = this.h.account(sid);
    const p = this.h.state.players.get(sid);
    if (!account || !p) return;
    if (this.inFlight.has(sid) || this.cooking.has(sid)) return this.h.reject(client, "busy");
    if (!this.fireNear(p.map, p.x, p.y, FIRE_WARM_RANGE)) return this.h.reject(client, "no fire");
    this.inFlight.add(sid);
    try {
      const item = (await getAccountStore().inventory(account.id)).find((i) => i.id === msg.id);
      if (!item || !isBagPlace(item.place)) return this.h.reject(client, "missing");
      if (!RECIPES_COOK[item.def]) return this.h.reject(client, "can't cook");
      const now = Date.now();
      if (!this.h.combat()?.perform(sid, "cooking", COOK_MS, now)) return this.h.reject(client, "busy");
      this.cooking.set(sid, { itemId: item.id, def: item.def, start: now, at: now + COOK_MS });
    } finally {
      this.inFlight.delete(sid);
    }
  }

  private async finishCooking(sid: string, c: Cooking, now: number) {
    if (this.cooking.get(sid) !== c) return;
    this.cooking.delete(sid);
    const client = this.h.client(sid);
    const account = this.h.account(sid);
    const p = this.h.state.players.get(sid);
    const combat = this.h.combat();
    if (!client || !account || !p || !combat) return;
    // Hit while cooking, wandered off or the fire went out: nothing cooked, nothing lost.
    if (combat.lastHitAt(sid) >= c.start || combat.isDowned(sid)) return this.h.reject(client, "cooking spoiled");
    if (!this.fireNear(p.map, p.x, p.y, FIRE_WARM_RANGE)) return this.h.reject(client, "no fire");
    const into = RECIPES_COOK[c.def];
    if (!into) return;
    await this.consume(client, account, c.itemId, (d) => d === c.def, "cooked", into, () => {
      combat.practiseSkill(sid, "cooking", COOK_XP);
      client.send("cooked", { def: into });
      client.send("sound", { name: "sizzle" });
    });
    void now;
  }

  /** Use up one item in a transaction; on success run `done` and send the fresh bags. */
  private async consume(client: Client, account: Account, itemId: string, allowed: (def: string) => boolean, reason: string, into: string | undefined, done: () => void) {
    const sid = client.sessionId;
    this.inFlight.add(sid);
    try {
      const res = await getAccountStore().consumeItem(account.id, itemId, allowed, reason, into);
      if (res.result !== "ok") this.h.reject(client, res.result === "full" ? "bags full" : res.result);
      else done();
      this.apply(sid, Date.now(), true);
      await this.h.refreshInventory(sid);
    } finally {
      this.inFlight.delete(sid);
    }
  }
}
