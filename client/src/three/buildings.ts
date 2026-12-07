import { INDOOR_MAPS, NO_COLOUR, kindAt, rgb24, type Terrain } from "@talesreach/shared";
import { hash3, mix, tint, type Rgb } from "./voxelKit.js";

/**
 * Real 3D buildings (art direction: "a house reads as a house"). The 2D maps draw every town
 * building the same way — roof rows on top, two rows of front wall at the bottom, a walkable gap
 * for the door — so each one is found from the map's terrain and built as a proper little house:
 * stone footing, plastered timber-framed walls, a framed door, shuttered windows, a pitched tiled
 * roof with overhang, and a chimney. Colours come from the building's own 2D tiles.
 * Nothing here touches the browser (tests check it).
 */

export interface Building {
  /** Footprint in tiles: x0, z0 inclusive, x1, z1 exclusive (the 2D building's whole rectangle). */
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  /** Door tiles on the front (south) wall: tile x of each. */
  doors: number[];
  roof: Rgb;
  wall: Rgb;
  /** Ridge runs along x (true: gables left and right) or z (gable faces the street). */
  ridgeX: boolean;
}

/** Low broken stone walls (the Ashen Ruins): a run of tiles, built as stacked stones. */
export interface RuinWall {
  tiles: [number, number][];
  colour: Rgb;
}

export interface Townscape {
  buildings: Building[];
  ruins: RuinWall[];
  /** 1 where a tile is drawn by a model here (the tile view skips it). */
  covered: Uint8Array;
}

/** Find the buildings and ruined walls on an outdoor map. Indoor maps get none. */
export function findTownscape(t: Terrain, mapName: string): Townscape {
  const out: Townscape = { buildings: [], ruins: [], covered: new Uint8Array(t.w * t.h) };
  if (INDOOR_MAPS.includes(mapName)) return out;
  const seen = new Uint8Array(t.w * t.h);
  const W = (x: number, y: number) => kindAt(t, x, y) === "W";
  const top = (x: number, y: number) => t.top[y * t.w + x] ?? NO_COLOUR;
  for (let y = 0; y < t.h; y++)
    for (let x = 0; x < t.w; x++) {
      if (seen[y * t.w + x] || !W(x, y)) continue;
      const cells: [number, number][] = [];
      const stack: [number, number][] = [[x, y]];
      seen[y * t.w + x] = 1;
      while (stack.length) {
        const [a, b] = stack.pop()!;
        cells.push([a, b]);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const nx = a + dx;
          const ny = b + dy;
          if (nx < 0 || ny < 0 || nx >= t.w || ny >= t.h || seen[ny * t.w + nx] || !W(nx, ny)) continue;
          seen[ny * t.w + nx] = 1;
          stack.push([nx, ny]);
        }
      }
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const [a, b] of cells) {
        x0 = Math.min(x0, a);
        x1 = Math.max(x1, a);
        y0 = Math.min(y0, b);
        y1 = Math.max(y1, b);
      }
      const w = x1 - x0 + 1;
      const h = y1 - y0 + 1;
      // Door gaps: walkable tiles inside the bottom row that still carry the wall's colour.
      const doors: number[] = [];
      for (let a = x0; a <= x1; a++) if (!W(a, y1) && top(a, y1) !== NO_COLOUR) doors.push(a);
      const fill = (cells.length + doors.length) / (w * h);
      if (w >= 3 && h >= 4 && fill >= 0.9) {
        const roof = rgb24(top(x0 + Math.floor(w / 2), y0));
        const wall = rgb24(top(x0 + Math.floor(w / 2), y1 - 1));
        out.buildings.push({ x0, z0: y0, x1: x1 + 1, z1: y1 + 1, doors, roof, wall, ridgeX: w > 3 });
        for (let b = y0; b <= y1; b++) for (let a = x0; a <= x1; a++) if (W(a, b)) out.covered[b * t.w + a] = 1;
      } else if (h <= 2 && w >= 2) {
        out.ruins.push({ tiles: cells, colour: rgb24(top(x0, y0)) });
        for (const [a, b] of cells) out.covered[b * t.w + a] = 1;
      }
    }
  return out;
}

