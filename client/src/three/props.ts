import { Poly, type PolyMesh } from "./buildings.js";
import { hash3, mix, tint, type Rgb } from "./voxelKit.js";

/**
 * Trees, rocks, bushes and the other things that stand in the world, as low-poly 3D models in the
 * same family as the houses (art direction: "a tree is a tree" — no flat pictures). Each upright
 * tile of the 2D map that shows one of these becomes its model; a tree's crown (drawn in the tile
 * above its trunk in 2D) is part of the tree. Nothing here touches the browser.
 */

export type PropKind =
  | "pine" | "oak" | "fruit" | "dead" | "deadTall"
  | "rock" | "mossRock" | "sandRock"
  | "bush" | "smallBush" | "berryBush"
  | "sign" | "barrel" | "stall" | "grave" | "tomb" | "pillar" | "cross" | "tentL" | "tentR" | "awningL" | "awningR" | "campfire"
  | "tuft" | "flowers" | "yellowFlowers" | "daisies"
  // Beach dressing (scattered on sand near the sea; looks only, never blocks).
  | "driftwood" | "shells" | "seaweed" | "rowboat"
  // Market clutter round the edge of a square with stalls (looks only, never blocks).
  | "crate" | "hay" | "sacks"
  // Indoor furniture built as models (beds you can see are beds, chairs with backs).
  | "bedHead" | "bedFoot" | "bedHeadB" | "bedFootB" | "chairS" | "chairN";

/** The upright tiles of the 2D sheet each model replaces (gid → kind). */
export const PROP_TILES: Record<number, PropKind> = {
  646: "pine", 641: "oak", 651: "fruit", 655: "dead", 598: "deadTall",
  1252: "rock", 1253: "rock", 1254: "rock", 1309: "mossRock", 1310: "mossRock", 1311: "mossRock",
  1138: "sandRock", 1139: "sandRock", 1140: "sandRock",
  527: "bush", 539: "smallBush", 595: "berryBush",
  20: "sign", 24: "barrel", 358: "stall", 359: "stall",
  679: "grave", 680: "grave", 681: "grave", 1162: "pillar", 678: "tomb",
  622: "cross", 623: "cross", 624: "cross", 674: "tentL", 675: "tentR", 68: "awningL", 69: "awningR", 471: "campfire",
};
/** Flat ground tiles that get a little 3D life (grass tufts, flowers). */
export const GROUND_DETAIL: Record<number, PropKind> = {
  599: "tuft", 656: "tuft", 593: "tuft", 650: "tuft", 596: "yellowFlowers", 542: "flowers", 653: "daisies",
};
/** Which graves have a lantern burning (the model draws it, the map lights it): all of them, so the ruins glow at night. */
export const graveLit = (_x: number, _z: number) => true;

/** Indoor furniture tiles drawn as 3D models instead of flat pictures (gid → kind). */
export const INDOOR_MODELS: Record<number, PropKind> = {
  73: "bedHead", 130: "bedFoot", 75: "bedHeadB", 132: "bedFootB", 191: "chairS", 192: "chairN",
};
/** Overhead tiles that are the top of a model standing in the tile below (tree crowns, pillar tops, awnings). */
export const PROP_TOPS = new Set([589, 584, 594, 598, 541, 1161, 1105, 11, 12]);

export interface PlacedProp {
  kind: PropKind;
  /** Tile coordinates. */
  x: number;
  z: number;
}

// ------------------------------------------------------------------ extra shapes

/** A faceted ball (low-poly sphere): flat-shaded faces, lighter on top. */
function lump(p: Poly, cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, colour: Rgb, seed: number, segs = 7) {
  const rings = [-1, -0.55, 0, 0.55, 1];
  const pt = (ri: number, si: number): [number, number, number] => {
    const lat = (rings[ri]! * Math.PI) / 2;
    const lon = (si / segs) * Math.PI * 2 + seed * 1.7;
    const wob = 1 + (hash3(ri, si % segs, seed, 3) - 0.5) * 0.18;
    return [cx + Math.cos(lat) * Math.cos(lon) * rx * wob, cy + Math.sin(lat) * ry, cz + Math.cos(lat) * Math.sin(lon) * rz * wob];
  };
  for (let ri = 0; ri < rings.length - 1; ri++)
    for (let si = 0; si < segs; si++) {
      const a = pt(ri, si);
      const b = pt(ri, si + 1);
      const c = pt(ri + 1, si + 1);
      const d = pt(ri + 1, si);
      const k = 0.78 + ri * 0.08 + hash3(ri, si, seed, 4) * 0.08;
      const col = tint(colour, k);
      if (ri === 0) p.triOut(a, c, d, col, [0, -1, 0]);
      else if (ri === rings.length - 2) p.triOut(a, b, c, col, [0, 1, 0]);
      else p.quad(a, d, c, b, col);
    }
}

