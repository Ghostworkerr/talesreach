/**
 * Trading rules (task 3.1), shared by both account stores: given what the players own, work out
 * which item rows move, shrink or appear, which coins change and what is logged. Pure functions:
 * the SQL store runs them inside one transaction with the rows locked, the memory store directly.
 *
 * Items keep their unique id when they change hands (the row moves to the new owner); only a
 * part of a stack handed over for an order becomes a new row with a new id. Nothing is copied.
 */
import { randomUUID } from "node:crypto";
import { ITEMS, isBagPlace, sellerGets, type ItemView, type MarketView } from "@talesreach/shared";
import { bagPlace, freeBagSpace, isEquipSlot } from "./inventory.js";

/** Where an item waits at the Trading Post: listed for sale, or a parcel to collect. */
export const MARKET_PLACE = "market";
export const PARCEL_PLACE = "parcel";
/** In your bags or worn: the only places you can use, move, drop or sell from. */
export const isHeld = (place: string) => isBagPlace(place) || isEquipSlot(place);

export type ItemOp =
  | { k: "move"; id: string; to: string; place: string }
  | { k: "qty"; id: string; qty: number }
  | { k: "create"; id: string; accountId: string; def: string; qty: number; dur: number; place: string };
export interface ItemLogLine {
  accountId: string;
  itemId: string;
  def: string;
  qtyDelta: number;
  reason: string;
}
export interface CoinLine {
  accountId: string;
  delta: number;
  reason: string;
}
export interface TradePlan {
  ops: ItemOp[];
  itemLog: ItemLogLine[];
  coins: CoinLine[];
}
export type PlanResult<R extends string> = { result: "ok"; plan: TradePlan } | { result: R };

const empty = (): TradePlan => ({ ops: [], itemLog: [], coins: [] });

/** Free bag spaces after some items leave. */
function freeSpaces(items: ItemView[], leaving: Set<string>, n: number): string[] | null {
  const staying = items.filter((i) => !leaving.has(i.id));
  const taken = new Set<string>();
  const out: string[] = [];
  for (let k = 0; k < n; k++) {
    const space = freeBagSpace(staying, taken);
    if (space < 0) return null;
    const place = bagPlace(space);
    taken.add(place);
    out.push(place);
  }
  return out;
}

export interface Offer {
  items: string[];
  coins: number;
}
export interface Party {
  id: string;
  coins: number;
  items: ItemView[];
  offer: Offer;
}

/** Swap two offers. Every offered item must be in its owner's bags; both sides need room and coins. */
export function planTrade(a: Party, b: Party): PlanResult<"missing" | "full" | "poor"> {
  const plan = empty();
  for (const [from, to] of [
    [a, b],
    [b, a],
  ] as const) {
    if (from.coins < from.offer.coins) return { result: "poor" };
    const outgoing = from.offer.items.map((id) => from.items.find((i) => i.id === id));
    if (outgoing.some((i) => !i || !isBagPlace(i.place))) return { result: "missing" };
    const incomingTo = new Set(to.offer.items);
    const spaces = freeSpaces(to.items, incomingTo, outgoing.length);
    if (!spaces) return { result: "full" };
    outgoing.forEach((item, k) => {
      plan.ops.push({ k: "move", id: item!.id, to: to.id, place: spaces[k]! });
      plan.itemLog.push({ accountId: from.id, itemId: item!.id, def: item!.def, qtyDelta: -item!.qty, reason: `trade:${to.id.slice(0, 8)}` });
      plan.itemLog.push({ accountId: to.id, itemId: item!.id, def: item!.def, qtyDelta: item!.qty, reason: `trade:${from.id.slice(0, 8)}` });
    });
    if (from.offer.coins > 0) {
      plan.coins.push({ accountId: from.id, delta: -from.offer.coins, reason: `trade:${to.id.slice(0, 8)}` });
      plan.coins.push({ accountId: to.id, delta: from.offer.coins, reason: `trade:${from.id.slice(0, 8)}` });
    }
  }
  return { result: "ok", plan };
}

/** Put one of your things on the Trading Post: it leaves your bags and the fee is paid. */
export function planList(sellerId: string, coins: number, items: ItemView[], itemId: string, fee: number): PlanResult<"missing" | "poor"> {
  const item = items.find((i) => i.id === itemId);
  if (!item || !isBagPlace(item.place)) return { result: "missing" };
  if (coins < fee) return { result: "poor" };
  return {
    result: "ok",
    plan: {
      ops: [{ k: "move", id: item.id, to: sellerId, place: MARKET_PLACE }],
      itemLog: [{ accountId: sellerId, itemId: item.id, def: item.def, qtyDelta: 0, reason: "market_list" }],
      coins: [{ accountId: sellerId, delta: -fee, reason: `market_fee:${item.def}` }],
    },
  };
}

export interface ListingRow {
  id: number;
  sellerId: string;
  itemId: string;
  price: number;
  expiresAt: number;
}

