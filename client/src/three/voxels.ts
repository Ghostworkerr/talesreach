import { INDOOR_MAPS, KIND_HEIGHT, NO_COLOUR, TERRAIN_KINDS, kindAt, type Terrain, type TerrainKind } from "@talesreach/shared";

/**
 * 3D upgrade: turning the map's own tiles into voxels. Nothing here touches the browser, so the
 * tests can check it. The look comes straight from the CC0 Kenney tiles the 2D game uses:
 *  - the ground is the 2D ground, flat;
 *  - walls and buildings are blocks — seen from the front they show the same tiles as the 2D map,
 *    "stood up" (a house's door at the bottom, its roof above), and the roof tiles on top;
 *  - trees, fences, rocks and bushes stand upright like paper cut-outs, tree tops stacked on trunks;
 *  - tables and other furniture indoors are low blocks with their tile on top;
 *  - rugs, flowers and paths lie flat; anything overhead (arches, awnings) floats above.
 */

/** Maps the 3D view can show (every map now: step 3 converted the regions one by one). */
export const BETA_MAPS = [
  "inn", "smithy", "store", "chapel", "watchhouse", "millbrook_inn", "house", "guildhall",
  "crossroads", "millbrook", "ward", "highpass", "saltcove", "ruins",
];
/** Walls and buildings stand this many blocks high. */
export const WALL_BLOCKS = 3;
/** Furniture indoors stands this high. */
export const FURNITURE_HEIGHT = 0.6;

/** The two Kenney sheets, as the Tiled maps number them. */
export const SHEET_LAYOUT = [
  { firstGid: 1, cols: 57, url: "art/kenney-roguelike-rpg/roguelikeSheet_transparent.png" },
  { firstGid: 1768, cols: 27, url: "art/kenney-roguelike-indoors/roguelikeIndoor_transparent.png" },
] as const;
const STRIDE = 17; // 16 px tiles, 1 px gap

/** Tiles that give light (gids): radius in pixels, strength, flicker. Shared with the 2D lighting. */
export const LIGHT_TILES: Record<number, { radius: number; strength: number; flicker: number }> = {
  417: { radius: 56, strength: 1, flicker: 0.07 }, // wall torch
  419: { radius: 26, strength: 0.85, flicker: 0.12 }, // candle
  14: { radius: 78, strength: 1, flicker: 0.09 }, // hearth fire
  476: { radius: 44, strength: 0.9, flicker: 0.05 }, // candelabra
};

/** Where a tile sits in the atlas (both sheets stacked, rpg on top): its top-left pixel. */
export function tileRect(gid: number, rpgHeight: number): { x: number; y: number } | null {
  if (!gid) return null;
  const [rpg, indoor] = SHEET_LAYOUT;
  const isIndoor = gid >= indoor.firstGid;
  const local = gid - (isIndoor ? indoor.firstGid : rpg.firstGid);
  const cols = isIndoor ? indoor.cols : rpg.cols;
  return { x: (local % cols) * STRIDE, y: Math.floor(local / cols) * STRIDE + (isIndoor ? rpgHeight : 0) };
}

/** [u0, v0, u1, v1] for a gid, or null if there's no tile. */
export type UvOf = (gid: number) => readonly [number, number, number, number] | null;

export interface ChunkData {
  x: number;
  y: number;
  w: number;
  h: number;
  layers: Partial<Record<string, number[][]>>;
}

/** Plain arrays for one mesh: positions (xyz), uvs, vertex colours (rgb), triangle indices. */
export interface MeshArrays {
  pos: number[];
  uv: number[];
  col: number[];
  idx: number[];
}
export interface ChunkMesh {
  /** Floors, walls: drawn solid (walls in front of you cut away). */
  solid: MeshArrays;
  /** Upright cut-outs (trees, fences), furniture, and flat overlays (rugs, flowers). */
  cutout: MeshArrays;
  /** Things overhead (arches, awnings, stray tree tops): fade near you. */
  overhead: MeshArrays;
  water: MeshArrays;
  lava: MeshArrays;
  /** Light sources in this chunk (tile coordinates of their centre; radius in tiles). */
  lights: { x: number; z: number; radius: number; strength: number; flicker: number }[];
}

