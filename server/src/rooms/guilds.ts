import type { Client } from "@colyseus/core";
import {
  GUILD_FOUND_COST, GUILD_INVITE_MS, GUILD_MAX_MEMBERS, GUILD_RANK_NAMES, RateLimiter, canInvite, canKick, cleanGuildName, cleanGuildTag,
  maskProfanity, stripContactInfo, tidyChat,
  type ClientMessage, type GuildRank, type GuildView,
} from "@talesreach/shared";
import { getAccountStore, news } from "../services.js";
import { publicId, type Account, type GuildRecord } from "../db/store.js";
import type { PlayerState } from "./WorldState.js";

export interface GuildHooks {
  account(sessionId: string): Account | undefined;
  client(sessionId: string): Client | undefined;
  player(sessionId: string): PlayerState | undefined;
  reject(client: Client, reason: string): void;
  sendWallet(client: Client): Promise<unknown>;
  /** Another player by public id, if neither blocked the other. */
  findPeer(sessionId: string, pid: string): { sessionId: string; name: string; pid: string } | null;
  /** Guilds are founded at the notice board. */
  nearBoard(sessionId: string): boolean;
  notifyNear(sessionId: string, type: string, msg: unknown): void;
  now?(): number;
  /** Task 3.6d: coins in the treasury or items in the hall chest (the last member can't walk away from them). */
  hasAssets?(guildId: number): Promise<boolean>;
}

interface Membership {
  guildId: number;
  rank: GuildRank;
}

/**
 * Guilds (task 3.5). Who is in which guild lives in the database; this keeps the online members
 * of each guild for guild chat and the tag shown by names. Every request is checked here: rank,
 * membership, blocks, invites that really exist, and the founding fee (paid in one transaction).
 */
export class Guilds {
  private readonly of = new Map<string, Membership>();
  private readonly online = new Map<number, Set<string>>();
  private readonly info = new Map<number, GuildRecord>();
  private readonly invites = new Map<string, { guildId: number; from: string; expires: number }>();
  private readonly limits = new Map<string, RateLimiter>();

  constructor(private readonly h: GuildHooks) {}

  private now() {
    return this.h.now?.() ?? Date.now();
  }

  async join(sid: string) {
    const account = this.h.account(sid);
    if (!account) return;
    const mine = await getAccountStore().guildOf(account.id);
    if (!mine) return;
    this.enter(sid, mine.guild, mine.rank);
    await this.refresh(mine.guild.id);
  }

  leave(sid: string) {
    const m = this.of.get(sid);
    this.of.delete(sid);
    this.invites.delete(sid);
    this.limits.delete(sid);
    if (!m) return;
    this.online.get(m.guildId)?.delete(sid);
    if (!this.online.get(m.guildId)?.size) this.online.delete(m.guildId);
    else void this.refresh(m.guildId).catch(() => undefined);
  }

  /** Online guild mates (including you) for guild chat; empty if you're in no guild. */
  mates(sid: string): string[] {
    const m = this.of.get(sid);
    return m ? [...(this.online.get(m.guildId) ?? [])] : [];
  }

  /** Your rank in your guild (undefined if none). */
  rankOf(sid: string): GuildRank | undefined {
    return this.of.get(sid)?.rank;
  }

  /** Everyone in this guild who is online. */
  onlineOf(guildId: number): string[] {
    return [...(this.online.get(guildId) ?? [])];
  }

  tagOf(guildId: number): string {
    return this.info.get(guildId)?.tag ?? "";
  }

  /** Your guild's id (same guild = friendly; used by other systems later). */
  guildOf(sid: string): number | undefined {
    return this.of.get(sid)?.guildId;
  }

  // ------------------------------------------------------------------ requests
  async create(client: Client, msg: ClientMessage<"guildCreate">) {
    const sid = client.sessionId;
    const account = this.h.account(sid);
    if (!account) return;
    if (this.of.has(sid)) return this.h.reject(client, "in a guild");
    const name = cleanGuildName(msg.name);
    if (!name) return this.h.reject(client, "bad guild name");
    const tag = cleanGuildTag(msg.tag);
    if (!tag) return this.h.reject(client, "bad guild tag");
    if (!this.h.nearBoard(sid)) return this.h.reject(client, "too far");
    if (!this.allow(sid)) return this.h.reject(client, "slow down");
    const result = await getAccountStore().createGuild(account.id, name, tag, GUILD_FOUND_COST);
    if (!result.ok) return this.h.reject(client, result.why === "poor" ? "not enough coins" : result.why);
    this.enter(sid, result.guild, "leader");
    await this.h.sendWallet(client);
    client.send("guildFounded", { name, tag });
    void news().post("guild", [{ name: this.h.player(sid)?.name ?? account.name, dob: account.dob }], (a) => `⚔️ A new guild was founded: ${name} [${tag}], led by ${a}.`);
    this.h.notifyNear(sid, "guildCheer", { id: sid });
    await this.refresh(result.guild.id);
  }

