import { CROPS, PLOT_W, RIPE, parseTiles, pieceOf } from "@talesreach/shared";
import { Poly, type PolyMesh } from "./buildings";
import { buildProps, type PlacedProp } from "./props";
import { FURNITURE_HEIGHT, type MeshArrays, type UvOf } from "./voxels";
import { hash3, tint, type Rgb } from "./voxelKit.js";

/**
 * Things that come and go on the ground, built for the 3D view the way the 2D view draws them:
 * gathering spots (herbs, berries, mushrooms, logs, ore), farm plots and their crops, furniture
 * placed in a home, dishes on tables, and players' camps. Each is rebuilt only when it changes.
 */
export interface SnapThing {
  id: string;
  kind: "node" | "plot" | "furniture" | "dish" | "camp";
  /** World pixels (16 per tile). Nodes, dishes: the centre; plots, furniture: the top-left tile's corner/centre as in 2D. */
  x: number;
  y: number;
  /** Node kind, a plot's crops, a furniture or dish def. */
  sub: string;
  /** Nodes: how much is left (0..1). */
  amount?: number;
  /** Plots: who rents it ("" = for rent). */
  owner?: string;
}

export interface BuiltThing {
  /** Plain-coloured models. */
  poly: PolyMesh | null;
  /** Pictures from the tile atlas (furniture). */
  tiles: MeshArrays | null;
  /** A light it gives (fires, candles), tile coordinates. */
  light?: { x: number; z: number; radius: number; strength: number; flicker: number };
}

const T = 16;
const BARK: Rgb = 0x6b4a2e;
const WOOD_CUT: Rgb = 0xc8a070;
const STONE: Rgb = 0x8a8a92;

/** What the cached model depends on (rebuild when this changes). */
export function thingKey(t: SnapThing): string {
  const amount = t.amount === undefined ? "" : Math.round(t.amount * 4);
  return `${t.kind}|${t.sub}|${amount}|${t.owner ?? ""}|${t.x},${t.y}`;
}

export function buildThing(t: SnapThing, uvOf: UvOf): BuiltThing {
  switch (t.kind) {
    case "node":
      return { poly: node(t), tiles: null };
    case "plot":
      return { poly: plot(t), tiles: null };
    case "furniture":
      return furniture(t, uvOf);
    case "dish":
      return { poly: dish(t), tiles: null };
    case "camp":
      return camp(t);
  }
}

// ------------------------------------------------------------------ gathering spots
function node(t: SnapThing): PolyMesh {
  const p = new Poly();
  const cx = t.x / T;
  const cz = t.y / T;
  const left = t.amount ?? 1;
  const r = (i: number) => hash3(Math.round(t.x), Math.round(t.y), i, 7);
  switch (t.sub) {
    case "herb": {
      // A clump of leafy stems; pale flowers on top while there's any left.
      const n = left > 0 ? 7 : 3;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + r(i);
        const d = 0.08 + r(i + 10) * 0.14;
        const x = cx + Math.cos(a) * d;
        const z = cz + Math.sin(a) * d;
        const h = left > 0 ? 0.22 + r(i + 20) * 0.18 : 0.06;
        p.box(x - 0.025, 0, z - 0.025, x + 0.025, h, z + 0.025, tint(0x5f9e3a, 0.85 + r(i + 30) * 0.3));
        p.box(x - 0.06, h * 0.6, z - 0.02, x + 0.06, h * 0.6 + 0.03, z + 0.02, 0x6fae44);
        if (left > 0 && i % 2 === 0) p.box(x - 0.04, h, z - 0.04, x + 0.04, h + 0.05, z + 0.04, 0xe8e8a0);
      }
      break;
    }
    case "berry": {
      const props: PlacedProp[] = [{ kind: left > 0.05 ? "berryBush" : "smallBush", x: Math.floor(cx), z: Math.floor(cz) }];
      return merge(p.m, buildProps(props));
    }
    case "mushroom": {
      const n = left > 0 ? 3 + Math.round(left * 2) : 1;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + r(i);
        const x = cx + Math.cos(a) * 0.16;
        const z = cz + Math.sin(a) * 0.16;
        const h = 0.1 + r(i + 5) * 0.1;
        const w = 0.07 + r(i + 9) * 0.05;
        p.box(x - 0.025, 0, z - 0.025, x + 0.025, h, z + 0.025, 0xece2cc);
        p.box(x - w, h, z - w, x + w, h + 0.06, z + w, i % 2 ? 0xb0503a : 0xc8703a, "");
        p.box(x - w * 0.4, h + 0.06, z - w * 0.4, x + w * 0.4, h + 0.08, z + w * 0.4, 0xf4ecdc);
      }
      break;
    }
    case "log": {
      // A stump, and a felled trunk beside it while there's wood left.
      p.box(cx - 0.2, 0, cz - 0.2, cx + 0.2, 0.3, cz + 0.2, BARK, "b");
      p.box(cx - 0.17, 0.3, cz - 0.17, cx + 0.17, 0.32, cz + 0.17, WOOD_CUT);
      if (left > 0) {
        const len = 0.5 + left * 0.45;
        p.box(cx + 0.25, 0, cz - 0.14, cx + 0.25 + len, 0.26, cz + 0.12, tint(BARK, 1.08));
        p.box(cx + 0.25 + len, 0.02, cz - 0.12, cx + 0.27 + len, 0.24, cz + 0.1, WOOD_CUT);
        p.box(cx + 0.24, 0.02, cz - 0.12, cx + 0.25, 0.24, cz + 0.1, WOOD_CUT);
      }
      break;
    }
    case "ore": {
      // A boulder with glinting veins (fewer as it's mined out).
      const s = 0.55 + left * 0.35;
      p.box(cx - 0.34 * s, 0, cz - 0.3 * s, cx + 0.34 * s, 0.42 * s, cz + 0.3 * s, STONE);
      p.box(cx - 0.24 * s, 0.42 * s, cz - 0.2 * s, cx + 0.2 * s, 0.6 * s, cz + 0.18 * s, tint(STONE, 1.08));
      const veins = Math.round(left * 5);
      for (let i = 0; i < veins; i++) {
        const x = cx + (r(i) - 0.5) * 0.5 * s;
        const y = 0.08 + r(i + 3) * 0.3 * s;
        p.box(x - 0.05, y, cz + 0.3 * s - 0.01, x + 0.05, y + 0.05, cz + 0.3 * s + 0.02, i % 2 ? 0xd8b84a : 0xc87a4a);
      }
      break;
    }
    default:
      p.box(cx - 0.15, 0, cz - 0.15, cx + 0.15, 0.2, cz + 0.15, 0x8a8a6a);
  }
  return p.m;
}

