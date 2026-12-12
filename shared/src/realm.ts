import { z } from "zod";
import { PlayerId } from "./chat.js";
import type { TreasuryView, WarView } from "./commerce.js";
import { KINGDOMS, KINGDOM_IDS, type KingdomId } from "./kingdoms.js";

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

/**
 * Seven kingdoms (docs/WORLDS_AND_KINGDOMS.md): every kingdom runs on the same realm rules. The
 * Vale keeps its Lords (it has two territories); the other six hold one territory each (their
 * capital), so they have a Monarch and a Commander. One player holds at most one office anywhere.
 */
export const KINGDOM_OFFICES = Object.fromEntries(
  KINGDOM_IDS.map((k): [KingdomId, readonly OfficeId[]] => [k, k === "vale" ? OFFICES : ["monarch", "commander"]]),
) as Record<KingdomId, readonly OfficeId[]>;
export const officesOf = (k: KingdomId): readonly OfficeId[] => KINGDOM_OFFICES[k];
export const appointedOf = (k: KingdomId): readonly OfficeId[] => officesOf(k).filter((o) => o !== "monarch");
export const KingdomIdSchema = z.enum(KINGDOM_IDS as [KingdomId, ...KingdomId[]]);

/** Forms of address each holder may choose from (index = style). The Vale's; see stylesOf for any kingdom. */
export const STYLES: Record<"monarch" | "lord" | "commander" | "knight", readonly string[]> = {
  monarch: ["King", "Queen", "Monarch"],
  lord: ["Lord", "Lady", "Liege"],
  commander: ["Commander", "Commander", "Commander"],
  knight: ["Sir", "Dame", "Knight"],
};
export type StyleKind = keyof typeof STYLES;
/** A kingdom's forms of address: its ruler has its own words (Sultan, High Jarl, Archdruid…). */
export function stylesOf(kind: StyleKind, k: KingdomId = "vale"): readonly string[] {
  return kind === "monarch" ? KINGDOMS[k].rulerStyles : STYLES[kind];
}
export const styleKind = (o: OfficeId): StyleKind => (o === "monarch" ? "monarch" : o === "commander" ? "commander" : "lord");
export const OFFICE_ICONS: Record<OfficeId, string> = { monarch: "👑", lord_crossroads: "🏰", lord_millbrook: "🌾", commander: "🎖️" };

/** "Queen of the Vale", "Lord of Millbrook", "Commander of the Watch", "Sultana of Sunreach", "Commander of the Frosthold Guard". */
export function officeTitle(o: OfficeId, style = 0, k: KingdomId = "vale"): string {
  const list = stylesOf(styleKind(o), k);
  const word = list[style] ?? list[0]!;
  if (o === "monarch") return `${word} of ${KINGDOMS[k].name}`;
  if (o === "commander") return k === "vale" ? `${word} of the Watch` : `${word} of the ${KINGDOMS[k].name} Guard`;
  return `${word} of ${TERRITORIES[o === "lord_crossroads" ? "crossroads" : "millbrook"].name}`;
}
/** The short word before a name: "Queen", "Lady", "Commander", "Sir", "High Jarl". */
export function rankWord(o: OfficeId | "knight", style = 0, k: KingdomId = "vale"): string {
  const list = o === "knight" ? STYLES.knight : stylesOf(styleKind(o), k);
  return list[style] ?? list[0]!;
}

/** The kingdom's capital region map ("r_0_-5"); the Vale's heart is the hand-made Crossroads. */
export const capitalMapOf = (k: KingdomId): string => (k === "vale" ? "crossroads" : `r_${KINGDOMS[k].capital.x}_${KINGDOMS[k].capital.y}`);
/** Who takes petitions for the crown: Captain Orla in the Vale, the Steward before each capital's throne hall. */
export const crownNpcOf = (k: KingdomId): string => (k === "vale" ? CROWN_NPC : `cap_${k}_regent`);
/** Which kingdom's crown this NPC keeps (null: none). */
export function crownKingdomOf(npc: string): KingdomId | null {
  if (npc === CROWN_NPC) return "vale";
  const m = /^cap_([a-z]+)_regent$/.exec(npc);
  return m && m[1] !== "vale" && m[1]! in KINGDOMS ? (m[1] as KingdomId) : null;
}
/** Where a kingdom's trials of arms are fought: the Vale's watch house, or the capital itself. */
export const duelMapOf = (k: KingdomId): string => (k === "vale" ? DUEL_MAP : capitalMapOf(k));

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
 * Each kingdom's own law (KINGDOMS[k].law), set by its Monarch within these bounds. The Vale's own
 * law is plot rent (above). The game effects of these laws read `policyFor(kingdom, id)`.
 */