  invite(client: Client, msg: ClientMessage<"guildInvite">) {
    const sid = client.sessionId;
    const me = this.of.get(sid);
    if (!me) return this.h.reject(client, "not in a guild");
    if (!canInvite(me.rank)) return this.h.reject(client, "not allowed");
    const peer = this.h.findPeer(sid, msg.pid);
    if (!peer) return this.h.reject(client, "player not found");
    if (this.of.has(peer.sessionId)) return this.h.reject(client, "already in a guild");
    if (!this.allow(sid)) return this.h.reject(client, "slow down");
    const g = this.info.get(me.guildId)!;
    this.invites.set(peer.sessionId, { guildId: me.guildId, from: sid, expires: this.now() + GUILD_INVITE_MS });
    this.h.client(peer.sessionId)?.send("guildInvite", { name: g.name, tag: g.tag, from: this.h.player(sid)?.name ?? "" });
    client.send("notice", { text: `Invited ${peer.name} to ${g.name}.` });
  }

  async respond(client: Client, msg: ClientMessage<"guildRespond">) {
    const sid = client.sessionId;
    const inv = this.invites.get(sid);
    this.invites.delete(sid);
    const account = this.h.account(sid);
    if (!account || !inv || inv.expires < this.now()) return this.h.reject(client, "no invite");
    const host = this.h.client(inv.from);
    const myName = this.h.player(sid)?.name ?? "";
    if (!msg.accept) {
      host?.send("notice", { text: `${myName} declined your guild invite.` });
      return;
    }
    // The person who invited you must still be an Officer or Leader of that guild.
    const inviter = this.of.get(inv.from);
    if (!inviter || inviter.guildId !== inv.guildId || !canInvite(inviter.rank)) return this.h.reject(client, "no invite");
    const result = await getAccountStore().joinGuild(inv.guildId, account.id, GUILD_MAX_MEMBERS);
    if (result !== "ok") return this.h.reject(client, result === "full" ? "guild is full" : result === "in a guild" ? "in a guild" : "no invite");
    const g = this.info.get(inv.guildId);
    if (!g) return;
    this.enter(sid, g, "member");
    this.news(inv.guildId, `${myName} joined the guild!`);
    this.h.notifyNear(sid, "guildCheer", { id: sid });
    await this.refresh(inv.guildId);
  }

  async leaveGuild(client: Client) {
    const sid = client.sessionId;
    const account = this.h.account(sid);
    const me = this.of.get(sid);
    if (!account || !me) return this.h.reject(client, "not in a guild");
    // The last one out can't leave coins or chest items behind with nobody to claim them.
    if ((await getAccountStore().guildMembers(me.guildId)).length <= 1 && (await this.h.hasAssets?.(me.guildId))) {
      return this.h.reject(client, "guild not empty");
    }
    const result = await getAccountStore().leaveGuild(account.id);
    this.exit(sid);
    client.send("guild", { guild: null });
    client.send("notice", { text: result?.disbanded ? "You were the last one: the guild is closed." : "You left the guild." });
    if (result && !result.disbanded) await this.afterDeparture(me.guildId, `${this.h.player(sid)?.name ?? "Someone"} left the guild.`, result.newLeader);
  }

  async kick(client: Client, msg: ClientMessage<"guildKick">) {
    const sid = client.sessionId;
    const me = this.of.get(sid);
    if (!me) return this.h.reject(client, "not in a guild");
    const target = await this.memberByPid(me.guildId, msg.pid);
    if (!target) return this.h.reject(client, "not in your guild");
    if (!canKick(me.rank, target.rank)) return this.h.reject(client, "not allowed");
    const result = await getAccountStore().leaveGuild(target.accountId);
    const theirSid = this.sessionOfAccount(target.accountId);
    if (theirSid) {
      this.exit(theirSid);
      const c = this.h.client(theirSid);
      c?.send("guild", { guild: null });
      c?.send("notice", { text: `You were removed from ${this.info.get(me.guildId)?.name ?? "the guild"}.` });
    }
    if (result && !result.disbanded) await this.afterDeparture(me.guildId, `${target.name} was removed from the guild.`, result.newLeader);
  }