/** A cone/frustum with `segs` sides (pine tiers, posts, barrels when r0 = r1). */
function cone(p: Poly, cx: number, y0: number, cz: number, r0: number, y1: number, r1: number, colour: Rgb, segs: number, rot = 0, topColour?: Rgb) {
  const at = (i: number, r: number, y: number): [number, number, number] => {
    const a = (i / segs) * Math.PI * 2 + rot;
    return [cx + Math.cos(a) * r, y, cz + Math.sin(a) * r];
  };
  for (let i = 0; i < segs; i++) {
    const k = 0.82 + 0.18 * Math.max(0, Math.cos((i / segs) * Math.PI * 2 + rot - 1.2));
    if (r1 > 0.001) p.quad(at(i, r0, y0), at(i, r1, y1), at(i + 1, r1, y1), at(i + 1, r0, y0), tint(colour, k));
    else p.tri(at(i, r0, y0), [cx, y1, cz], at(i + 1, r0, y0), tint(colour, k));
    if (r1 > 0.001 && topColour !== undefined) p.tri(at(i + 1, r1, y1), at(i, r1, y1), [cx, y1, cz], topColour);
    // Underside so tiers look solid from below.
    p.tri(at(i, r0, y0), at(i + 1, r0, y0), [cx, y0, cz], tint(colour, 0.5));
  }
}

