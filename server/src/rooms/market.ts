import type { Client } from "@colyseus/core";
import {
  ITEMS, MARKET_RANGE, TRADE_ASK_MS, TRADE_RANGE, isBagPlace, listingFee, salesTax, kingdomOfMap, policyFor,
  type ClientMessage, type GameMap, type ItemView, type TradeSide, type TradeView,
} from "@talesreach/shared";
import { getAccountStore } from "../services.js";
import { treasury } from "../treasury.js";
import type { Account } from "../db/store.js";
import type { Offer } from "../db/market.js";

export interface MarketHooks {
  account(sessionId: string): Account | undefined;
  /** Character name (state). */
  nameOf(sessionId: string): string;
  client(sessionId: string): Client | undefined;
  player(sessionId: string): { x: number; y: number; map: string } | undefined;
  maps: Record<string, GameMap>;
  reject(client: Client, reason: string): void;
  sendWallet(client: Client): Promise<unknown>;
  refreshInventory(sessionId: string): Promise<ItemView[]>;
  /** Another player by public id, unless either has blocked the other. */
  findPeer(sessionId: string, pid: string): { sessionId: string; name: string; pid: string } | null;
  pidOf(sessionId: string): string | undefined;
  /** Is this player downed (no trading while knocked out)? */
  downed(sessionId: string): boolean;
  /** An honest deal raises standing with the Merchants' League (task 3.3). */
  deed?(sessionId: string, deed: "sale"): void;
  /** Tell everyone near a spot (for a little celebration). */
  notifyNear(map: string, x: number, y: number, type: string, msg: unknown): void;
}

interface Side {
  sid: string;
  offer: Offer;
  accepted: boolean;
}
interface Session {
  a: Side;
  b: Side;
  busy: boolean;
}

/**
 * Task 3.1: the trade window between two players, and the Trading Post on the market square
 * (listings, "wanted" orders, parcels). Every action is checked here (who, where, how many) and
 * then done by the account store in one locked transaction, so nothing can be duplicated.
 */
export class Market {
  /** Invitations waiting: invited session -> who asked and until when. */
  private readonly asks = new Map<string, { from: string; until: number }>();
  /** Open trade windows, by both sessions. */
  private readonly sessions = new Map<string, Session>();
  private readonly inFlight = new Set<string>();

  constructor(private readonly h: MarketHooks) {}

  // ---------------------------------------------------------------- where
  private distance(a: string, b: string): number {
    const p = this.h.player(a);
    const q = this.h.player(b);
    if (!p || !q || p.map !== q.map) return Infinity;
    return Math.hypot(p.x - q.x, p.y - q.y);
  }

  /** Standing at the Trading Post? */
  nearPost(sid: string): boolean {
    const p = this.h.player(sid);
    if (!p) return false;
    return (this.h.maps[p.map]?.points ?? []).some((pt) => pt.type === "market" && Math.hypot(pt.x - p.x, pt.y - p.y) <= MARKET_RANGE);
  }

  isPost(target: string): boolean {
    // "market", "market_2", and the capitals' "market_<kingdom>".
    return /^market(_[a-z0-9]+)?$/.test(target);
  }

  /** Whose treasury a sale here pays into: the kingdom of the land (the Vale by default). */
  private kingdomHere(sid: string) {
    const p = this.h.player(sid);
    return (p && kingdomOfMap(p.map)) || "vale";
  }

  /** Sunreach's caravan toll (percent of the price, paid by the buyer on top) where it applies. */
  tollHere(sid: string): number {
    return this.kingdomHere(sid) === "sunreach" ? policyFor("sunreach", "caravanToll") : 0;
  }

  // ---------------------------------------------------------------- trade window
  invite(client: Client, msg: ClientMessage<"tradeInvite">) {
    const sid = client.sessionId;
    const them = this.h.findPeer(sid, msg.pid);
    if (!them || !this.h.account(sid)) return this.h.reject(client, "player not found");
    if (this.sessions.has(sid)) return this.h.reject(client, "already trading");
    if (this.sessions.has(them.sessionId)) return this.h.reject(client, "they're busy");
    if (this.distance(sid, them.sessionId) > TRADE_RANGE) return this.h.reject(client, "too far");
    if (this.h.downed(sid) || this.h.downed(them.sessionId)) return this.h.reject(client, "not now");
    this.asks.set(them.sessionId, { from: sid, until: Date.now() + TRADE_ASK_MS });
    this.h.client(them.sessionId)?.send("tradeAsk", { pid: this.h.pidOf(sid), name: this.h.nameOf(sid) });
    client.send("notice", { text: `Asked ${them.name} to trade.` });
  }