// ------------------------------------------------------------------ farm plots
function plot(t: SnapThing): PolyMesh {
  const p = new Poly();
  const tiles = parseTiles(t.sub);
  const rented = !!t.owner;
  tiles.forEach((tile, i) => {
    // 2D draws each square centred on (x + col*16, y + row*16).
    const cx = (t.x + (i % PLOT_W) * T) / T;
    const cz = (t.y + Math.floor(i / PLOT_W) * T) / T;
    const soil: Rgb = rented ? (tile.wet ? 0x4a3322 : 0x6b4a2e) : 0x7a5a3a;
    p.box(cx - 0.47, 0, cz - 0.47, cx + 0.47, 0.05, cz + 0.47, soil);
    // Furrows.
    for (const dz of [-0.3, 0, 0.3]) p.box(cx - 0.42, 0.05, cz + dz - 0.05, cx + 0.42, 0.09, cz + dz + 0.05, tint(soil, 1.15));
    const crop = tile.crop;
    if (!crop) return;
    const c = CROPS[crop];
    const stage = tile.stage;
    if (stage <= 0) {
      p.box(cx - 0.1, 0.05, cz - 0.06, cx + 0.1, 0.12, cz + 0.06, 0x4a3520);
      p.box(cx - 0.015, 0.12, cz - 0.015, cx + 0.015, 0.2, cz + 0.015, 0x6e8a3a);
      return;
    }
    const ripe = stage >= RIPE;
    if (crop === "wheat" || crop === "barley" || crop === "flax" || crop === "hops") {
      // A dense stand of stalks in rows (hops climb poles); heads or cones when ripe.
      const hops = crop === "hops";
      const h = (hops ? 0.35 : 0.18) + stage * (hops ? 0.24 : 0.17);
      const spots = hops ? [[-0.22, 0], [0.22, 0]] : [-0.3, -0.1, 0.1, 0.3].flatMap((dz) => [-0.32, -0.16, 0, 0.16, 0.32].map((dx) => [dx, dz]));
      spots.forEach(([dx, dz], n) => {
        const x = cx + dx! + (hash3(i, n, 1, 3) - 0.5) * 0.05;
        const z = cz + dz! + (hash3(i, n, 2, 3) - 0.5) * 0.05;
        const hh = h * (0.85 + hash3(i, n, 3, 3) * 0.3);
        if (hops) {
          p.box(x - 0.025, 0.05, z - 0.025, x + 0.025, hh + 0.2, z + 0.025, 0x8a6a42);
          p.box(x - 0.12, 0.1, z - 0.1, x + 0.12, hh, z + 0.1, c.leaf);
          if (ripe) for (let k = 0; k < 3; k++) p.box(x - 0.14 + k * 0.1, hh * (0.4 + k * 0.2), z + 0.1, x - 0.08 + k * 0.1, hh * (0.4 + k * 0.2) + 0.08, z + 0.14, c.fruit);
          return;
        }
        p.box(x - 0.022, 0.05, z - 0.022, x + 0.022, hh, z + 0.022, c.leaf);
        if (ripe) p.box(x - 0.04, hh - 0.12, z - 0.04, x + 0.04, hh + 0.03, z + 0.04, c.fruit);
        else if (stage >= 2) p.box(x - 0.03, hh - 0.08, z - 0.03, x + 0.03, hh, z + 0.03, tint(c.leaf, 1.15));
      });
      return;
    }
    // Leafy crops: four plants per square, leaves fanning out and growing each stage; the crop shows when ripe.
    const s = 0.07 + stage * 0.05;
    const leafH = 0.07 + stage * 0.06;
    for (const [dx, dz] of [[-0.22, -0.2], [0.22, -0.2], [-0.22, 0.2], [0.22, 0.2]] as const) {
      const x = cx + dx;
      const z = cz + dz;
      if (ripe && crop === "cabbage") {
        p.box(x - s, 0.05, z - s, x + s, 0.05 + s * 1.2, z + s, c.leaf);
        p.box(x - s * 0.7, 0.05 + s * 0.3, z - s * 0.7, x + s * 0.7, 0.07 + s * 1.5, z + s * 0.7, c.fruit);
        continue;
      }
      for (let k = 0; k < 3; k++) {
        const a = (k / 3) * Math.PI * 2 + 0.5;
        const lx = x + Math.cos(a) * s * 0.45;
        const lz = z + Math.sin(a) * s * 0.45;
        p.box(lx - s * 0.4, 0.05, lz - s * 0.4, lx + s * 0.4, 0.05 + leafH, lz + s * 0.4, tint(c.leaf, 0.9 + k * 0.08));
      }
      if (ripe) p.box(x - 0.06, 0.05, z - 0.05, x + 0.06, 0.13, z + 0.05, c.fruit);
    }
  });
  // A little sign post at the corner (rented plots show it's someone's).
  const sx = t.x / T - 0.75;
  const sz = t.y / T - 0.2;
  p.box(sx - 0.03, 0, sz - 0.03, sx + 0.03, 0.45, sz + 0.03, 0x6a4a2a);
  p.box(sx - 0.2, 0.3, sz - 0.02, sx + 0.2, 0.5, sz + 0.03, rented ? 0xc89a5a : 0xd8b84a);
  return p.m;
}

