import type { Client } from "@colyseus/core";
import {
  FISH_MS,
  GATHER_MS,
  INTERACT_RANGE,
  NODE_INFO,
  ITEMS,
  QUALITY_NAMES,
  RECIPE_BY_ID,
  STATION_ACTION,
  STATION_RANGE,
  failChance,
  rollQuality,
  isBagPlace,
  nodeKind,
  type ClientMessage,
  type GameMap,
  type NodeKind,
  type Recipe,
} from "@talesreach/shared";
import { getAccountStore } from "../services.js";
import type { Account } from "../db/store.js";
import type { Grant } from "../db/inventory.js";
import { FISHING, NODES, bonusPerLevels } from "../world/gathering.js";
import type { Combat } from "./combat.js";
import { NodeState, type PlayerState, type WorldState } from "./WorldState.js";

/** How close you must be to a gathering spot, a pond bank or the anvil. */
export const NODE_RANGE = INTERACT_RANGE + 8;
export const FISH_RANGE = 30;
export const ANVIL_CRAFT_RANGE = INTERACT_RANGE + 8;

export interface CraftingHooks {
  /** Something was gathered (the main story's lessons count it). */
  gathered?(sessionId: string): void;
  /** A foraging companion's chance of one extra find (docs/MOUNTS_AND_KIN.md). */
  forageBonus?(sessionId: string): number;
  /** A workstation placed at home (task 3.6c). */
  homeStation?(p: PlayerState, station: string, range: number): boolean;
  state: WorldState;
  maps: Record<string, GameMap>;
  account(sessionId: string): Account | undefined;
  client(sessionId: string): Client | undefined;
  reject(client: Client, reason: string): void;
  combat(): Combat | null;
  /** Is there a fire within reach of (x, y)? (campfires, the hearth, camps) */
  fireNear(map: string, x: number, y: number): boolean;
  refreshInventory(sessionId: string): Promise<unknown>;
  notifyNear(map: string, x: number, y: number, type: string, msg: unknown): void;
  random?: () => number;
  /** Character name (signed on Masterwork pieces). */
  nameOf?(sessionId: string): string;
  /** A Masterwork brings fame (task 3.3). */
  deed?(sessionId: string, deed: "masterwork"): void;
}

/** Something a player is busy doing (it finishes in `update`). */
type Job =
  | { kind: "gather"; node: string; start: number; at: number; map: string }
  | { kind: "fish"; spot: string; start: number; at: number; map: string }
  | { kind: "craft"; recipe: Recipe; start: number; at: number; map: string };

/**
 * Gathering and crafting (task 2.9). Players ask to gather a spot, fish at a bank or make a
 * recipe; the server checks they're close, have what it takes and are skilled enough, makes
 * them stand still for a moment (a hit spoils it), then rolls what they get (secret tables in
 * world/gathering.ts) and changes their bags in one logged transaction.
 */
export class Crafting {
  private readonly jobs = new Map<string, Job>();
  private readonly nodeDefs = new Map<string, { kind: NodeKind; regrowAt: number }>();
  private readonly random: () => number;
  private readonly busy = new Set<string>();

  constructor(private readonly h: CraftingHooks) {
    this.random = h.random ?? Math.random;
    for (const [mapName, map] of Object.entries(h.maps)) this.addMap(mapName, map);
  }

  /** A map's gathering spots (at start, and when a generated region is first visited). */
  addMap(mapName: string, map: GameMap) {
    for (const p of map.points) {
      const kind = nodeKind(p.name);
      if (!kind || p.type !== `node_${kind}` || this.nodeDefs.has(p.name)) continue;
      const s = new NodeState();
      Object.assign(s, { kind, map: mapName, x: p.x, y: p.y, left: NODES[kind].charges, max: NODES[kind].charges });
      this.h.state.nodes.set(p.name, s);
      this.nodeDefs.set(p.name, { kind, regrowAt: 0 });
    }
  }

  isNode(name: string) {
    return this.nodeDefs.has(name);
  }

  /** Is this a pond bank you could fish at? */
  isFishingSpot(name: string): boolean {
    return /^water_\d+$/.test(name);
  }

  // ---------- the clock ----------
  update(now = Date.now()) {
    for (const [sid, job] of this.jobs) if (now >= job.at) void this.finish(sid, job);
    for (const [id, n] of this.nodeDefs) {
      const s = this.h.state.nodes.get(id);
      if (!s || s.left >= s.max || !n.regrowAt || now < n.regrowAt) continue;
      s.left += 1;
      n.regrowAt = s.left < s.max ? now + NODES[n.kind].regrowMs : 0;
    }
  }

  /** The player left or went through a door: whatever they were doing stops. */
  cancel(sid: string) {
    this.jobs.delete(sid);
  }