const empty = (): MeshArrays => ({ pos: [], uv: [], col: [], idx: [] });
type V3 = [number, number, number];

/** One textured quad: corners bottom-left, bottom-right, top-right, top-left (of the picture). */
function quad(m: MeshArrays, c: [V3, V3, V3, V3], uv: readonly [number, number, number, number], shade: number) {
  const base = m.pos.length / 3;
  for (const p of c) m.pos.push(p[0], p[1], p[2]);
  const [u0, v0, u1, v1] = uv;
  // The atlas is not flipped: v grows downwards like the picture, so a tile's top edge is v0.
  m.uv.push(u0, v1, u1, v1, u1, v0, u0, v0);
  for (let i = 0; i < 4; i++) m.col.push(shade, shade, shade);
  m.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

/** Number of quads in a mesh (for tests and stats). */
export const quads = (m: MeshArrays) => m.idx.length / 6;

/**
 * Build one chunk's voxels. `terrain` is the whole map's (so walls know their neighbours across
 * chunk edges); `chunk` holds this chunk's tiles (the same files the 2D view streams).
 */
export function buildChunk(chunk: ChunkData, terrain: Terrain, uvOf: UvOf, mapName: string): ChunkMesh {
  const out: ChunkMesh = { solid: empty(), cutout: empty(), overhead: empty(), water: empty(), lava: empty(), lights: [] };
  const indoors = INDOOR_MAPS.includes(mapName);
  const L = (name: string, lx: number, ly: number) => chunk.layers[name]?.[ly]?.[lx] ?? 0;
  const kind = (tx: number, ty: number): TerrainKind => (tx < 0 || ty < 0 || tx >= terrain.w || ty >= terrain.h ? "x" : kindAt(terrain, tx, ty));
  const upright = (k: TerrainKind) => k === "r" || (k === "f" && !indoors);
  for (let ly = 0; ly < chunk.h; ly++)
    for (let lx = 0; lx < chunk.w; lx++) {
      const tx = chunk.x + lx;
      const ty = chunk.y + ly;
      if (tx >= terrain.w || ty >= terrain.h) continue;
      const k = kind(tx, ty);
      const ground = L("Ground", lx, ly);
      const wall = L("Walls", lx, ly);
      const decor = L("Decor", lx, ly);
      const furn = L("Furniture", lx, ly);
      const above = L("Above", lx, ly);
      const x0 = tx;
      const x1 = tx + 1;
      const z0 = ty;
      const z1 = ty + 1;
      for (const g of [wall, decor, furn]) {
        const l = LIGHT_TILES[g];
        if (l) out.lights.push({ x: tx + 0.5, z: ty + 0.5, radius: l.radius / 16, strength: l.strength, flicker: l.flicker });
      }

      // ---- liquids: sunk a little, with banks down to them
      if (k === "w" || k === "l") {
        const level = KIND_HEIGHT[k];
        const uv = uvOf(ground);
        if (uv) {
          quad(k === "w" ? out.water : out.lava, [[x0, level, z1], [x1, level, z1], [x1, level, z0], [x0, level, z0]], uv, 1);
          const dry = (dx: number, dy: number) => {
            const n = kind(tx + dx, ty + dy);
            return n !== "w" && n !== "l";
          };
          if (dry(0, -1)) quad(out.solid, [[x0, level, z0], [x1, level, z0], [x1, 0, z0], [x0, 0, z0]], uv, 0.5);
          if (dry(-1, 0)) quad(out.solid, [[x0, level, z1], [x0, level, z0], [x0, 0, z0], [x0, 0, z1]], uv, 0.45);
          if (dry(1, 0)) quad(out.solid, [[x1, level, z0], [x1, level, z1], [x1, 0, z1], [x1, 0, z0]], uv, 0.45);
        }
        continue;
      }

      // ---- the floor
      const floorUv = uvOf(ground) ?? (k === "W" ? uvOf(wall) : null);
      if (floorUv) quad(out.solid, [[x0, 0, z1], [x1, 0, z1], [x1, 0, z0], [x0, 0, z0]], floorUv, 1);

      // ---- walls and buildings: a block, its front showing the 2D tiles stood up
      if (k === "W") {
        const h = WALL_BLOCKS;
        const own = uvOf(wall) ?? floorUv;
        const topUv = uvOf(above) ?? own;
        if (topUv) quad(out.solid, [[x0, h, z1], [x1, h, z1], [x1, h, z0], [x0, h, z0]], topUv, 1.05);
        if (kind(tx, ty + 1) !== "W") {
          // Front (facing the camera): level n from the bottom shows the tile n rows up the same column.
          let last = own;
          for (let n = 0; n < h; n++) {
            const ry = ly - n;
            const up = ry >= 0 && kind(tx, ty - n) === "W" ? uvOf(L("Walls", lx, ry)) : null;
            const uv = up ?? last;
            last = uv;
            if (uv) quad(out.solid, [[x0, n, z1], [x1, n, z1], [x1, n + 1, z1], [x0, n + 1, z1]], uv, 1);
          }
        }
        if (own) {
          const open = (dx: number, dy: number) => kind(tx + dx, ty + dy) !== "W";
          for (let n = 0; n < h; n++) {
            if (open(0, -1)) quad(out.solid, [[x1, n, z0], [x0, n, z0], [x0, n + 1, z0], [x1, n + 1, z0]], own, 0.7);
            if (open(-1, 0)) quad(out.solid, [[x0, n, z0], [x0, n, z1], [x0, n + 1, z1], [x0, n + 1, z0]], own, 0.78);
            if (open(1, 0)) quad(out.solid, [[x1, n, z1], [x1, n, z0], [x1, n + 1, z0], [x1, n + 1, z1]], own, 0.78);
          }
        }
        continue;
      }

      // ---- furniture indoors: a low block, its tile on top and down the front
      if (k === "f" && indoors) {
        const uv = uvOf(furn || decor || wall);
        if (uv) {
          const h = FURNITURE_HEIGHT;
          const i = 0.04;
          quad(out.cutout, [[x0 + i, h, z1 - i], [x1 - i, h, z1 - i], [x1 - i, h, z0 + i], [x0 + i, h, z0 + i]], uv, 1);
          quad(out.cutout, [[x0 + i, 0, z1 - i], [x1 - i, 0, z1 - i], [x1 - i, h, z1 - i], [x0 + i, h, z1 - i]], uv, 0.7);
        }
        continue;
      }

      // ---- trees, fences, rocks, bushes: upright cut-outs
      if (upright(k)) {
        const uv = uvOf(furn || decor || wall);
        const zc = ty + 0.5;
        if (uv) quad(out.cutout, [[x0, 0, zc], [x1, 0, zc], [x1, 1, zc], [x0, 1, zc]], uv, 1);
      }

      // ---- flat things on walkable ground (rugs, flowers, paths)
      if (k === "." || k === "x") {
        let lift = 0.01;
        for (const g of [decor, furn, wall]) {
          const uv = uvOf(g);
          if (!uv) continue;
          quad(out.cutout, [[x0, lift, z1], [x1, lift, z1], [x1, lift, z0], [x0, lift, z0]], uv, 1);
          lift += 0.005;
        }
      }

      // ---- overhead tiles: stacked on an upright thing below them in the same column, else floating
      if (above) {
        const uv = uvOf(above);
        if (!uv) continue;
        let stackOn = -1;
        for (let d = 1; d <= 3; d++) {
          const nk = kind(tx, ty + d);
          if (upright(nk)) {
            stackOn = d;
            break;
          }
          if (nk === "W") break;
        }
        if (stackOn > 0) {
          const zc = ty + stackOn + 0.5;
          quad(out.cutout, [[x0, stackOn, zc], [x1, stackOn, zc], [x1, stackOn + 1, zc], [x0, stackOn + 1, zc]], uv, 0.95);
        } else {
          const y = 2.2;
          quad(out.overhead, [[x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0]], uv, 1);
        }
      }
    }
  return out;
}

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