// ------------------------------------------------------------------ low-poly mesh building

export interface PolyMesh {
  pos: number[];
  col: number[];
  nrm: number[];
  idx: number[];
}
type V3 = [number, number, number];

/** sRGB 0xRRGGBB → linear 0..1 (what the GPU expects for vertex colours). */
export function linear(c: Rgb): V3 {
  const f = (v: number) => Math.pow(v / 255, 2.2);
  return [f((c >> 16) & 255), f((c >> 8) & 255), f(c & 255)];
}

export class Poly {
  readonly m: PolyMesh = { pos: [], col: [], nrm: [], idx: [] };

  /** A flat quad, corners counter-clockwise seen from the front. `shade` darkens corners 0,1 (the bottom). */
  quad(a: V3, b: V3, c: V3, d: V3, colour: Rgb, bottomShade = 1) {
    const u: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v: V3 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const n: V3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(...n) || 1;
    const base = this.m.pos.length / 3;
    const [r, g, bl] = linear(colour);
    [a, b, c, d].forEach((p, i) => {
      const k = i < 2 ? bottomShade : 1;
      this.m.pos.push(...p);
      this.m.col.push(r * k, g * k, bl * k);
      this.m.nrm.push(n[0] / l, n[1] / l, n[2] / l);
    });
    this.m.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  tri(a: V3, b: V3, c: V3, colour: Rgb) {
    const u: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v: V3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n: V3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(...n) || 1;
    const base = this.m.pos.length / 3;
    const [r, g, bl] = linear(colour);
    for (const p of [a, b, c]) {
      this.m.pos.push(...p);
      this.m.col.push(r, g, bl);
      this.m.nrm.push(n[0] / l, n[1] / l, n[2] / l);
    }
    this.m.idx.push(base, base + 1, base + 2);
  }

  /** A quad turned to face `out` (whatever order its corners come in). */
  quadOut(a: V3, b: V3, c: V3, d: V3, colour: Rgb, out: V3, bottomShade = 1) {
    const u: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v: V3 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const n: V3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    if (n[0] * out[0] + n[1] * out[1] + n[2] * out[2] >= 0) this.quad(a, b, c, d, colour, bottomShade);
    else this.quad(b, a, d, c, colour, bottomShade);
  }

  /** A triangle turned to face `out`. */
  triOut(a: V3, b: V3, c: V3, colour: Rgb, out: V3) {
    const u: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v: V3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n: V3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    if (n[0] * out[0] + n[1] * out[1] + n[2] * out[2] >= 0) this.tri(a, b, c, colour);
    else this.tri(b, a, c, colour);
  }

  /** An axis-aligned box. Faces listed in `skip` ("b" bottom, "t" top, "n" north/-z…) are left out. */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, colour: Rgb, skip = "b", groundShade = 0.82) {
    const s = (f: string) => skip.includes(f);
    if (!s("t")) this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], colour);
    if (!s("b")) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], tint(colour, 0.6));
    if (!s("s")) this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], colour, groundShade);
    if (!s("n")) this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], colour, groundShade);
    if (!s("e")) this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], colour, groundShade);
    if (!s("w")) this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], colour, groundShade);
  }
}

const STONE = 0x8d8a84;
const STONE_DARK = 0x6a6660;
const TIMBER = 0x5a3c26;
/** Window glass and lantern panes are drawn in the glow layer: dark glass by day, warm light by night. */
const GLASS = 0xffcf80;
const DOOR = 0x6e4426;
const SHUTTERS = [0x3f6e5a, 0x4a5f8a, 0x8a3e34, 0x6a7a3a, 0x2f5f78];
const FLOWERS = [0xd8483a, 0xe8c040, 0xd070b0, 0xf0f0f0];

/** Wall height (tiles) of a building: the 2D front shows two rows of wall. */
export const WALL_TOP = 1.9;

