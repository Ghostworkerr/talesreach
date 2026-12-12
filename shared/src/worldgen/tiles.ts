/**
 * Tile ids for the world generator: a typed port of tools/maps/lib.mjs and the tile tables in
 * build-wilds.mjs / build-region.mjs / build-interiors.mjs. Ids are positions in the Kenney
 * sheets (row * columns + column); `rpg(id)` / `indoor(id)` turn them into Tiled gids.
 * Only tiles that exist in the two sheets are used (see docs/STYLE.md).
 */

export const RPG_COLS = 57;
export const RPG_ROWS = 31;
export const RPG_FIRST = 1;
export const INDOOR_COLS = 27;
export const INDOOR_ROWS = 18;
export const INDOOR_FIRST = 1 + RPG_COLS * RPG_ROWS; // 1768
export const rpg = (id: number): number => RPG_FIRST + id;
export const indoor = (id: number): number => INDOOR_FIRST + id;

/** What the Collision layer holds on a blocked tile (any non-zero gid blocks; same as lib.mjs). */
export const SOLID = rpg(756);

/** The two tilesets every generated map uses (same as writeMap in lib.mjs). */
export const TILESETS = [
  { firstgid: RPG_FIRST, name: "rpg", image: "../art/kenney-roguelike-rpg/roguelikeSheet_transparent.png", imagewidth: 968, imageheight: 526, tilewidth: 16, tileheight: 16, margin: 0, spacing: 1, columns: RPG_COLS, tilecount: RPG_COLS * RPG_ROWS },
  { firstgid: INDOOR_FIRST, name: "indoor", image: "../art/kenney-roguelike-indoors/roguelikeIndoor_transparent.png", imagewidth: 458, imageheight: 305, tilewidth: 16, tileheight: 16, margin: 0, spacing: 1, columns: INDOOR_COLS, tilecount: INDOOR_COLS * INDOOR_ROWS },
] as const;

/**
 * An edge set ("blob" autotiles): corners, edges, middle, and (when the sheet has them) inner
 * corners. Ids are sheet ids (not gids).
 */
export interface EdgeSet {
  TL: number; T: number; TR: number;
  L: number; C: number; R: number;
  BL: number; B: number; BR: number;
  iTL?: number; iTR?: number; iBL?: number; iBR?: number;
}

const shift = (set: EdgeSet, by: number): EdgeSet =>
  Object.fromEntries(Object.entries(set).map(([k, v]) => [k, (v as number) + by])) as unknown as EdgeSet;

/** Pond / lake water with a grassy, earthy bank. */
export const WATER: EdgeSet = { TL: 2, T: 3, TR: 4, L: 59, C: 60, R: 61, BL: 116, B: 117, BR: 118, iTL: 115, iTR: 114, iBL: 58, iBR: 57 };
/** Brown earth (roads, mud). */
export const DIRT: EdgeSet = { TL: 520, T: 521, TR: 522, L: 577, C: 578, R: 579, BL: 634, B: 635, BR: 636, iTL: 576, iTR: 575, iBL: 519, iBR: 518 };
/** Grey cobbles (same layout as dirt, further down the sheet). */
export const STONE = shift(DIRT, 342);
/** Pale sand. */
export const SAND = shift(DIRT, 684);
/** Grass laid over other ground (meadows in the highlands). */
export const GRASS = shift(DIRT, 337);
/** Scorched red earth with embers. */
export const SCORCHED = shift(DIRT, 508);
/** Glittering violet ground (crystal barrens, mushroom groves). */
export const CRYSTAL = shift(DIRT, 679);
/** Water in a pale stone rim: frozen tarns in the cold lands. */
export const ICE: EdgeSet = { TL: 173, T: 174, TR: 175, L: 230, C: 231, R: 232, BL: 287, B: 288, BR: 289, iTL: 229, iTR: 228, iBL: 172, iBR: 171 };
/** The rimmed fire pool (no inner corners in the sheet: the middle stands in). */
export const LAVA: EdgeSet = { TL: 751, T: 752, TR: 753, L: 808, C: 809, R: 810, BL: 865, B: 866, BR: 867 };
/** The rimmed green pool: stagnant bog water. */
export const BOG: EdgeSet = { TL: 580, T: 581, TR: 582, L: 637, C: 638, R: 639, BL: 694, B: 695, BR: 696 };

export const EDGE_SETS = { WATER, DIRT, STONE, SAND, GRASS, SCORCHED, CRYSTAL, ICE, LAVA, BOG } as const;
export type EdgeSetName = keyof typeof EDGE_SETS;

