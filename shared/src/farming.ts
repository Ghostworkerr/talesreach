import { z } from "zod";
import { PointName } from "./economy.js";
import type { Season } from "./clock.js";

/**
 * Farming (task 2.11): rent a plot in Brightfield Farms, plant seeds, water them (rain waters
 * them for you) and harvest when ripe. Crops only grow in their seasons, and — like hunger —
 * only while you're in the world. The client asks; the server plants, grows and pays out.
 */
export const CROP_IDS = ["carrot", "cabbage", "potato", "wheat", "barley", "hops", "flax"] as const;
export type CropId = (typeof CROP_IDS)[number];

export interface CropDef {
  name: string;
  seed: string;
  produce: string;
  seasons: Season[];
  /** Watered growing time (while you're online) from seed to ripe. */
  growMs: number;
  /** Colours for drawing it: leaves and the crop itself. */
  leaf: number;
  fruit: number;
}

const MIN = 60_000;
export const CROPS: Record<CropId, CropDef> = {
  carrot: { name: "Carrots", seed: "carrot_seeds", produce: "carrot", seasons: ["Spring", "Summer", "Autumn"], growMs: 40 * MIN, leaf: 0x5fae3a, fruit: 0xe8822a },
  cabbage: { name: "Cabbages", seed: "cabbage_seeds", produce: "cabbage", seasons: ["Spring", "Autumn"], growMs: 60 * MIN, leaf: 0x8fc36a, fruit: 0xb9e08c },
  potato: { name: "Potatoes", seed: "potato_seeds", produce: "potato", seasons: ["Spring", "Summer"], growMs: 80 * MIN, leaf: 0x4f8f34, fruit: 0xc9a46a },
  wheat: { name: "Wheat", seed: "wheat_seeds", produce: "wheat", seasons: ["Summer", "Autumn"], growMs: 120 * MIN, leaf: 0x9fbf4a, fruit: 0xe6c65a },
  barley: { name: "Barley", seed: "barley_seeds", produce: "barley", seasons: ["Spring", "Summer"], growMs: 90 * MIN, leaf: 0xa8c060, fruit: 0xd8c27a },
  hops: { name: "Hops", seed: "hops_seeds", produce: "hops", seasons: ["Summer", "Autumn"], growMs: 100 * MIN, leaf: 0x3f8f3a, fruit: 0x9fd86a },
  flax: { name: "Flax", seed: "flax_seeds", produce: "flax", seasons: ["Spring", "Summer"], growMs: 70 * MIN, leaf: 0x6fa850, fruit: 0x7a9ee8 },
};

/** A plot is 3 × 2 squares of tilled earth. */
export const PLOT_W = 3;
export const PLOT_H = 2;
export const PLOT_TILES = PLOT_W * PLOT_H;
/** Rent: coins for a week (a season); you can pay a week ahead. */
export const PLOT_RENT = 20;
export const PLOT_RENT_MS = 7 * 24 * 3600_000;
/** One watering keeps a crop growing this long (growing time). */
export const WATER_MS = 30 * MIN;
/** Seed → sprout → growing → ripe. */
export const RIPE = 3;
/** How close you must be to the plot (pixels from its middle). */
export const PLOT_REACH = 44;

export const inSeason = (crop: CropId, season: Season) => CROPS[crop].seasons.includes(season);
export const stageOf = (crop: CropId, grown: number) => Math.min(RIPE, Math.floor((grown / CROPS[crop].growMs) * RIPE));

/** One square as the client sees it ("carrot:2:1" = carrots, stage 2, watered; "" = empty). */
export interface TileView {
  crop: CropId | null;
  stage: number;
  wet: boolean;
}
export function parseTiles(s: string): TileView[] {
  const parts = s ? s.split("|") : [];
  return Array.from({ length: PLOT_TILES }, (_, i) => {
    const [crop, stage, wet] = (parts[i] ?? "").split(":");
    const ok = (CROP_IDS as readonly string[]).includes(crop ?? "");
    return { crop: ok ? (crop as CropId) : null, stage: ok ? Number(stage) || 0 : 0, wet: wet === "1" };
  });
}
export const formatTiles = (tiles: TileView[]) => tiles.map((t) => (t.crop ? `${t.crop}:${t.stage}:${t.wet ? 1 : 0}` : "")).join("|");

// ----------------------------------------------------------------- messages
/** Rent (or pay another week for) a plot. */
export const PlotRentMessage = z.object({ plot: PointName }).strict();
/** Plant a seed of this crop in one square of your plot. */
export const PlantMessage = z.object({ plot: PointName, tile: z.number().int().min(0).max(PLOT_TILES - 1), crop: z.enum(CROP_IDS) }).strict();
/** Water everything planted in your plot (needs a watering can). */
export const WaterMessage = z.object({ plot: PointName }).strict();
/** Pick everything ripe in your plot. */
export const HarvestMessage = z.object({ plot: PointName }).strict();
