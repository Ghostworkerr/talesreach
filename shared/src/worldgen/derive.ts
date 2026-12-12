/**
 * What the client reads for a map, made from a generated Tiled map in memory instead of from
 * files: pure TypeScript ports of tools/maps/build-chunks.mjs (meta.json + 32 × 32 chunk files)
 * and tools/maps/build-terrain.mjs (terrain.json for the 3D view), plus a mini-map picture
 * coloured from the biome's palette (same `{ w, h, px }` format as minimap.json).
 */
import { CHUNK_TILES } from "../constants.js";
import type { BiomeDef } from "./biomes.js";
import type { TmjMap, TiledTileLayerJson } from "./builder.js";
import { TILE_COLOURS } from "./colours.js";
import type { DungeonTheme } from "./region.js";
import { EDGE_SETS, LAVA_GIDS, SMALL_TREES, T, TRUNK_CANOPY, WATER_GIDS, gidsOf, rpg, type EdgeSetName } from "./tiles.js";

export const VISIBLE_LAYERS = ["Ground", "Walls", "Decor", "Furniture", "Above"] as const;

/** One streamed chunk, as in assets/maps/<name>/<cx>_<cy>.json. */
export interface ChunkJson {
  x: number;
  y: number;
  w: number;
  h: number;
  layers: Partial<Record<(typeof VISIBLE_LAYERS)[number], number[][]>>;
}

/** meta.json: the map without its visible layers, plus the "chunks" property. */
export type MetaJson = Omit<TmjMap, "layers" | "properties"> & { layers: TmjMap["layers"]; properties: TmjMap["properties"] };

const tileLayer = (tmj: TmjMap, name: string): TiledTileLayerJson | undefined =>
  tmj.layers.find((l): l is TiledTileLayerJson => l.type === "tilelayer" && l.name === name);

export function chunkGrid(tmj: TmjMap): { cols: number; rows: number } {
  return { cols: Math.ceil(tmj.width / CHUNK_TILES), rows: Math.ceil(tmj.height / CHUNK_TILES) };
}

/** meta.json for a map (as chunkMap in build-chunks.mjs). */
export function metaOf(tmj: TmjMap): MetaJson {
  const { cols, rows } = chunkGrid(tmj);
  return {
    ...tmj,
    layers: tmj.layers.filter((l) => !(VISIBLE_LAYERS as readonly string[]).includes(l.name)),
    properties: [...(tmj.properties ?? []).filter((p) => p.name !== "chunks"), { name: "chunks", type: "string", value: `${CHUNK_TILES}:${cols}x${rows}` }],
  };
}

/** One chunk (null outside the map). Layers with nothing in this chunk are left out. */
export function chunkOf(tmj: TmjMap, cx: number, cy: number): ChunkJson | null {
  const { cols, rows } = chunkGrid(tmj);
  if (!Number.isInteger(cx) || !Number.isInteger(cy) || cx < 0 || cy < 0 || cx >= cols || cy >= rows) return null;
  const W = tmj.width;
  const x0 = cx * CHUNK_TILES;
  const y0 = cy * CHUNK_TILES;
  const w = Math.min(CHUNK_TILES, W - x0);
  const h = Math.min(CHUNK_TILES, tmj.height - y0);
  const layers: ChunkJson["layers"] = {};
  for (const name of VISIBLE_LAYERS) {
    const layer = tileLayer(tmj, name);
    if (!layer) continue;
    const rowsOut: number[][] = [];
    let any = false;
    for (let y = 0; y < h; y++) {
      const row = layer.data.slice((y0 + y) * W + x0, (y0 + y) * W + x0 + w);
      if (row.some((g) => g)) any = true;
      rowsOut.push(row);
    }
    if (any) layers[name] = rowsOut;
  }
  return { x: x0, y: y0, w, h, layers };
}

