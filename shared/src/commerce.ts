import { z } from "zod";
import { PlayerId } from "./chat.js";
import { KINGDOM_IDS, type KingdomId } from "./kingdoms.js";

const KingdomField = z.enum(KINGDOM_IDS as [KingdomId, ...KingdomId[]]).optional();

/**
 * Task 4.3: player-owned shops and the inn, the kingdom's treasury, and war.
 *
 * - **Stalls**: market stalls on the Crossroads square and in Millbrook that any player may rent
 *   by the week (paid up front, up to STALL_MAX_WEEKS ahead). The renter names the stall and
 *   stocks it from their bags at their own prices; anyone standing at the stall can buy, even
 *   while the owner is away. Sales pay the kingdom's sales tax like the Trading Post (no listing
 *   fee — the rent covers it). When the lease runs out, unsold goods wait at the Trading Post for
 *   the owner to take back. One stall per player.
 * - **The Millbrook Inn**: the tavern counter of the Millbrook Inn is leased the same way (a
 *   bigger counter, a higher rent; adults only, since it's a business people walk into). The
 *   leaseholder names the inn — the name shows over the door and on the counter.
 * - **Treasury**: half of every tax and fee the realm charges (sales tax, tolls, rents, upkeep,
 *   stall rents, fees for the crown) goes into the Vale's treasury; the rest leaves the economy
 *   as before. The Monarch spends it on royal grants to players (capped per day) and on war.
 *   Every change is written to an append-only treasury log, shown on the 👑 sheet.
 * - **War**: the Vale's rival is the Thornmarch, the kingdom beyond the eastern hills. The Monarch
 *   may declare war (it costs a war chest from the treasury). For WAR_MS, Thornmarch raiders
 *   attack the roads by the Crossroads and Millbrook; every raider downed is a point for the Vale.
 *   Reach WAR_TARGET before time runs out and the Vale wins plunder for the treasury and glory
 *   for those who fought; fail, and the treasury pays reparations. The Monarch may sue for peace
 *   early (cheaper than losing). When later regions add more player kingdoms, the same war
 *   rules will set kingdom against kingdom.
 */

// --------------------------------------------------------------------------- stalls and the inn
export interface StallDef {
  id: string;
  kind: "stall" | "inn";
  map: string;
  /** Tile the stall stands on (the counter is drawn there). */
  tx: number;
  ty: number;
  /** Default name before anyone rents it. */
  name: string;
  slots: number;
  /** Coins per week. */
  rent: number;
}
export const STALLS = [
  { id: "cross_1", kind: "stall", map: "crossroads", tx: 58, ty: 86, name: "Market stall", slots: 8, rent: 40 },
  { id: "cross_2", kind: "stall", map: "crossroads", tx: 62, ty: 86, name: "Market stall", slots: 8, rent: 40 },
  { id: "cross_3", kind: "stall", map: "crossroads", tx: 66, ty: 86, name: "Market stall", slots: 8, rent: 40 },
  { id: "cross_4", kind: "stall", map: "crossroads", tx: 70, ty: 86, name: "Market stall", slots: 8, rent: 40 },
  { id: "mill_1", kind: "stall", map: "millbrook", tx: 43, ty: 42, name: "Market stall", slots: 8, rent: 30 },
  { id: "mill_2", kind: "stall", map: "millbrook", tx: 47, ty: 42, name: "Market stall", slots: 8, rent: 30 },
  { id: "mill_inn", kind: "inn", map: "millbrook_inn", tx: 16, ty: 6, name: "The Millbrook Inn", slots: 12, rent: 120 },
] as const satisfies readonly StallDef[];
export type StallId = (typeof STALLS)[number]["id"];
export const STALL_IDS = STALLS.map((s) => s.id) as StallId[];
export const stallDef = (id: string): StallDef | undefined => STALLS.find((s) => s.id === id);
/** Centre of a stall's tile, in pixels. */
export const stallAt = (s: StallDef) => ({ x: s.tx * 16 + 8, y: s.ty * 16 + 8 });
export const STALL_RANGE = 44;
export const STALL_WEEK_MS = 7 * 86_400_000;
export const STALL_MAX_WEEKS = 4;
export const STALL_NAME_MAX = 24;

export interface StallView {
  id: StallId;
  name: string;
  kind: "stall" | "inn";
  rent: number;
  slots: number;
  /** null = free to rent. */
  owner: { name: string; mine: boolean } | null;
  until: number;
  goods: { id: number; def: string; qty: number; dur: number; quality: number; price: number }[];
  /** Why you can't rent it ("" = you can). */
  canRent: string;
}
/** What every client draws: who keeps each stall and its name. */
export interface StallSign {
  id: StallId;
  name: string;
  open: boolean;
}