/** Build all of a map's buildings and ruined walls into one mesh. */
export interface TownMesh {
  solid: PolyMesh;
  /** Window glass and lantern panes (lit at night). */
  glow: PolyMesh;
  /** Door lanterns, for real lamp light at night (tile coordinates). */
  lamps: { x: number; z: number }[];
}

export function buildTownscape(ts: Townscape): TownMesh {
  const p = new Poly();
  const g = new Poly();
  const lamps: { x: number; z: number }[] = [];
  for (const b of ts.buildings) house(p, b, g, lamps);
  for (const r of ts.ruins) ruin(p, r);
  return { solid: p.m, glow: g.m, lamps };
}

function house(p: Poly, b: Building, g: Poly, lamps: { x: number; z: number }[]) {
  const seed = b.x0 * 31 + b.z0 * 17;
  const rnd = (i: number) => hash3(b.x0, b.z0, i, 7);
  const { x0, z0, x1, z1 } = b;
  const w = x1 - x0;
  const d = z1 - z0;
  // Plaster from the 2D wall colour, warmed; roofs mostly the 2D terracotta, with some variety
  // (deep red tiles, slate, golden thatch) so a street doesn't look copy-pasted.
  const PLASTERS = [0xfff2d6, 0xfaf6ee, 0xf0d8a8, 0xf2d6c8];
  const plaster = mix(b.wall, PLASTERS[Math.floor(rnd(20) * PLASTERS.length)]!, 0.6);
  const style = rnd(21);
  const roofBase = mix(b.roof, 0xb0502a, 0.3);
  const roof = style < 0.45 ? roofBase : style < 0.65 ? 0x8e3a26 : style < 0.82 ? 0x5e6878 : 0xc49a48;
  const thatch = style >= 0.82;
  const big = w * d >= 60;
  const inset = 0.06;
  const wx0 = x0 + inset, wx1 = x1 - inset, wz0 = z0 + inset, wz1 = z1 - inset;
  const plinth = 0.28;
  const top = big ? 2.75 : WALL_TOP;

  // Stone footing, a little proud of the wall, with a darker course on top.
  p.box(wx0 - 0.06, 0, wz0 - 0.06, wx1 + 0.06, plinth, wz1 + 0.06, STONE, "b", 0.7);
  p.box(wx0 - 0.07, plinth - 0.06, wz0 - 0.07, wx1 + 0.07, plinth, wz1 + 0.07, STONE_DARK, "b", 1);
  // Plastered walls.
  p.box(wx0, plinth, wz0, wx1, top, wz1, plaster, "bt", 0.9);

  // Timber frame: corner posts, a sill beam and a top beam all round, posts between windows.
  const T = 0.09;
  const beam = (y: number) => {
    p.box(wx0 - 0.03, y, wz1 - 0.01, wx1 + 0.03, y + T, wz1 + 0.04, TIMBER, "b", 1);
    p.box(wx0 - 0.03, y, wz0 - 0.04, wx1 + 0.03, y + T, wz0 + 0.01, TIMBER, "b", 1);
    p.box(wx0 - 0.04, y, wz0, wx0 + 0.01, y + T, wz1, TIMBER, "b", 1);
    p.box(wx1 - 0.01, y, wz0, wx1 + 0.04, y + T, wz1, TIMBER, "b", 1);
  };
  beam(plinth);
  beam(top - T);
  beam(big ? 1.45 : 1.08);
  for (const [cx, cz] of [[wx0, wz0], [wx1, wz0], [wx0, wz1], [wx1, wz1]] as const)
    p.box(cx - 0.06, plinth, cz - 0.06, cx + 0.06, top, cz + 0.06, TIMBER, "b", 1);

  // Door(s): a framed plank door in the gap, a stone step in front.
  const doorSet = new Set(b.doors);
  const doorRuns: [number, number][] = [];
  for (const dx of [...doorSet].sort((a, c) => a - c)) {
    const last = doorRuns[doorRuns.length - 1];
    if (last && last[1] === dx) last[1] = dx + 1;
    else doorRuns.push([dx, dx + 1]);
  }
  if (!doorRuns.length) doorRuns.push([x0 + Math.floor(w / 2), x0 + Math.floor(w / 2) + 1]);
  for (const [a, c] of doorRuns) {
    const dx0 = a + 0.14, dx1 = c - 0.14, dh = 1.32;
    p.box(dx0 - 0.08, plinth - 0.02, wz1, dx1 + 0.08, dh + 0.1, wz1 + 0.05, TIMBER, "b", 1); // frame
    const planks = Math.max(3, Math.round((dx1 - dx0) / 0.14));
    for (let i = 0; i < planks; i++) {
      const px0 = dx0 + ((dx1 - dx0) * i) / planks;
      const px1 = dx0 + ((dx1 - dx0) * (i + 1)) / planks;
      p.box(px0, plinth - 0.02, wz1 + 0.05, px1, dh, wz1 + 0.07, tint(DOOR, 0.9 + hash3(i, a, 3) * 0.2), "b", 0.8);
    }
    p.box(dx0, 0.62, wz1 + 0.07, dx1, 0.68, wz1 + 0.09, 0x3a2a1a, "b", 1); // iron band
    p.box(dx0, 1.02, wz1 + 0.07, dx1, 1.08, wz1 + 0.09, 0x3a2a1a, "b", 1);
    p.box(dx1 - 0.14, 0.72, wz1 + 0.09, dx1 - 0.08, 0.8, wz1 + 0.12, 0xd0a040, "b", 1); // handle
    p.box(dx0 - 0.1, 0, wz1, dx1 + 0.1, 0.14, wz1 + 0.32, STONE, "b", 0.8); // step
    // A lantern beside the door.
    const lx = dx1 + 0.22;
    if (lx < wx1 - 0.2) {
      p.box(lx - 0.02, 1.2, wz1, lx + 0.02, 1.24, wz1 + 0.16, 0x2a2a2a, "b", 1);
      g.box(lx - 0.07, 1.0, wz1 + 0.1, lx + 0.07, 1.2, wz1 + 0.24, 0xffe0a0, "b", 1);
      lamps.push({ x: lx, z: wz1 + 0.3 });
      p.box(lx - 0.09, 1.2, wz1 + 0.08, lx + 0.09, 1.25, wz1 + 0.26, 0x2a2a2a, "b", 1);
    }
  }

  // Windows on every wall, away from doors and corners.
  const shutter = SHUTTERS[Math.floor(rnd(1) * SHUTTERS.length)]!;
  const flowers = rnd(2) < 0.6;
  const windowAt = (cx: number, cz: number, face: "s" | "n" | "e" | "w", y0w: number) => {
    const hw = 0.22, hh = 0.25;
    const o = face === "s" ? 1 : face === "n" ? -1 : 0;
    const q = face === "e" ? 1 : face === "w" ? -1 : 0;
    // Along-wall axis: x for s/n faces, z for e/w faces.
    const box = (a0: number, a1: number, yb: number, yt: number, out0: number, out1: number, c: Rgb, t: Poly = p) => {
      if (o) t.box(cx + a0, yb, o > 0 ? cz + out0 : cz - out1, cx + a1, yt, o > 0 ? cz + out1 : cz - out0, c, "b", 1);
      else t.box(q > 0 ? cx + out0 : cx - out1, yb, cz + a0, q > 0 ? cx + out1 : cx - out0, yt, cz + a1, c, "b", 1);
    };
    box(-hw - 0.05, hw + 0.05, y0w - 0.05, y0w + 2 * hh + 0.05, 0, 0.03, 0xe8dcc0); // frame
    box(-hw, hw, y0w, y0w + 2 * hh, 0.02, 0.035, GLASS, g); // glass
    box(-0.02, 0.02, y0w, y0w + 2 * hh, 0.03, 0.05, 0xe8dcc0); // mullion
    box(-hw, hw, y0w + hh - 0.02, y0w + hh + 0.02, 0.03, 0.05, 0xe8dcc0);
    box(-hw - 0.2, -hw - 0.05, y0w, y0w + 2 * hh, 0.0, 0.05, shutter); // shutters
    box(hw + 0.05, hw + 0.2, y0w, y0w + 2 * hh, 0.0, 0.05, shutter);
    box(-hw - 0.06, hw + 0.06, y0w - 0.1, y0w - 0.04, 0, 0.1, TIMBER); // sill
    if (flowers && face === "s") {
      box(-hw, hw, y0w - 0.2, y0w - 0.1, 0.02, 0.16, 0x7a5030);
      for (let i = 0; i < 4; i++) {
        const fx = -hw + 0.06 + i * ((2 * hw - 0.12) / 3);
        box(fx - 0.04, fx + 0.04, y0w - 0.1, y0w - 0.02, 0.05, 0.14, i % 2 ? 0x4a8a3a : FLOWERS[Math.floor(rnd(10 + i) * FLOWERS.length)]!);
      }
    }
  };
  const spots = (a0: number, a1: number, avoid: [number, number][]) => {
    const out: number[] = [];
    const len = a1 - a0;
    const n = Math.max(0, Math.floor((len - 0.4) / (big ? 2.1 : 1.5)));
    for (let i = 0; i < n; i++) {
      const c = a0 + (len * (i + 0.5)) / n;
      if (avoid.some(([s, e]) => c > s - 0.55 && c < e + 0.55)) continue;
      out.push(c);
    }
    return out;
  };
  const lowY = plinth + 0.3;
  const highY = big ? 1.85 : 1.22;
  for (const cx of spots(wx0, wx1, doorRuns)) windowAt(cx, wz1, "s", w <= 3 ? highY : lowY);
  if (big) for (const cx of spots(wx0, wx1, [])) windowAt(cx, wz1, "s", highY);
  for (const cx of spots(wx0, wx1, [])) windowAt(cx, wz0, "n", lowY);
  for (const cz of spots(wz0, wz1, [])) {
    windowAt(wx1, cz, "e", lowY);
    windowAt(wx0, cz, "w", lowY);
  }

  // ---- the roof: two tiled slopes with overhang, gable ends, ridge cap, chimney
  const over = 0.28;
  const span = b.ridgeX ? d : w;
  const rise = Math.min(2.2, span * 0.42 + 0.3);
  const rows = Math.max(4, Math.round(span * (thatch ? 1.15 : 1.6)));
  // Coordinates along the ridge (a) and across it (c, 0 at the eaves of one side).
  const A0 = (b.ridgeX ? wx0 : wz0) - over;
  const A1 = (b.ridgeX ? wx1 : wz1) + over;
  const C0 = (b.ridgeX ? wz0 : wx0) - over;
  const C1 = (b.ridgeX ? wz1 : wx1) + over;
  const mid = (C0 + C1) / 2;
  const slope = rise / (mid - (C0 + over));
  const P = (a: number, c: number, y: number): V3 => (b.ridgeX ? [a, y, c] : [c, y, a]);
  /** Roof height above a line across the ridge: the wall top at the wall, the ridge in the middle. */
  const yAt = (c: number) => top + rise - slope * Math.abs(c - mid);
  /** A direction in (along-ridge, across-ridge) terms, as a world vector. */
  const D = (da: number, dc: number, dy = 0): V3 => (b.ridgeX ? [da, dy, dc] : [dc, dy, da]);
  const UP: V3 = [0, 1, 0];
  // Each slope is rows of overlapping tile courses, alternating shade, each lifted a little at its lower edge.
  for (const side of [0, 1] as const) {
    for (let i = 0; i < rows; i++) {
      const t0 = i / rows;
      const t1 = (i + 1) / rows;
      const c0 = side === 0 ? C0 + (mid - C0) * t0 : C1 - (C1 - mid) * t0;
      const c1 = side === 0 ? C0 + (mid - C0) * t1 : C1 - (C1 - mid) * t1;
      const lip = thatch ? 0.1 : 0.05;
      const shade = tint(roof, (i % 2 ? 0.92 : 1.02) * (0.96 + hash3(seed, i, side) * 0.08));
      const y0r = yAt(c0) + lip;
      const y1r = yAt(c1);
      // Individual tiles along the course, staggered row to row, each its own shade.
      const tileLen = thatch ? 0.09 : 0.34;
      const n = Math.max(1, Math.round((A1 - A0) / tileLen));
      const step = (A1 - A0) / n;
      const off = i % 2 ? step / 2 : 0;
      for (let j = -1; j < n; j++) {
        const a0 = Math.max(A0, A0 + j * step + off);
        const a1 = Math.min(A1, A0 + (j + 1) * step + off);
        if (a1 - a0 < 0.01) continue;
        if (thatch) {
          // Straw: thick bundles with ragged, uneven ends, each straw its own shade of gold and grey.
          const h = hash3(seed + j, i, side, 11);
          const tc = mix(tint(shade, 0.78 + h * 0.4), 0x8a7a5a, hash3(seed + j, i, side, 13) < 0.08 ? 0.35 : 0);
          const hang = hash3(seed + j, i, side, 12) * (i === 0 ? 0.14 : 0.07);
          const cDown = side === 0 ? c0 - hang : c0 + hang;
          const yTop = y0r + hash3(seed + j, i, side, 14) * 0.05;
          const yLow = yAt(c0) - hang * slope - 0.02;
          p.quadOut(P(a1, cDown, yTop), P(a0, cDown, yTop), P(a0, c1, y1r), P(a1, c1, y1r), tc, UP, 0.8);
          p.quadOut(P(a1, cDown, yLow), P(a0, cDown, yLow), P(a0, cDown, yTop), P(a1, cDown, yTop), tint(tc, 0.6), D(0, side === 0 ? -1 : 1));
          continue;
        }
        const tc = tint(shade, 0.9 + hash3(seed + j, i, side, 11) * 0.2);
        p.quadOut(P(a1, c0, y0r), P(a0, c0, y0r), P(a0, c1, y1r), P(a1, c1, y1r), tc, UP, 0.8);
      }
      // The course's lower edge (gives the tiles their stepped look).
      const yb = yAt(c0);
      if (!thatch) p.quadOut(P(A1, c0, yb - 0.02), P(A0, c0, yb - 0.02), P(A0, c0, y0r), P(A1, c0, y0r), tint(roof, 0.62), D(0, side === 0 ? -1 : 1));
    }
    // Underside of the overhang (so it's not see-through from low angles).
    const cE = side === 0 ? C0 : C1;
    const cW = side === 0 ? C0 + over : C1 - over;
    const yE = yAt(cE);
    const yW = yAt(cW);
    p.quadOut(P(A0, cE, yE), P(A1, cE, yE), P(A1, cW, yW), P(A0, cW, yW), tint(roof, 0.45), [0, -1, 0]);
  }
  // Barge boards: dark trim boards along the roof's edges at both gable ends.
  for (const a of [A0, A1])
    for (const side of [0, 1] as const) {
      const cE = side === 0 ? C0 : C1;
      const yE = yAt(cE);
      const yR = yAt(mid);
      p.quadOut(P(a, cE, yE - 0.12), P(a, mid, yR - 0.12), P(a, mid, yR + 0.08), P(a, cE, yE + 0.08), TIMBER, D(a === A0 ? -1 : 1, 0));
    }
  // Ridge cap.
  const ridgeY = yAt(mid);
  if (thatch) {
    // A thick rounded straw ridge roll, tied down with darker hazel bands.
    const roll = (a0: number, a1: number, r0: number, y0: number, y1: number, c: number) =>
      b.ridgeX ? p.box(a0, y0, mid - r0, a1, y1, mid + r0, c, "b", 1) : p.box(mid - r0, y0, a0, mid + r0, y1, a1, c, "b", 1);
    roll(A0 - 0.04, A1 + 0.04, 0.2, ridgeY - 0.04, ridgeY + 0.1, tint(roof, 0.86));
    roll(A0 - 0.04, A1 + 0.04, 0.13, ridgeY + 0.1, ridgeY + 0.17, tint(roof, 0.96));
    for (let a = A0 + 0.3; a < A1 - 0.1; a += 0.55) roll(a, a + 0.06, 0.21, ridgeY - 0.03, ridgeY + 0.18, 0x5a4a30);
  } else if (b.ridgeX) p.box(A0 - 0.02, ridgeY - 0.02, mid - 0.09, A1 + 0.02, ridgeY + 0.1, mid + 0.09, tint(roof, 0.7), "b", 1);
  else p.box(mid - 0.09, ridgeY - 0.02, A0 - 0.02, mid + 0.09, ridgeY + 0.1, A1 + 0.02, tint(roof, 0.7), "b", 1);
  // Gable ends: plaster triangles with timber edging, a little round window on big ones.
  for (const end of [0, 1] as const) {
    const a = end === 0 ? (b.ridgeX ? wx0 : wz0) : b.ridgeX ? wx1 : wz1;
    const cA = b.ridgeX ? wz0 : wx0;
    const cB = b.ridgeX ? wz1 : wx1;
    const yTop = yAt(mid) - 0.02;
    const front = end === 1;
    const l = P(a, front === b.ridgeX ? cA : cB, top);
    const r = P(a, front === b.ridgeX ? cB : cA, top);
    const pk = P(a, mid, yTop);
    p.triOut(l, r, pk, b.ridgeX ? tint(plaster, 0.92) : plaster, D(end === 0 ? -1 : 1, 0));
    const out = end === 1 ? 0.03 : -0.03;
    const at = a + out;
    // A king post up the middle of the gable.
    if (b.ridgeX) p.box(at - 0.03, top, mid - 0.05, at + 0.03, yTop - 0.1, mid + 0.05, TIMBER, "b", 1);
    else p.box(mid - 0.05, top, at - 0.03, mid + 0.05, yTop - 0.1, at + 0.03, TIMBER, "b", 1);
    if (rise > 1.1) {
      const wy = top + (yTop - top) * 0.38;
      if (b.ridgeX) g.box(at - 0.02, wy - 0.16, mid - 0.34, at + 0.02, wy + 0.16, mid - 0.08, GLASS, "b", 1);
      else g.box(mid - 0.34, wy - 0.16, at - 0.02, mid - 0.08, wy + 0.16, at + 0.02, GLASS, "b", 1);
    }
  }
  // Big buildings (inns, halls): a porch roof over the door on posts, and a hanging sign.
  if (big)
    for (const [a, c] of doorRuns) {
      const px0 = a - 0.45, px1 = c + 0.45, out = 1.0, hi = 1.85, lo = 1.55;
      p.quadOut([px0, hi, wz1], [px1, hi, wz1], [px1, lo, wz1 + out], [px0, lo, wz1 + out], tint(roof, 0.95), [0, 1, 0.3], 0.85);
      p.quadOut([px0, lo - 0.08, wz1 + out], [px1, lo - 0.08, wz1 + out], [px1, lo, wz1 + out], [px0, lo, wz1 + out], tint(roof, 0.6), [0, 0, 1]);
      p.quadOut([px0, hi - 0.05, wz1], [px1, hi - 0.05, wz1], [px1, lo - 0.08, wz1 + out], [px0, lo - 0.08, wz1 + out], tint(roof, 0.45), [0, -1, 0]);
      for (const x of [px0 + 0.06, px1 - 0.06]) p.box(x - 0.05, 0, wz1 + out - 0.1, x + 0.05, lo, wz1 + out, TIMBER, "b", 1);
      // The sign: an iron bracket out from the wall, a painted board with a tankard on it.
      const sx = px1 + 0.5;
      p.box(sx - 0.03, 2.25, wz1, sx + 0.03, 2.3, wz1 + 0.75, 0x2a2a2a, "b", 1);
      p.box(sx - 0.03, 1.72, wz1 + 0.2, sx + 0.03, 2.22, wz1 + 0.72, 0x7a4a26, "b", 1);
      p.box(sx - 0.05, 1.85, wz1 + 0.36, sx + 0.05, 2.08, wz1 + 0.56, 0xe0b040, "b", 1);
      p.box(sx - 0.05, 2.02, wz1 + 0.36, sx + 0.05, 2.08, wz1 + 0.56, 0xf8f4e8, "b", 1);
    }
  // Chimney(s): stone, rising past the ridge, with a darker cap (big buildings get one at each end).
  const chimney = (chA: number, chC: number) => {
    const chY0 = yAt(chC) - 0.4;
    const chY1 = ridgeY + 0.55;
    const [cx, cz] = b.ridgeX ? [chA, chC] : [chC, chA];
    p.box(cx - 0.22, chY0, cz - 0.22, cx + 0.22, chY1, cz + 0.22, STONE, "b", 0.85);
    for (let y = chY0 + 0.2; y < chY1 - 0.1; y += 0.22) p.box(cx - 0.23, y, cz - 0.23, cx + 0.23, y + 0.03, cz + 0.23, STONE_DARK, "b", 1);
    p.box(cx - 0.27, chY1, cz - 0.27, cx + 0.27, chY1 + 0.08, cz + 0.27, STONE_DARK, "b", 1);
    p.box(cx - 0.12, chY1 + 0.08, cz - 0.12, cx + 0.12, chY1 + 0.1, cz + 0.12, 0x1a1a1a, "b", 1);
  };
  const side = (rnd(4) < 0.5 ? 1 : -1) * 0.45;
  chimney(b.ridgeX ? wx0 + Math.min(1.1, w * 0.22) : wz0 + 0.7, mid + (b.ridgeX ? -side : side));
  if (big) chimney(b.ridgeX ? wx1 - Math.min(1.1, w * 0.22) : wz1 - 0.7, mid + (b.ridgeX ? side : -side));
}

