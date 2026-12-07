import { INDOOR_MAPS, KIND_HEIGHT, NO_COLOUR, TERRAIN_KINDS, kindAt, type Terrain, type TerrainKind } from "@talesreach/shared";
import { hash3 } from "./voxelKit.js";
import { GROUND_DETAIL, INDOOR_MODELS, PROP_TILES, graveLit, PROP_TOPS, type PlacedProp, type PropKind } from "./props.js";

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
  /** Trees, rocks, bushes… standing here, built as 3D models (props.ts) instead of flat pictures. */
  props: PlacedProp[];
  /** Light sources in this chunk (tile coordinates of their centre; radius in tiles). */
  lights: { x: number; z: number; radius: number; strength: number; flicker: number }[];
}

const empty = (): MeshArrays => ({ pos: [], uv: [], col: [], idx: [] });
type V3 = [number, number, number];

/** One textured quad: corners bottom-left, bottom-right, top-right, top-left (of the picture). */
function quad(m: MeshArrays, c: [V3, V3, V3, V3], uv: readonly [number, number, number, number], shade: number, tint?: (p: V3) => V3) {
  const base = m.pos.length / 3;
  for (const p of c) m.pos.push(p[0], p[1], p[2]);
  const [u0, v0, u1, v1] = uv;
  // The atlas is not flipped: v grows downwards like the picture, so a tile's top edge is v0.
  m.uv.push(u0, v1, u1, v1, u1, v0, u0, v0);
  for (let i = 0; i < 4; i++) {
    if (tint) {
      const [r, g, b] = tint(c[i]!);
      m.col.push(shade * r, shade * g, shade * b);
    } else m.col.push(shade, shade, shade);
  }
  m.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

/** Height of the water sheet: just below the ground, so the shore cut shows no tall drop. */
export const WATER_Y = -0.14;

/** Smooth value noise from whole-tile corners (shared by neighbouring tiles, so no seams). */
function vnoise(x: number, z: number, scale: number, seed: number): number {
  const fx = x / scale;
  const fz = z / scale;
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const tx = fx - ix;
  const tz = fz - iz;
  const h = (a: number, b: number) => {
    let n = (a * 374761393 + b * 668265263 + seed * 982451653) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  };
  const sx = tx * tx * (3 - 2 * tx);
  const sz = tz * tz * (3 - 2 * tz);
  const a = h(ix, iz) + (h(ix + 1, iz) - h(ix, iz)) * sx;
  const b = h(ix, iz + 1) + (h(ix + 1, iz + 1) - h(ix, iz + 1)) * sx;
  return a + (b - a) * sz;
}

/** Ground colour variation: big soft patches plus small ones; snow is pushed to white. */
function mottle(x: number, z: number, snow: boolean, grass = false): V3 {
  const k = 0.86 + vnoise(x, z, 6, 1) * 0.16 + vnoise(x, z, 1, 2) * 0.08;
  // Snow: the shader turns the tile's grey snow pixels into clean white (no tile grid) and keeps
  // paths and earth as they are. Blue above 3 is the flag it looks for (see SNOW_FLAG in view3d).
  if (snow) return [k, k, k + 4];
  // Grass: from the tile's neon lime to a warm meadow green, sunnier in the light patches.
  // (Linear-light factors: about ×0.8 red, ×0.88 green, ×1.2 blue as you'd see them.)
  if (grass) return [k * (0.96 + (k - 0.9) * 0.5), k * 0.97, k * 0.94];
  // A touch warmer in the light patches, cooler in the dark ones.
  return [k * (0.74 + (k - 0.9) * 0.4), k * 0.9, k * (0.8 - (k - 0.9) * 0.3)];
}

/** Number of quads in a mesh (for tests and stats). */
export const quads = (m: MeshArrays) => m.idx.length / 6;

/**
 * Build one chunk's voxels. `terrain` is the whole map's (so walls know their neighbours across
 * chunk edges); `chunk` holds this chunk's tiles (the same files the 2D view streams).
 */
export function buildChunk(chunk: ChunkData, terrain: Terrain, uvOf: UvOf, mapName: string, covered?: Uint8Array): ChunkMesh {
  const out: ChunkMesh = { solid: empty(), cutout: empty(), overhead: empty(), water: empty(), lava: empty(), props: [], lights: [] };
  const indoors = INDOOR_MAPS.includes(mapName);
  const snowMap = mapName === "highpass";
  const L = (name: string, lx: number, ly: number) => chunk.layers[name]?.[ly]?.[lx] ?? 0;
  const kind = (tx: number, ty: number): TerrainKind => (tx < 0 || ty < 0 || tx >= terrain.w || ty >= terrain.h ? "x" : kindAt(terrain, tx, ty));
  const upright = (k: TerrainKind) => k === "r" || (k === "f" && !indoors);
  const isW = (x: number, y: number) => kind(x, y) === "w";
  // Market squares: stalls in this chunk (clutter gathers round the edges of their square).
  const stalls: [number, number][] = [];
  for (let y = 0; y < chunk.h; y++)
    for (let x = 0; x < chunk.w; x++) {
      const g = L("Furniture", x, y) || L("Decor", x, y) || L("Walls", x, y);
      if (PROP_TILES[g] === "stall") stalls.push([chunk.x + x, chunk.y + y]);
    }
  const grassAt = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= terrain.w || y >= terrain.h) return false;
    const gc = terrain.ground[y * terrain.w + x] ?? NO_COLOUR;
    return gc !== NO_COLOUR && ((gc >> 4) & 15) > ((gc >> 8) & 15) + 1 && ((gc >> 4) & 15) > (gc & 15) + 1;
  };
  /** Ground picture of the tile at (lx+dx, ly+dy) if it's in this chunk and is land / water. */
  const groundUv = (lx: number, ly: number, dx: number, dy: number, wantWater: boolean) => {
    const nx = lx + dx;
    const ny = ly + dy;
    if (nx < 0 || ny < 0 || nx >= chunk.w || ny >= chunk.h) return null;
    if (isW(chunk.x + nx, chunk.y + ny) !== wantWater) return null;
    const g = L("Ground", nx, ny);
    return g ? uvOf(g) : null;
  };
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
      const waterUv = (dx: number, dy: number) => groundUv(lx, ly, dx, dy, true);
      const x0 = tx;
      const x1 = tx + 1;
      const z0 = ty;
      const z1 = ty + 1;
      for (const g of [wall, decor, furn]) {
        const l = LIGHT_TILES[g];
        if (l) out.lights.push({ x: tx + 0.5, z: ty + 0.5, radius: l.radius / 16, strength: l.strength, flicker: l.flicker });
      }

      // ---- liquids. Lava: sunk a little, with banks down to it. Water: a sheet just below the
      // ground that also runs under the shore; the shader cuts the land away along a smooth curve
      // traced from the map (see shore in view3d.ts), so coasts and ponds have no stair-steps.
      if (k === "l") {
        const level = KIND_HEIGHT.l;
        const uv = uvOf(ground);
        if (uv) {
          const dry = (dx: number, dy: number) => {
            const n = kind(tx + dx, ty + dy);
            return n !== "w" && n !== "l";
          };
          quad(out.lava, [[x0, level, z1], [x1, level, z1], [x1, level, z0], [x0, level, z0]], uv, 1);
          if (dry(0, -1)) quad(out.solid, [[x0, level, z0], [x1, level, z0], [x1, 0, z0], [x0, 0, z0]], uv, 0.5);
          if (dry(-1, 0)) quad(out.solid, [[x0, level, z1], [x0, level, z0], [x0, 0, z0], [x0, 0, z1]], uv, 0.45);
          if (dry(1, 0)) quad(out.solid, [[x1, level, z0], [x1, level, z1], [x1, 0, z1], [x1, 0, z0]], uv, 0.45);
        }
        continue;
      }
      if (k === "w") {
        const uv = uvOf(ground);
        if (uv) quad(out.water, [[x0, WATER_Y, z1], [x1, WATER_Y, z1], [x1, WATER_Y, z0], [x0, WATER_Y, z0]], uv, 1);
        // Water beside land: land runs on over it too, so the smooth shore curve can round off
        // the water's square corners (the shader keeps only the land outside the curve).
        // Only at corners (land on 4+ of the 8 sides): along a straight coast the water's own edge is right.
        let landAround = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && !isW(tx + dx, ty + dy)) landAround++;
        // ...and only by grass (ponds): on a sandy coast the drawn sand edges made square patches.
        const grassNear = [[0, -1], [-1, 0], [1, 0], [0, 1]].some(([dx, dy]) => !isW(tx + dx!, ty + dy!) && grassAt(tx + dx!, ty + dy!));
        if (!indoors && landAround >= 4 && grassNear) {
          let luv: ReturnType<UvOf> | null = null;
          // Prefer land two tiles away (clean ground, not a tile with a drawn water edge).
          const dirs = [[0, -1], [-1, 0], [1, 0], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]] as const;
          for (const [dx, dy] of dirs) {
            luv = groundUv(lx, ly, dx, dy, false) ? groundUv(lx, ly, dx * 2, dy * 2, false) : null;
            if (luv) break;
          }
          if (!luv)
            for (const [dx, dy] of dirs) {
              luv = groundUv(lx, ly, dx, dy, false);
              if (luv) break;
            }
          if (luv) quad(out.solid, [[x0, 0, z1], [x1, 0, z1], [x1, 0, z0], [x0, 0, z0]], luv, 1);
        }
        continue;
      }
      // Land beside water: the water sheet runs on underneath it.
      if (!indoors && k !== "W") {
        let wuv: ReturnType<UvOf> | null = null;
        for (let dy = -1; dy <= 1 && !wuv; dy++) for (let dx = -1; dx <= 1 && !wuv; dx++) if (dx || dy) wuv = waterUv(dx, dy);
        if (wuv) quad(out.water, [[x0, WATER_Y, z1], [x1, WATER_Y, z1], [x1, WATER_Y, z0], [x0, WATER_Y, z0]], wuv, 1);
      }

      // ---- the floor: outdoors gently mottled (soft patches, no tile grid), snow made white
      const floorUv = uvOf(ground) ?? (k === "W" ? uvOf(wall) : null);
      if (floorUv) {
        const gc = terrain.ground[ty * terrain.w + tx] ?? NO_COLOUR;
        const grassy = gc !== NO_COLOUR && ((gc >> 4) & 15) > ((gc >> 8) & 15) + 1 && ((gc >> 4) & 15) > (gc & 15) + 1;
        // Snow country: path-edge pictures are drawn over grass, which showed as dark wedges beside
        // the path. A tile touching snow counts as snow (its green pixels whiten, its earth stays).
        const isGrassAt = (x: number, y: number) => {
          const c = x < 0 || y < 0 || x >= terrain.w || y >= terrain.h ? NO_COLOUR : (terrain.ground[y * terrain.w + x] ?? NO_COLOUR);
          return c === NO_COLOUR || (((c >> 4) & 15) > ((c >> 8) & 15) + 1 && ((c >> 4) & 15) > (c & 15) + 1);
        };
        const touchesSnow = !isGrassAt(tx - 1, ty) || !isGrassAt(tx + 1, ty) || !isGrassAt(tx, ty - 1) || !isGrassAt(tx, ty + 1);
        const snowy = snowMap && (!grassy || touchesSnow);
        quad(out.solid, [[x0, 0, z1], [x1, 0, z1], [x1, 0, z0], [x0, 0, z0]], floorUv, 1, indoors ? undefined : (p) => mottle(p[0], p[2], snowy, grassy));
      }

      // Drawn as a real 3D model instead (buildings, ruined walls: see buildings.ts).
      if (covered?.[ty * terrain.w + tx]) continue;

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
        const model = INDOOR_MODELS[furn || decor || wall];
        if (model) {
          out.props.push({ kind: model, x: tx, z: ty });
          continue;
        }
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
        const gid = furn || decor || wall;
        const model = PROP_TILES[gid];
        if (model) {
          out.props.push({ kind: model, x: tx, z: ty });
          // Mourners' candles burn on the tombs: a warm light among the cold ruins.
          if (model === "tomb") out.lights.push({ x: tx + 0.5, z: ty + 0.5, radius: 40 / 16, strength: 0.9, flicker: 0.12 });
          if (model === "grave" && graveLit(tx, ty)) out.lights.push({ x: tx + 0.7, z: ty + 0.86, radius: 34 / 16, strength: 0.8, flicker: 0.14 });
          continue;
        }
        const uv = uvOf(gid);
        const zc = ty + 0.5;
        if (uv) quad(out.cutout, [[x0, 0, zc], [x1, 0, zc], [x1, 1, zc], [x0, 1, zc]], uv, 1);
      }

      // ---- the beach: bare sand near the sea gets washed-up life (looks only; nothing blocks)
      if (k === "." && !indoors && !decor && !furn && !wall) {
        const gc = terrain.ground[ty * terrain.w + tx] ?? NO_COLOUR;
        const [cr, cg, cb] = [(gc >> 8) & 15, (gc >> 4) & 15, gc & 15];
        if (gc !== NO_COLOUR && cr >= 11 && cr >= cg && cg > cb && cr - cb >= 2) {
          let sea = 9;
          for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) if (kind(tx + dx, ty + dy) === "w") sea = Math.min(sea, Math.max(Math.abs(dx), Math.abs(dy)));
          if (sea <= 3) {
            const h = hash3(tx, ty, 7, 9);
            const beach: PropKind | null =
              sea === 1 && h < 0.2 ? "seaweed" : h < 0.14 ? "shells" : h < 0.2 ? "driftwood" : h < 0.24 ? "sandRock" : sea >= 2 && h > 0.972 ? "rowboat" : null;
            if (beach) out.props.push({ kind: beach, x: tx, z: ty });
          }
        }
      }

      // ---- market clutter on the edge of a square that has stalls
      if (k === "." && !indoors && !decor && !furn && !wall && stalls.length && !grassAt(tx, ty)) {
        let edge = false;
        for (let dy = -2; dy <= 2 && !edge; dy++) for (let dx = -2; dx <= 2 && !edge; dx++) edge = grassAt(tx + dx, ty + dy);
        const near = stalls.some(([sx, sy]) => Math.abs(sx - tx) <= 7 && Math.abs(sy - ty) <= 6);
        const clear = !stalls.some(([sx, sy]) => Math.abs(sx - tx) <= 1 && Math.abs(sy - ty) <= 1);
        if (edge && near && clear) {
          const h = hash3(tx, ty, 3, 17);
          const clutter: PropKind | null = h < 0.08 ? "crate" : h < 0.13 ? "hay" : h < 0.18 ? "sacks" : h < 0.21 ? "barrel" : null;
          if (clutter) out.props.push({ kind: clutter, x: tx, z: ty });
        }
      }

      // ---- flat things on walkable ground (rugs, flowers, paths)
      if (k === "." || k === "x") {
        let lift = 0.01;
        for (const g of [decor, furn, wall]) {
          const detail = GROUND_DETAIL[g] ?? (indoors ? INDOOR_MODELS[g] : undefined);
          if (detail) {
            out.props.push({ kind: detail, x: tx, z: ty });
            continue;
          }
          const uv = uvOf(g);
          if (!uv) continue;
          // On snow, overlays (paths) get the same clean-snow treatment as the ground under them.
          quad(out.cutout, [[x0, lift, z1], [x1, lift, z1], [x1, lift, z0], [x0, lift, z0]], uv, 1, snowMap ? () => [1, 1, 5] : undefined);
          lift += 0.005;
        }
      }

      // ---- overhead tiles: stacked on an upright thing below them in the same column, else floating
      if (above) {
        // The crown of a tree (or top of a pillar, an awning) standing just below: part of its model.
        if (PROP_TOPS.has(above)) {
          const below = ly + 1 < chunk.h ? L("Furniture", lx, ly + 1) || L("Decor", lx, ly + 1) || L("Walls", lx, ly + 1) : 0;
          if (PROP_TILES[below] || (ly + 1 >= chunk.h && upright(kind(tx, ty + 1)))) continue;
        }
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
