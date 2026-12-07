import { z } from "zod";
import type { LegacyView } from "./legacy.js";
import { Appearance } from "./appearance.js";

/**
 * Task 3.7c: families — adoption from the chapel orphanage, children who grow up and help, and a
 * family name with a crest.
 *
 * - Adoption: adult accounts only (player-safety rule), with a home to raise them in (your own
 *   cottage, or your spouse's). Up to MAX_CHILDREN; a small gift to the orphanage. No pregnancy.
 * - Children grow by real days: little one → child → youth → grown. From "child" on they help
 *   once a day (a found treasure, chores, later a share of their wages) — but only if you've
 *   spent time with them lately.
 * - Family name: anyone may take one (it passes the same name rules and word filter as character
 *   names), shown after your name; a married couple share it. A crest goes with it.
 */

export const ADOPT_FEE = 50;
export const MAX_CHILDREN = 3;
export const FAMILY_NAME_FEE = 100;
export const FAMILY_RENAME_MS = 7 * 86_400_000;
/** How often each child helps, and how recently you must have spent time with them. */
export const CHILD_HELP_MS = 20 * 3_600_000;
export const CHILD_CARE_MS = 3 * 86_400_000;
/** Spend time with each child once per this. */
export const CHILD_PLAY_MS = 20 * 3_600_000;
export const ORPHANS_OFFERED = 3;

export const CHILD_STAGES = ["little", "child", "youth", "grown"] as const;
export type ChildStage = (typeof CHILD_STAGES)[number];
/** Real days after adoption when each stage begins. */
export const STAGE_DAYS: Record<ChildStage, number> = { little: 0, child: 7, youth: 14, grown: 28 };
export const STAGE_NAMES: Record<ChildStage, string> = { little: "Little one", child: "Child", youth: "Youth", grown: "Grown" };
/** How big they're drawn. */
export const STAGE_SCALE: Record<ChildStage, number> = { little: 0.55, child: 0.68, youth: 0.82, grown: 1 };

export function childStage(adopted: number, now: number): ChildStage {
  const days = (now - adopted) / 86_400_000;
  let s: ChildStage = "little";
  for (const st of CHILD_STAGES) if (days >= STAGE_DAYS[st]) s = st;
  return s;
}

// --------------------------------------------------------------------------- crest
export const CREST_SHAPES = ["heater", "round", "kite", "banner"] as const;
export const CREST_COLOURS = ["#8e2b2b", "#2b4f8e", "#2f6b36", "#c9a227", "#5b2f7a", "#e8e2d0", "#222222", "#b8621f"] as const;
export const CREST_COLOUR_NAMES = ["Crimson", "Azure", "Forest", "Gold", "Purple", "Ivory", "Sable", "Copper"] as const;
export const CREST_EMBLEMS = ["oak", "wolf", "stag", "sun", "moon", "star", "tower", "wheat", "anvil", "fish", "rose", "key"] as const;
export const EMBLEM_ICONS: Record<(typeof CREST_EMBLEMS)[number], string> = {
  oak: "🌳", wolf: "🐺", stag: "🦌", sun: "☀️", moon: "🌙", star: "⭐", tower: "🏰", wheat: "🌾", anvil: "⚒️", fish: "🐟", rose: "🌹", key: "🗝️",
};
export const Crest = z
  .object({
    shape: z.enum(CREST_SHAPES),
    field: z.number().int().min(0).max(CREST_COLOURS.length - 1),
    stripe: z.number().int().min(0).max(CREST_COLOURS.length - 1),
    emblem: z.enum(CREST_EMBLEMS),
  })
  .strict();
export type Crest = z.infer<typeof Crest>;
export const DEFAULT_CREST: Crest = { shape: "heater", field: 1, stripe: 3, emblem: "oak" };
/** A compact form for the synced player state ("heater.1.3.oak"); "" = none. */
export const crestCode = (c: Crest | null) => (c ? `${c.shape}.${c.field}.${c.stripe}.${c.emblem}` : "");
export function parseCrest(code: string): Crest | null {
  const [shape, field, stripe, emblem] = code.split(".");
  const r = Crest.safeParse({ shape, field: Number(field), stripe: Number(stripe), emblem });
  return r.success ? r.data : null;
}

// --------------------------------------------------------------------------- views
export interface ChildView {
  id: string;
  name: string;
  look: Appearance;
  stage: ChildStage;
  /** Days since adoption. */
  days: number;
  /** Days until the next stage (0 when grown). */
  nextIn: number;
  /** Can spend time with them now. */
  playReady: boolean;
  /** Adopted by your spouse (they live with you both). */
  spouses: boolean;
}
export interface OrphanView {
  name: string;
  look: Appearance;
  blurb: string;
}
export interface FamilyView {
  adult: boolean;
  name: string;
  crest: Crest | null;
  /** When you may change the family name again (0 = now). */
  renameAt: number;
  /** Shared from your spouse (you haven't chosen your own). */
  sharedName: boolean;
  children: ChildView[];
  /** Task 4.4: the family line and passing on. */
  legacy: LegacyView;
}
/** Who lives at the cottage you're standing in (sent on the way in; anyone visiting sees them). */
export interface HouseholdView {
  children: { id: string; name: string; look: Appearance; stage: ChildStage }[];
  family: string;
  crest: string;
}

// --------------------------------------------------------------------------- messages
const ChildId = z.string().regex(/^c[0-9a-z]{4,12}$/);
/** Adopt one of the children the orphanage shows today, optionally giving them a new name. */
export const AdoptMessage = z.object({ orphan: z.number().int().min(0).max(ORPHANS_OFFERED - 1), name: z.string().max(20).optional() }).strict();
export const FamilyNameMessage = z.object({ name: z.string().max(20) }).strict();
export const FamilyCrestMessage = Crest;
export const ChildPlayMessage = z.object({ child: ChildId }).strict();
