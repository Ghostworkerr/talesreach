import type { Client } from "@colyseus/core";
import {
  HOUSE_ADMIT_MS, HOUSE_DOOR_RANGE, HOUSE_PLOTS, HOUSE_PRICE, HOUSE_REFUND_SHARE, HOUSE_RELEASE_MS, policy, HOUSE_WEEK_MS,
  STRONGBOX_MAX, houseLets,
  type ClientMessage, type GameMap, type HouseView, type WardSign,
} from "@talesreach/shared";
import { getAccountStore } from "../services.js";
import { treasury } from "../treasury.js";
import type { Account, HouseRecord } from "../db/store.js";
import type { PlayerState } from "./WorldState.js";

export const WARD_MAP = "ward";
export const HOUSE_MAP = "house";
/** How often upkeep and dormancy are checked. */
const UPKEEP_CHECK_MS = 60_000;
/** A locked door only knocks once in a while (walking into it again doesn't spam the owner). */
const KNOCK_GAP_MS = 5_000;

export interface HousingHooks {
  /** Is this player married to the cottage's owner (task 3.7b)? */
  household?(sessionId: string, ownerId: string): boolean;
  account(sessionId: string): Account | undefined;
  client(sessionId: string): Client | undefined;
  player(sessionId: string): PlayerState | undefined;
  reject(client: Client, reason: string): void;
  sendWallet(client: Client): Promise<unknown>;
  findPeer(sessionId: string, pid: string): { sessionId: string; name: string; pid: string } | null;
  /** The online player's guild (for "guild" access). */
  guildOf(sessionId: string): number | undefined;
  wanted(sessionId: string): boolean;
  /** Move a player to a named spot on a map (the room handles fades, view and sounds). */
  travel(sessionId: string, map: string, spot: string, sound?: string | null): void;
  notifyNear(sessionId: string, type: string, msg: unknown): void;
  /** All session ids in the room. */
  sessions(): string[];
  wardMap: GameMap;
  now?(): number;
  /** A house was given up or released (task 3.6c: its furniture and chest go to parcels). */
  movedOut?(ownerId: string, plot: number): Promise<unknown>;
}

/**
 * Player housing (task 3.6b). The ward street is one shared map; each plot's interior is an
 * instance: players inside house 7 only see (and hear) others inside house 7. The server keeps
 * which instance each player is in; clients never choose. Buying, the strongbox, waking and giving
 * a house up all run in one database transaction each, and every coin moved is logged.
 */
export class Housing {
  private readonly records = new Map<number, HouseRecord>();
  /** Which house interior each player is standing in (only while on the "house" map). */
  private readonly inside = new Map<string, number>();
  /** Visitors the owner let in: `${plot}:${sid}` → until. */
  private readonly admits = new Map<string, number>();
  private readonly lastKnock = new Map<string, number>();
  /** Owners' guilds, for "guild" access while the owner is offline. */
  private readonly ownerGuild = new Map<number, number | undefined>();
  private lastCheck = 0;
  private busy = false;

  constructor(private readonly h: HousingHooks) {}

  private now() {
    return this.h.now?.() ?? Date.now();
  }

  async load() {
    this.records.clear();
    for (const r of await getAccountStore().houses()) this.records.set(r.plot, r);
    for (const r of this.records.values()) {
      const g = await getAccountStore().guildOf(r.ownerId);
      this.ownerGuild.set(r.plot, g?.guild.id);
    }
  }

  /** The house interior this player is in (undefined anywhere else). */
  instance(sid: string): number | undefined {
    return this.inside.get(sid);
  }

  /** Where a player is for "who can see/hear whom": the map, plus the house number indoors. */
  where(sid: string, map: string): string {
    return map === HOUSE_MAP ? `${map}#${this.inside.get(sid) ?? 0}` : map;
  }

  /** The house on this plot (task 3.6c). */
  recordOf(plot: number): HouseRecord | undefined {
    return this.records.get(plot);
  }

  /** The house this player owns, if any. */
  houseOf(sid: string): HouseRecord | undefined {
    return this.ownedBy(sid);
  }

