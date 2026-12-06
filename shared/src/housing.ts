import { z } from "zod";
import { PlayerId } from "./chat.js";

/**
 * Player housing (task 3.6b; plan in docs/RESEARCH.md). The Hearthside Ward is a lane of
 * cottages north of the East Road. Each plot's cottage interior is its own private copy
 * (an instance), so there are never too few houses to go round on a busy server.
 * Owning a house costs coins once, then a weekly upkeep taken from the house's strongbox.
 * If the strongbox runs dry the house goes *dormant* (locked; nothing is lost); the owner
 * pays to wake it. Only after a long time dormant is the plot freed.
 */

export const HOUSE_PLOTS = 12;
export const HOUSE_PRICE = 400;
/** Real time: upkeep is due once a week. */
export const HOUSE_WEEK_MS = 7 * 24 * 3600_000;
export const HOUSE_UPKEEP = 25;
/** A dormant house is freed after this long (its owner gets everything back by parcel). */
export const HOUSE_RELEASE_MS = 60 * 24 * 3600_000;
/** Giving a house up returns this share of its price (plus the strongbox). */
export const HOUSE_REFUND_SHARE = 0.5;
export const STRONGBOX_MAX = 5000;
/** An owner letting a knocking visitor in: the permission lasts this long. */
export const HOUSE_ADMIT_MS = 2 * 60_000;
/** Visitors must stand this close to the door to be let in. */
export const HOUSE_DOOR_RANGE = 48;

export const HOUSE_ACCESS = ["private", "guild", "everyone"] as const;
export type HouseAccess = (typeof HOUSE_ACCESS)[number];
export const HOUSE_ACCESS_NAMES: Record<HouseAccess, string> = {
  private: "🔒 Only me (and those I let in)",
  guild: "🛡️ My guild",
  everyone: "🚪 Everyone",
};

/** Weeks of upkeep a strongbox holds. */
export function upkeepWeeks(strongbox: number): number {
  return Math.floor(strongbox / HOUSE_UPKEEP);
}

/** May this visitor walk in? (The owner always may; "let in" admits are checked separately.) */
export function houseLets(access: HouseAccess, opts: { owner: boolean; sameGuild: boolean }): boolean {
  if (opts.owner) return true;
  if (access === "everyone") return true;
  if (access === "guild") return opts.sameGuild;
  return false;
}

/** What a plot's sign says (everyone can see who lives where). */
export interface WardSign {
  plot: number;
  owner: string;
  dormant: boolean;
}

/** Your own house, as the owner sees it. */
export interface HouseView {
  plot: number;
  access: HouseAccess;
  strongbox: number;
  paidUntil: number;
  dormant: boolean;
}

const Plot = z.number().int().min(1).max(HOUSE_PLOTS);
const Coins = z.number().int().min(1).max(STRONGBOX_MAX);
export const HouseBuyMessage = z.object({ plot: Plot }).strict();
export const HouseAccessMessage = z.object({ access: z.enum(HOUSE_ACCESS) }).strict();
export const HouseCoinsMessage = z.object({ coins: Coins }).strict();
export const HouseAdmitMessage = z.object({ pid: PlayerId }).strict();
