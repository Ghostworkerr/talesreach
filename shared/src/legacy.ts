import { z } from "zod";
import type { Appearance } from "./appearance.js";

/**
 * Task 4.4: legacy and dynasties.
 *
 * - **Passing on**: once a character has lived at least LEGACY_MIN_MS, they may retire at the
 *   chapel (Sister Ama keeps the family register) and the player carries on as one of their grown
 *   children. The heir keeps the account's home, plots, stall, bags, chest, guild and friends,
 *   the family name and crest — and any noble office or knighthood, which pass down the line.
 * - What the heir inherits: the coins less INHERIT_TAX_PCT (half to the treasury, like every tax),
 *   half of each skill's level ("learned at a parent's knee"), half the Fame and standing; never
 *   Infamy (a fresh start — but no one may retire while Wanted). The other children set out on
 *   their own; a villager spouse retires with the old character.
 * - Not while married to another player (that bond is between two people — end it first).
 * - **Dynasty**: every retired character joins the family line (name, look, years, Fame, any
 *   office). A line's prestige grows with each generation; the greatest houses are listed in the
 *   Family tab and on the public website (adults only).
 */

export const LEGACY_MIN_MS = 14 * 86_400_000;
export const INHERIT_TAX_PCT = 10;
export const SKILL_KEEP = 0.5;
export const FAME_KEEP = 0.5;
export const STANDING_KEEP = 0.5;
export const LINE_MAX = 12;
/** Where the family register is kept. */
export const LEGACY_NPC = "priestess";

export const inheritTax = (coins: number) => Math.floor((Math.max(0, coins) * INHERIT_TAX_PCT) / 100);

export interface Ancestor {
  name: string;
  look: Appearance | null;
  /** When they began, and when they passed the line on. */
  from: number;
  to: number;
  fame: number;
  /** "Queen of the Vale", "Sir", … or "". */
  title: string;
  /** Their other children, who set out on their own. */
  kin: string[];
}

/** A family line's standing: Fame across the generations, more for nobles and long lines. */
export function prestige(line: readonly Pick<Ancestor, "fame" | "title">[]): number {
  return line.reduce((n, a) => n + Math.max(0, Math.floor(a.fame)) + (a.title ? 50 : 0) + 20, 0);
}

export interface LegacyView {
  /** Generation of the current character (1 = founder). */
  gen: number;
  line: Ancestor[];
  prestige: number;
  /** When this character may pass on (0 = now). */
  readyAt: number;
  /** Why not now ("" = can, given a grown child). */
  canRetire: string;
  /** Coins the heir would receive, after the inheritance tax. */
  inherit: number;
}
export interface GreatHouseView {
  family: string;
  crest: string;
  gens: number;
  prestige: number;
  head: string;
}

const ChildId = z.string().regex(/^c[0-9a-z]{4,12}$/);
/** Retire and carry on as this grown child (optionally under a new given name). */
export const RetireMessage = z.object({ child: ChildId, name: z.string().max(16).optional() }).strict();
export const GreatHousesMessage = z.object({}).strict();