  /** Is this player inside their own house right now? Returns the plot. */
  atHome(sid: string): number | undefined {
    const plot = this.inside.get(sid);
    const r = plot === undefined ? undefined : this.records.get(plot);
    return r && r.ownerId === this.h.account(sid)?.id ? plot : undefined;
  }

  /** The Homeward charm (task 3.6c): straight into your own house. */
  goHome(sid: string): "ok" | "no house" | "dormant" {
    const r = this.ownedBy(sid);
    if (!r) return "no house";
    if (r.dormant) return "dormant";
    this.inside.set(sid, r.plot);
    this.h.travel(sid, HOUSE_MAP, "house_entry", null);
    return "ok";
  }

  /** Called by the room whenever a player is put on a map (doors, waking up, jail...). */
  arrived(sid: string, map: string) {
    if (map !== HOUSE_MAP) this.inside.delete(sid);
    if (map === WARD_MAP) this.sendSigns(sid);
  }

  leave(sid: string) {
    this.inside.delete(sid);
    this.lastKnock.delete(sid);
    for (const key of [...this.admits.keys()]) if (key.endsWith(`:${sid}`)) this.admits.delete(key);
  }

  private plotFront(plot: number) {
    return this.h.wardMap.points.find((p) => p.name === `plot_${plot}_front`);
  }

  private ownedBy(sid: string): HouseRecord | undefined {
    const account = this.h.account(sid);
    if (!account) return undefined;
    return [...this.records.values()].find((r) => r.ownerId === account.id);
  }

  private ownerSessions(plot: number): string[] {
    const r = this.records.get(plot);
    if (!r) return [];
    return this.h.sessions().filter((sid) => this.h.account(sid)?.id === r.ownerId);
  }

  private mayEnter(sid: string, r: HouseRecord): boolean {
    const account = this.h.account(sid);
    if (!account) return false;
    const owner = account.id === r.ownerId;
    if (owner) return true;
    if (r.dormant) return false;
    // Married players share the cottage (task 3.7b).
    if (this.h.household?.(sid, r.ownerId)) return true;
    const mine = this.h.guildOf(sid);
    const theirs = this.ownerSessions(r.plot).map((s) => this.h.guildOf(s)).find((g) => g !== undefined) ?? this.ownerGuild.get(r.plot);
    if (houseLets(r.access, { owner: false, sameGuild: mine !== undefined && mine === theirs })) return true;
    return (this.admits.get(`${r.plot}:${sid}`) ?? 0) > this.now();
  }

  /**
   * A player stepped into a door on the ward or out of a house. Returns where they really go
   * (or null to use the door as drawn). Locked doors bounce you back onto the street.
   */
  door(sid: string, fromMap: string, doorName: string): { map: string; spot: string } | null {
    if (fromMap === HOUSE_MAP) {
      const plot = this.inside.get(sid);
      this.inside.delete(sid);
      return { map: WARD_MAP, spot: plot ? `plot_${plot}_front` : "gate" };
    }
    if (fromMap !== WARD_MAP) return null;
    const m = /^plot_door_(\d+)$/.exec(doorName);
    if (!m) return null;
    const plot = Number(m[1]);
    const front = { map: WARD_MAP, spot: `plot_${plot}_front` };
    const client = this.h.client(sid);
    const r = this.records.get(plot);
    if (!r) {
      client?.send("houseDoor", { plot, status: "for sale", price: HOUSE_PRICE, upkeep: policy.houseUpkeep });
      return front;
    }
    const owner = this.h.account(sid)?.id === r.ownerId;
    if (r.dormant) {
      client?.send("houseDoor", { plot, status: "dormant", owner: r.ownerName, mine: owner, upkeep: policy.houseUpkeep });
      return front;
    }
    if (this.mayEnter(sid, r)) {
      this.inside.set(sid, plot);
      return { map: HOUSE_MAP, spot: "house_entry" };
    }
    client?.send("houseDoor", { plot, status: "locked", owner: r.ownerName });
    // Knock: the owner hears it if they're home.
    const now = this.now();
    if (now - (this.lastKnock.get(sid) ?? 0) >= KNOCK_GAP_MS) {
      this.lastKnock.set(sid, now);
      const me = this.h.player(sid);
      for (const o of this.ownerSessions(plot)) {
        if (this.inside.get(o) === plot && me) this.h.client(o)?.send("knock", { pid: me.pid, name: me.name, plot });
      }
      this.h.notifyNear(sid, "knocking", { id: sid });
    }
    return front;
  }

