import type { Client } from "@colyseus/core";
import {
  GUILD_CHEST_RANGE, GUILD_HALL_MAP, GUILD_UPGRADES, OFFICER_DAILY_WITHDRAW, canManageHall, canTakeFromChest, chestSizeFor, hallStations, weeklyUpkeep, withdrawLimit,
  type ClientMessage, type GameMap, type GuildHallView, type GuildRank,
} from "@talesreach/shared";
import { getAccountStore, news } from "../services.js";
import type { Account, GuildHallRecord } from "../db/store.js";
import type { PlayerState } from "./WorldState.js";

export interface GuildHallHooks {
  maps: Record<string, GameMap>;
  account(sid: string): Account | undefined;
  client(sid: string): Client | undefined;
  player(sid: string): PlayerState | undefined;
  reject(client: Client, reason: string): void;
  sendWallet(client: Client): Promise<unknown>;
  refreshInventory(sid: string): Promise<unknown>;
  guildOf(sid: string): number | undefined;
  rankOf(sid: string): GuildRank | undefined;
  onlineOf(guildId: number): string[];
  tagOf(guildId: number): string;
  travel(sid: string, map: string, spot: string, sound?: string | null): void;
  notifyNear(sid: string, type: string, msg: unknown): void;
  now?(): number;
}

const WARD_MAP = "ward";
const HALL_DOOR = "guildhall_door";
const UPKEEP_CHECK_MS = 60_000;

/**
 * Task 3.6d: guild treasuries and halls. The treasury and the hall live in the database (every
 * coin and item move is one locked, logged transaction); this keeps who is inside which guild's
 * hall (each guild has its own private copy), answers the Guild Hall door, the chest and the
 * stations, and takes the weekly upkeep. The client only ever asks; ranks are checked here.
 */
export class GuildHall {
  private readonly inside = new Map<string, number>();
  private readonly halls = new Map<number, GuildHallRecord>();
  private lastUpkeep = 0;
  private busy = false;

  constructor(private readonly h: GuildHallHooks) {}

  private now() {
    return this.h.now?.() ?? Date.now();
  }

  /** Read a guild's hall into the cache (on join, and after every change). */
  async load(guildId: number | undefined) {
    if (guildId === undefined) return;
    const r = await getAccountStore().guildHall(guildId);
    if (r) this.halls.set(guildId, r);
    else this.halls.delete(guildId);
  }

  /** Same map, same hall: what the view and chat use to decide who is "here". */
  where(sid: string, map: string): string {
    return map === GUILD_HALL_MAP ? `${map}#${this.inside.get(sid) ?? 0}` : map;
  }

  /** The guild whose hall this player stands in. */
  hallOf(sid: string): number | undefined {
    return this.inside.get(sid);
  }

  arrived(sid: string, map: string) {
    if (map !== GUILD_HALL_MAP) this.inside.delete(sid);
  }

  leave(sid: string) {
    this.inside.delete(sid);
  }

  /** The Guild Hall door in the ward, or the way out. Returns where they really go (null = not ours). */
  door(sid: string, fromMap: string, doorName: string): { map: string; spot: string } | null {
    if (fromMap === GUILD_HALL_MAP) {
      this.inside.delete(sid);
      return { map: WARD_MAP, spot: "guildhall_front" };
    }
    if (fromMap !== WARD_MAP || doorName !== HALL_DOOR) return null;
    const front = { map: WARD_MAP, spot: "guildhall_front" };
    const client = this.h.client(sid);
    const guildId = this.h.guildOf(sid);
    if (guildId === undefined) {
      client?.send("hallDoor", { status: "no guild" });
      return front;
    }
    const hall = this.halls.get(guildId);
    if (!hall?.hallUntil) {
      client?.send("hallDoor", { status: "no hall", leader: this.h.rankOf(sid) === "leader" });
      return front;
    }
    if (hall.dormant) {
      client?.send("hallDoor", { status: "closed", upkeep: weeklyUpkeep(hall.upgrades) });
      return front;
    }
    this.inside.set(sid, guildId);
    // Everyone gets their banner and stations as they come in.
    client?.send("guildHallHere", this.hereView(guildId));
    return { map: GUILD_HALL_MAP, spot: "guildhall_entry" };
  }

  private hereView(guildId: number) {
    const h = this.halls.get(guildId);
    return { tag: this.h.tagOf(guildId), banner: h?.banner ?? 0, upgrades: h?.upgrades ?? [] };
  }

  /** Can this player craft at `station` here? (Hall stations come with upgrades.) */
  stationNear(p: PlayerState, sid: string, station: string, range: number): boolean {
    if (p.map !== GUILD_HALL_MAP) return false;
    const guildId = this.inside.get(sid);
    const hall = guildId !== undefined ? this.halls.get(guildId) : undefined;
    if (!hall || hall.dormant || !hallStations(hall.upgrades).includes(station)) return false;
    const pt = this.h.maps[GUILD_HALL_MAP]?.points.find((q) => q.type === `gh_${station}`);
    return !!pt && Math.hypot(pt.x - p.x, pt.y - p.y) <= range;
  }