  // ---------- requests ----------
  /** Gather from a spot (via "interact" with its name). */
  gather(client: Client, name: string, now = Date.now()) {
    const sid = client.sessionId;
    const p = this.h.state.players.get(sid);
    const node = this.h.state.nodes.get(name);
    const def = this.nodeDefs.get(name);
    if (!p || !node || !def) return this.h.reject(client, "nothing there");
    if (node.map !== p.map || Math.hypot(node.x - p.x, node.y - p.y) > NODE_RANGE) return this.h.reject(client, "too far");
    if (node.left <= 0) return this.h.reject(client, "picked clean");
    if (this.jobs.has(sid) || this.busy.has(sid)) return this.h.reject(client, "busy");
    const action = NODE_INFO[def.kind].action;
    if (!this.h.combat()?.perform(sid, action, GATHER_MS, now)) return this.h.reject(client, "busy");
    this.jobs.set(sid, { kind: "gather", node: name, start: now, at: now + GATHER_MS, map: p.map });
    this.h.notifyNear(p.map, node.x, node.y, "gathering", { id: sid, node: name, kind: def.kind });
  }

  /** Cast a line at a pond bank (via "interact" with the bank's point name). */
  fish(client: Client, spot: string, now = Date.now()) {
    const sid = client.sessionId;
    const p = this.h.state.players.get(sid);
    const map = p ? this.h.maps[p.map] : undefined;
    const pt = map?.points.find((x) => x.name === spot && x.type === "water");
    if (!p || !pt) return this.h.reject(client, "nothing there");
    if (Math.hypot(pt.x - p.x, pt.y - p.y) > FISH_RANGE) return this.h.reject(client, "too far");
    if (this.jobs.has(sid) || this.busy.has(sid)) return this.h.reject(client, "busy");
    if (!this.h.combat()?.perform(sid, "fishing", FISH_MS, now)) return this.h.reject(client, "busy");
    this.jobs.set(sid, { kind: "fish", spot, start: now, at: now + FISH_MS, map: p.map });
    this.h.notifyNear(p.map, p.x, p.y, "fishing", { id: sid, x: pt.x, y: pt.y });
  }

  /** Make a recipe at the station you're standing at. */
  async craft(client: Client, msg: ClientMessage<"craft">, now = Date.now()) {
    const sid = client.sessionId;
    const account = this.h.account(sid);
    const p = this.h.state.players.get(sid);
    const recipe = RECIPE_BY_ID[msg.recipe];
    if (!account || !p || !recipe) return;
    if (!this.atStation(p, recipe.station)) return this.h.reject(client, stationRefusal(recipe.station));
    const combat = this.h.combat();
    if ((combat?.skillLevel(sid, recipe.skill) ?? 1) < recipe.level) return this.h.reject(client, "skill too low");
    if (this.jobs.has(sid) || this.busy.has(sid)) return this.h.reject(client, "busy");
    this.busy.add(sid);
    try {
      const items = await getAccountStore().inventory(account.id);
      const has = (def: string) => items.filter((i) => i.def === def && isBagPlace(i.place)).reduce((n, i) => n + i.qty, 0);
      if (Object.entries(recipe.inputs).some(([def, qty]) => has(def) < qty)) return this.h.reject(client, "missing");
      const action = STATION_ACTION[recipe.station];
      if (!combat?.perform(sid, action, recipe.ms, now)) return this.h.reject(client, "busy");
      this.jobs.set(sid, { kind: "craft", recipe, start: now, at: now + recipe.ms, map: p.map });
    } finally {
      this.busy.delete(sid);
    }
  }

  // ---------- finishing ----------
  private async finish(sid: string, job: Job) {
    if (this.jobs.get(sid) !== job) return;
    this.jobs.delete(sid);
    const client = this.h.client(sid);
    const account = this.h.account(sid);
    const p = this.h.state.players.get(sid);
    const combat = this.h.combat();
    if (!client || !account || !p || !combat) return;
    // Hit, knocked down or moved to another map meanwhile: nothing happens, nothing is lost.
    if (combat.lastHitAt(sid) >= job.start || combat.isDowned(sid) || p.map !== job.map) return this.h.reject(client, "interrupted");
    this.busy.add(sid);
    try {
      if (job.kind === "gather") await this.finishGather(client, account, job.node);
      else if (job.kind === "fish") await this.finishFish(client, account, p);
      else await this.finishCraft(client, account, p, job.recipe);
    } finally {
      this.busy.delete(sid);
    }
  }

  private async finishGather(client: Client, account: Account, name: string) {
    const sid = client.sessionId;
    const node = this.h.state.nodes.get(name);
    const def = this.nodeDefs.get(name);
    if (!node || !def) return;
    if (node.left <= 0) return this.h.reject(client, "picked clean"); // someone beat you to it
    const table = NODES[def.kind];
    const level = this.h.combat()?.skillLevel(sid, NODE_INFO[def.kind].skill) ?? 1;
    const found: Grant[] = [];
    table.yields.forEach((y, i) => {
      if (this.random() >= y.chance) return;
      const bonus = i === 0 ? Math.floor(level / bonusPerLevels) : 0;
      found.push({ def: y.def, qty: y.qty + bonus });
    });
    // A foraging companion sniffs out one more.
    const helped = found.length > 0 && this.random() < (this.h.forageBonus?.(sid) ?? 0);
    if (helped) found[0] = { ...found[0]!, qty: found[0]!.qty + 1 };
    const result = await getAccountStore().exchange(account.id, { give: found, reason: `gather:${def.kind}` });
    if (result !== "ok") return this.h.reject(client, result === "full" ? "bags full" : result);
    node.left -= 1;
    if (!def.regrowAt) def.regrowAt = Date.now() + table.regrowMs;
    this.h.combat()?.practiseSkill(sid, NODE_INFO[def.kind].skill, table.xp);
    client.send("itemsGained", { given: found, lost: [], kin: helped });
    this.h.notifyNear(node.map, node.x, node.y, "gathered", { id: sid, node: name, kind: def.kind, left: node.left });
    this.h.gathered?.(sid);
    await this.h.refreshInventory(sid);
  }