const Uuid = z.string().uuid();
const StallIdSchema = z.enum(STALL_IDS as [StallId, ...StallId[]]);
const RowId = z.number().int().min(1).max(2 ** 31 - 1);
export const StallOpenMessage = z.object({ stall: StallIdSchema }).strict();
export const StallRentMessage = z.object({ stall: StallIdSchema, weeks: z.number().int().min(1).max(STALL_MAX_WEEKS) }).strict();
export const StallNameMessage = z.object({ stall: StallIdSchema, name: z.string().min(1).max(STALL_NAME_MAX) }).strict();
export const StallStockMessage = z.object({ stall: StallIdSchema, id: Uuid, price: z.number().int().min(1).max(50_000) }).strict();
export const StallTakeMessage = z.object({ stall: StallIdSchema, listing: RowId }).strict();
export const StallBuyMessage = z.object({ stall: StallIdSchema, listing: RowId, price: z.number().int().min(1).max(50_000) }).strict();
export const StallLeaveMessage = z.object({ stall: StallIdSchema }).strict();

// --------------------------------------------------------------------------- treasury
/** The share of each tax or fee that goes to the treasury (the rest leaves the economy). */
export const TREASURY_SHARE = 0.5;
export const treasuryCut = (coins: number) => Math.floor(Math.max(0, coins) * TREASURY_SHARE);
export const GRANT_MAX = 500;
/** The most the Monarch may grant in one day, all grants together. */
export const GRANT_DAY_MAX = 1_000;
export const GRANT_NOTE_MAX = 60;
export const GrantMessage = z.object({ pid: PlayerId, coins: z.number().int().min(1).max(GRANT_MAX), note: z.string().max(GRANT_NOTE_MAX), kingdom: KingdomField }).strict();

// --------------------------------------------------------------------------- war
/** The Vale's old foe (its raiders strike the Vale's roads). Other kingdoms war on KINGDOMS[k].rivals. */
export const RIVAL = { id: "thornmarch", name: "the Thornmarch", banner: "🦂" } as const;
export const WAR_CHEST = 300;
export const WAR_MS = 2 * 86_400_000;
/** Raiders the Vale must down to win. */
export const WAR_TARGET = 60;
export const WAR_PLUNDER = 900;
export const WAR_REPARATIONS = 600;
/** Suing for peace early costs this much (less than losing). */
export const PEACE_COST = 300;
export const WAR_GAP_MS = 7 * 86_400_000;
/** Coins and Fame for each raider downed in war (paid by the crown at once). */
export const RAIDER_BOUNTY = 4;
export const WAR_HERO_KILLS = 10;
/** War on one of the kingdom's rivals (default: its first, the Thornmarch for the Vale). */
export const DeclareWarMessage = z.object({ foe: KingdomField, kingdom: KingdomField }).strict();
export const SuePeaceMessage = z.object({ kingdom: KingdomField }).strict();

export interface WarView {
  foe: string;
  banner: string;
  /** Who the war is with ("" at peace, when the sheet shows the first rival). */
  foeId: KingdomId | "";
  /** Kingdoms war may be declared on (the kingdom's old rivals). */
  rivals: { id: KingdomId; name: string; banner: string }[];
  /** Wars other kingdoms have declared on this one. */
  against: { id: KingdomId; name: string; banner: string; endsAt: number }[];
  /** 0 = at peace. */
  endsAt: number;
  score: number;
  target: number;
  myKills: number;
  /** When war may next be declared. */
  nextAt: number;
}
export interface TreasuryView {
  coins: number;
  log: { at: number; delta: number; reason: string }[];
  /** Grants still allowed today (Monarch only; 0 for others). */
  grantLeft: number;
}

/** Friendly words for treasury log reasons. */
export function treasuryReason(reason: string): string {
  const [k] = reason.split(":");
  const words: Record<string, string> = {
    tax: "Market tax", toll: "Waystone tolls", room: "Inn rooms", upkeep: "Cottage upkeep", plot: "Plot rent",
    stall: "Stall rent", crown: "Fees for the crown", grant: "Royal grant", war: "War chest", plunder: "War plunder",
    reparations: "War reparations", peace: "Peace terms", bounty: "Raider bounties",
  };
  return words[k ?? ""] ?? reason;
}