  async rank(client: Client, msg: ClientMessage<"guildRank">) {
    const sid = client.sessionId;
    const me = this.of.get(sid);
    if (!me) return this.h.reject(client, "not in a guild");
    if (me.rank !== "leader") return this.h.reject(client, "not allowed");
    const target = await this.memberByPid(me.guildId, msg.pid);
    if (!target) return this.h.reject(client, "not in your guild");
    if (target.accountId === this.h.account(sid)?.id || target.rank === msg.rank) return this.h.reject(client, "not allowed");
    if (!(await getAccountStore().setGuildRank(me.guildId, target.accountId, msg.rank))) return this.h.reject(client, "not in your guild");
    if (msg.rank === "leader") me.rank = "officer";
    const theirSid = this.sessionOfAccount(target.accountId);
    const theirs = theirSid ? this.of.get(theirSid) : undefined;
    if (theirs) theirs.rank = msg.rank;
    this.news(me.guildId, msg.rank === "leader" ? `${target.name} now leads the guild!` : `${target.name} is now ${aOrAn(GUILD_RANK_NAMES[msg.rank])}.`);
    if (theirSid && msg.rank !== "member") this.h.notifyNear(theirSid, "guildCheer", { id: theirSid });
    await this.refresh(me.guildId);
  }

  async motd(client: Client, msg: ClientMessage<"guildMotd">) {
    const sid = client.sessionId;
    const me = this.of.get(sid);
    if (!me) return this.h.reject(client, "not in a guild");
    if (!canInvite(me.rank)) return this.h.reject(client, "not allowed");
    if (!this.allow(sid)) return this.h.reject(client, "slow down");
    // Seen by every member (some may be minors): no swearing, links or contact details.
    const text = stripContactInfo(maskProfanity(tidyChat(msg.text)));
    await getAccountStore().setGuildMotd(me.guildId, text);
    const g = this.info.get(me.guildId);
    if (g) g.motd = text;
    await this.refresh(me.guildId);
  }

  async sendInfo(client: Client) {
    const m = this.of.get(client.sessionId);
    if (!m) return client.send("guild", { guild: null });
    client.send("guild", { guild: await this.view(m.guildId, client.sessionId) });
  }

  // ------------------------------------------------------------------ helpers
  private allow(sid: string) {
    let l = this.limits.get(sid);
    if (!l) this.limits.set(sid, (l = new RateLimiter(6 / 60, 6)));
    return l.allow();
  }

  private enter(sid: string, guild: GuildRecord, rank: GuildRank) {
    this.info.set(guild.id, { ...guild });
    this.of.set(sid, { guildId: guild.id, rank });
    let set = this.online.get(guild.id);
    if (!set) this.online.set(guild.id, (set = new Set()));
    set.add(sid);
    const p = this.h.player(sid);
    if (p) p.guildTag = guild.tag;
  }

  private exit(sid: string) {
    const m = this.of.get(sid);
    this.of.delete(sid);
    if (m) this.online.get(m.guildId)?.delete(sid);
    const p = this.h.player(sid);
    if (p) p.guildTag = "";
  }

  private async afterDeparture(guildId: number, text: string, newLeader: string | null) {
    if (newLeader) {
      const sid = this.sessionOfAccount(newLeader);
      const m = sid ? this.of.get(sid) : undefined;
      if (m) m.rank = "leader";
      const members = await getAccountStore().guildMembers(guildId);
      const name = members.find((x) => x.accountId === newLeader)?.name ?? "Someone";
      this.news(guildId, `${text} ${name} now leads the guild.`);
    } else this.news(guildId, text);
    await this.refresh(guildId);
  }

  private async memberByPid(guildId: number, pid: string) {
    return (await getAccountStore().guildMembers(guildId)).find((m) => publicId(m.accountId) === pid);
  }

  private sessionOfAccount(accountId: string): string | undefined {
    for (const sid of this.of.keys()) if (this.h.account(sid)?.id === accountId) return sid;
    return undefined;
  }

  private news(guildId: number, text: string) {
    for (const sid of this.online.get(guildId) ?? []) this.h.client(sid)?.send("guildNews", { text });
  }

  private async view(guildId: number, forSid: string): Promise<GuildView | null> {
    const g = this.info.get(guildId);
    const me = this.of.get(forSid);
    if (!g || !me) return null;
    const onlineAccounts = new Set([...(this.online.get(guildId) ?? [])].map((s) => this.h.account(s)?.id));
    const members = (await getAccountStore().guildMembers(guildId)).map((m) => ({
      pid: publicId(m.accountId),
      name: m.name,
      rank: m.rank,
      online: onlineAccounts.has(m.accountId),
    }));
    return { name: g.name, tag: g.tag, motd: g.motd, myRank: me.rank, members };
  }

  /** Send every online member the up-to-date guild sheet. */
  private async refresh(guildId: number) {
    for (const sid of [...(this.online.get(guildId) ?? [])]) {
      const v = await this.view(guildId, sid);
      this.h.client(sid)?.send("guild", { guild: v });
    }
  }
}

function aOrAn(word: string) {
  return /^[aeiou]/i.test(word) ? `an ${word}` : `a ${word}`;
}