// ------------------------------------------------------------------ furniture
function furniture(t: SnapThing, uvOf: UvOf): BuiltThing {
  const piece = pieceOf(t.sub);
  if (!piece) return { poly: null, tiles: null };
  if (piece.layer === "wall") {
    // A trophy on a wooden plaque, hung on the back wall above where it was placed.
    const p = new Poly();
    const cx = t.x / T + 0.5;
    const z = t.y / T + 0.06;
    p.box(cx - 0.3, 1.1, z - 0.04, cx + 0.3, 1.7, z + 0.04, 0x3a2410, "");
    p.box(cx - 0.24, 1.16, z + 0.04, cx + 0.24, 1.64, z + 0.07, 0x7a4e26, "");
    p.box(cx - 0.1, 1.3, z + 0.07, cx + 0.1, 1.5, z + 0.18, 0xd8c8a8, "");
    return { poly: p.m, tiles: null };
  }
  const m: MeshArrays = { pos: [], uv: [], col: [], idx: [] };
  const flat = piece.layer === "floor";
  const h = flat ? 0.012 : FURNITURE_HEIGHT;
  const i = flat ? 0 : 0.04;
  piece.frames.forEach((frame, n) => {
    if (frame < 0) return;
    const uv = uvOf(frame + 1); // frames are of the rpg sheet (gid = frame + 1)
    if (!uv) return;
    const x0 = t.x / T + (n % piece.w);
    const z0 = t.y / T + Math.floor(n / piece.w);
    const x1 = x0 + 1;
    const z1 = z0 + 1;
    quad(m, [[x0 + i, h, z1 - i], [x1 - i, h, z1 - i], [x1 - i, h, z0 + i], [x0 + i, h, z0 + i]], uv, 1);
    if (!flat) quad(m, [[x0 + i, 0, z1 - i], [x1 - i, 0, z1 - i], [x1 - i, h, z1 - i], [x0 + i, h, z1 - i]], uv, 0.7);
  });
  const light = t.sub === "candle_stand" ? { x: t.x / T + 0.5, z: t.y / T + 0.5, radius: 2, strength: 0.85, flicker: 0.12 } : undefined;
  return { poly: null, tiles: m, light };
}