export interface KingdomLawDef extends PolicyDef {
  kingdom: KingdomId;
}
export const KINGDOM_LAWS = {
  huntBounty: { kingdom: "thornmarch", office: "monarch", name: "Hunter's bounty", blurb: "The share of coin Thornmarch adds for every beast brought down in its forests.", min: 0, max: 25, def: 10, unit: "%" },
  forgeTithe: { kingdom: "frosthold", office: "monarch", name: "Forge tithe", blurb: "How much less Frosthold's smiths pay for ore and bars at its forges.", min: 0, max: 30, def: 10, unit: "%" },
  caravanToll: { kingdom: "sunreach", office: "monarch", name: "Caravan toll", blurb: "An extra cut on market sales in Sunreach, paid into its treasury.", min: 0, max: 10, def: 3, unit: "%" },
  harbourFee: { kingdom: "saltmere", office: "monarch", name: "Harbour fee", blurb: "The share Saltmere's harbour keeps from fish sold at its markets.", min: 0, max: 15, def: 5, unit: "%" },
  dragonWatch: { kingdom: "emberfall", office: "monarch", name: "Dragon-watch reward", blurb: "What Emberfall pays for each drake or fire beast brought down.", min: 5, max: 50, def: 20, unit: "coins" },
  sanctuary: { kingdom: "verdance", office: "monarch", name: "Wildkin sanctuary", blurb: "How much easier befriending Wildkin is in Verdance's protected groves.", min: 0, max: 50, def: 20, unit: "%" },
} as const satisfies Record<string, KingdomLawDef>;
export type KingdomLawId = keyof typeof KINGDOM_LAWS;
export const KINGDOM_LAW_IDS = Object.keys(KINGDOM_LAWS) as KingdomLawId[];
/** Any law of any kingdom. */
export type AnyPolicyId = PolicyId | KingdomLawId;
export const ALL_POLICY_IDS = [...POLICY_IDS, ...KINGDOM_LAW_IDS] as AnyPolicyId[];
export const isPolicyId = (id: string): id is AnyPolicyId => id in POLICIES || id in KINGDOM_LAWS;
export function policyDef(id: AnyPolicyId): PolicyDef {
  return (POLICIES as Record<string, PolicyDef>)[id] ?? (KINGDOM_LAWS as Record<string, PolicyDef>)[id]!;
}
/** Every kingdom has a market tax and a waystone toll; the Vale also its Lords' and Commander's laws; each has its own law. */
export const SHARED_POLICY_IDS = ["salesTax", "waystoneFee"] as const satisfies readonly PolicyId[];
export function kingdomPolicyIds(k: KingdomId): readonly AnyPolicyId[] {
  return k === "vale" ? POLICY_IDS : [...SHARED_POLICY_IDS, KINGDOMS[k].law.id as KingdomLawId];
}
export const hasPolicy = (k: KingdomId, id: AnyPolicyId) => kingdomPolicyIds(k).includes(id);

/**
 * The policies in force. The server sets these from the realm; the client from the realm view.
 * Game code reads them (e.g. salesTax) instead of fixed numbers. `policy` is the Vale's (every
 * existing caller); `policyFor(kingdom, id)` asks any kingdom.
 */
export const policy: Record<PolicyId, number> = Object.fromEntries(POLICY_IDS.map((id) => [id, POLICIES[id].def])) as Record<PolicyId, number>;
const clampPolicy = (id: AnyPolicyId, v: unknown): number | null => {
  const d = policyDef(id);
  return typeof v === "number" && Number.isInteger(v) ? Math.min(d.max, Math.max(d.min, v)) : null;
};
export function setPolicies(values: Partial<Record<string, unknown>>) {
  for (const id of POLICY_IDS) {
    const v = clampPolicy(id, values[id]);
    if (v !== null) policy[id] = v;
  }
}
/** The other six kingdoms' laws in force (the Vale's live in `policy`). */
const kingdomPolicy: Record<KingdomId, Partial<Record<AnyPolicyId, number>>> = Object.fromEntries(KINGDOM_IDS.map((k) => [k, {}])) as Record<KingdomId, Partial<Record<AnyPolicyId, number>>>;
export function setKingdomPolicies(k: KingdomId, values: Partial<Record<string, unknown>>) {
  if (k === "vale") return setPolicies(values);
  for (const id of kingdomPolicyIds(k)) {
    const v = clampPolicy(id, values[id]);
    if (v !== null) kingdomPolicy[k][id] = v;
  }
}
/**
 * The value of a law in a kingdom. A kingdom without that law: its custom value for the Vale's
 * prices (roomPrice, houseUpkeep, plotRent, watchReward), and 0 for another kingdom's own law
 * (no hunter's bounty outside Thornmarch). The Wildlands (null) pay customary tolls and no laws.
 */