  private async finishFish(client: Client, account: Account, p: PlayerState) {
    const sid = client.sessionId;
    const combat = this.h.combat();
    const level = combat?.skillLevel(sid, "fishing") ?? 1;
    const chance = Math.min(FISHING.maxChance, FISHING.baseChance + FISHING.perLevel * level);
    if (this.random() >= chance) {
      combat?.practiseSkill(sid, "fishing", FISHING.missXp);
      this.h.notifyNear(p.map, p.x, p.y, "fished", { id: sid, caught: false });
      return;
    }
    const catchGrant = [{ def: FISHING.def, qty: 1 }];
    const result = await getAccountStore().exchange(account.id, { give: catchGrant, reason: "fishing" });
    if (result !== "ok") return this.h.reject(client, result === "full" ? "bags full" : result);
    combat?.practiseSkill(sid, "fishing", FISHING.xp);
    client.send("itemsGained", { given: catchGrant, lost: [] });
    this.h.notifyNear(p.map, p.x, p.y, "fished", { id: sid, caught: true });
    await this.h.refreshInventory(sid);
  }

  private async finishCraft(client: Client, account: Account, p: PlayerState, recipe: Recipe) {
    const sid = client.sessionId;
    if (!this.atStation(p, recipe.station)) return this.h.reject(client, stationRefusal(recipe.station));
    const combat = this.h.combat();
    const level = combat?.skillLevel(sid, recipe.skill) ?? 1;
    const store = getAccountStore();
    const take = Object.entries(recipe.inputs).map(([def, qty]) => ({ def, qty }));
    if (this.random() < failChance(level, recipe)) {
      // It goes wrong: one of the first input is ruined (a small sink), and you learn a little.
      const first = take[0]!;
      const result = await store.exchange(account.id, { take: [{ def: first.def, qty: 1 }], reason: `craft_failed:${recipe.id}` });
      if (result !== "ok") return this.h.reject(client, result);
      combat?.practiseSkill(sid, recipe.skill, Math.ceil(recipe.xp / 2));
      client.send("crafted", { recipe: recipe.id, ok: false, def: recipe.output.def, ruined: first.def });
    } else {
      // Gear comes out Crude, Common, Fine or (rarely) a signed Masterwork (task 3.2).
      const gear = ITEMS[recipe.output.def]?.stack === 1;
      const quality = gear ? rollQuality(level - recipe.level, this.random()) : 1;
      const maker = quality === 3 ? (this.h.nameOf?.(sid) ?? "") : "";
      const give: Grant[] = [{ ...recipe.output, ...(gear ? { quality } : {}), ...(maker ? { maker } : {}) }];
      const result = await store.exchange(account.id, { take, give, reason: `craft:${recipe.id}` });
      if (result !== "ok") return this.h.reject(client, result === "full" ? "bags full" : result);
      combat?.practiseSkill(sid, recipe.skill, recipe.xp + (quality >= 2 ? Math.ceil(recipe.xp / 4) : 0));
      client.send("crafted", { recipe: recipe.id, ok: true, def: recipe.output.def, qty: recipe.output.qty, ...(gear ? { quality, qualityName: QUALITY_NAMES[quality] } : {}) });
      this.h.notifyNear(p.map, p.x, p.y, "craftDone", { id: sid, def: recipe.output.def, quality });
      if (quality === 3) this.h.deed?.(sid, "masterwork");
    }
    await this.h.refreshInventory(sid);
  }

  private atStation(p: PlayerState, station: Recipe["station"]): boolean {
    if (station === "fire") return this.h.fireNear(p.map, p.x, p.y);
    const map = this.h.maps[p.map];
    const range = station === "anvil" ? ANVIL_CRAFT_RANGE : STATION_RANGE;
    return !!map?.points.some((pt) => pt.type === station && Math.hypot(pt.x - p.x, pt.y - p.y) <= range) || !!this.h.homeStation?.(p, station, range);
  }

  /** Is this map point a workstation (task 3.2)? Returns its kind. */
  stationOf(target: string): Recipe["station"] | null {
    const m = /^(workbench|loom|alchemy|brewery)(_\d+)?$/.exec(target);
    return m ? (m[1] as Recipe["station"]) : null;
  }
}

/** Why you can't craft here, as a short reason the client turns into words. */
function stationRefusal(station: Recipe["station"]): string {
  return station === "fire" ? "no fire" : station === "anvil" ? "no anvil" : `no ${station}`;
}
