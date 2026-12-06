import { z } from "zod";
import { PlayerId } from "./chat.js";

/**
 * Task 4.1: the Kingdom of the Vale — titles, territories and offices with real powers.
 *
 * - Territories: the Crossroads (the inn, the town, the Hearthside Ward) and Millbrook.
 * - Offices: the Monarch of the Vale; a Lord/Lady for each territory; the Commander of the Watch.
 *   Offices are for adult accounts (they hold power over everyone's prices and are named in the
 *   Herald). One office per player.
 * - The crown: when the throne is empty, a well-known adult (Fame 50+, not Wanted, not infamous)
 *   may petition Captain Orla at the watch house and be crowned (a fee to the Watch). The Monarch
 *   appoints and dismisses the Lords and the Commander, knights up to KNIGHT_MAX players, and
 *   makes royal proclamations. Anyone may resign; an office held by someone away for
 *   VACATE_AFTER_MS falls empty. (Elections, rebellion and NPC officials come in task 4.2.)
 * - Powers are "policies": real numbers the game uses, each set by one office within fixed bounds
 *   and changeable once per POLICY_GAP_MS.
 */

export const KINGDOM_NAME = "the Vale";
export const TERRITORIES = {
  crossroads: { name: "the Crossroads", maps: ["crossroads", "inn", "smithy", "store", "chapel", "watchhouse", "ward", "house", "guildhall"] },
  millbrook: { name: "Millbrook", maps: ["millbrook", "millbrook_inn"] },
} as const;
export type TerritoryId = keyof typeof TERRITORIES;
export function territoryOf(map: string): TerritoryId | null {
  for (const [id, t] of Object.entries(TERRITORIES)) if ((t.maps as readonly string[]).includes(map)) return id as TerritoryId;
  return null;
}

export const OFFICES = ["monarch", "lord_crossroads", "lord_millbrook", "commander"] as const;
export type OfficeId = (typeof OFFICES)[number];
export const APPOINTED: readonly OfficeId[] = ["lord_crossroads", "lord_millbrook", "commander"];

/** Forms of address each holder may choose from (index = style). */
export const STYLES: Record<"monarch" | "lord" | "commander" | "knight", readonly string[]> = {
  monarch: ["King", "Queen", "Monarch"],
  lord: ["Lord", "Lady", "Liege"],
  commander: ["Commander", "Commander", "Commander"],
  knight: ["Sir", "Dame", "Knight"],
};
const styleKind = (o: OfficeId) => (o === "monarch" ? "monarch" : o === "commander" ? "commander" : "lord");
export const OFFICE_ICONS: Record<OfficeId, string> = { monarch: "👑", lord_crossroads: "🏰", lord_millbrook: "🌾", commander: "🎖️" };

/** "Queen of the Vale", "Lord of Millbrook", "Commander of the Watch". */
export function officeTitle(o: OfficeId, style = 0): string {
  const word = STYLES[styleKind(o)][style] ?? STYLES[styleKind(o)][0]!;
  if (o === "monarch") return `${word} of ${KINGDOM_NAME}`;
  if (o === "commander") return `${word} of the Watch`;
  return `${word} of ${TERRITORIES[o === "lord_crossroads" ? "crossroads" : "millbrook"].name}`;
}
/** The short word before a name: "Queen", "Lady", "Commander", "Sir". */
export function rankWord(o: OfficeId | "knight", style = 0): string {
  const list = o === "knight" ? STYLES.knight : STYLES[styleKind(o)];
  return list[style] ?? list[0]!;
}