/** Port of chunkMap in build-chunks.mjs: meta + every chunk keyed "<cx>_<cy>". */
export function chunkMap(tmj: TmjMap): { meta: MetaJson; chunks: Map<string, ChunkJson> } {
  const { cols, rows } = chunkGrid(tmj);
  const chunks = new Map<string, ChunkJson>();
  for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) chunks.set(`${cx}_${cy}`, chunkOf(tmj, cx, cy)!);
  return { meta: metaOf(tmj), chunks };
}

/** Tile colours as in tools/maps/tile-colours.json: gid → [r, g, b, coverage 0..1]. */
export type TileColours = Readonly<Record<number, readonly [number, number, number, number] | undefined>>;

/** terrain.json, as read by parseTerrain in shared/src/terrain.ts. */
export interface TerrainJson {
  w: number;
  h: number;
  kind: string;
  ground: string;
  top: string;
  above: string;
}

const hex3 = (c: readonly number[] | undefined) =>
  c ? c.slice(0, 3).map((v) => Math.max(0, Math.min(15, Math.round(v / 17))).toString(16)).join("") : "---";

/**
 * Port of terrainOf in build-terrain.mjs. Generated maps also count the ice and bog pools as
 * water (the defaults); pass other sets for hand-made maps if needed.
 */
export function terrainOf(tmj: TmjMap, colours: TileColours = TILE_COLOURS, liquids: { water: ReadonlySet<number>; lava: ReadonlySet<number> } = { water: WATER_GIDS, lava: LAVA_GIDS }): TerrainJson {
  const W = tmj.width;
  const H = tmj.height;
  const data = (n: string) => tileLayer(tmj, n)?.data ?? [];
  const [ground, walls, decor, furniture, above, collision] = ["Ground", "Walls", "Decor", "Furniture", "Above", "Collision"].map(data) as number[][];
  const kind: string[] = [];
  const groundOut: string[] = [];
  const topOut: string[] = [];
  const aboveOut: string[] = [];
  for (let i = 0; i < W * H; i++) {
    const g = ground![i] ?? 0;
    const blocked = !!collision![i];
    let k = ".";
    if (blocked) {
      if (liquids.lava.has(decor![i] ?? 0) || liquids.lava.has(g)) k = "l";
      else if (liquids.water.has(g) && !walls![i] && !furniture![i]) k = "w";
      else if (walls![i]) k = "W";
      else if (furniture![i]) k = "f";
      else if (decor![i]) k = "r";
      else k = "x";
    }
    kind.push(k);
    groundOut.push(hex3(colours[g]));
    const topGid = walls![i] || furniture![i] || decor![i] || 0;
    topOut.push(topGid && k !== "l" ? hex3(colours[topGid]) : "---");
    aboveOut.push(above![i] ? hex3(colours[above![i]!]) : "---");
  }
  return { w: W, h: H, kind: kind.join(""), ground: groundOut.join(""), top: topOut.join(""), above: aboveOut.join("") };
}

/** minimap.json: one 12-bit colour per tile (3 hex characters). */
export interface MinimapJson {
  w: number;
  h: number;
  px: string;
}

/** Port of minimapOf in build-chunks.mjs (colours from a tile-colour table). */
export function minimapFromColours(tmj: TmjMap, colours: TileColours = TILE_COLOURS): MinimapJson {
  const W = tmj.width;
  const H = tmj.height;
  const order = VISIBLE_LAYERS.map((n) => tileLayer(tmj, n)?.data);
  const px: string[] = [];
  for (let i = 0; i < W * H; i++) {
    let c = [24, 20, 16];
    for (const data of order) {
      const t = data && data[i] ? colours[data[i]!] : undefined;
      if (!t) continue;
      const a = Math.min(1, t[3] * 1.15);
      c = [0, 1, 2].map((k) => c[k]! * (1 - a) + t[k]! * a);
    }
    px.push(hex3(c));
  }
  return { w: W, h: H, px: px.join("") };
}

