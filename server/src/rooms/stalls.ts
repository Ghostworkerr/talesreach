import type { Client } from "@colyseus/core";
import {
  STALLS, STALL_MAX_WEEKS, STALL_NAME_MAX, STALL_RANGE, STALL_WEEK_MS, ageGroup, maskProfanity, salesTax, stallAt, stallDef, stripContactInfo, stripLinks, tidyChat,
  type ClientMessage, type StallDef, type StallId, type StallSign, type StallView,
} from "@talesreach/shared";
import { getAccountStore } from "../services.js";
import { treasury } from "../treasury.js";
import type { Account } from "../db/store.js";

/** Goods on a stall stay listed this long at most; the lease ending takes them down sooner. */
const STALL_LISTING_MS = (STALL_MAX_WEEKS + 1) * STALL_WEEK_MS;

export interface StallHooks {
  account(sid: string): Account | undefined;
  client(sid: string): Client | undefined;
  player(sid: string): { x: number; y: number; map: string; name: string } | undefined;
  reject(client: Client, reason: string): void;
  sessions(): string[];
  wanted(sid: string): number;
  downed(sid: string): boolean;
  sendWallet(client: Client): Promise<unknown>;
  refreshInventory(sid: string): Promise<unknown>;
  broadcast(type: string, msg: unknown): void;
  notifyNear(sid: string, type: string, msg: unknown): void;
  deed?(sid: string, deed: "sale"): void;
  now?(): number;
}

interface Lease {
  accountId: string;
  owner: string;
  name: string;
  until: number;
}

/** Read the saved leases, keeping only real stalls and sensible values. */
export function parseLeases(json: string): Partial<Record<StallId, Lease>> {
  const out: Partial<Record<StallId, Lease>> = {};
  let raw: Record<string, Record<string, unknown>>;
  try {
    raw = json ? JSON.parse(json) : {};
  } catch {
    return out;
  }
  if (!raw || typeof raw !== "object") return out;
  const owners = new Set<string>();
  for (const s of STALLS) {
    const l = raw[s.id];
    const id = typeof l?.accountId === "string" ? l.accountId.slice(0, 64) : "";
    if (!id || owners.has(id) || typeof l?.until !== "number" || !Number.isFinite(l.until)) continue;
    owners.add(id);
    out[s.id] = { accountId: id, owner: String(l.owner ?? "").slice(0, 40), name: String(l.name ?? s.name).slice(0, STALL_NAME_MAX) || s.name, until: l.until };
  }
  return out;
}

/**
 * Task 4.3: player-run market stalls and the Millbrook Inn's counter. Leases are kept in the
 * realm's meta table; the goods themselves are Trading Post listings tagged with the stall, so
 * every sale runs in the same locked transaction (item to the buyer, coins less tax to the seller,
 * both logged). The server checks the stall is near, rented, and yours.
 */
export class Stalls {
  private leases: Partial<Record<StallId, Lease>> = {};
  private readonly busy = new Set<string>();

  constructor(private readonly h: StallHooks) {}

  private now() {
    return this.h.now?.() ?? Date.now();
  }

  async load() {
    this.leases = parseLeases(await getAccountStore().meta("stalls"));
  }

  private async save() {
    await getAccountStore().saveMeta("stalls", JSON.stringify(this.leases));
  }

  /** The lease on a stall, if it's still running. */
  private live(id: StallId): Lease | undefined {
    const l = this.leases[id];
    return l && l.until > this.now() ? l : undefined;
  }

  private near(sid: string, s: StallDef): boolean {
    const p = this.h.player(sid);
    if (!p || p.map !== s.map) return false;
    const at = stallAt(s);
    return Math.hypot(p.x - at.x, p.y - at.y) <= STALL_RANGE;
  }

  signs(): StallSign[] {
    return STALLS.map((s) => {
      const l = this.live(s.id);
      return { id: s.id, name: l?.name ?? s.name, open: !!l };
    });
  }

  join(client: Client) {
    client.send("stallSigns", this.signs());
  }

  private publish() {
    this.h.broadcast("stallSigns", this.signs());
  }

