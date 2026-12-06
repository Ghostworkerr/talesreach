import { z } from "zod";
import { QuestId } from "./quests.js";
import type { GameMap, MapZone } from "./map.js";

/**
 * The optional quest arrow (owner request). You pick one quest to follow (or none); the server
 * works out where it points — the place to go, the hunting ground, or back to whoever gave it —
 * and, when that's on another map, the door to take next. The client only draws the arrow.
 */

/** Follow this quest with the arrow, or `null` to turn it off. */
export const QuestTrackMessage = z.object({ id: QuestId.nullable() }).strict();

/** Where the arrow points, on the map you're on now (server → client). */
export interface QuestTarget {
  quest: string;
  x: number;
  y: number;
  /** "Field rats' hunting ground", "Lark", "Way to The Crossroads". */
  label: string;
  /** The real goal is through this door (on another map). */
  door: boolean;
}

/** Maps you can't route through (private houses: one door in, one door out). */
const NO_ROUTE = new Set(["house"]);

/**
 * The door on `from` to walk through to get closer to map `to` (breadth-first over the door
 * zones of every map), or null if `to` can't be reached.
 */
export function nextDoor(maps: Record<string, GameMap>, from: string, to: string): MapZone | null {
  if (from === to) return null;
  const firstDoor = new Map<string, MapZone>();
  const queue: string[] = [];
  for (const z of maps[from]?.zones ?? []) {
    const dest = z.type === "door" && typeof z.props.to === "string" ? z.props.to : null;
    if (!dest || NO_ROUTE.has(dest) || firstDoor.has(dest) || dest === from) continue;
    firstDoor.set(dest, z);
    queue.push(dest);
  }
  const seen = new Set<string>([from, ...queue]);
  const via = new Map<string, MapZone>(firstDoor);
  while (queue.length) {
    const here = queue.shift()!;
    if (here === to) return via.get(here) ?? null;
    for (const z of maps[here]?.zones ?? []) {
      const dest = z.type === "door" && typeof z.props.to === "string" ? z.props.to : null;
      if (!dest || NO_ROUTE.has(dest) || seen.has(dest)) continue;
      seen.add(dest);
      via.set(dest, via.get(here)!);
      queue.push(dest);
    }
  }
  return null;
}