  // ------------------------------------------------------------------ requests
  async buy(client: Client, msg: ClientMessage<"houseBuy">) {
    const sid = client.sessionId;
    const account = this.h.account(sid);
    const p = this.h.player(sid);
    if (!account || !p) return;
    const front = this.plotFront(msg.plot);
    if (!front || p.map !== WARD_MAP || Math.hypot(p.x - front.x, p.y - front.y) > HOUSE_DOOR_RANGE) return this.h.reject(client, "too far");
    if (this.h.wanted(sid)) return this.h.reject(client, "wanted");
    const result = await getAccountStore().buyHouse(account.id, msg.plot, HOUSE_PRICE, this.now() + HOUSE_WEEK_MS);
    if (result !== "ok") return this.h.reject(client, result === "poor" ? "not enough coins" : result === "taken" ? "already sold" : result === "has one" ? "already own a house" : "unknown");
    await this.load();
    await this.h.sendWallet(client);
    this.h.notifyNear(sid, "houseBought", { id: sid, plot: msg.plot });
    this.broadcastSigns();
    await this.sendInfo(client);
  }

  async access(client: Client, msg: ClientMessage<"houseAccess">) {
    const sid = client.sessionId;
    const r = this.ownedBy(sid);
    if (!r) return this.h.reject(client, "no house");
    await getAccountStore().setHouseAccess(r.ownerId, msg.access);
    r.access = msg.access;
    this.evict(r.plot);
    await this.sendInfo(client);
  }

  /** Put coins into the strongbox (or take them out); only at home, beside it. */
  async coins(client: Client, coins: number, into: boolean) {
    const sid = client.sessionId;
    const r = this.ownedBy(sid);
    if (!r) return this.h.reject(client, "no house");
    if (this.inside.get(sid) !== r.plot) return this.h.reject(client, "not at home");
    const result = await getAccountStore().strongbox(r.ownerId, into ? coins : -coins, STRONGBOX_MAX);
    if (result !== "ok") return this.h.reject(client, result === "poor" ? "not enough coins" : result === "full" ? "strongbox full" : result === "empty" ? "strongbox short" : "no house");
    r.strongbox += into ? coins : -coins;
    this.h.notifyNear(sid, "strongbox", { id: sid });
    await this.h.sendWallet(client);
    await this.sendInfo(client);
  }

  /** The owner lets a knocking visitor in: they must be standing at this house's door. */
  admit(client: Client, msg: ClientMessage<"houseAdmit">) {
    const sid = client.sessionId;
    const r = this.ownedBy(sid);
    if (!r) return this.h.reject(client, "no house");
    if (this.inside.get(sid) !== r.plot) return this.h.reject(client, "not at home");
    const peer = this.h.findPeer(sid, msg.pid);
    const them = peer && this.h.player(peer.sessionId);
    const front = this.plotFront(r.plot);
    if (!peer || !them || !front || them.map !== WARD_MAP || Math.hypot(them.x - front.x, them.y - front.y) > HOUSE_DOOR_RANGE) return this.h.reject(client, "not at the door");
    this.admits.set(`${r.plot}:${peer.sessionId}`, this.now() + HOUSE_ADMIT_MS);
    this.inside.set(peer.sessionId, r.plot);
    this.h.travel(peer.sessionId, HOUSE_MAP, "house_entry");
  }

  async wake(client: Client) {
    const r = this.ownedBy(client.sessionId);
    if (!r) return this.h.reject(client, "no house");
    const result = await getAccountStore().wakeHouse(r.ownerId, policy.houseUpkeep, this.now(), HOUSE_WEEK_MS);
    if (result === "poor") return this.h.reject(client, "not enough coins");
    if (result !== "ok") return this.h.reject(client, result === "awake" ? "not dormant" : "no house");
    void treasury().income(policy.houseUpkeep, "upkeep", r.ownerId).catch(() => undefined);
    await this.load();
    this.broadcastSigns();
    await this.h.sendWallet(client);
    await this.sendInfo(client);
  }