  respond(client: Client, msg: ClientMessage<"tradeRespond">) {
    const sid = client.sessionId;
    const ask = this.asks.get(sid);
    this.asks.delete(sid);
    if (!ask || ask.until < Date.now()) return this.h.reject(client, "no invitation");
    const from = this.h.client(ask.from);
    if (!msg.accept) {
      from?.send("notice", { text: `${this.h.nameOf(sid)} doesn't want to trade just now.` });
      return;
    }
    const pid = this.h.pidOf(ask.from);
    if (!from || !pid || !this.h.findPeer(sid, pid)) return this.h.reject(client, "player not found");
    if (this.sessions.has(sid) || this.sessions.has(ask.from)) return this.h.reject(client, "they're busy");
    if (this.distance(sid, ask.from) > TRADE_RANGE) return this.h.reject(client, "too far");
    const s: Session = { a: { sid: ask.from, offer: { items: [], coins: 0 }, accepted: false }, b: { sid, offer: { items: [], coins: 0 }, accepted: false }, busy: false };
    this.sessions.set(ask.from, s);
    this.sessions.set(sid, s);
    void this.show(s);
  }

  async offer(client: Client, msg: ClientMessage<"tradeOffer">) {
    const sid = client.sessionId;
    const s = this.sessions.get(sid);
    const account = this.h.account(sid);
    if (!s || !account) return this.h.reject(client, "not trading");
    if (s.busy) return this.h.reject(client, "busy");
    // Check now (the store checks again when the swap happens).
    const items = await getAccountStore().inventory(account.id);
    const wallet = await getAccountStore().wallet(account.id);
    if (!msg.items.every((id) => items.some((i) => i.id === id && isBagPlace(i.place)))) return this.h.reject(client, "not yours");
    if (msg.coins > wallet.coins) return this.h.reject(client, "not enough coins");
    if (this.sessions.get(sid) !== s) return;
    const me = s.a.sid === sid ? s.a : s.b;
    me.offer = { items: [...msg.items], coins: msg.coins };
    // Any change: both must look again and accept again.
    s.a.accepted = false;
    s.b.accepted = false;
    await this.show(s);
  }

