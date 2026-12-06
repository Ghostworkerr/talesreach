import { z } from "zod";

/**
 * Reputation (task 3.3). Every character has a standing with each town and faction — Hated,
 * Distrusted, Neutral, Liked or Honoured — plus public Fame and Infamy scores. Good deeds
 * (quests, honest work, trade, keeping the roads safe) raise standing and fame; crimes (task 3.4)
 * will lower standing and raise infamy. Being Honoured, famous or infamous earns titles you can
 * wear above your name. Standing changes prices at the town's shops.
 *
 * The server alone changes these numbers; the client only shows them.
 */
export const FACTION_IDS = ["crossroads", "adventurers", "merchants", "farmers", "church", "thieves"] as const;
export type FactionId = (typeof FACTION_IDS)[number];

export interface FactionDef {
  name: string;
  icon: string;
  /** "town" or "faction" (shown as a heading). */
  kind: "town" | "faction";
  /** Title for those Honoured by it. */
  honouredTitle: string;
  /** Not shown at all until you're this infamous (the Thieves' Den). */
  hiddenUntilInfamy?: number;
}

export const FACTIONS: Record<FactionId, FactionDef> = {
  crossroads: { name: "Crossroads", icon: "🏘️", kind: "town", honouredTitle: "Pride of the Crossroads" },
  adventurers: { name: "Adventurers' Guild", icon: "⚔️", kind: "faction", honouredTitle: "Guild Champion" },
  merchants: { name: "Merchants' League", icon: "⚖️", kind: "faction", honouredTitle: "Trusted Merchant" },
  farmers: { name: "Farmers' Commons", icon: "🌾", kind: "faction", honouredTitle: "Friend of the Fields" },
  church: { name: "The Church", icon: "🕯️", kind: "faction", honouredTitle: "Blessed" },
  thieves: { name: "Thieves' Den", icon: "🗝️", kind: "faction", honouredTitle: "Prince of Thieves", hiddenUntilInfamy: 50 },
};

export const REP_MIN = -1000;
export const REP_MAX = 1000;
export const STANDINGS = ["Hated", "Distrusted", "Neutral", "Liked", "Honoured"] as const;
export type Standing = (typeof STANDINGS)[number];
/** Points at which each standing begins (Hated is everything below Distrusted). */
const STANDING_FROM = [-Infinity, -500, -100, 100, 500] as const;

/** 0 Hated … 4 Honoured. */
export function standingLevel(points: number): number {
  for (let i = STANDING_FROM.length - 1; i >= 0; i--) if (points >= STANDING_FROM[i]!) return i;
  return 0;
}
export const standingOf = (points: number): Standing => STANDINGS[standingLevel(points)]!;
/** Points needed for the next standing (null at Honoured). */
export function nextStandingAt(points: number): number | null {
  const lvl = standingLevel(points);
  return lvl >= 4 ? null : STANDING_FROM[lvl + 1]!;
}

/**
 * Shop prices by your standing with the shop's town or guild: friends get a discount, the
 * distrusted pay more, and the Hated aren't served at all.
 */
export const PRICE_MULT = [0, 1.2, 1, 0.95, 0.9] as const;
export const priceFor = (base: number, points: number) => Math.max(1, Math.round(base * PRICE_MULT[standingLevel(points)]!));

/** Fame and Infamy: thresholds for their titles. */
export const RENOWN_STEPS = [50, 250, 1000] as const;
export const FAME_TITLES = ["the Known", "the Renowned", "the Legendary"] as const;
export const INFAMY_TITLES = ["the Shady", "the Notorious", "the Dread"] as const;
export const RENOWN_MAX = 65_000;

export interface Reputation {
  standing: Partial<Record<FactionId, number>>;
  fame: number;
  infamy: number;
}
export const emptyReputation = (): Reputation => ({ standing: {}, fame: 0, infamy: 0 });

const clampInt = (n: unknown, lo: number, hi: number) => (typeof n === "number" && Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.round(n))) : 0);

/** Read saved reputation back (anything odd is dropped). */
export function parseReputation(json: string): Reputation {
  const out = emptyReputation();
  if (!json) return out;
  try {
    const raw = JSON.parse(json) as { standing?: Record<string, unknown>; fame?: unknown; infamy?: unknown };
    for (const id of FACTION_IDS) {
      const v = clampInt(raw.standing?.[id], REP_MIN, REP_MAX);
      if (v) out.standing[id] = v;
    }
    out.fame = clampInt(raw.fame, 0, RENOWN_MAX);
    out.infamy = clampInt(raw.infamy, 0, RENOWN_MAX);
  } catch {
    /* a broken save starts fresh */
  }
  return out;
}

/** Titles earned by reputation: "rep:<faction>" (Honoured), "fame:<0-2>", "infamy:<0-2>". */
export function reputationTitles(rep: Reputation): string[] {
  const out: string[] = [];
  for (const id of FACTION_IDS) if (standingLevel(rep.standing[id] ?? 0) >= 4) out.push(`rep:${id}`);
  RENOWN_STEPS.forEach((step, i) => {
    if (rep.fame >= step) out.push(`fame:${i}`);
    if (rep.infamy >= step) out.push(`infamy:${i}`);
  });
  return out;
}

/** The words for a reputation title id ("" if it isn't one). */
export function reputationTitleText(id: string): string {
  const [kind, rest] = id.split(":");
  if (kind === "rep") return FACTIONS[rest as FactionId]?.honouredTitle ?? "";
  if (kind === "fame") return FAME_TITLES[Number(rest)] ?? "";
  if (kind === "infamy") return INFAMY_TITLES[Number(rest)] ?? "";
  return "";
}

/** What the reputation page shows. */
export interface ReputationView {
  factions: { id: FactionId; points: number; standing: Standing; next: number | null }[];
  fame: number;
  infamy: number;
}

export function reputationView(rep: Reputation): ReputationView {
  return {
    factions: FACTION_IDS.filter((id) => !FACTIONS[id].hiddenUntilInfamy || rep.infamy >= FACTIONS[id].hiddenUntilInfamy! || (rep.standing[id] ?? 0) !== 0).map((id) => {
      const points = rep.standing[id] ?? 0;
      return { id, points, standing: standingOf(points), next: nextStandingAt(points) };
    }),
    fame: rep.fame,
    infamy: rep.infamy,
  };
}

/** "reputation": ask for your standing page. */
export const ReputationRequestMessage = z.object({}).strict();