function quad(m: MeshArrays, c: [number, number, number][], uv: readonly [number, number, number, number], shade: number) {
  const base = m.pos.length / 3;
  for (const p of c) m.pos.push(p[0], p[1], p[2]);
  const [u0, v0, u1, v1] = uv;
  m.uv.push(u0, v1, u1, v1, u1, v0, u0, v0);
  for (let k = 0; k < 4; k++) m.col.push(shade, shade, shade);
  m.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

// ------------------------------------------------------------------ dishes
function dish(t: SnapThing): PolyMesh {
  const p = new Poly();
  const cx = t.x / T;
  const cz = t.y / T;
  // Dishes sit on tables (2D draws them a little above their spot), so lift them to table height.
  const y = FURNITURE_HEIGHT + 0.01;
  if (t.sub === "ale") {
    p.box(cx - 0.08, y, cz - 0.08, cx + 0.08, y + 0.2, cz + 0.08, 0x8a5a2a);
    p.box(cx - 0.07, y + 0.2, cz - 0.07, cx + 0.07, y + 0.24, cz + 0.07, 0xf4ecdc);
    p.box(cx + 0.08, y + 0.05, cz - 0.02, cx + 0.12, y + 0.15, cz + 0.02, 0x6a4a2a);
    return p.m;
  }
  p.box(cx - 0.2, y, cz - 0.16, cx + 0.2, y + 0.03, cz + 0.16, 0xe8e0d0);
  if (t.sub) {
    let hsh = 0;
    for (const ch of t.sub) hsh = (hsh * 31 + ch.charCodeAt(0)) >>> 0;
    const foods: Rgb[] = [0xb8682a, 0xd8a050, 0x8a4a2a, 0xe8c070, 0x9a6a3a, 0xc85a3a];
    const food = foods[hsh % foods.length]!;
    p.box(cx - 0.12, y + 0.03, cz - 0.09, cx + 0.12, y + 0.11, cz + 0.09, food);
    p.box(cx - 0.07, y + 0.11, cz - 0.05, cx + 0.05, y + 0.15, cz + 0.05, tint(food, 1.15));
  }
  return p.m;
}

// ------------------------------------------------------------------ camps
function camp(t: SnapThing): BuiltThing {
  // 2D: the tent at (x, y), its fire 16 px to the right. An A-frame canvas tent, door to the front.
  const p = new Poly();
  const cx = t.x / T;
  const z0 = t.y / T - 0.55;
  const z1 = t.y / T + 0.5;
  const w = 0.58;
  const h = 0.9;
  const canvas: Rgb = 0xc8b48a;
  p.quadOut([cx - w, 0, z0], [cx - w, 0, z1], [cx, h, z1], [cx, h, z0], tint(canvas, 0.86), [-1, 0.65, 0]);
  p.quadOut([cx + w, 0, z0], [cx + w, 0, z1], [cx, h, z1], [cx, h, z0], canvas, [1, 0.65, 0]);
  p.triOut([cx - w, 0, z1], [cx + w, 0, z1], [cx, h, z1], tint(canvas, 1.08), [0, 0, 1]);
  p.triOut([cx - w, 0, z0], [cx + w, 0, z0], [cx, h, z0], tint(canvas, 0.8), [0, 0, -1]);
  // The open door flap, the ridge pole and two pegs.
  p.triOut([cx - 0.22, 0, z1 + 0.01], [cx + 0.22, 0, z1 + 0.01], [cx, h * 0.62, z1 + 0.01], 0x3a2a1a, [0, 0, 1]);
  p.box(cx - 0.03, 0, z1 + 0.01, cx + 0.03, h + 0.12, z1 + 0.06, 0x6a4a2a);
  p.box(cx - 0.03, h - 0.02, z0 - 0.04, cx + 0.03, h + 0.03, z1 + 0.04, 0x6a4a2a);
  for (const sx of [-1, 1]) p.box(cx + sx * (w + 0.12) - 0.03, 0, z1 - 0.03, cx + sx * (w + 0.12) + 0.03, 0.1, z1 + 0.03, 0x8a6a42);
  const fx = Math.floor(t.x / T) + 1;
  const fz = Math.floor(t.y / T);
  const fire = buildProps([{ kind: "campfire", x: fx, z: fz }]);
  return { poly: merge(p.m, fire), tiles: null, light: { x: fx + 0.5, z: fz + 0.5, radius: 4.5, strength: 1, flicker: 0.1 } };
}

function merge(a: PolyMesh, b: PolyMesh): PolyMesh {
  const base = a.pos.length / 3;
  a.pos.push(...b.pos);
  a.col.push(...b.col);
  a.nrm.push(...b.nrm);
  for (const i of b.idx) a.idx.push(i + base);
  return a;
}