  /** Anything the last member would leave behind? */
  async hasAssets(guildId: number): Promise<boolean> {
    const h = await getAccountStore().guildHall(guildId);
    if (h && h.treasury > 0) return true;
    return (await getAccountStore().guildChest(guildId)).length > 0;
  }

  // ------------------------------------------------------------------ requests
  async sendInfo(client: Client) {
    const sid = client.sessionId;
    const guildId = this.h.guildOf(sid);
    const account = this.h.account(sid);
    const rank = this.h.rankOf(sid);
    if (guildId === undefined || !account || !rank) return client.send("guildHall", null);
    await this.load(guildId);
    const hall = this.halls.get(guildId);
    if (!hall) return client.send("guildHall", null);
    const log = await getAccountStore().guildLog(guildId, 20);
    const since = this.now() - 24 * 3600_000;
    const takenToday = log.filter((l) => l.reason === "withdraw" && l.at >= since && l.name === account.name).reduce((n, l) => n - l.delta, 0);
    const view: GuildHallView = {
      treasury: hall.treasury,
      hall: hall.hallUntil > 0,
      dormant: hall.dormant,
      paidUntil: hall.hallUntil,
      upgrades: hall.upgrades,
      banner: hall.banner,
      upkeep: weeklyUpkeep(hall.upgrades),
      chestSize: chestSizeFor(hall.upgrades),
      canWithdraw: Math.min(hall.treasury, rank === "officer" ? Math.max(0, OFFICER_DAILY_WITHDRAW - takenToday) : withdrawLimit(rank, 0)),
      log,
    };
    client.send("guildHall", view);
  }

  /** Everyone online in the guild sees the new numbers (and the hall's look if they're inside). */
  private async broadcast(guildId: number) {
    await this.load(guildId);
    for (const sid of this.h.onlineOf(guildId)) {
      const c = this.h.client(sid);
      if (!c) continue;
      await this.sendInfo(c).catch(() => undefined);
      if (this.inside.get(sid) === guildId) c.send("guildHallHere", this.hereView(guildId));
    }
  }

  private tellGuild(guildId: number, text: string) {
    for (const sid of this.h.onlineOf(guildId)) this.h.client(sid)?.send("notice", { text });
  }

  async treasury(client: Client, msg: ClientMessage<"guildTreasury">) {
    const sid = client.sessionId;
    const account = this.h.account(sid);
    const guildId = this.h.guildOf(sid);
    const rank = this.h.rankOf(sid);
    if (!account || guildId === undefined || !rank) return this.h.reject(client, "not in a guild");
    if (!msg.into && rank === "member") return this.h.reject(client, "not allowed");
    const r = await getAccountStore().guildTreasury(guildId, account.id, msg.into ? msg.coins : -msg.coins, rank, this.now());
    if (r !== "ok") {
      return this.h.reject(client, r === "poor" ? "not enough coins" : r === "empty" ? "treasury short" : r === "full" ? "treasury full" : r === "limit" ? "daily limit" : "not in a guild");
    }
    await this.h.sendWallet(client);
    const name = this.h.player(sid)?.name ?? "Someone";
    this.tellGuild(guildId, msg.into ? `🪙 ${name} put ${msg.coins} coins in the guild treasury.` : `🪙 ${name} took ${msg.coins} coins from the guild treasury.`);
    await this.broadcast(guildId);
  }

  async buyHall(client: Client) {
    const sid = client.sessionId;
    const account = this.h.account(sid);
    const guildId = this.h.guildOf(sid);
    const rank = this.h.rankOf(sid);
    if (!account || guildId === undefined || !rank) return this.h.reject(client, "not in a guild");
    if (!canManageHall(rank)) return this.h.reject(client, "not allowed");
    const r = await getAccountStore().buyGuildHall(guildId, account.id, `[${this.h.tagOf(guildId)}] Guild vault`, this.now());
    if (r !== "ok") return this.h.reject(client, r === "poor" ? "treasury short" : r === "has one" ? "has a hall" : "not in a guild");
    this.tellGuild(guildId, "🏰 Your guild has a hall! Find the Guild Hall door at the head of the Hearthside Ward lane.");
    void news().post("hall", [], () => `🏰 The guild [${this.h.tagOf(guildId)}] raised a guild hall in the Hearthside Ward.`);
    await this.broadcast(guildId);
  }