  /** Find the stall and check you're at it (and not downed or Wanted for business). */
  private guard(client: Client, id: StallId): { s: StallDef; a: Account } | null {
    const a = this.h.account(client.sessionId);
    const s = stallDef(id);
    if (!a || !s) return null;
    if (!this.near(client.sessionId, s)) {
      this.h.reject(client, "too far");
      return null;
    }
    if (this.h.downed(client.sessionId)) {
      this.h.reject(client, "downed");
      return null;
    }
    if (this.busy.has(client.sessionId)) {
      this.h.reject(client, "busy");
      return null;
    }
    return { s, a };
  }

  private rentRefusal(sid: string, s: StallDef): string {
    const a = this.h.account(sid);
    if (!a) return "missing";
    const l = this.live(s.id as StallId);
    if (l && l.accountId !== a.id) return "stall taken";
    if (!l && STALLS.some((o) => o.id !== s.id && this.live(o.id)?.accountId === a.id)) return "one stall";
    if (s.kind === "inn" && ageGroup(a.dob) !== "adult") return "adults only";
    if (this.h.wanted(sid) > 0) return "wanted";
    if (l && l.until - this.now() > (STALL_MAX_WEEKS - 1) * STALL_WEEK_MS) return "paid up";
    return "";
  }

  async view(sid: string, id: StallId): Promise<StallView | null> {
    const s = stallDef(id);
    const a = this.h.account(sid);
    if (!s || !a) return null;
    const l = this.live(id);
    const now = this.now();
    const goods = l ? (await getAccountStore().stallListings(id)).filter((x) => x.expiresAt > now && x.sellerId === l.accountId) : [];
    return {
      id, name: l?.name ?? s.name, kind: s.kind, rent: s.rent, slots: s.slots,
      owner: l ? { name: l.owner, mine: l.accountId === a.id } : null,
      until: l?.until ?? 0,
      goods: goods.map((g) => ({ id: g.id, def: g.def, qty: g.qty, dur: g.dur, quality: g.quality, price: g.price })),
      canRent: this.rentRefusal(sid, s),
    };
  }

  private async send(client: Client, id: StallId) {
    const v = await this.view(client.sessionId, id);
    if (v) client.send("stall", v);
  }

  /** Run one stall action, then refresh the stall, purse and bags. */
  private async act(client: Client, id: StallId, run: () => Promise<string | null>) {
    const sid = client.sessionId;
    this.busy.add(sid);
    try {
      const problem = await run();
      if (problem) this.h.reject(client, problem);
      await this.send(client, id);
      void this.h.sendWallet(client);
      void this.h.refreshInventory(sid);
    } finally {
      this.busy.delete(sid);
    }
  }

  async open(client: Client, msg: ClientMessage<"stallOpen">) {
    if (this.guard(client, msg.stall)) await this.send(client, msg.stall);
  }

  async rent(client: Client, msg: ClientMessage<"stallRent">) {
    const g = this.guard(client, msg.stall);
    if (!g) return;
    const { s, a } = g;
    await this.act(client, msg.stall, async () => {
      const why = this.rentRefusal(client.sessionId, s);
      if (why) return why;
      const old = this.live(msg.stall);
      const weeks = Math.min(msg.weeks, STALL_MAX_WEEKS - Math.ceil(((old?.until ?? this.now()) - this.now()) / STALL_WEEK_MS));
      if (weeks < 1) return "paid up";
      const cost = s.rent * weeks;
      if ((await getAccountStore().spend(a.id, cost, `stall_rent:${s.id}`)) !== "ok") return "not enough coins";
      void treasury().income(cost, `stall:${s.id}`, a.id).catch(() => undefined);
      const owner = this.h.player(client.sessionId)?.name || a.name;
      const until = Math.max(this.now(), old?.until ?? 0) + weeks * STALL_WEEK_MS;
      // A new keeper: anything a lapsed keeper left behind waits for them at the Trading Post.
      if (!old) await getAccountStore().expireStall(s.id, this.now());
      this.leases[msg.stall] = { accountId: a.id, owner, name: old?.name ?? (s.kind === "inn" ? s.name : `${owner}'s stall`.slice(0, STALL_NAME_MAX)), until };
      await this.save();
      this.publish();
      client.send("stallDone", { kind: old ? "extended" : "rented", text: old ? `Paid ${weeks} more week${weeks === 1 ? "" : "s"}.` : `The ${s.kind === "inn" ? "inn" : "stall"} is yours for ${weeks} week${weeks === 1 ? "" : "s"}!` });
      if (!old) this.h.notifyNear(client.sessionId, "stallOpened", { stall: s.id });
      return null;
    });
  }

