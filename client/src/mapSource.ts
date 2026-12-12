import { HEART_REGION, isGeneratedMap, worldMapFile } from "@talesreach/shared";
import { ASSET_BASE } from "./portal";

/**
 * Where map data comes from (docs/WORLDS_AND_KINGDOMS.md). Hand-made maps are files under
 * assets/maps/<name>/; generated regions and dungeons are built on this device from the world
 * seed by shared code, so nothing extra is downloaded. Every place that reads a map's
 * meta.json, chunk files, terrain.json or minimap.json goes through `mapFile`.
 */
export type MapFile = "meta" | "terrain" | "minimap" | { chunk: string };

export interface MapGenerator {
  /** Does this name belong to the generator (e.g. "r_3_-2", "d_0_1_1_2")? */
  owns(name: string): boolean;
  /** The file's content, or null if there's none (an empty chunk). */
  file(name: string, file: MapFile): unknown;
}

/** Seeded worlds: regions and dungeons are built on this device, exactly as the server builds them. */
let generator: MapGenerator | null = {
  owns: (name) => isGeneratedMap(name) && name !== HEART_REGION,
  file: (name, file) => worldMapFile(name, file),
};

/** Plug in the world generator (once the world seed is known). */
export function setMapGenerator(g: MapGenerator | null) {
  generator = g;
}

export function isGeneratedName(name: string): boolean {
  return !!generator?.owns(name);
}

function path(name: string, file: MapFile): string {
  const f = typeof file === "string" ? `${file}.json` : `${file.chunk}.json`;
  return `${ASSET_BASE}maps/${name}/${f}`;
}

/** A map file's JSON (null if missing). */
export async function mapFile<T = unknown>(name: string, file: MapFile): Promise<T | null> {
  if (generator?.owns(name)) {
    // Let the browser breathe between frames: generating a region takes a few milliseconds.
    await Promise.resolve();
    return (generator.file(name, file) as T | null) ?? null;
  }
  const res = await fetch(path(name, file)).catch(() => null);
  if (!res?.ok) return null;
  return (await res.json()) as T;
}
