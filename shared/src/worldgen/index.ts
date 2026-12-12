/**
 * The world generator (docs/WORLDS_AND_KINGDOMS.md): regions `r_<x>_<y>` and dungeon floors
 * `d_<x>_<y>_<n>_<depth>` built from the world seed alone. The server and every client call
 * `generateMap(seed, name)` and get identical maps, plus everything the client would otherwise
 * download for a hand-made map (meta, chunks, terrain, mini-map).
 */
import { BIOMES, type BiomeId } from "./biomes.js";
import type { TmjMap } from "./builder.js";
import { chunkOf, metaOf, minimapOf, paletteOfBiome, paletteOfDungeon, terrainOf, type ChunkJson, type MetaJson, type MinimapJson, type TerrainJson } from "./derive.js";
import { generateDungeon, isDungeonName } from "./dungeon.js";
import { biomeRuleVersion, generateRegion, isRegionName, parseRegionName } from "./region.js";
import { seedOf, type WorldSeed } from "./random.js";

export { BIOMES, BIOME_IDS, isBiomeId, type BiomeDef, type BiomeId, type WaterKind } from "./biomes.js";
export type { TmjMap, TiledObjectJson, TiledProperty } from "./builder.js";
export {
  chunkMap, chunkOf, metaOf, minimapFromColours, minimapOf, paletteOfBiome, paletteOfDungeon, terrainOf, VISIBLE_LAYERS,
  type ChunkJson, type MetaJson, type MinimapJson, type MinimapPalette, type TerrainJson, type TileColours,
} from "./derive.js";
export { TILE_COLOURS } from "./colours.js";
export { MAX_DEPTH, dungeonName, generateDungeon, isDungeonName, parseDungeonName, type DungeonInfo, type GeneratedDungeon } from "./dungeon.js";
export {
  MAX_COORD, OPENING, POI_KINDS, REGION_SIZE, arrivalName, biomeFor, climateAt, dangerAt as regionDanger, dangerWord, dungeonThemeOf,
  capitalOf, generateRegion, isRegionName, neighbourName, parseRegionName, regionAt, regionKey, regionName, setBiomeRule, setCapitalRule,
  OPPOSITE as OPPOSITE_SIDE, SIDES as REGION_SIDES,
  type BiomeRule, type CapitalRule, type Climate as RegionClimate, type DungeonTheme, type GeneratedRegion, type PoiKind, type RegionInfo, type Side as RegionSide,
} from "./region.js";
export { TOWN_H, TOWN_STYLES, TOWN_W, bannerTile, townRect, type CapitalSpec, type TownStyle } from "./town.js";
export { seedOf as worldSeedOf, type WorldSeed } from "./random.js";

/** Is this a generated map's name (a region or a dungeon floor)? (Syntax only: a dungeon may still not exist.) */
export function isGeneratedMap(name: string): boolean {
  return isRegionName(name) || isDungeonName(name);
}

/** A generated map with everything the server and client need. Derived parts are made on first use. */
export interface GeneratedMap {
  name: string;
  kind: "region" | "dungeon";
  /** The Tiled JSON (what parseTiledMap reads; the server keeps this). */
  tmj: TmjMap;
  /** meta.json (collision + objects). */
  readonly meta: MetaJson;
  /** A 32 × 32 chunk of the visible layers, as <cx>_<cy>.json (null outside the map). */
  chunk(cx: number, cy: number): ChunkJson | null;
  /** terrain.json for the 3D view. */
  readonly terrain: TerrainJson;
  /** minimap.json, coloured from the biome. */
  readonly minimap: MinimapJson;
  title: string;
  /** The region's biome (a dungeon has its region's). */
  biome: BiomeId;
  /** Dungeons are indoors (no weather, no sky). */
  indoor: boolean;
  /** Region: its danger; dungeon floor: the region's danger + depth. */
  danger: number;
}

const CACHE_SIZE = 24;
const cache = new Map<string, GeneratedMap>();

function build(seed: number, name: string): GeneratedMap | null {
  let tmj: TmjMap;
  let kind: GeneratedMap["kind"];
  let title: string;
  let biome: BiomeId;
  let danger: number;
  let minimapOfThis: () => MinimapJson;
  const region = parseRegionName(name);
  if (region) {
    const g = generateRegion(seed, region.rx, region.ry);
    ({ tmj } = g);
    kind = "region";
    title = g.info.title;
    biome = g.info.biome;
    danger = g.info.danger;
    minimapOfThis = () => minimapOf(tmj, paletteOfBiome(BIOMES[biome]));
  } else {
    const g = generateDungeon(seed, name);
    if (!g) return null;
    ({ tmj } = g);
    kind = "dungeon";
    title = g.info.title;
    biome = g.info.region.biome;
    danger = g.info.danger;
    const theme = g.info.theme;
    minimapOfThis = () => minimapOf(tmj, paletteOfDungeon(theme));
  }
  let meta: MetaJson | undefined;
  let terrain: TerrainJson | undefined;
  let minimap: MinimapJson | undefined;
  const chunks = new Map<string, ChunkJson | null>();
  return {
    name, kind, tmj, title, biome, danger, indoor: kind === "dungeon",
    get meta() {
      return (meta ??= metaOf(tmj));
    },
    get terrain() {
      return (terrain ??= terrainOf(tmj));
    },
    get minimap() {
      return (minimap ??= minimapOfThis());
    },
    chunk(cx: number, cy: number) {
      const key = `${cx}_${cy}`;
      if (!chunks.has(key)) chunks.set(key, chunkOf(tmj, cx, cy));
      return chunks.get(key) ?? null;
    },
  };
}

/**
 * The generated map of this name, or null if it isn't one (or names a dungeon that region
 * doesn't have). The last few are remembered, so asking again is free.
 */
export function generateMap(worldSeed: WorldSeed, name: string): GeneratedMap | null {
  if (!isGeneratedMap(name)) return null;
  const seed = seedOf(worldSeed);
  const key = `${seed}|${biomeRuleVersion()}|${name}`;
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const made = build(seed, name);
  if (!made) return null;
  cache.set(key, made);
  while (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
  return made;
}

/** Forget remembered maps (tests, or after changing the world seed). */
export function clearGeneratedMaps() {
  cache.clear();
}

/**
 * One of a generated map's client files, in the shapes the client reads from assets/maps/<name>/
 * ("meta", "terrain", "minimap", or a chunk "<cx>_<cy>"). null if there's no such map or chunk.
 */
export function generatedMapFile(worldSeed: WorldSeed, name: string, file: "meta" | "terrain" | "minimap" | { chunk: string }): unknown {
  const g = generateMap(worldSeed, name);
  if (!g) return null;
  if (file === "meta") return g.meta;
  if (file === "terrain") return g.terrain;
  if (file === "minimap") return g.minimap;
  const m = /^(\d+)_(\d+)$/.exec(file.chunk);
  return m ? g.chunk(Number(m[1]), Number(m[2])) : null;
}