  async abandon(client: Client) {
    const r = this.ownedBy(client.sessionId);
    if (!r) return this.h.reject(client, "no house");
    // Everyone inside goes out to the street first (the owner too).
    for (const sid of this.inHouse(r.plot)) this.goOut(sid, r.plot);
    const back = await getAccountStore().abandonHouse(r.ownerId, Math.floor(HOUSE_PRICE * HOUSE_REFUND_SHARE));
    if (back === null) return this.h.reject(client, "no house");
    await this.h.movedOut?.(r.ownerId, r.plot)?.catch(() => undefined);
    await this.load();
    this.broadcastSigns();
    await this.h.sendWallet(client);
    client.send("houseGone", { plot: r.plot, coins: back });
    await this.sendInfo(client);
  }

  async sendInfo(client: Client) {
    const r = this.ownedBy(client.sessionId);
    const mine: HouseView | null = r ? { plot: r.plot, access: r.access, strongbox: r.strongbox, paidUntil: r.paidUntil, dormant: r.dormant } : null;
    client.send("house", { mine, price: HOUSE_PRICE, upkeep: policy.houseUpkeep, plots: HOUSE_PLOTS, refund: Math.floor(HOUSE_PRICE * HOUSE_REFUND_SHARE), signs: this.signs() });
  }

  // ------------------------------------------------------------------ upkeep
  /** Weekly upkeep from strongboxes; dry ones go dormant; long-dormant plots are freed. */
  async update() {
    const now = this.now();
    if (this.busy || now - this.lastCheck < UPKEEP_CHECK_MS) return;
    this.busy = true;
    this.lastCheck = now;
    try {
      let changed = false;
      for (const r of [...this.records.values()]) {
        if (r.dormant || r.paidUntil > now) continue;
        const result = await getAccountStore().chargeUpkeep(r.plot, policy.houseUpkeep, now, HOUSE_WEEK_MS);
        if (result !== "not due") changed = true;
        if (result === "paid") void treasury().income(policy.houseUpkeep, "upkeep", r.ownerId).catch(() => undefined);
      }
      const owners = new Map([...this.records.values()].map((r) => [r.plot, r.ownerId]));
      const freed = await getAccountStore().releaseDormant(now - HOUSE_RELEASE_MS);
      for (const plot of freed) {
        const owner = owners.get(plot);
        if (owner) await this.h.movedOut?.(owner, plot)?.catch(() => undefined);
      }
      if (changed || freed.length) {
        await this.load();
        for (const r of this.records.values()) if (r.dormant) this.evict(r.plot);
        for (const plot of freed) for (const sid of this.inHouse(plot)) this.goOut(sid, plot);
        this.broadcastSigns();
      } else {
        // Guilds change; keep owners' guilds fresh for "guild" access.
        for (const r of this.records.values()) this.ownerGuild.set(r.plot, (await getAccountStore().guildOf(r.ownerId))?.guild.id);
      }
    } finally {
      this.busy = false;
    }
  }

  /** Force the next update() to run now (tests, admin). */
  checkSoon() {
    this.lastCheck = 0;
  }

  private inHouse(plot: number) {
    return [...this.inside.entries()].filter(([, p]) => p === plot).map(([sid]) => sid);
  }

  private goOut(sid: string, plot: number) {
    this.inside.delete(sid);
    this.h.travel(sid, WARD_MAP, `plot_${plot}_front`, null);
  }

  /** Anyone inside who may no longer be there (access changed, house dormant) steps outside. */
  private evict(plot: number) {
    const r = this.records.get(plot);
    for (const sid of this.inHouse(plot)) {
      if (!r || !this.mayEnter(sid, r)) {
        this.goOut(sid, plot);
        this.h.client(sid)?.send("houseDoor", { plot, status: "asked to leave" });
      }
    }
  }

  private signs(): WardSign[] {
    return [...this.records.values()].map((r) => ({ plot: r.plot, owner: r.ownerName, dormant: r.dormant }));
  }

  private sendSigns(sid: string) {
    this.h.client(sid)?.send("ward", { signs: this.signs(), price: HOUSE_PRICE });
  }

  private broadcastSigns() {
    for (const sid of this.h.sessions()) if (this.h.player(sid)?.map === WARD_MAP) this.sendSigns(sid);
  }
}
