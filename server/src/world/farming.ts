import type { CropId } from "@talesreach/shared";

/**
 * Harvest yields (task 2.11) — server-only, like drop tables. Each ripe square gives `min`–`max`
 * of its produce; every 20 Farming levels adds one more chance at an extra.
 */
export const YIELDS: Record<CropId, { min: number; max: number; xp: number }> = {
  carrot: { min: 2, max: 3, xp: 6 },
  cabbage: { min: 1, max: 2, xp: 8 },
  potato: { min: 2, max: 4, xp: 9 },
  wheat: { min: 2, max: 3, xp: 12 },
  barley: { min: 2, max: 3, xp: 10 },
  hops: { min: 1, max: 3, xp: 11 },
  flax: { min: 2, max: 4, xp: 9 },
};
export const PLANT_XP = 2;
export const WATER_XP = 1;
export const PLANT_MS = 900;
export const WATER_TIME_MS = 1500;
export const HARVEST_MS = 1200;