/** Buy a listing: the item goes into the buyer's bags, the coins (less tax) to the seller. */
export function planBuy(
  listing: ListingRow,
  item: (ItemView & { accountId: string }) | undefined,
  buyerId: string,
  buyerCoins: number,
  buyerItems: ItemView[],
  now: number,
): PlanResult<"gone" | "own" | "poor" | "full"> {
  if (!item || item.accountId !== listing.sellerId || item.place !== MARKET_PLACE || listing.expiresAt <= now) return { result: "gone" };
  if (listing.sellerId === buyerId) return { result: "own" };
  if (buyerCoins < listing.price) return { result: "poor" };
  const spaces = freeSpaces(buyerItems, new Set(), 1);
  if (!spaces) return { result: "full" };
  const reason = `market:${listing.id}`;
  return {
    result: "ok",
    plan: {
      ops: [{ k: "move", id: item.id, to: buyerId, place: spaces[0]! }],
      itemLog: [
        { accountId: listing.sellerId, itemId: item.id, def: item.def, qtyDelta: -item.qty, reason },
        { accountId: buyerId, itemId: item.id, def: item.def, qtyDelta: item.qty, reason },
      ],
      coins: [
        { accountId: buyerId, delta: -listing.price, reason: `market_buy:${listing.id}` },
        { accountId: listing.sellerId, delta: sellerGets(listing.price), reason: `market_sale:${listing.id}` },
      ],
    },
  };
}

/** Move things waiting at the post (a listing taken back, parcels) into the owner's bags, as many as fit. */
export function planCollect(ownerId: string, items: ItemView[], ids: string[], reason: string): { plan: TradePlan; left: number } {
  const plan = empty();
  const waiting = ids.map((id) => items.find((i) => i.id === id)).filter((i): i is ItemView => !!i && !isHeld(i.place));
  const taken = new Set<string>();
  let left = 0;
  for (const item of waiting) {
    const space = freeBagSpace(items, taken);
    if (space < 0) {
      left += 1;
      continue;
    }
    const place = bagPlace(space);
    taken.add(place);
    plan.ops.push({ k: "move", id: item.id, to: ownerId, place });
    plan.itemLog.push({ accountId: ownerId, itemId: item.id, def: item.def, qtyDelta: 0, reason });
  }
  return { plan, left };
}

export interface OrderRow {
  id: number;
  buyerId: string;
  def: string;
  qty: number;
  price: number;
  expiresAt: number;
}

/**
 * Fill (part of) an order from the seller's bags: whole stacks move to the buyer as parcels; a part
 * of a stack becomes a new parcel row. The seller is paid from the coins the post holds (less tax).
 */
export function planFill(order: OrderRow, sellerId: string, sellerItems: ItemView[], qty: number, now: number): PlanResult<"gone" | "own" | "missing"> {
  if (order.expiresAt <= now || order.qty <= 0) return { result: "gone" };
  if (order.buyerId === sellerId) return { result: "own" };
  const n = Math.min(qty, order.qty);
  if (!Number.isInteger(n) || n <= 0) return { result: "missing" };
  const stacks = sellerItems.filter((i) => i.def === order.def && isBagPlace(i.place)).sort((x, y) => x.qty - y.qty);
  if (stacks.reduce((t, s) => t + s.qty, 0) < n) return { result: "missing" };
  const plan = empty();
  const reason = `order:${order.id}`;
  let need = n;
  for (const s of stacks) {
    if (need <= 0) break;
    const give = Math.min(need, s.qty);
    need -= give;
    plan.itemLog.push({ accountId: sellerId, itemId: s.id, def: s.def, qtyDelta: -give, reason });
    if (give === s.qty) {
      plan.ops.push({ k: "move", id: s.id, to: order.buyerId, place: PARCEL_PLACE });
      plan.itemLog.push({ accountId: order.buyerId, itemId: s.id, def: s.def, qtyDelta: give, reason });
    } else {
      const id = randomUUID();
      plan.ops.push({ k: "qty", id: s.id, qty: s.qty - give });
      plan.ops.push({ k: "create", id, accountId: order.buyerId, def: s.def, qty: give, dur: s.dur || (ITEMS[s.def]?.durability ?? 0), place: PARCEL_PLACE });
      plan.itemLog.push({ accountId: order.buyerId, itemId: id, def: s.def, qtyDelta: give, reason });
    }
  }
  plan.coins.push({ accountId: sellerId, delta: sellerGets(n * order.price), reason: `order_sale:${order.id}` });
  return { result: "ok", plan };
}

export interface ListingRecord extends ListingRow {
  sellerName: string;
  /** The player stall it's sold at ("" = the Trading Post). */
  stall: string;
  def: string;
  qty: number;
  dur: number;
  quality: number;
}
export interface OrderRecord extends OrderRow {
  buyerName: string;
}

/** What one player sees at the Trading Post: live listings and orders (yours always), and parcels. */
export function marketViewOf(listings: ListingRecord[], orders: OrderRecord[], parcels: ItemView[], accountId: string, now: number): MarketView {
  return {
    listings: listings
      // Goods on a player's stall are sold only at that stall (the seller still sees them here).
      .filter((l) => l.sellerId === accountId || (l.expiresAt > now && !l.stall))
      .slice(0, 120)
      .map((l) => ({ id: l.id, seller: l.sellerName, def: l.def, qty: l.qty, dur: l.dur, quality: l.quality, price: l.price, expires: l.expiresAt, mine: l.sellerId === accountId })),
    orders: orders
      .filter((o) => o.qty > 0 && (o.buyerId === accountId || o.expiresAt > now))
      .slice(0, 120)
      .map((o) => ({ id: o.id, buyer: o.buyerName, def: o.def, qty: o.qty, price: o.price, expires: o.expiresAt, mine: o.buyerId === accountId })),
    parcels: parcels.filter((p) => p.place === PARCEL_PLACE).map((p) => ({ id: p.id, def: p.def, qty: p.qty })),
  };
}