const idsOf = (set: EdgeSet) => Object.values(set) as number[];
/** Gids of every tile in a set. */
export function gidsOf(set: EdgeSet): Set<number> {
  return new Set(idsOf(set).map(rpg));
}

/** Plain ground and single props (sheet ids). */
export const T = {
  grass: 5, grassAlt: 62, grassStones: 66, dirt: 6, dirtAlt: 63, stone: 7, stoneAlt: 64, sand: 8, sandAlt: 65, gravel: 9,
  snow: 1527, scorched: 1086, scorchedEmbers: 1027, crystalGround: 1257, crystalGlints: 1198,
  planks: 119,
  flowers: [541, 595], tufts: [598, 655], sprouts: [592, 649], lily: 652, lilyPad: 653,
  mushrooms: [219, 276, 333, 390, 447],
  crystalsSmall: [1352, 1353, 1354, 1355], crystalsBig: [1409, 1410, 1411, 1412], orb: 563,
  bushes: [532, 594, 596, 651], orangeBush: 533,
  hedges: [589, 646],
  greyRocks: [1251, 1252, 1253], mossRocks: [1308, 1309, 1310], brownRocks: [1137, 1138, 1139], mossBrownRocks: [1194, 1195, 1196],
  seaRocks: [1365, 1366, 1367, 1422, 1423, 1424],
  rubble: 671, brokenRocks: 620, skull: 562, altar: 677, gold: [668, 669, 670], coins: 615,
  graves: [621, 622, 623, 678, 679, 680],
  ruinTop: [1106, 1107, 1108], ruinLow: [1163, 1164, 1165], ruinBlock: 1109,
  pillarBase: 1161, pillarShaft: 1104, pillarCap: 1160,
  tentGreenL: 673, tentGreenR: 674, tentL: 675, tentR: 676, campfire: 470, barrel: 23, crate: 357, crate2: 358, signpost: 19,
  torch: 416, darkArch: 94, darkDoor: 150,
  cart: 1132, rails: [1126, 1183],
  // Cottage with a gable roof (build-region.mjs).
  gableTL: 1217, gableT: 1222, gableTR: 1218, gableML: 1274, gableM: 1279, gableMR: 1275, gableBL: 1331, gableB: 1276, gableBR: 1332,
  wallUpL: 872, wallUp: 873, wallUpR: 874, wallLoL: 869, wallLo: 868, wallLoR: 871, door: 32,
} as const;

/** Two-tile trees: trunk (Furniture + Collision) and canopy one tile above (Above, walk-under). */
export const TREES = {
  leafy: { top: 583, trunk: 640 },
  autumn: { top: 584, trunk: 641 },
  dark: { top: 585, trunk: 642 },
  pine: { top: 586, trunk: 643 },
  autumnPine: { top: 587, trunk: 644 },
  darkPine: { top: 588, trunk: 645 },
  fruit: { top: 593, trunk: 650 },
  dead: { top: 597, trunk: 654 },
} as const;
export type TreeKind = keyof typeof TREES;

/** One-tile trees and saplings (Furniture + Collision). */
export const SMALL_TREES = { leafy: 526, autumn: 527, dark: 528, pine: 529, autumnPine: 530, darkPine: 531, dead: 540 } as const;
export type SmallTreeKind = keyof typeof SMALL_TREES;

/** Trunk gid → canopy gid (so a cleared trunk also loses its canopy). */
export const TRUNK_CANOPY: ReadonlyMap<number, number> = new Map(Object.values(TREES).map((t) => [rpg(t.trunk), rpg(t.top)]));

/** Indoor-sheet bits used in dungeons. */
export const I = { ladder: 264, ladderLong: 291, wallTorch: 209, wallTorchAlt: 210, candle: 48 } as const;

/**
 * Wall blocks seen from above, and the front faces of walls (interiors in build-interiors.mjs).
 * The sheet has the same block in beige (0), grey (+7) and brown (+21).
 */
export interface WallSet {
  H: number; V: number; box: number; TL: number; TR: number; BL: number; BR: number; capL: number; capR: number;
  fUp: number; fUpL: number; fUpR: number; fLo: number; fLoL: number; fLoR: number;
}
function wallSet(by: number): WallSet {
  const b = { H: 698, V: 756, box: 754, TL: 700, TR: 701, BL: 757, BR: 758, capL: 697, capR: 699, fUp: 873, fUpL: 872, fUpR: 874, fLo: 868, fLoL: 869, fLoR: 871 };
  return Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v + by])) as unknown as WallSet;
}
export const WALLS = { beige: wallSet(0), grey: wallSet(7), brown: wallSet(21) } as const;
export type WallStyle = keyof typeof WALLS;

