import { z } from "zod";
import { ITEM_IDS } from "./items.js";
import { PlayerId } from "./chat.js";
import { policy } from "./realm.js";

/**
 * Task 3.1: players trading with each other.
 *
 * - **Trade window**: two players standing together each put up to six things and some coins on
 *   the table; when both press Accept the server swaps everything in one go. Changing the offer
 *   un-accepts both sides, so nobody can be tricked by a last-second swap.
 * - **Trading Post** (the red stall on the market square): list one of your things at a price.
 *   Listing costs a small fee; when it sells the post keeps a sales tax and the rest goes to the
 *   seller — even while they're away. Unsold goods can be taken back.
 * - **Orders board**: post "wanted: 10 iron ore at 6 coins each". Your coins are held by the post.
 *   Anyone can fill the order (all or part); the goods wait for you at the post as a parcel.
 *
 * The server decides everything: prices are what's listed, coins and items move only inside one
 * database transaction, and every change is logged.
 */

export const MARKET_RANGE = 48;
export const TRADE_RANGE = 64;
/** Things each side can put in one trade. */
export const TRADE_SLOTS = 6;
export const MAX_PRICE = 50_000;
export const MAX_LISTINGS = 8;
export const MAX_ORDERS = 5;
export const MAX_ORDER_QTY = 99;
export const LISTING_MS = 7 * 86_400_000;
export const ORDER_MS = 7 * 86_400_000;
/** How long a trade invitation waits for an answer. */
export const TRADE_ASK_MS = 30_000;
export const LISTING_FEE_PCT = 2;
export const SALES_TAX_PCT = 8;

/** Paid up front to list something (kept even if it doesn't sell): 2%, at least 1 coin. */
export const listingFee = (price: number) => Math.max(1, Math.floor((price * LISTING_FEE_PCT) / 100));
/** Kept by the Trading Post from each sale (8%, rounded down). */
/** The tax in force (the Monarch sets it within bounds, task 4.1; SALES_TAX_PCT is the default). */
export const salesTax = (price: number) => Math.floor((price * policy.salesTax) / 100);
/** What the seller receives for a sale at `price`. */
export const sellerGets = (price: number) => price - salesTax(price);

export interface ListingView {
  id: number;
  seller: string;
  def: string;
  qty: number;
  dur: number;
  quality: number;
  price: number;
  expires: number;
  mine: boolean;
}

export interface OrderView {
  id: number;
  buyer: string;
  def: string;
  /** Still wanted. */
  qty: number;
  /** Price for each one. */
  price: number;
  expires: number;
  mine: boolean;
}

export interface MarketView {
  listings: ListingView[];
  orders: OrderView[];
  /** Things waiting for you (filled orders, expired listings). */
  parcels: { id: string; def: string; qty: number }[];
}

/** One side of a trade, as both players see it. */
export interface TradeSide {
  name: string;
  items: { id: string; def: string; qty: number; dur: number }[];
  coins: number;
  accepted: boolean;
}
export interface TradeView {
  me: TradeSide;
  them: TradeSide;
}

const Uuid = z.string().uuid();
const Price = z.number().int().min(1).max(MAX_PRICE);
const RowId = z.number().int().min(1).max(2 ** 31 - 1);

/** "marketOpen": show the Trading Post (only beside it). */
export const MarketOpenMessage = z.object({}).strict();
/** "marketList": put one of your things up for sale at a price. */
export const MarketListMessage = z.object({ id: Uuid, price: Price }).strict();
/** "marketBuy": buy a listing at its listed price. `price` must match (no surprise changes). */
export const MarketBuyMessage = z.object({ listing: RowId, price: Price }).strict();
/** "marketCancel": take your listing back. */
export const MarketCancelMessage = z.object({ listing: RowId }).strict();
/** "orderPost": wanted — some of a kind of thing at a price each. */
export const OrderPostMessage = z
  .object({ def: z.enum(ITEM_IDS as [string, ...string[]]), qty: z.number().int().min(1).max(MAX_ORDER_QTY), price: Price })
  .strict()
  .refine((m) => m.qty * m.price <= MAX_PRICE, "too dear");
/** "orderFill": hand over some of what an order wants, from your bags. */
export const OrderFillMessage = z.object({ order: RowId, qty: z.number().int().min(1).max(MAX_ORDER_QTY) }).strict();
/** "orderCancel": stop your order; the coins still held come back. */
export const OrderCancelMessage = z.object({ order: RowId }).strict();
/** "parcelCollect": take what's waiting for you at the post into your bags. */
export const ParcelCollectMessage = z.object({}).strict();

/** "tradeInvite": ask a nearby player to trade. */
export const TradeInviteMessage = z.object({ pid: PlayerId }).strict();
/** "tradeRespond": yes or no to an invitation. */
export const TradeRespondMessage = z.object({ accept: z.boolean() }).strict();
/** "tradeOffer": what you put on the table (whole stacks, by item id) and coins. */
export const TradeOfferMessage = z
  .object({
    items: z.array(Uuid).max(TRADE_SLOTS).refine((ids) => new Set(ids).size === ids.length, "twice"),
    coins: z.number().int().min(0).max(MAX_PRICE),
  })
  .strict();
/** "tradeAccept": happy with both offers. */
export const TradeAcceptMessage = z.object({}).strict();
/** "tradeCancel": close the trade window. */
export const TradeCancelMessage = z.object({}).strict();
