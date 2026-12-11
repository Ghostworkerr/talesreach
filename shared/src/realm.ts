import { z } from "zod";
import { PlayerId } from "./chat.js";
import type { TreasuryView, WarView } from "./commerce.js";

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
  crossroads: { name: "the Crossroads", maps: ["crossroads", "inn", "smithy", "store", "chapel", "watchhouse", "ward", "house", "guildhall", "bakery", "rook_house", "scribe_house", "nell_house", "tam_house"] },
  millbrook: { name: "Millbrook", maps: ["millbrook", "millbrook_inn", "mill", "lise_house", "agnes_house"] },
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
  /** Elections, rebellion and trials of arms (task 4.2). */
  succession: SuccessionView;
  /** Who acts in each empty seat. */
  regents: Partial<Record<OfficeId, string>>;
  /** Task 4.3: the Vale's treasury and its war with the Thornmarch. */
  treasury: TreasuryView;
  war: WarView;
}

// --------------------------------------------------------------------------- messages
export const AppointMessage = z.object({ office: z.enum(["lord_crossroads", "lord_millbrook", "commander"]), pid: PlayerId }).strict();
export const DismissMessage = z.object({ office: z.enum(["lord_crossroads", "lord_millbrook", "commander"]) }).strict();
export const SetPolicyMessage = z.object({ id: z.enum(POLICY_IDS as [PolicyId, ...PolicyId[]]), value: z.number().int().min(0).max(1000) }).strict();
export const KnightMessage = z.object({ pid: PlayerId, on: z.boolean() }).strict();
export const SetStyleMessage = z.object({ style: z.number().int().min(0).max(2) }).strict();
export const ProclaimMessage = z.object({ text: z.string().min(1).max(PROCLAMATION_MAX) }).strict();

// =========================================================================== task 4.2: succession
/**
 * - Regents: an empty seat is held by a villager official (the Council of Elders for the throne,
 *   Hedda for the Crossroads, Rowan for Millbrook, Captain Orla for the Watch). They can't be
 *   dismissed — appointing or crowning a player simply replaces them — and once a day they ease any
 *   law back one step toward its old custom.
 * - Election: every reign is a TERM_MS term. When it ends, an election runs for ELECTION_MS:
 *   adults who could claim the crown stand as candidates (the Monarch stands automatically);
 *   every citizen whose account is at least VOTER_AGE_MS old has one vote (all ages may vote).
 * - Rebellion: an adult may raise the banner against a player Monarch (once every REBEL_GAP_MS).
 *   For REBELLION_MS adults pledge to the rebels or the crown. With at least REBEL_MIN rebels and
 *   more rebels than loyalists (the Monarch counts as one), the leader takes the throne. A failed
 *   leader gains Infamy and is barred from office for BARRED_MS.
 * - Trial of arms (conquest): an adult may challenge a player Monarch at the watch house. The
 *   Monarch (or a knight as champion) may accept — then the two fight in the watch house, the
 *   loser downed; the winner holds the throne — or decline, losing Fame. Unanswered for
 *   CHALLENGE_MS counts as declining.
 */
export const REGENTS: Record<OfficeId, { name: string; npc: string | null }> = {
  monarch: { name: "the Council of Elders", npc: null },
  lord_crossroads: { name: "Hedda", npc: "innkeeper" },
  lord_millbrook: { name: "Rowan", npc: "host" },
  commander: { name: "Captain Orla", npc: "captain" },
};
export const TERM_MS = 14 * 86_400_000;
export const ELECTION_MS = 2 * 86_400_000;
export const STAND_FEE = 100;
export const MAX_CANDIDATES = 8;
export const VOTER_AGE_MS = 3 * 86_400_000;
export const REBELLION_MS = 86_400_000;
export const REBEL_GAP_MS = 3 * 86_400_000;
export const REBEL_FEE = 200;
export const REBEL_MIN = 3;
export const REBEL_FAIL_INFAMY = 30;
export const BARRED_MS = 7 * 86_400_000;
export const CHALLENGE_FEE = 150;
export const CHALLENGE_MS = 86_400_000;
/** Once accepted, the duel must be fought within this long (both in the watch house). */
export const DUEL_WINDOW_MS = 30 * 60_000;
export const DECLINE_FAME = 20;
export const DUEL_MAP = "watchhouse";

export interface SuccessionView {
  termEndsAt: number;
  election: { closesAt: number; candidates: { pid: string; name: string; votes: number }[]; myVote: string; canVote: string; canStand: string } | null;
  rebellion: { leader: string; leaderPid: string; endsAt: number; rebels: number; loyal: number; mySide: "" | "rebel" | "crown"; canPledge: string } | null;
  challenge: { challenger: string; challengerPid: string; expiresAt: number; accepted: boolean; champion: string; duelUntil: number } | null;
  canRebel: string;
  canChallenge: string;
  /** Barred from office until (0 = not barred). */
  barredUntil: number;
}

export const StandMessage = z.object({}).strict();
export const VoteMessage = z.object({ pid: PlayerId }).strict();
export const RebelMessage = z.object({}).strict();
export const PledgeMessage = z.object({ side: z.enum(["rebel", "crown"]) }).strict();
export const ChallengeMessage = z.object({}).strict();
/** The Monarch's answer: fight (themself or with a knight as champion) or decline. */
export const AnswerChallengeMessage = z.object({ fight: z.boolean(), champion: PlayerId.optional() }).strict();
