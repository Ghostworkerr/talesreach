import { z } from "zod";

/**
 * Task 5.3: emotes, and the cosmetic ones unlocked by opt-in rewarded videos on game portals
 * (CrazyGames). Cosmetic only: they never give coins, items, XP or any edge, and can't be traded.
 */
export const FREE_EMOTES = ["wave", "laugh", "cheer", "bow"] as const;
export const COSMETIC_EMOTES = ["fireworks", "balloons", "rainbow", "butterflies", "lanterns"] as const;
export type EmoteId = (typeof FREE_EMOTES)[number] | (typeof COSMETIC_EMOTES)[number];
export type CosmeticId = (typeof COSMETIC_EMOTES)[number];
export const EMOTE_IDS = [...FREE_EMOTES, ...COSMETIC_EMOTES] as readonly EmoteId[];
export const EMOTE_ICONS: Record<EmoteId, string> = {
  wave: "👋", laugh: "😄", cheer: "🎉", bow: "🙇",
  fireworks: "🎆", balloons: "🎈", rainbow: "🌈", butterflies: "🦋", lanterns: "🏮",
};
/** Videos a character may watch for a reward each (real, UTC) day. */
export const AD_REWARDS_PER_DAY = 3;

export function isCosmetic(id: EmoteId): id is CosmeticId {
  return (COSMETIC_EMOTES as readonly string[]).includes(id);
}

/** The next cosmetic a reward unlocks, in order; null once all are unlocked. */
export function nextCosmetic(unlocked: readonly string[]): CosmeticId | null {
  return COSMETIC_EMOTES.find((c) => !unlocked.includes(c)) ?? null;
}

export interface CosmeticsView {
  unlocked: CosmeticId[];
  /** Rewards left today. */
  adsLeft: number;
  /** False for minor accounts: rewarded videos aren't offered. */
  adsOk: boolean;
}

export const EmoteMessage = z.object({ id: z.enum(EMOTE_IDS as unknown as [EmoteId, ...EmoteId[]]) }).strict();
/** The player finished a rewarded video (only ever sent by the portal build). */
export const AdRewardMessage = z.object({}).strict();
export const CosmeticsMessage = z.object({}).strict();