  private owned(client: Client, id: StallId, a: Account): Lease | null {
    const l = this.live(id);
    if (!l || l.accountId !== a.id) {
      this.h.reject(client, "not your stall");
      return null;
    }
    return l;
  }

  async name(client: Client, msg: ClientMessage<"stallName">) {
    const g = this.guard(client, msg.stall);
    if (!g) return;
    const l = this.owned(client, msg.stall, g.a);
    if (!l) return;
    const name = tidyChat(maskProfanity(stripContactInfo(stripLinks(msg.name)))).slice(0, STALL_NAME_MAX).trim();
    if (!name) return this.h.reject(client, "bad name");
    l.name = name;
    await this.save();
    this.publish();
    await this.send(client, msg.stall);
  }

  async stock(client: Client, msg: ClientMessage<"stallStock">) {
    const g = this.guard(client, msg.stall);
    if (!g) return;
    const l = this.owned(client, msg.stall, g.a);
    if (!l) return;
    await this.act(client, msg.stall, async () => {
      const r = await getAccountStore().listItem(g.a.id, l.owner, msg.id, msg.price, this.now(), { id: g.s.id, until: this.now() + STALL_LISTING_MS, slots: g.s.slots });
      return r === "ok" ? null : { missing: "not in your bags", poor: "not enough coins", "too many": "stall full" }[r];
    });
  }

  async take(client: Client, msg: ClientMessage<"stallTake">) {
    const g = this.guard(client, msg.stall);
    if (!g) return;
    await this.act(client, msg.stall, async () => {
      const r = await getAccountStore().cancelListing(g.a.id, msg.listing);
      return r === "ok" ? null : r === "full" ? "bags full" : "already sold";
    });
  }

  async buy(client: Client, msg: ClientMessage<"stallBuy">) {
    const g = this.guard(client, msg.stall);
    if (!g) return;
    const l = this.live(msg.stall);
    if (!l) return this.h.reject(client, "stall closed");
    await this.act(client, msg.stall, async () => {
      const r = await getAccountStore().buyListing(g.a.id, msg.listing, msg.price, this.now(), msg.stall);
      if (r !== "ok") return { gone: "already sold", own: "that's yours", poor: "not enough coins", full: "bags full", changed: "the price changed" }[r];
      void treasury().income(salesTax(msg.price), `tax:${msg.stall}`, g.a.id).catch(() => undefined);
      this.h.deed?.(client.sessionId, "sale");
      client.send("stallDone", { kind: "bought", text: `Bought for 🪙 ${msg.price}.` });
      client.send("sound", { name: "coins" });
      this.h.notifyNear(client.sessionId, "stallSale", { stall: msg.stall, id: client.sessionId });
      const ownerSid = this.h.sessions().find((s) => this.h.account(s)?.id === l.accountId);
      const oc = ownerSid ? this.h.client(ownerSid) : undefined;
      if (oc) {
        oc.send("notice", { text: `🪙 Someone bought from ${l.name} for ${msg.price} coins (less tax).` });
        void this.h.sendWallet(oc);
      }
      return null;
    });
  }

  async leave(client: Client, msg: ClientMessage<"stallLeave">) {
    const a = this.h.account(client.sessionId);
    if (!a) return;
    const l = this.live(msg.stall);
    if (!l || l.accountId !== a.id) return this.h.reject(client, "not your stall");
    await this.close(msg.stall);
    client.send("stallDone", { kind: "left", text: "You gave up the lease. Unsold goods wait for you at the Trading Post." });
    await this.send(client, msg.stall);
  }

  private async close(id: StallId) {
    delete this.leases[id];
    await getAccountStore().expireStall(id, this.now());
    await this.save();
    this.publish();
  }

  /** Once a minute: leases that ran out end; their goods wait at the Trading Post. */
  async tick() {
    const now = this.now();
    for (const s of STALLS) {
      const l = this.leases[s.id];
      if (!l || l.until > now) continue;
      await this.close(s.id);
      const sid = this.h.sessions().find((x) => this.h.account(x)?.id === l.accountId);
      if (sid) this.h.client(sid)?.send("notice", { text: `Your lease on ${l.name} has ended. Unsold goods wait for you at the Trading Post.` });
    }
  }

  /** For tests: who keeps a stall. */
  keeper(id: StallId): string | undefined {
    return this.live(id)?.accountId;
  }
}
