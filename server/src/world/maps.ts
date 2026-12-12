import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isGeneratedMap, parseTiledMap, worldMap, type GameMap } from "@talesreach/shared";

/** Maps live in the repo's assets/maps (same files the client draws). */
const MAPS_DIR = fileURLToPath(new URL("../../../assets/maps/", import.meta.url));

const cache = new Map<string, GameMap>();

/** Load and parse a Tiled map once; the server uses it for collision and spawns. */
export function loadMap(name: string): GameMap {
  const hit = cache.get(name);
  if (hit) return hit;
  if (!/^[a-z0-9_-]+$/.test(name)) throw new Error("bad map name");
  // Generated regions and dungeons (docs/WORLDS_AND_KINGDOMS.md) are built from the world seed.
  const made = isGeneratedMap(name) ? worldMap(name) : null;
  if (isGeneratedMap(name) && !made) throw new Error("no such place");
  const map = parseTiledMap(made ? (made.tmj as never) : JSON.parse(readFileSync(`${MAPS_DIR}${name}.tmj`, "utf8")));
  cache.set(name, map);
  return map;
}

export { START_MAP } from "@talesreach/shared";