/** A ruined wall: rough stone blocks, uneven tops, moss on the stones that catch the rain. */
function ruin(p: Poly, r: RuinWall) {
  const base = mix(r.colour, 0x8a867c, 0.4);
  const set = new Set(r.tiles.map(([x, z]) => `${x},${z}`));
  for (const [x, z] of r.tiles) {
    const hgt = 0.7 + hash3(x, z, 1, 5) * 1.3;
    // Stones in courses, slightly offset, each a little different in colour.
    const course = 0.24;
    for (let y = 0, row = 0; y < hgt; y += course, row++) {
      const shift = row % 2 ? 0.5 : 0;
      for (let s = -1; s < 2; s++) {
        const a0 = Math.max(x, x + (s + shift) * 0.5);
        const a1 = Math.min(x + 1, x + (s + shift + 1) * 0.5);
        if (a1 - a0 < 0.05) continue;
        const left = set.has(`${x - 1},${z}`);
        const right = set.has(`${x + 1},${z}`);
        const yTop = Math.min(hgt, y + course) - 0.015;
        if (y + course > hgt && hash3(x, row, s, 9) < 0.4) continue; // broken top
        const c = tint(hash3(x, row, s, 2) < 0.15 ? 0x5e7a44 : base, 0.85 + hash3(x, row, s, 3) * 0.3);
        p.box(a0 + (left || a0 > x ? 0.01 : 0.06), y, z + 0.18, a1 - (right || a1 < x + 1 ? 0.01 : 0.06), yTop, z + 0.86, row === 0 ? tint(c, 0.85) : c, "b", 0.85);
      }
    }
    // Rubble at the foot.
    if (hash3(x, z, 4, 1) < 0.6) p.box(x + 0.2, 0, z + 0.86, x + 0.5, 0.14, z + 1.1, tint(base, 0.8), "b", 0.8);
  }
}
