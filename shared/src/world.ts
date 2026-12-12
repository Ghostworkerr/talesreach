/**
 * The shared world (docs/WORLDS_AND_KINGDOMS.md): one seed for everyone, the kingdoms' biomes,
 * and the joins between the Vale's hand-made heart and the generated regions around it.
 * Server and client both go through `worldMap` so they build the exact same land.
 */
import { INDOOR_MAPS, MAP_TITLES } from "./constants.js";
import { KINGDOMS, capitalAt, kingdomOfRegion, type KingdomId } from "./kingdoms.js";
import { generateMap, setBiomeRule, setCapitalRule, type GeneratedMap, type TownStyle } from "./worldgen/index.js";
import type { TiledObjectJson } from "./worldgen/index.js";

/** Everyone's world. Changing it would move every hill and river, so it never changes. */
export const WORLD_SEED = "talesreach-vale-1";

/** The region the Vale's hand-made maps stand in for: it is never generated. */
export const HEART_REGION = "r_0_0";

/**
 * Gates out of the Crossroads (tools/maps/add-gates.mjs puts them on the map): the main road
 * runs off the north and south edges into the regions beyond.
 */
export const VALE_GATES = {
  north: { map: "crossroads", door: "gate_north", arrive: "gate_north_arrive", region: "r_0_-1", spot: "from_s" },
  south: { map: "crossroads", door: "gate_south", arrive: "gate_south_arrive", region: "r_0_1", spot: "from_n" },
} as const;

/** How each kingdom's capital is built (the Vale's capital is the hand-made Crossroads). */
export const CAPITAL_STYLES: Record<Exclude<KingdomId, "vale">, TownStyle> = {
  thornmarch: "timber",
  frosthold: "snow",
  sunreach: "sandstone",
  saltmere: "harbour",
  emberfall: "obsidian",
  verdance: "grove",
};

let configured = false;
/** Kingdoms shape the land: each one's regions use its own biomes. */
export function configureWorld() {
  if (configured) return;
  configured = true;
  setBiomeRule((rx, ry) => {
    const k = kingdomOfRegion(rx, ry);
    return k ? [...KINGDOMS[k].biomes] : null;
  });
  setCapitalRule((rx, ry) => {
    const k = capitalAt(rx, ry);
    if (!k || k === "vale") return null;
    const def = KINGDOMS[k];
    return { kingdom: k, name: def.capital.name, banner: [def.banner[0], def.banner[1]], style: CAPITAL_STYLES[k] };
  });
}

const patched = new WeakSet<GeneratedMap>();

/** Exits that would lead into the heart region lead back into the Crossroads instead. */
function joinHeart(g: GeneratedMap) {
  if (patched.has(g)) return;
  patched.add(g);
  for (const layer of g.tmj.layers) {
    const objects = (layer as { objects?: TiledObjectJson[] }).objects;
    if (!objects) continue;
    for (const o of objects) {
      if (o.type !== "door") continue;
      const props = o.properties ?? [];
      const to = props.find((p) => p.name === "to");
      const spot = props.find((p) => p.name === "spot");
      if (!to || to.value !== HEART_REGION || !spot) continue;
      // Coming from the north side of the heart: the north gate; anything else: the south gate.
      const gate = spot.value === "from_n" ? VALE_GATES.north : VALE_GATES.south;
      to.value = gate.map;
      spot.value = gate.arrive;
    }
  }
}

/** A generated region or dungeon floor (null for hand-made maps and the heart). */
export function worldMap(name: string): GeneratedMap | null {
  if (name === HEART_REGION) return null;
  configureWorld();
  const g = generateMap(WORLD_SEED, name);
  if (g) joinHeart(g);
  return g;
}

export type WorldFile = "meta" | "terrain" | "minimap" | { chunk: string };

/** The JSON the client would otherwise download for this map file. */
export function worldMapFile(name: string, file: WorldFile): unknown {
  const g = worldMap(name);
  if (!g) return null;
  if (file === "meta") return g.meta;
  if (file === "terrain") return g.terrain;
  if (file === "minimap") return g.minimap;
  const [cx, cy] = file.chunk.split("_").map(Number);
  return Number.isInteger(cx) && Number.isInteger(cy) ? g.chunk(cx!, cy!) : null;
}

/** Map title for anything: generated maps carry their own. */
export function generatedTitle(name: string): string | null {
  return worldMap(name)?.title ?? null;
}

/** Dungeons are indoors (no weather, no riding). */
export function isGeneratedIndoor(name: string): boolean {
  return /^d_-?\d+_-?\d+_\d+_\d+$/.test(name);
}

/** Indoors: the hand-made interiors and every dungeon floor. */
export function isIndoorMap(name: string): boolean {
  return INDOOR_MAPS.includes(name) || isGeneratedIndoor(name);
}

/** Any map's name for people: hand-made titles, or a generated region's own ("Ashfall Wastes (Volcanic)"). */
export function mapTitle(name: string): string {
  return (MAP_TITLES as Record<string, string>)[name] ?? generatedTitle(name) ?? name;
}
