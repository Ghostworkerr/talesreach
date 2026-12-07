import { NO_COLOUR, TERRAIN_KINDS, type Terrain } from "@talesreach/shared";

/** Maps the 3D beta can show so far (one interior first, as planned in docs/3D_PLAN.md). */
export const BETA_MAPS = ["inn"];
/** Walls stand this many blocks high. */
export const WALL_BLOCKS = 3;

/** How many voxel blocks a map makes (floors + wall blocks + furniture/rocks): a size check for phones. */
export function blockCount(t: Terrain): { floors: number; walls: number; props: number } {
  let floors = 0;
  let walls = 0;
  let props = 0;
  for (let i = 0; i < t.w * t.h; i++) {
    const k = TERRAIN_KINDS[t.kind[i]!]!;
    if (k === "w" || k === "l") continue;
    if (t.ground[i] !== NO_COLOUR || k === "W") floors++;
    if (k === "W") walls += WALL_BLOCKS;
    if (k === "f" || k === "r") props++;
  }
  return { floors, walls, props };
}
