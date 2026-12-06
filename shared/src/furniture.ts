import { z } from "zod";
import { ITEMS } from "./items.js";

/**
 * Build mode (task 3.6c). Furniture is an item: craft it (or buy it), then place it on the grid in
 * your own cottage. The server checks every placement; a placed piece is still your item (its
 * place is `home:x,y`), so it can't be lost or copied, and picking it up puts it back in your bags.
 */

export interface FurniturePiece {
  /** Size in tiles. */
  w: number;
  h: number;
  /** Frames of the indoor sheet, row by row (-1 = nothing). */
  frames: number[];
  /** You can't walk through it. */
  solid: boolean;
  /** "floor" (rugs, under everything), "thing" (stands on the floor) or "wall" (hangs on the wall). */
  layer: "floor" | "thing" | "wall";
  use?: "seat" | "bed" | "chest" | "workbench";
}

export const FURNITURE: Record<string, FurniturePiece> = {
  wooden_chair: { w: 1, h: 1, frames: [190], solid: false, layer: "thing", use: "seat" },
  wooden_stool: { w: 1, h: 1, frames: [360], solid: false, layer: "thing", use: "seat" },
  wooden_table: { w: 3, h: 1, frames: [361, 362, 364], solid: true, layer: "thing" },
  cottage_bed: { w: 1, h: 2, frames: [72, 129], solid: true, layer: "thing", use: "bed" },
  bookshelf: { w: 1, h: 2, frames: [199, 256], solid: true, layer: "thing" },
  dresser: { w: 1, h: 1, frames: [308], solid: true, layer: "thing" },
  storage_chest: { w: 1, h: 1, frames: [23], solid: true, layer: "thing", use: "chest" },
  woven_rug: { w: 3, h: 3, frames: [922, 923, 924, 979, 980, 981, 1036, 1037, 1038], solid: false, layer: "floor" },
  ale_keg: { w: 1, h: 1, frames: [24], solid: true, layer: "thing" },
  food_crates: { w: 1, h: 1, frames: [357], solid: true, layer: "thing" },
  home_workbench: { w: 2, h: 1, frames: [361, 364], solid: true, layer: "thing", use: "workbench" },
  candle_stand: { w: 1, h: 1, frames: [418], solid: false, layer: "thing" },
};

/** Trophies (monster prizes) hang on the wall: any item of kind "trophy". */
export const TROPHY_PIECE: FurniturePiece = { w: 1, h: 1, frames: [-1], solid: false, layer: "wall" };

export function pieceOf(def: string): FurniturePiece | undefined {
  return FURNITURE[def] ?? (ITEMS[def]?.kind === "trophy" ? TROPHY_PIECE : undefined);
}

/** At most this many pieces placed in one home. */
export const MAX_PLACED = 40;
/** Slots in a house chest (once a storage barrel is placed). */
export const HOUSE_CHEST_SIZE = 30;
/** How close you must be to your storage barrel to use it. */
export const CHEST_RANGE = 40;

export const homePlace = (x: number, y: number) => `home:${x},${y}`;
export function parseHomePlace(place: string): { x: number; y: number } | null {
  const m = /^home:(\d{1,2}),(\d{1,2})$/.exec(place);
  return m ? { x: Number(m[1]), y: Number(m[2]) } : null;
}
export const chestPlace = (n: number) => `hchest:${n}`;
export const isChestPlace = (place: string) => /^hchest:\d{1,2}$/.test(place);
export const isHomePlace = (place: string) => place.startsWith("home:") || isChestPlace(place);

/** Rested (task 3.6c): sleep this long in a bed in your own home... */
export const RESTED_SLEEP_MS = 15_000;
/** ...and for this long afterwards your skills improve this much faster. */
export const RESTED_MS = 60 * 60_000;
export const RESTED_BONUS = 1.15;

/** The Homeward charm: a short glow, then home; then it needs a rest. */
export const HOMEWARD_CAST_MS = 3000;
export const HOMEWARD_COOLDOWN_MS = 15 * 60_000;

// ----------------------------------------------------------------- messages
const ItemId = z.string().uuid();
const Tile = z.number().int().min(0).max(63);
/** Put one of your furniture items (or a trophy) at a tile in your own home. */
export const FurniturePlaceMessage = z.object({ item: ItemId, x: Tile, y: Tile }).strict();
/** Pick a placed piece back up into your bags. */
export const FurniturePickupMessage = z.object({ id: z.string().regex(/^fu_\d{1,6}$/) }).strict();
/** Put something from your bags into your house chest, or take it out. */
export const ChestPutMessage = z.object({ item: ItemId }).strict();
export const ChestTakeMessage = z.object({ item: ItemId }).strict();