  async upgrade(client: Client, msg: ClientMessage<"guildUpgrade">) {
    const sid = client.sessionId;
    const account = this.h.account(sid);
    const guildId = this.h.guildOf(sid);
    const rank = this.h.rankOf(sid);
    if (!account || guildId === undefined || !rank) return this.h.reject(client, "not in a guild");
    if (!canManageHall(rank)) return this.h.reject(client, "not allowed");
    const r = await getAccountStore().buyGuildUpgrade(guildId, account.id, msg.id);
    if (r !== "ok") return this.h.reject(client, r === "poor" ? "treasury short" : r === "no hall" ? "no hall" : r === "closed" ? "hall closed" : r === "has it" ? "has upgrade" : "not in a guild");
    const u = GUILD_UPGRADES[msg.id];
    this.tellGuild(guildId, `${u.icon} The guild hall now has a ${u.name}!`);
    for (const s of this.h.onlineOf(guildId)) if (this.inside.get(s) === guildId) this.h.client(s)?.send("hallUpgraded", { id: msg.id });
    await this.broadcast(guildId);
  }

  async banner(client: Client, msg: ClientMessage<"guildBanner">) {
    const sid = client.sessionId;
    const guildId = this.h.guildOf(sid);
    const rank = this.h.rankOf(sid);
    if (guildId === undefined || !rank) return this.h.reject(client, "not in a guild");
    if (!canManageHall(rank)) return this.h.reject(client, "not allowed");
    if (!this.halls.get(guildId)?.hallUntil) return this.h.reject(client, "no hall");
    await getAccountStore().setGuildBanner(guildId, msg.colour);
    await this.broadcast(guildId);
  }

  /** Standing at your own guild's chest, in your own guild's hall. */
  private atChest(sid: string): number | undefined {
    const p = this.h.player(sid);
    const guildId = this.inside.get(sid);
    if (!p || p.map !== GUILD_HALL_MAP || guildId === undefined || this.h.guildOf(sid) !== guildId) return undefined;
    const pt = this.h.maps[GUILD_HALL_MAP]?.points.find((q) => q.type === "guild_chest");
    if (!pt || Math.hypot(pt.x - p.x, pt.y - p.y) > GUILD_CHEST_RANGE) return undefined;
    return guildId;
  }

  async openChest(client: Client) {
    const guildId = this.atChest(client.sessionId);
    if (guildId === undefined) return this.h.reject(client, "too far");
    await this.sendChest(client, guildId);
  }

  private async sendChest(client: Client, guildId: number) {
    const rank = this.h.rankOf(client.sessionId);
    const hall = this.halls.get(guildId);
    const items = await getAccountStore().guildChest(guildId);
    client.send("guildChest", { items, size: chestSizeFor(hall?.upgrades ?? []), canTake: !!rank && canTakeFromChest(rank) });
  }

  async chest(client: Client, itemId: string, into: boolean) {
    const sid = client.sessionId;
    const account = this.h.account(sid);
    const guildId = this.atChest(sid);
    const rank = this.h.rankOf(sid);
    if (!account || guildId === undefined || !rank) return this.h.reject(client, "too far");
    if (!into && !canTakeFromChest(rank)) return this.h.reject(client, "not allowed");
    const r = await getAccountStore().guildChestMove(guildId, account.id, itemId, into);
    if (r !== "ok") return this.h.reject(client, r);
    await this.h.refreshInventory(sid);
    this.h.notifyNear(sid, "hallChest", { id: sid });
    // Everyone at the chest sees the same contents.
    for (const s of this.h.onlineOf(guildId)) {
      const c = this.h.client(s);
      if (c && this.atChest(s) === guildId) await this.sendChest(c, guildId).catch(() => undefined);
    }
  }

  /**
   * Every second: anyone in a hall that isn't (or is no longer) theirs, or that has closed, is
   * walked out to the lane. Once a minute: weekly upkeep from each treasury.
   */
  async update() {
    for (const [sid, guildId] of this.inside) {
      const hall = this.halls.get(guildId);
      if (this.h.guildOf(sid) === guildId && hall?.hallUntil && !hall.dormant) continue;
      this.inside.delete(sid);
      this.h.client(sid)?.send("notice", { text: hall?.dormant ? "The hall is closed until the upkeep is paid." : "This isn't your guild's hall any more." });
      this.h.travel(sid, WARD_MAP, "guildhall_front", "doorOpen");
    }
    const now = this.now();
    if (this.busy || now - this.lastUpkeep < UPKEEP_CHECK_MS) return;
    this.lastUpkeep = now;
    this.busy = true;
    try {
      for (const hall of await getAccountStore().guildHalls()) {
        if (hall.dormant || hall.hallUntil > now) continue;
        const r = await getAccountStore().chargeGuildUpkeep(hall.guildId, now);
        if (r === "dormant") this.tellGuild(hall.guildId, "🏚️ The guild treasury couldn't pay the hall's upkeep: the hall is closed until someone tops it up.");
        if (r !== "not due") await this.broadcast(hall.guildId);
      }
    } finally {
      this.busy = false;
    }
  }
}