type Rgb = readonly [number, number, number];
/** The colours a generated map is drawn with on the mini-map. */
export interface MinimapPalette {
  ground: Rgb;
  patch: Rgb;
  path: Rgb;
  water: Rgb;
  tree: Rgb;
  rock: Rgb;
  /** Edge sets that count as path / patch. */
  pathSets: readonly EdgeSetName[];
  patchSets: readonly EdgeSetName[];
  /** Colour where there's nothing at all (dungeon rock). */
  empty: Rgb;
}

export function paletteOfBiome(B: BiomeDef): MinimapPalette {
  const patchSets: EdgeSetName[] = [];
  if (B.patch) patchSets.push(B.patch.set);
  if (B.sea) patchSets.push("SAND");
  return { ...B.minimap, pathSets: [B.path], patchSets, empty: [24, 20, 16] };
}

const DUNGEON_PALETTES: Record<DungeonTheme, Omit<MinimapPalette, "pathSets" | "patchSets">> = {
  crypt: { ground: [150, 165, 168], patch: [150, 165, 168], path: [150, 165, 168], water: [99, 197, 207], tree: [90, 120, 80], rock: [95, 100, 105], empty: [20, 18, 16] },
  cave: { ground: [160, 118, 78], patch: [160, 118, 78], path: [160, 118, 78], water: [99, 197, 207], tree: [90, 120, 80], rock: [95, 70, 50], empty: [20, 16, 12] },
  keep: { ground: [175, 130, 90], patch: [175, 130, 90], path: [175, 130, 90], water: [99, 197, 207], tree: [90, 120, 80], rock: [150, 135, 105], empty: [22, 18, 14] },
};
export function paletteOfDungeon(theme: DungeonTheme): MinimapPalette {
  return { ...DUNGEON_PALETTES[theme], pathSets: [], patchSets: [] };
}

const BUSHES: ReadonlySet<number> = new Set([...T.bushes, T.orangeBush, ...T.hedges, ...Object.values(SMALL_TREES)].map(rpg));
const PLANKS = rpg(T.planks);

/**
 * The mini-map picture of a generated map, coloured from a palette: ground, patches, roads,
 * water, trees and rocks each get the biome's colour (no tile-colour table needed).
 */
export function minimapOf(tmj: TmjMap, palette: MinimapPalette): MinimapJson {
  const W = tmj.width;
  const H = tmj.height;
  const data = (n: string) => tileLayer(tmj, n)?.data ?? [];
  const [ground, walls, furniture, above] = ["Ground", "Walls", "Furniture", "Above"].map(data) as number[][];
  const path = new Set<number>();
  for (const s of palette.pathSets) for (const g of gidsOf(EDGE_SETS[s])) path.add(g);
  path.add(PLANKS);
  const patch = new Set<number>();
  for (const s of palette.patchSets) for (const g of gidsOf(EDGE_SETS[s])) patch.add(g);
  const mixIn = (c: number[], t: Rgb, a: number) => [0, 1, 2].map((k) => c[k]! * (1 - a) + t[k]! * a);
  const shade = (t: Rgb, f: number): Rgb => [t[0] * f, t[1] * f, t[2] * f];
  const px: string[] = [];
  for (let i = 0; i < W * H; i++) {
    const g = ground![i] ?? 0;
    let c: number[];
    if (!g) c = [...palette.empty];
    else if (WATER_GIDS.has(g) || LAVA_GIDS.has(g)) c = [...palette.water];
    else if (path.has(g)) c = [...palette.path];
    else if (patch.has(g)) c = [...palette.patch];
    else c = [...shade(palette.ground, (Math.imul(i, 0x9e3779b1) >>> 28) < 3 ? 0.93 : 1)];
    const wall = walls![i] ?? 0;
    const furn = furniture![i] ?? 0;
    if (wall) c = mixIn(c, g ? shade(palette.rock, 0.85) : palette.rock, 1);
    else if (furn) c = mixIn(c, TRUNK_CANOPY.has(furn) || BUSHES.has(furn) ? shade(palette.tree, 0.85) : palette.rock, 0.9);
    if (above![i]) c = mixIn(c, palette.tree, 0.85);
    px.push(hex3(c));
  }
  return { w: W, h: H, px: px.join("") };
}