/** A square beam from one point to another (branches, posts at an angle). */
function beam(p: Poly, a: [number, number, number], b: [number, number, number], t: number, colour: Rgb) {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const len = Math.hypot(d[0]!, d[1]!, d[2]!) || 1;
  const dir = d.map((v) => v / len) as [number, number, number];
  const up: [number, number, number] = Math.abs(dir[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const cross = (u: number[], v: number[]): [number, number, number] => [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
  const norm = (v: [number, number, number]) => {
    const l = Math.hypot(...v) || 1;
    return v.map((x) => (x / l) * t) as [number, number, number];
  };
  const s1 = norm(cross(dir, up));
  const s2 = norm(cross(dir, s1));
  const c = (o: [number, number, number], i: number, j: number): [number, number, number] => [o[0] + s1[0] * i + s2[0] * j, o[1] + s1[1] * i + s2[1] * j, o[2] + s1[2] * i + s2[2] * j];
  const sides: [number, number][] = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
  for (let i = 0; i < 4; i++) {
    const [i0, j0] = sides[i]!;
    const [i1, j1] = sides[(i + 1) % 4]!;
    p.quad(c(a, i0, j0), c(a, i1, j1), c(b, i1, j1), c(b, i0, j0), tint(colour, 0.85 + i * 0.05));
  }
  p.quad(c(b, 1, 1), c(b, -1, 1), c(b, -1, -1), c(b, 1, -1), colour);
}

// ------------------------------------------------------------------ the models

const BARK = 0x6b4a30;
const LEAF = 0x4f8a3a;
const PINE = 0x2f6a4a;
const STONE = 0x9a988f;

export interface PropOptions {
  /** Snowy region: white caps on trees and rocks. */
  snow?: boolean;
  /** Autumn/ruins: drier leaves. */
  dry?: boolean;
}

export function buildProps(props: PlacedProp[], opt: PropOptions = {}): PolyMesh {
  const p = new Poly();
  for (const pr of props) prop(p, pr, opt);
  // Bushes next to each other grow together into a hedge.
  const bush = new Set(props.filter((q) => q.kind === "bush").map((q) => `${q.x},${q.z}`));
  for (const q of props) {
    if (q.kind !== "bush") continue;
    const g = tint(0x46823a, 0.95 + hash3(q.x, q.z, 5, 2) * 0.1);
    if (bush.has(`${q.x + 1},${q.z}`)) p.box(q.x + 0.5, 0, q.z + 0.22, q.x + 1.5, 0.5, q.z + 0.78, g, "b", 0.8);
    if (bush.has(`${q.x},${q.z + 1}`)) p.box(q.x + 0.22, 0, q.z + 0.5, q.x + 0.78, 0.5, q.z + 1.5, g, "b", 0.8);
  }
  // Bunting: strings of little coloured flags between neighbouring market stalls in a row.
  const stallsAt = props.filter((q) => q.kind === "stall" || q.kind === "awningL" || q.kind === "awningR");
  const flagCols = [0xd8402e, 0xf0c040, 0x3a7ad8, 0xf4f0e4, 0x4aa84a];
  for (const a of stallsAt) {
    const b = stallsAt
      .filter((q) => q.z === a.z && q.x > a.x + 1 && q.x - a.x <= 6)
      .sort((u, v) => u.x - v.x)[0];
    if (!b) continue;
    const ax = a.x + 0.9;
    const bx = b.x + 0.1;
    const y = 1.55;
    const zc = a.z + 0.5;
    const n = Math.max(3, Math.round((bx - ax) / 0.32));
    const sag = (t: number) => y - Math.sin(t * Math.PI) * 0.22;
    for (let i = 0; i < n; i++) {
      const t0 = i / n;
      const t1 = (i + 1) / n;
      beam(p, [ax + (bx - ax) * t0, sag(t0), zc], [ax + (bx - ax) * t1, sag(t1), zc], 0.012, 0x3a2a1a);
      const fx = ax + (bx - ax) * (t0 + t1) / 2;
      const fy = sag((t0 + t1) / 2);
      p.triOut([fx - 0.13, fy, zc + 0.01], [fx + 0.13, fy, zc + 0.01], [fx, fy - 0.27, zc + 0.01], flagCols[(i + a.x) % flagCols.length]!, [0, 0, 1]);
      p.triOut([fx + 0.13, fy, zc - 0.01], [fx - 0.13, fy, zc - 0.01], [fx, fy - 0.27, zc - 0.01], flagCols[(i + a.x) % flagCols.length]!, [0, 0, -1]);
    }
  }
  return p.m;
}

function prop(p: Poly, { kind, x, z }: PlacedProp, opt: PropOptions) {
  const s = Math.floor(hash3(x, z, 0, 1) * 1000);
  const r = (i: number) => hash3(x, z, i, 2);
  // Slight random offset and size so forests don't look planted in rows.
  const cx = x + 0.5 + (r(1) - 0.5) * 0.24;
  const cz = z + 0.5 + (r(2) - 0.5) * 0.24;
  const size = 0.88 + r(3) * 0.28;
  const snowCap = 0xf4f8fc;
  const leaf = opt.dry ? mix(LEAF, 0x9a8a3a, 0.45) : tint(LEAF, 0.9 + r(4) * 0.2);
  switch (kind) {
    case "pine": {
      beam(p, [cx, 0, cz], [cx, 0.6 * size, cz], 0.07, BARK);
      const tiers = 4;
      const green = tint(PINE, 0.85 + r(5) * 0.3);
      for (let i = 0; i < tiers; i++) {
        const y0 = (0.38 + i * 0.42) * size;
        const rad = (0.78 - i * 0.16) * size;
        cone(p, cx, y0, cz, rad, y0 + 0.72 * size, 0, tint(green, 0.9 + i * 0.06), 7, s + i);
        if (opt.snow) cone(p, cx, y0 + 0.22 * size, cz, rad * 0.72, y0 + 0.74 * size, 0, snowCap, 7, s + i);
      }
      break;
    }
    case "oak":
    case "fruit": {
      const h = 0.9 * size;
      beam(p, [cx, 0, cz], [cx, h, cz], 0.09, BARK);
      beam(p, [cx, h * 0.7, cz], [cx + 0.3, h + 0.2, cz + 0.1], 0.05, BARK);
      beam(p, [cx, h * 0.6, cz], [cx - 0.28, h + 0.15, cz - 0.1], 0.05, BARK);
      const R = 0.62 * size;
      lump(p, cx, h + R * 0.7, cz, R, R * 0.85, R, leaf, s);
      lump(p, cx + R * 0.55, h + R * 0.45, cz + 0.1, R * 0.62, R * 0.55, R * 0.62, tint(leaf, 1.08), s + 1);
      lump(p, cx - R * 0.5, h + R * 0.5, cz - 0.12, R * 0.6, R * 0.55, R * 0.6, tint(leaf, 0.95), s + 2);
      lump(p, cx + 0.05, h + R * 1.3, cz + 0.05, R * 0.55, R * 0.45, R * 0.55, tint(leaf, 1.15), s + 3);
      if (opt.snow) lump(p, cx, h + R * 1.55, cz, R * 0.5, R * 0.2, R * 0.5, snowCap, s + 4);
      if (kind === "fruit")
        for (let i = 0; i < 9; i++) {
          const a = i * 2.4 + s;
          const fy = h + R * (0.4 + (i % 3) * 0.35);
          const fr = R * 0.95;
          p.box(cx + Math.cos(a) * fr - 0.05, fy - 0.05, cz + Math.sin(a) * fr - 0.05, cx + Math.cos(a) * fr + 0.05, fy + 0.05, cz + Math.sin(a) * fr + 0.05, 0xd8402a, "", 1);
        }
      break;
    }
    case "dead":
    case "deadTall": {
      const h = (kind === "deadTall" ? 1.5 : 1.1) * size;
      const wood = 0x6a5a4a;
      beam(p, [cx, 0, cz], [cx + 0.05, h, cz], 0.08, wood);
      const arms = 5;
      for (let i = 0; i < arms; i++) {
        const a = i * 1.3 + s;
        const y = h * (0.45 + i * 0.12);
        const tip: [number, number, number] = [cx + Math.cos(a) * 0.5, y + 0.35, cz + Math.sin(a) * 0.5];
        beam(p, [cx, y, cz], tip, 0.035, wood);
        beam(p, tip, [tip[0] + Math.cos(a + 0.8) * 0.2, tip[1] + 0.22, tip[2] + Math.sin(a + 0.8) * 0.2], 0.022, wood);
      }
      break;
    }
    case "rock":
    case "mossRock":
    case "sandRock": {
      const base = kind === "sandRock" ? (opt.snow ? 0x8a94a4 : 0xb08a5a) : tint(opt.snow ? 0x8e98a8 : STONE, 0.9 + r(6) * 0.15);
      lump(p, cx, 0.12, cz, 0.42 * size, 0.34 * size, 0.36 * size, base, s, 6);
      lump(p, cx + 0.22, 0.08, cz + 0.12, 0.24 * size, 0.2 * size, 0.22 * size, tint(base, 0.92), s + 1, 5);
      lump(p, cx - 0.2, 0.05, cz + 0.15, 0.16, 0.12, 0.15, tint(base, 1.05), s + 2, 5);
      if (kind === "mossRock") lump(p, cx - 0.02, 0.36 * size, cz, 0.3 * size, 0.1, 0.26 * size, 0x5e8a3e, s + 3, 6);
      if (opt.snow) lump(p, cx, 0.42 * size, cz, 0.3 * size, 0.08, 0.26 * size, snowCap, s + 4, 6);
      break;
    }
    case "bush":
    case "berryBush":
    case "smallBush": {
      const k = kind === "smallBush" ? 0.6 : 1;
      const g = tint(0x4a8a36, 0.9 + r(7) * 0.2);
      lump(p, cx, 0.28 * k, cz, 0.42 * k, 0.32 * k, 0.4 * k, g, s);
      lump(p, cx + 0.22 * k, 0.22 * k, cz + 0.12, 0.28 * k, 0.24 * k, 0.28 * k, tint(g, 1.1), s + 1);
      lump(p, cx - 0.22 * k, 0.2 * k, cz + 0.08, 0.26 * k, 0.22 * k, 0.26 * k, tint(g, 0.92), s + 2);
      if (opt.snow) lump(p, cx, 0.52 * k, cz, 0.3 * k, 0.07, 0.28 * k, snowCap, s + 3);
      if (kind === "berryBush")
        for (let i = 0; i < 10; i++) {
          const a = i * 2.1 + s;
          const by = 0.18 + (i % 3) * 0.13;
          p.box(cx + Math.cos(a) * 0.4 - 0.035, by, cz + Math.sin(a) * 0.36 - 0.035, cx + Math.cos(a) * 0.4 + 0.035, by + 0.07, cz + Math.sin(a) * 0.36 + 0.035, 0x3a5ad8, "", 1);
        }
      break;
    }
    case "sign": {
      p.box(x + 0.45, 0, z + 0.45, x + 0.55, 0.95, z + 0.55, BARK);
      p.box(x + 0.12, 0.6, z + 0.42, x + 0.88, 0.88, z + 0.5, 0x8a6a42);
      p.box(x + 0.2, 0.7, z + 0.5, x + 0.8, 0.74, z + 0.52, 0x4a3420); // carved letters
      p.box(x + 0.2, 0.77, z + 0.5, x + 0.6, 0.8, z + 0.52, 0x4a3420);
      break;
    }
    case "barrel": {
      cone(p, x + 0.5, 0, z + 0.5, 0.28, 0.25, 0.32, 0x8a5a32, 8, 0);
      cone(p, x + 0.5, 0.25, z + 0.5, 0.32, 0.55, 0.28, 0x8a5a32, 8, 0, 0xa87a48);
      cone(p, x + 0.5, 0.1, z + 0.5, 0.3, 0.14, 0.305, 0x3a3a3a, 8, 0);
      cone(p, x + 0.5, 0.42, z + 0.5, 0.31, 0.46, 0.3, 0x3a3a3a, 8, 0);
      break;
    }
    case "stall": {
      p.box(x + 0.06, 0, z + 0.15, x + 0.94, 0.5, z + 0.85, 0x8a6038);
      p.box(x + 0.04, 0.5, z + 0.13, x + 0.96, 0.56, z + 0.87, 0x6a4626);
      const goods = [0xe08a2a, 0x6aa83a, 0xd8c040, 0xc83a2a];
      for (let i = 0; i < 6; i++) lump(p, x + 0.22 + (i % 3) * 0.28, 0.62, z + 0.32 + Math.floor(i / 3) * 0.34, 0.12, 0.08, 0.12, goods[(i + s) % goods.length]!, s + i, 5);
      break;
    }
    case "grave": {
      const g = tint(0xa8a8a0, 0.9 + r(8) * 0.15);
      p.box(x + 0.28, 0, z + 0.42, x + 0.72, 0.6, z + 0.56, g);
      lump(p, x + 0.5, 0.6, z + 0.49, 0.22, 0.12, 0.07, g, s, 6);
      p.box(x + 0.22, 0, z + 0.4, x + 0.78, 0.06, z + 0.95, tint(0x5a7a3a, 0.9)); // grave mound
      p.box(x + 0.38, 0.38, z + 0.56, x + 0.62, 0.42, z + 0.57, 0x707068);
      // Some graves have a grave lantern burning at the foot (voxels.ts lights the same ones).
      if (graveLit(x, z)) {
        p.box(x + 0.62, 0, z + 0.78, x + 0.78, 0.05, z + 0.94, 0x3a3a36);
        p.box(x + 0.64, 0.05, z + 0.8, x + 0.76, 0.2, z + 0.92, 0xffb040);
        p.box(x + 0.62, 0.2, z + 0.78, x + 0.78, 0.25, z + 0.94, 0x3a3a36);
      }
      break;
    }
    case "cross": {
      p.box(x + 0.44, 0, z + 0.44, x + 0.56, 0.8, z + 0.56, 0xb8b8b0);
      p.box(x + 0.26, 0.52, z + 0.44, x + 0.74, 0.62, z + 0.56, 0xb8b8b0);
      // A grave lantern at its foot (lit by voxels.ts).
      p.box(x + 0.6, 0, z + 0.62, x + 0.76, 0.05, z + 0.78, 0x3a3a36);
      p.box(x + 0.62, 0.05, z + 0.64, x + 0.74, 0.2, z + 0.76, 0xffb040);
      p.box(x + 0.6, 0.2, z + 0.62, x + 0.76, 0.25, z + 0.78, 0x3a3a36);
      break;
    }
    case "tomb": {
      p.box(x + 0.08, 0, z + 0.1, x + 0.92, 0.5, z + 0.9, 0xa0a098);
      p.box(x + 0.04, 0.5, z + 0.06, x + 0.96, 0.6, z + 0.94, 0xb8b8b0);
      p.box(x + 0.3, 0.6, z + 0.3, x + 0.7, 0.7, z + 0.7, 0x9a9a92);
      // Candles left by mourners (lit at night: voxels.ts adds a light here).
      for (const [ox, oz, hgt] of [[0.16, 0.2, 0.16], [0.82, 0.24, 0.11], [0.2, 0.8, 0.13]] as const) {
        p.box(x + ox - 0.035, 0.6, z + oz - 0.035, x + ox + 0.035, 0.6 + hgt, z + oz + 0.035, 0xf0e8d0, "b");
        p.box(x + ox - 0.02, 0.6 + hgt, z + oz - 0.02, x + ox + 0.02, 0.66 + hgt, z + oz + 0.02, 0xffc040, "b");
      }
      break;
    }
    case "pillar": {
      cone(p, x + 0.5, 0, z + 0.5, 0.4, 0.18, 0.4, 0xb0b0a8, 4, Math.PI / 4, 0xc0c0b8);
      cone(p, x + 0.5, 0.18, z + 0.5, 0.28, 1.7 * size, 0.26, 0xc8c8c0, 8, 0);
      const hy = 1.7 * size;
      if (r(9) < 0.5) cone(p, x + 0.5, hy, z + 0.5, 0.38, hy + 0.2, 0.38, 0xb8b8b0, 4, Math.PI / 4, 0xd0d0c8);
      else cone(p, x + 0.5, hy, z + 0.5, 0.26, hy + 0.05, 0.2, 0x9a9a92, 8, 0, 0x8a8a82); // broken
      break;
    }
    case "tentL": {
      // A ridge tent spanning this tile and the next (its right half is the next tile).
      const c = 0x4a8a5a;
      const x0 = x + 0.05, x1 = x + 1.95, ridge = 1.15;
      p.quad([x0, 0, z + 0.95], [x1, 0, z + 0.95], [x1, ridge, z + 0.5], [x0, ridge, z + 0.5], c);
      p.quad([x1, 0, z + 0.05], [x0, 0, z + 0.05], [x0, ridge, z + 0.5], [x1, ridge, z + 0.5], tint(c, 0.8));
      p.tri([x0, 0, z + 0.05], [x0, 0, z + 0.95], [x0, ridge, z + 0.5], tint(c, 0.7));
      p.tri([x1, 0, z + 0.95], [x1, 0, z + 0.05], [x1, ridge, z + 0.5], tint(c, 0.75));
      p.tri([x1 + 0.005, 0, z + 0.7], [x1 + 0.005, 0, z + 0.3], [x1 + 0.005, 0.8, z + 0.5], 0x1a2a1a); // doorway
      beam(p, [x0 - 0.05, 0, z + 0.5], [x0 - 0.05, ridge + 0.15, z + 0.5], 0.03, BARK);
      beam(p, [x1 + 0.05, 0, z + 0.5], [x1 + 0.05, ridge + 0.15, z + 0.5], 0.03, BARK);
      break;
    }
    case "tentR":
      break;
    case "awningL":
    case "awningR": {
      // A striped market awning on two posts (one tile of it).
      const stripe = kind === "awningL" ? 0xc8502a : 0x2a8a5a;
      p.box(x + 0.06, 0, z + 0.86, x + 0.14, 1.35, z + 0.94, BARK);
      p.box(x + 0.86, 0, z + 0.86, x + 0.94, 1.35, z + 0.94, BARK);
      p.box(x + 0.06, 0, z + 0.16, x + 0.14, 1.6, z + 0.24, BARK);
      p.box(x + 0.86, 0, z + 0.16, x + 0.94, 1.6, z + 0.24, BARK);
      for (let i = 0; i < 6; i++) {
        const a0 = x + i / 6;
        const a1 = x + (i + 1) / 6;
        const col = i % 2 ? 0xf2ead8 : stripe;
        p.quad([a0, 1.35, z + 1.05], [a1, 1.35, z + 1.05], [a1, 1.62, z + 0.1], [a0, 1.62, z + 0.1], col);
        p.quad([a0, 1.22, z + 1.05], [a1, 1.22, z + 1.05], [a1, 1.35, z + 1.05], [a0, 1.35, z + 1.05], tint(col, 0.85)); // valance
      }
      p.box(x + 0.1, 0, z + 0.3, x + 0.9, 0.55, z + 0.7, 0x8a6038); // counter
      for (let i = 0; i < 3; i++) lump(p, x + 0.25 + i * 0.25, 0.62, z + 0.5, 0.1, 0.07, 0.1, [0xe08a2a, 0x6aa83a, 0xd8c040][(i + s) % 3]!, s + i, 5);
      break;
    }
    case "campfire": {
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        lump(p, x + 0.5 + Math.cos(a) * 0.34, 0.05, z + 0.5 + Math.sin(a) * 0.34, 0.1, 0.08, 0.1, 0x8a8880, s + i, 5);
      }
      beam(p, [x + 0.25, 0.04, z + 0.35], [x + 0.75, 0.12, z + 0.65], 0.04, 0x5a3a22);
      beam(p, [x + 0.75, 0.04, z + 0.35], [x + 0.25, 0.12, z + 0.65], 0.04, 0x5a3a22);
      cone(p, x + 0.5, 0.08, z + 0.5, 0.18, 0.55, 0, 0xff8a20, 5, s);
      cone(p, x + 0.5, 0.08, z + 0.5, 0.1, 0.4, 0, 0xffe060, 5, s + 1);
      break;
    }
    case "tuft": {
      // A leafy green sprout / grass clump: a few broad blades fanning out.
      const green = tint(0x5aa83a, 0.85 + r(9) * 0.3);
      const n = 5;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + r(10) * 3;
        const len = 0.2 + r(30 + i) * 0.12;
        beam(p, [cx, 0, cz], [cx + Math.cos(a) * len * 0.8, len, cz + Math.sin(a) * len * 0.8], 0.04, tint(green, 0.9 + (i % 2) * 0.15));
      }
      lump(p, cx, 0.06, cz, 0.1, 0.08, 0.1, tint(green, 0.8), s, 5);
      break;
    }
    case "driftwood": {
      // A sun-bleached branch with a stub, lying at an angle.
      const a = r(11) * Math.PI;
      const dx = Math.cos(a) * 0.8;
      const dz = Math.sin(a) * 0.8;
      beam(p, [cx - dx, 0.09, cz - dz], [cx + dx, 0.11, cz + dz], 0.1, 0x9a8466);
      beam(p, [cx + dx * 0.3, 0.06, cz + dz * 0.3], [cx + dx * 0.3 - dz * 0.5, 0.1, cz + dz * 0.3 + dx * 0.5], 0.03, 0xa89878);
      break;
    }
    case "shells": {
      const cols = [0xf4e8d8, 0xe8b8a0, 0xf8f0e4, 0xd89a7a];
      for (let i = 0; i < 4; i++) {
        const bx = cx + (r(12 + i) - 0.5) * 0.7;
        const bz = cz + (r(16 + i) - 0.5) * 0.7;
        lump(p, bx, 0.04, bz, 0.15, 0.08, 0.13, cols[i % cols.length]!, s + i, 5);
      }
      break;
    }
    case "seaweed": {
      // Dark green-brown wrack washed up in a ragged line.
      for (let i = 0; i < 5; i++) {
        const bx = cx + (i - 2) * 0.16 + (r(20 + i) - 0.5) * 0.1;
        const bz = cz + (r(25 + i) - 0.5) * 0.3;
        lump(p, bx, 0.04, bz, 0.22, 0.06, 0.16, tint(0x3e5a2a, 0.85 + r(30 + i) * 0.3), s + i, 5);
      }
      break;
    }
    case "bedHead":
    case "bedHeadB":
    case "bedFoot":
    case "bedFootB": {
      // A wooden bed two tiles long: headboard and pillow at the top (north), blanket over the rest.
      const head = kind === "bedHead" || kind === "bedHeadB";
      const blanket = kind.endsWith("B") ? 0x4f7a9a : 0xb8502e;
      const wood = 0x7a4e2a;
      const x0 = x + 0.06;
      const x1 = x + 0.94;
      const zA = head ? z + 0.06 : z;
      const zB = head ? z + 1 : z + 0.94;
      p.box(x0, 0.1, zA, x1, 0.36, zB, wood);
      p.box(x0 + 0.04, 0.36, zA + 0.02, x1 - 0.04, 0.48, zB, 0xe8dfcc);
      for (const lx of [x0, x1 - 0.08]) p.box(lx, 0, head ? zA : zB - 0.08, lx + 0.08, 0.12, head ? zA + 0.08 : zB, tint(wood, 0.8));
      if (head) {
        p.box(x + 0.03, 0, z, x + 0.97, 0.92, z + 0.08, tint(wood, 0.85));
        p.box(x + 0.01, 0.9, z - 0.01, x + 0.99, 0.98, z + 0.1, tint(wood, 1.1));
        p.box(x + 0.2, 0.48, z + 0.12, x + 0.8, 0.6, z + 0.4, 0xf6f2ea);
        p.box(x0 - 0.01, 0.46, z + 0.5, x1 + 0.01, 0.55, z + 1, blanket);
        p.box(x0 - 0.01, 0.5, z + 0.46, x1 + 0.01, 0.56, z + 0.54, 0xf0ead8);
      } else {
        p.box(x0 - 0.01, 0.46, z, x1 + 0.01, 0.55, z + 0.88, blanket);
        for (const sx of [x0 - 0.02, x1 - 0.02]) p.box(sx, 0.22, z, sx + 0.04, 0.55, z + 0.88, tint(blanket, 0.85));
        p.box(x + 0.03, 0, z + 0.9, x + 0.97, 0.62, z + 0.98, tint(wood, 0.85));
      }
      break;
    }
    case "chairS":
    case "chairN": {
      // A chair with a real back (S: you sit facing down the screen; N: facing up, back toward you).
      const wood = 0x8a5a32;
      const back = kind === "chairS" ? z + 0.22 : z + 0.72;
      p.box(x + 0.22, 0.36, z + 0.24, x + 0.78, 0.43, z + 0.78, wood);
      for (const [lx, lz] of [[0.24, 0.26], [0.68, 0.26], [0.24, 0.68], [0.68, 0.68]] as const) p.box(x + lx, 0, z + lz, x + lx + 0.07, 0.36, z + lz + 0.07, tint(wood, 0.8));
      p.box(x + 0.22, 0.43, back, x + 0.78, 0.92, back + 0.07, tint(wood, 0.92));
      p.box(x + 0.3, 0.55, back - 0.005, x + 0.7, 0.8, back + 0.075, tint(wood, 1.12));
      break;
    }
    case "crate": {
      const c = tint(0x9a6a3a, 0.9 + r(40) * 0.2);
      const h = 0.36;
      p.box(cx - 0.22, 0, cz - 0.22, cx + 0.22, h, cz + 0.22, c, "b");
      p.box(cx - 0.23, h - 0.04, cz - 0.23, cx + 0.23, h, cz + 0.23, tint(c, 0.75), "b");
      p.box(cx - 0.23, 0.14, cz + 0.22, cx + 0.23, 0.18, cz + 0.235, tint(c, 0.7), "b");
      if (r(41) < 0.5) p.box(cx - 0.18, h, cz - 0.16, cx + 0.12, h + 0.26, cz + 0.16, tint(c, 1.08), "b"); // a second, stacked
      break;
    }
    case "hay": {
      const g = tint(0xd8b050, 0.92 + r(42) * 0.14);
      p.box(cx - 0.34, 0, cz - 0.2, cx + 0.34, 0.32, cz + 0.2, g, "b");
      for (const ox of [-0.18, 0.18]) p.box(cx + ox - 0.02, 0, cz - 0.21, cx + ox + 0.02, 0.33, cz + 0.21, 0x8a6a30, "b");
      break;
    }
    case "sacks": {
      for (let i = 0; i < 3; i++) {
        const bx = cx + (i - 1) * 0.22;
        lump(p, bx, 0.14, cz + (i % 2) * 0.08, 0.13, 0.15, 0.12, tint(0xc8b490, 0.9 + r(43 + i) * 0.15), s + i, 6);
        p.box(bx - 0.03, 0.27, cz + (i % 2) * 0.08 - 0.03, bx + 0.03, 0.31, cz + (i % 2) * 0.08 + 0.03, 0x6a4a2a, "b");
      }
      break;
    }
    case "rowboat": {
      // A small beached rowboat: a long rounded hull, dark inside, a pale rim, a seat and an oar.
      const hull = 0x7a5232;
      lump(p, cx, 0.16, cz, 0.95, 0.2, 0.36, hull, s, 9);
      lump(p, cx, 0.3, cz, 0.84, 0.04, 0.27, 0xd8c8a0, s + 1, 9); // rim
      lump(p, cx, 0.32, cz, 0.76, 0.03, 0.22, 0x3e2818, s + 2, 9); // inside
      p.box(cx - 0.08, 0.32, cz - 0.24, cx + 0.1, 0.36, cz + 0.24, 0xa88050, "b");
      beam(p, [cx - 0.5, 0.04, cz + 0.5], [cx + 0.6, 0.04, cz + 0.62], 0.03, 0xb89060);
      p.box(cx + 0.52, 0.01, cz + 0.55, cx + 0.78, 0.06, cz + 0.7, 0xb89060, "b");
      break;
    }
    case "flowers":
    case "yellowFlowers":
    case "daisies": {
        const petal = kind === "flowers" ? 0x3a8ad8 : kind === "yellowFlowers" ? 0xf0c830 : 0xf8f4ec;
      lump(p, cx, 0.08, cz, 0.24, 0.1, 0.22, 0x4a8a30, s, 6); // a leafy clump the flowers rise from
      for (let i = 0; i < 7; i++) {
        const bx = cx + (r(10 + i) - 0.5) * 0.6;
        const bz = cz + (r(20 + i) - 0.5) * 0.6;
        const h = 0.14 + r(30 + i) * 0.1;
        beam(p, [bx, 0, bz], [bx, h, bz], 0.012, 0x4a8a2a);
        p.box(bx - 0.065, h, bz - 0.065, bx + 0.065, h + 0.05, bz + 0.065, petal, "b", 1);
        p.box(bx - 0.015, h + 0.04, bz - 0.015, bx + 0.015, h + 0.05, bz + 0.015, 0xf0b020, "b", 1);
      }
      break;
    }
  }
}