export function policyFor(k: KingdomId | null, id: AnyPolicyId): number {
  if (k === "vale" && id in POLICIES) return policy[id as PolicyId];
  if (k && hasPolicy(k, id)) return kingdomPolicy[k][id] ?? policyDef(id).def;
  return id in POLICIES ? POLICIES[id as PolicyId].def : 0;
}
/** All the laws of one kingdom, by id. */
export function policiesOf(k: KingdomId): Partial<Record<AnyPolicyId, number>> {
  return Object.fromEntries(kingdomPolicyIds(k).map((id) => [id, policyFor(k, id)]));
}
export function resetPolicies() {
  for (const id of POLICY_IDS) policy[id] = POLICIES[id].def;
  for (const k of KINGDOM_IDS) kingdomPolicy[k] = {};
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
  id: AnyPolicyId;
  value: number;
  /** When it may next be changed (0 = now). */
  nextAt: number;
}
export interface RealmView {
  /** Which kingdom this sheet is about. */
  kingdom: KingdomId;
  /** The kingdom whose land you stand on (null: the Wildlands). */
  here: KingdomId | null;
  /** The kingdom you hold an office or knighthood in (null: none). */
  home: KingdomId | null;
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
  /** Task 4.3: the kingdom's treasury and its war (the Vale's old foe is the Thornmarch). */
  treasury: TreasuryView;
  war: WarView;
}

// --------------------------------------------------------------------------- messages
/**
 * Realm messages may name the kingdom the player means (the sheet they're looking at). The server
 * never takes it on trust: it decides the kingdom itself (the one you hold office in, else the
 * land you stand on) and refuses the message if the two differ.
 */
const Kingdom = KingdomIdSchema.optional();
export const RealmInfoMessage = z.object({ kingdom: Kingdom }).strict();
export const RealmActMessage = z.object({ kingdom: Kingdom }).strict();
export const AppointMessage = z.object({ office: z.enum(["lord_crossroads", "lord_millbrook", "commander"]), pid: PlayerId, kingdom: Kingdom }).strict();
export const DismissMessage = z.object({ office: z.enum(["lord_crossroads", "lord_millbrook", "commander"]), kingdom: Kingdom }).strict();
export const SetPolicyMessage = z.object({ id: z.enum(ALL_POLICY_IDS as [AnyPolicyId, ...AnyPolicyId[]]), value: z.number().int().min(0).max(1000), kingdom: Kingdom }).strict();
export const KnightMessage = z.object({ pid: PlayerId, on: z.boolean(), kingdom: Kingdom }).strict();
export const SetStyleMessage = z.object({ style: z.number().int().min(0).max(2), kingdom: Kingdom }).strict();
export const ProclaimMessage = z.object({ text: z.string().min(1).max(PROCLAMATION_MAX), kingdom: Kingdom }).strict();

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
/** Who acts in each empty seat of a kingdom (the throne: KINGDOMS[k].regent, through its Steward). */
export function regentsOf(k: KingdomId): Partial<Record<OfficeId, { name: string; npc: string | null }>> {
  if (k === "vale") return REGENTS;
  return { monarch: { name: KINGDOMS[k].regent, npc: crownNpcOf(k) }, commander: { name: `the Captain of ${KINGDOMS[k].capital.name}`, npc: null } };
}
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

export const StandMessage = RealmActMessage;
export const VoteMessage = z.object({ pid: PlayerId, kingdom: Kingdom }).strict();
export const RebelMessage = RealmActMessage;
export const PledgeMessage = z.object({ side: z.enum(["rebel", "crown"]), kingdom: Kingdom }).strict();
export const ChallengeMessage = RealmActMessage;
/** The Monarch's answer: fight (themself or with a knight as champion) or decline. */
export const AnswerChallengeMessage = z.object({ fight: z.boolean(), champion: PlayerId.optional(), kingdom: Kingdom }).strict();