// --------------------------------------------------------------------------- policies
export interface PolicyDef {
  office: OfficeId;
  name: string;
  /** What it does, for the realm sheet. */
  blurb: string;
  min: number;
  max: number;
  def: number;
  unit: "%" | "coins";
}
export const POLICIES = {
  salesTax: { office: "monarch", name: "Market sales tax", blurb: "The share the Trading Post keeps from every sale.", min: 3, max: 12, def: 8, unit: "%" },
  waystoneFee: { office: "monarch", name: "Waystone toll", blurb: "What it costs to travel by waystone.", min: 2, max: 15, def: 5, unit: "coins" },
  roomPrice: { office: "lord_crossroads", name: "Inn room price", blurb: "A night's room at the Crossroads Inn.", min: 3, max: 12, def: 5, unit: "coins" },
  houseUpkeep: { office: "lord_crossroads", name: "Cottage upkeep", blurb: "Weekly upkeep for a cottage in the Hearthside Ward.", min: 15, max: 40, def: 25, unit: "coins" },
  plotRent: { office: "lord_millbrook", name: "Farm plot rent", blurb: "Rent for a farm plot.", min: 10, max: 35, def: 20, unit: "coins" },
  watchReward: { office: "commander", name: "Watch reward per star", blurb: "What the Watch pays for downing a Wanted outlaw, per star.", min: 10, max: 30, def: 15, unit: "coins" },
} as const satisfies Record<string, PolicyDef>;
export type PolicyId = keyof typeof POLICIES;
export const POLICY_IDS = Object.keys(POLICIES) as PolicyId[];
export const POLICY_GAP_MS = 20 * 3_600_000;

/**
 * The policies in force. The server sets these from the realm; the client from the realm view.
 * Game code reads them (e.g. salesTax) instead of fixed numbers.
 */
export const policy: Record<PolicyId, number> = Object.fromEntries(POLICY_IDS.map((id) => [id, POLICIES[id].def])) as Record<PolicyId, number>;
export function setPolicies(values: Partial<Record<string, unknown>>) {
  for (const id of POLICY_IDS) {
    const v = values[id];
    if (typeof v === "number" && Number.isInteger(v)) policy[id] = Math.min(POLICIES[id].max, Math.max(POLICIES[id].min, v));
  }
}
export function resetPolicies() {
  for (const id of POLICY_IDS) policy[id] = POLICIES[id].def;
}

// --------------------------------------------------------------------------- the crown
export const CLAIM_FEE = 500;
export const CLAIM_FAME = 50;
export const KNIGHT_MAX = 8;
export const VACATE_AFTER_MS = 7 * 86_400_000;
export const PROCLAIM_GAP_MS = 20 * 3_600_000;
export const PROCLAMATION_MAX = 140;
/** Where the crown is petitioned. */
export const CROWN_NPC = "captain";

// --------------------------------------------------------------------------- views
export interface OfficeView {
  id: OfficeId;
  title: string;
  holder: { pid: string; name: string; since: number } | null;
}
export interface PolicyView {
  id: PolicyId;
  value: number;
  /** When it may next be changed (0 = now). */
  nextAt: number;
}
export interface RealmView {
  offices: OfficeView[];
  policies: PolicyView[];
  knights: { pid: string; name: string }[];
  /** Recent decrees, newest first. */
  decrees: { at: number; text: string }[];
  mine: { office: OfficeId | null; style: number; knight: boolean; adult: boolean; canClaim: string };
  /** For the Monarch: adults online who could be appointed or knighted. */
  candidates: { pid: string; name: string }[];
  proclaimAt: number;
}

// --------------------------------------------------------------------------- messages
export const AppointMessage = z.object({ office: z.enum(["lord_crossroads", "lord_millbrook", "commander"]), pid: PlayerId }).strict();
export const DismissMessage = z.object({ office: z.enum(["lord_crossroads", "lord_millbrook", "commander"]) }).strict();
export const SetPolicyMessage = z.object({ id: z.enum(POLICY_IDS as [PolicyId, ...PolicyId[]]), value: z.number().int().min(0).max(1000) }).strict();
export const KnightMessage = z.object({ pid: PlayerId, on: z.boolean() }).strict();
export const SetStyleMessage = z.object({ style: z.number().int().min(0).max(2) }).strict();
export const ProclaimMessage = z.object({ text: z.string().min(1).max(PROCLAMATION_MAX) }).strict();