  async accept(client: Client) {
    const sid = client.sessionId;
    const s = this.sessions.get(sid);
    if (!s) return this.h.reject(client, "not trading");
    if (s.busy) return this.h.reject(client, "busy");
    const me = s.a.sid === sid ? s.a : s.b;
    me.accepted = true;
    if (!s.a.accepted || !s.b.accepted) return void this.show(s);
    const A = this.h.account(s.a.sid);
    const B = this.h.account(s.b.sid);
    const pidB = this.h.pidOf(s.b.sid);
    if (!A || !B || !pidB || !this.h.findPeer(s.a.sid, pidB)) return this.close(s, "The trade was called off.");
    if (this.distance(s.a.sid, s.b.sid) > TRADE_RANGE) return this.close(s, "You walked too far apart to trade.");
    s.busy = true;
    const result = await getAccountStore().trade({ id: A.id, offer: s.a.offer }, { id: B.id, offer: s.b.offer });
    s.busy = false;
    if (result !== "ok") {
      s.a.accepted = false;
      s.b.accepted = false;
      const why = result === "full" ? "Someone's bags are too full." : result === "poor" ? "Someone doesn't have those coins any more." : "Something on the table isn't there any more.";
      for (const side of [s.a, s.b]) this.h.client(side.sid)?.send("notice", { text: why });
      return void this.show(s);
    }
    this.end(s);
    for (const [me2, them] of [
      [s.a, s.b],
      [s.b, s.a],
    ] as const) {
      const c = this.h.client(me2.sid);
      if (!c) continue;
      c.send("tradeDone", { name: this.h.nameOf(them.sid), got: this.describe(them.offer, await this.itemsOf(me2.sid)) });
      c.send("sound", { name: "coins" });
      void this.h.sendWallet(c);
      void this.h.refreshInventory(me2.sid);
    }
    const p = this.h.player(s.a.sid);
    const q = this.h.player(s.b.sid);
    if (p && q) this.h.notifyNear(p.map, (p.x + q.x) / 2, (p.y + q.y) / 2, "tradeCheer", { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
  }

  cancel(client: Client) {
    const s = this.sessions.get(client.sessionId);
    if (!s) return;
    if (s.busy) return this.h.reject(client, "busy");
    this.close(s, `${this.h.nameOf(client.sessionId)} closed the trade.`);
  }

  /** Someone left the world (or was knocked out): close their trade and drop invitations. */
  leave(sid: string) {
    const s = this.sessions.get(sid);
    if (s && !s.busy) this.close(s, "The trade was called off.");
    this.asks.delete(sid);
    for (const [k, v] of this.asks) if (v.from === sid) this.asks.delete(k);
  }

  /** Every second: close trades whose players walked apart; forget old invitations. */
  update(now = Date.now()) {
    for (const [k, v] of this.asks) if (v.until < now) this.asks.delete(k);
    for (const s of new Set(this.sessions.values())) {
      if (s.busy) continue;
      if (this.distance(s.a.sid, s.b.sid) > TRADE_RANGE || this.h.downed(s.a.sid) || this.h.downed(s.b.sid)) this.close(s, "You walked too far apart to trade.");
    }
  }

  isTrading(sid: string): boolean {
    return this.sessions.has(sid);
  }

  private end(s: Session) {
    this.sessions.delete(s.a.sid);
    this.sessions.delete(s.b.sid);
  }

  private close(s: Session, text: string) {
    this.end(s);
    for (const side of [s.a, s.b]) this.h.client(side.sid)?.send("tradeClosed", { text });
  }

  private async itemsOf(sid: string): Promise<ItemView[]> {
    const a = this.h.account(sid);
    return a ? getAccountStore().inventory(a.id) : [];
  }

  private describe(offer: Offer, items: ItemView[]): string {
    const parts = offer.items.map((id) => items.find((i) => i.id === id)).filter((i): i is ItemView => !!i).map((i) => `${i.qty > 1 ? `${i.qty} × ` : ""}${ITEMS[i.def]?.name ?? i.def}`);
    if (offer.coins) parts.push(`${offer.coins} coins`);
    return parts.join(", ") || "nothing";
  }

  /** Send both players the table as it is now. */
  private async show(s: Session) {
    const [ia, ib] = await Promise.all([this.itemsOf(s.a.sid), this.itemsOf(s.b.sid)]);
    const side = (x: Side, items: ItemView[]): TradeSide => ({
      name: this.h.nameOf(x.sid),
      items: x.offer.items.map((id) => items.find((i) => i.id === id)).filter((i): i is ItemView => !!i).map((i) => ({ id: i.id, def: i.def, qty: i.qty, dur: i.dur })),
      coins: x.offer.coins,
      accepted: x.accepted,
    });
    const A = side(s.a, ia);
    const B = side(s.b, ib);
    const view = (me: TradeSide, them: TradeSide): TradeView => ({ me, them });
    this.h.client(s.a.sid)?.send("trade", view(A, B));
    this.h.client(s.b.sid)?.send("trade", view(B, A));
  }

  // ---------------------------------------------------------------- Trading Post
  private guardPost(client: Client): Account | null {
    const account = this.h.account(client.sessionId);
    if (!account) return null;
    if (!this.nearPost(client.sessionId)) {
      this.h.reject(client, "too far");
      return null;
    }
    if (this.inFlight.has(client.sessionId)) {
      this.h.reject(client, "busy");
      return null;
    }
    return account;
  }

  /** Do one Trading Post action, then refresh the view, the purse and the bags. */
  private async act(client: Client, run: () => Promise<string | null>) {
    const sid = client.sessionId;
    this.inFlight.add(sid);
    try {
      const problem = await run();
      if (problem) this.h.reject(client, problem);
      await this.open(client, true);
      void this.h.sendWallet(client);
      void this.h.refreshInventory(sid);
    } finally {
      this.inFlight.delete(sid);
    }
  }

  async open(client: Client, quiet = false) {
    const account = this.h.account(client.sessionId);
    if (!account) return;
    if (!this.nearPost(client.sessionId)) return quiet ? undefined : this.h.reject(client, "too far");
    const view = await getAccountStore().marketView(account.id, Date.now());
    client.send("market", { ...view, toll: this.tollHere(client.sessionId) });
  }

  async list(client: Client, msg: ClientMessage<"marketList">) {
    const account = this.guardPost(client);
    if (!account) return;
    if (this.sessions.has(client.sessionId)) return this.h.reject(client, "finish your trade first");
    await this.act(client, async () => {
      const r = await getAccountStore().listItem(account.id, this.h.nameOf(client.sessionId), msg.id, msg.price, Date.now());
      if (r === "ok") {
        client.send("marketDone", { kind: "listed", text: `Listed for 🪙 ${msg.price} (fee 🪙 ${listingFee(msg.price)}).` });
        client.send("sound", { name: "coins" });
        return null;
      }
      return r === "poor" ? "not enough coins for the fee" : r === "too many" ? "too many listings" : "not in your bags";
    });
  }

  async buy(client: Client, msg: ClientMessage<"marketBuy">) {
    const account = this.guardPost(client);
    if (!account) return;
    const k = this.kingdomHere(client.sessionId);
    const toll = Math.round((msg.price * this.tollHere(client.sessionId)) / 100);
    if (toll > 0 && (await getAccountStore().wallet(account.id)).coins < msg.price + toll) return this.h.reject(client, "not enough coins");
    await this.act(client, async () => {
      const r = await getAccountStore().buyListing(account.id, msg.listing, msg.price, Date.now());
      if (r === "ok") {
        void treasury(k).income(salesTax(msg.price), "tax:market").catch(() => undefined);
        // Sunreach's caravan toll: on top of the price, logged, into Sunreach's treasury.
        if (toll > 0 && (await getAccountStore().spend(account.id, toll, "toll:caravan")) === "ok") void treasury("sunreach").add(toll, "toll:caravan").catch(() => undefined);
        client.send("marketDone", { kind: "bought", text: `Bought for 🪙 ${msg.price}${toll > 0 ? ` (+🪙 ${toll} caravan toll)` : ""}.` });
        this.h.deed?.(client.sessionId, "sale");
        client.send("sound", { name: "coins" });
        return null;
      }
      return { gone: "already sold", own: "that's yours", poor: "not enough coins", full: "bags full", changed: "the price changed" }[r];
    });
  }

  async cancelListing(client: Client, msg: ClientMessage<"marketCancel">) {
    const account = this.guardPost(client);
    if (!account) return;
    await this.act(client, async () => {
      const r = await getAccountStore().cancelListing(account.id, msg.listing);
      if (r === "ok") {
        client.send("marketDone", { kind: "back", text: "Taken back into your bags." });
        return null;
      }
      return r === "full" ? "bags full" : "already sold";
    });
  }

  async post(client: Client, msg: ClientMessage<"orderPost">) {
    const account = this.guardPost(client);
    if (!account) return;
    await this.act(client, async () => {
      const r = await getAccountStore().postOrder(account.id, this.h.nameOf(client.sessionId), msg.def, msg.qty, msg.price, Date.now());
      if (r === "ok") {
        client.send("marketDone", { kind: "posted", text: `Order posted: ${msg.qty} × ${ITEMS[msg.def]?.name}. 🪙 ${msg.qty * msg.price} held by the post.` });
        client.send("sound", { name: "coins" });
        return null;
      }
      return r === "too many" ? "too many orders" : "not enough coins";
    });
  }

  async fill(client: Client, msg: ClientMessage<"orderFill">) {
    const account = this.guardPost(client);
    if (!account) return;
    if (this.sessions.has(client.sessionId)) return this.h.reject(client, "finish your trade first");
    await this.act(client, async () => {
      const r = await getAccountStore().fillOrder(account.id, msg.order, msg.qty, Date.now());
      if (r.result === "ok") {
        void treasury(this.kingdomHere(client.sessionId)).income(r.tax ?? 0, "tax:orders").catch(() => undefined);
        client.send("marketDone", { kind: "filled", text: `Handed over ${r.n}. You got 🪙 ${r.coins}.` });
        this.h.deed?.(client.sessionId, "sale");
        client.send("sound", { name: "coins" });
        return null;
      }
      return { gone: "order closed", own: "that's your order", missing: "you don't have enough" }[r.result];
    });
  }

  async cancelOrder(client: Client, msg: ClientMessage<"orderCancel">) {
    const account = this.guardPost(client);
    if (!account) return;
    await this.act(client, async () => {
      const r = await getAccountStore().cancelOrder(account.id, msg.order);
      if (r === "ok") {
        client.send("marketDone", { kind: "back", text: "Order stopped; the coins held are back in your purse." });
        return null;
      }
      return "order closed";
    });
  }

  async collect(client: Client) {
    const account = this.guardPost(client);
    if (!account) return;
    if (this.sessions.has(client.sessionId)) return this.h.reject(client, "finish your trade first");
    await this.act(client, async () => {
      const r = await getAccountStore().collectParcels(account.id);
      if (r.moved) client.send("marketDone", { kind: "collected", text: `Collected ${r.moved} parcel${r.moved === 1 ? "" : "s"}.${r.left ? " The rest wait: your bags are full." : ""}` });
      return r.moved || !r.left ? null : "bags full";
    });
  }
}
