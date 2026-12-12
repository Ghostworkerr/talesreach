import { VALE_GATES, type GameMap } from "@talesreach/shared";
import { loadMap } from "../server/src/world/maps.js";

/**
 * The hand-made maps, plus the generated regions just outside the Vale's gates, built when first
 * looked up (docs/WORLDS_AND_KINGDOMS.md). The endless land beyond is tested in worlds/worldgen
 * tests; here it ends at the gate regions, so searches over the door graph stay finite.
 */
const GATE_REGIONS = new Set<string>(Object.values(VALE_GATES).map((g) => g.region));

export function withGenerated(base: Record<string, GameMap>): Record<string, GameMap> {
  return new Proxy(base, {
    get(target, key) {
      if (typeof key !== "string") return undefined;
      if (!(key in target) && GATE_REGIONS.has(key)) {
        try {
          target[key] = loadMap(key);
        } catch {
          return undefined;
        }
      }
      return target[key];
    },
  });
}