/** Wall-top tile for a block whose wall-top neighbours are n/s/e/w. */
export function wallTop(w: WallSet, n: boolean, s: boolean, e: boolean, west: boolean): number {
  const count = +n + +s + +e + +west;
  if (count >= 3) return e && west ? w.H : w.V;
  if (e && west) return w.H;
  if (n && s) return w.V;
  if (s && e) return w.TL;
  if (s && west) return w.TR;
  if (n && e) return w.BL;
  if (n && west) return w.BR;
  if (e) return w.capL;
  if (west) return w.capR;
  if (n || s) return w.V;
  return w.box;
}

/** Liquids, for the 3D terrain kinds (gids). */
export const WATER_GIDS: ReadonlySet<number> = new Set([...idsOf(WATER), ...idsOf(ICE), ...idsOf(BOG), 0, 1].map(rpg));
export const LAVA_GIDS: ReadonlySet<number> = gidsOf(LAVA);

/**
 * Draw a terrain shape with proper edges (port of paintTerrain in lib.mjs). `mask(x, y)` says
 * where the terrain is; thin bits (1 tile wide) and diagonal-only links are removed first so
 * every edge has a tile. Outside the map counts as "on" (shapes run off the edge cleanly).
 * Sets without inner corners (lava, bog) first grow into their notches where `allowGrow` lets
 * them, then use the middle tile for any inner corner left. Returns the cleaned mask.
 */
export function paintTerrain(
  W: number,
  H: number,
  mask: (x: number, y: number) => boolean,
  set: EdgeSet,
  put: (x: number, y: number, gid: number) => void,
  allowGrow: (x: number, y: number) => boolean = () => true,
): (x: number, y: number) => boolean {
  const on = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) on[y * W + x] = mask(x, y) ? 1 : 0;
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= W || y >= H ? 1 : on[y * W + x]!);
  // Sets without inner corners: fill the notches (an empty tile closed in on two sides at a right
  // angle) a few times over, so the shape has few inside corners left to draw.
  if (set.iTL === undefined) {
    const inAt = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && on[y * W + x] === 1;
    for (let pass = 0; pass < 3; pass++) {
      let changed = false;
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          if (on[y * W + x]) continue;
          const n = inAt(x, y - 1), s = inAt(x, y + 1), e = inAt(x + 1, y), w = inAt(x - 1, y);
          const notch = (n && e && inAt(x + 1, y - 1)) || (n && w && inAt(x - 1, y - 1)) || (s && e && inAt(x + 1, y + 1)) || (s && w && inAt(x - 1, y + 1));
          if (notch) {
            if (!allowGrow(x, y)) continue;
            on[y * W + x] = 1;
            changed = true;
          }
        }
      }
      if (!changed) break;
    }
  }
  for (let pass = 0; pass < 8; pass++) {
    let changed = false;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (!on[y * W + x]) continue;
        const n = at(x, y - 1), s = at(x, y + 1), e = at(x + 1, y), w = at(x - 1, y);
        const badDiag = (!n && !w && at(x - 1, y - 1)) || (!n && !e && at(x + 1, y - 1)) || (!s && !w && at(x - 1, y + 1)) || (!s && !e && at(x + 1, y + 1));
        if ((!n && !s) || (!e && !w) || badDiag) {
          on[y * W + x] = 0;
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!on[y * W + x]) continue;
      const n = at(x, y - 1), s = at(x, y + 1), e = at(x + 1, y), w = at(x - 1, y);
      let id: number;
      if (!n && !w) id = set.TL;
      else if (!n && !e) id = set.TR;
      else if (!s && !w) id = set.BL;
      else if (!s && !e) id = set.BR;
      else if (!n) id = set.T;
      else if (!s) id = set.B;
      else if (!w) id = set.L;
      else if (!e) id = set.R;
      else if (!at(x - 1, y - 1)) id = set.iTL ?? set.C;
      else if (!at(x + 1, y - 1)) id = set.iTR ?? set.C;
      else if (!at(x - 1, y + 1)) id = set.iBL ?? set.C;
      else if (!at(x + 1, y + 1)) id = set.iBR ?? set.C;
      else id = set.C;
      put(x, y, rpg(id));
    }
  }
  return (x, y) => x >= 0 && y >= 0 && x < W && y < H && on[y * W + x] === 1;
}
