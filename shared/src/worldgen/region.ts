/**
 * Generated regions of the endless world (docs/WORLDS_AND_KINGDOMS.md). A region `r_<x>_<y>` is a
 * 96 × 96-tile map built from the world seed alone, so the server and every phone make the same
 * land without downloading it. North is y - 1, east is x + 1.
 *
 * Conventions (what the server and client can rely on):
 * - Edges are blocked (trees, rocks or water) except a 4-tile opening in the middle of each side.
 *   Each opening has a door zone (type "door", `to` = the neighbour region, `spot` = "from_n" /
 *   "from_s" / "from_e" / "from_w" on it) and an arrival point of that name 3 tiles inside.
 * - A dirt road joins the four openings through a crossing near the middle.
 * - Points of interest: points type "poi" named `poi_<kind>_<n>` (kind: camp, shrine, stones,
 *   ruins, hermit, cache, den), each inside an area zone (type "zone") with its own place name.
 * - Dungeon mouths: point type "dungeon_entry" named `dungeon_<n>`, a door zone on the same tile
 *   to `d_<x>_<y>_<n>_1` spot "entry", and an arrival point `dungeon_<n>_out` below it.
 * - Gathering spots `node_<kind>_<id>` (type `node_<kind>`, existing kinds only; the id is unique
 *   across the whole world), fishing/drinking banks `water_<n>` (type "water"), campfires.
 * - Zones type "spawn" (monsters may appear; prop `danger`) and type "kin" (Wildkin may appear;
 *   props `danger`, and `rare` = 1 at dens). What appears is decided on the server.
 * - Object order: area zones, then the region-wide zone, then doors, points, spawn/kin zones (so
 *   `zoneAt` finds a place's own zone before the region's).
 */
import { BIOMES, BIOME_IDS, NAME_ADJ_COMMON, isBiomeId, type BiomeDef, type BiomeId } from "./biomes.js";
import { MapBuilder, cheapestWay, floodFill, type TmjMap } from "./builder.js";
import { fbm, hash, hash01, hash3, pick, pickWeighted, randInt, rngFor, seedOf, valueNoise, type Rng, type WorldSeed } from "./random.js";
import { stampTown, townRect, type CapitalSpec } from "./town.js";
import { EDGE_SETS, LAVA_GIDS, SMALL_TREES, T, TREES, WALLS, paintTerrain, rpg, type TreeKind, type WallStyle } from "./tiles.js";

export const REGION_SIZE = 96;
/** The 4-tile opening in the middle of each edge (tiles 46..49). */
export const OPENING = { from: 46, to: 49 } as const;
export type Side = "n" | "s" | "e" | "w";
export const SIDES: readonly Side[] = ["n", "s", "e", "w"];
export const OPPOSITE: Record<Side, Side> = { n: "s", s: "n", e: "w", w: "e" };
const STEP: Record<Side, readonly [number, number]> = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] };

// ---------------------------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------------------------

/** Farthest region coordinate the generator accepts (keeps every id a safe integer). */
export const MAX_COORD = 99_999;

export const regionName = (rx: number, ry: number): string => `r_${rx}_${ry}`;

/** "r_3_-2" → { rx: 3, ry: -2 }; null unless the name is exactly in that form. */
export function parseRegionName(name: string): { rx: number; ry: number } | null {
  const m = /^r_(-?\d{1,5})_(-?\d{1,5})$/.exec(name);
  if (!m) return null;
  const rx = Number(m[1]);
  const ry = Number(m[2]);
  if (Math.abs(rx) > MAX_COORD || Math.abs(ry) > MAX_COORD || regionName(rx, ry) !== name) return null;
  return { rx, ry };
}
export const isRegionName = (name: string): boolean => parseRegionName(name) !== null;

/** The region next door on one side. */
export function neighbourName(rx: number, ry: number, side: Side): string {
  const [dx, dy] = STEP[side];
  return regionName(rx + dx, ry + dy);
}

/** The arrival point you appear at when you come in over this side ("from_n" = the north opening). */
export const arrivalName = (side: Side): string => `from_${side}`;

/** One number per region, unique for |x|, |y| <= MAX_COORD (zig-zag + Cantor pairing). */
export function regionKey(rx: number, ry: number): number {
  const a = rx >= 0 ? 2 * rx : -2 * rx - 1;
  const b = ry >= 0 ? 2 * ry : -2 * ry - 1;
  return ((a + b) * (a + b + 1)) / 2 + b;
}

// ---------------------------------------------------------------------------------------------
// Biomes and climate
// ---------------------------------------------------------------------------------------------

/** Lets the realm rules limit which biomes a region may have (e.g. a kingdom's own lands). */
export type BiomeRule = (rx: number, ry: number) => readonly string[] | null | undefined;
let biomeRule: BiomeRule | null = null;
let ruleVersion = 0;
/** Set (or clear) the biome rule. Generated maps made before are forgotten (see generateMap). */
export function setBiomeRule(rule: BiomeRule | null) {
  biomeRule = rule;
  ruleVersion++;
}
/** Lets the realm rules make a region a kingdom's capital (a walled town in its middle). */
export type CapitalRule = (rx: number, ry: number) => CapitalSpec | null | undefined;
let capitalRule: CapitalRule | null = null;
/** Set (or clear) the capital rule. Generated maps made before are forgotten (see generateMap). */
export function setCapitalRule(rule: CapitalRule | null) {
  capitalRule = rule;
  ruleVersion++;
}
/** The capital standing in this region, if any. */
export const capitalOf = (rx: number, ry: number): CapitalSpec | null => capitalRule?.(rx, ry) ?? null;

/** Changes whenever the biome or capital rule does (for caches). */
export const biomeRuleVersion = (): number => ruleVersion;

export interface Climate {
  /** Temperature, moisture, elevation, strangeness: 0..1. */
  t: number;
  m: number;
  e: number;
  w: number;
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** The climate of a region: smooth noise over the region grid (the north is colder). */
export function climateAt(worldSeed: WorldSeed, rx: number, ry: number): Climate {
  const S = seedOf(worldSeed);
  const stretch = (v: number, k: number) => (v - 0.5) * k + 0.5;
  const t = clamp01(stretch(fbm(hash(S, 101), rx / 3.4, ry / 3.4, 2), 1.7) + ry * 0.04);
  const m = clamp01(stretch(fbm(hash(S, 102), rx / 3.1, ry / 3.1, 2), 1.9));
  const e = clamp01(stretch(fbm(hash(S, 103), rx / 2.8, ry / 2.8, 2), 1.9));
  const w = clamp01(stretch(fbm(hash(S, 104), rx / 2.3, ry / 2.3, 2), 1.7));
  return { t, m, e, w };
}

/** The biome whose ideal climate is nearest (among the allowed ones, if a rule limits them). */
export function biomeFor(c: Climate, allowed: readonly BiomeId[] = BIOME_IDS): BiomeId {
  let best: BiomeId = allowed[0] ?? "meadow";
  let bestD = Infinity;
  for (const id of allowed) {
    const k = BIOMES[id].climate;
    const d = 1.4 * (c.t - k.t) ** 2 + 1.2 * (c.m - k.m) ** 2 + (c.e - k.e) ** 2 + 1.3 * (c.w - k.w) ** 2;
    if (d < bestD) {
      bestD = d;
      best = id;
    }
  }
  return best;
}

/** How dangerous a region is: 0 at the Vale, one step more every ~1.5 regions out, at most 12. */
export function dangerAt(rx: number, ry: number): number {
  return Math.min(12, Math.floor(Math.sqrt(rx * rx + ry * ry) / 1.5));
}

export interface RegionInfo {
  name: string;
  rx: number;
  ry: number;
  biome: BiomeId;
  danger: number;
  /** "Whispering Thicket (Forest)". */
  title: string;
  /** "Whispering Thicket". */
  placeName: string;
  climate: Climate;
  /** How many dungeon mouths (0..2). */
  dungeons: number;
  /** The kingdom's capital town, if this region holds one. */
  capital: CapitalSpec | null;
}

/** What a region is, without building it (cheap). */
export function regionAt(worldSeed: WorldSeed, rx: number, ry: number): RegionInfo {
  const S = seedOf(worldSeed);
  const climate = climateAt(S, rx, ry);
  const ruled = biomeRule?.(rx, ry)?.filter(isBiomeId);
  const biome = biomeFor(climate, ruled && ruled.length ? ruled : BIOME_IDS);
  const B = BIOMES[biome];
  const r = rngFor(S, rx, ry, 7);
  const adjs = [...B.names.adj, ...B.names.adj, ...NAME_ADJ_COMMON];
  const noun = pick(r, B.names.noun);
  let adj = pick(r, adjs);
  if (noun.includes(adj)) adj = pick(r, B.names.adj);
  const capital = capitalOf(rx, ry);
  const placeName = capital ? capital.name : `${adj} ${noun}`;
  const roll = hash01(S, rx, ry, 31);
  const dungeons = roll < 0.35 ? 0 : roll < 0.82 ? 1 : 2;
  return { name: regionName(rx, ry), rx, ry, biome, danger: dangerAt(rx, ry), title: `${placeName} (${B.name})`, placeName, climate, dungeons, capital };
}

/** Law in the land: far out it is lawless. (The realm rules may know better per kingdom.) */
export const dangerWord = (danger: number): "dangerous" | "lawless" => (danger >= 6 ? "lawless" : "dangerous");

/** What kind of dungeon lies behind mouth n of a region (crypt, cave or ruined keep). */
export type DungeonTheme = "crypt" | "cave" | "keep";
export function dungeonThemeOf(worldSeed: WorldSeed, rx: number, ry: number, n: number): DungeonTheme {
  const S = seedOf(worldSeed);
  const biome = regionAt(S, rx, ry).biome;
  const rocky: BiomeId[] = ["badlands", "highlands", "volcanic", "snowfields", "tundra", "crystalBarrens", "desert"];
  const r = rngFor(S, rx, ry, n, 41);
  if (rocky.includes(biome)) return pickWeighted(r, [["cave", 6], ["crypt", 2], ["keep", 1]]);
  if (biome === "swamp" || biome === "mushroomGrove") return pickWeighted(r, [["crypt", 4], ["cave", 3], ["keep", 1]]);
  return pickWeighted(r, [["crypt", 3], ["keep", 3], ["cave", 2]]);
}
export const THEME_WALLS: Record<DungeonTheme, WallStyle> = { crypt: "grey", cave: "brown", keep: "beige" };

// ---------------------------------------------------------------------------------------------
// Building a region
// ---------------------------------------------------------------------------------------------

export interface GeneratedRegion {
  tmj: TmjMap;
  info: RegionInfo;
}

export const POI_KINDS = ["camp", "shrine", "stones", "ruins", "hermit", "cache", "den"] as const;
export type PoiKind = (typeof POI_KINDS)[number];
const POI_NAMES: Record<PoiKind, string> = {
  camp: "Abandoned Camp", shrine: "Wayside Shrine", stones: "Standing Stones", ruins: "Old Ruins",
  hermit: "Hermit's Hut", cache: "Hidden Cache", den: "Wildkin Den",
};

/** Value at a fraction of a sorted copy (so "cover 30%" means 30% of this region). */
function quantile(values: Float64Array, q: number): number {
  const s = Float64Array.from(values).sort();
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * s.length)))]!;
}

/** Multi-source distance (4 directions) from the marked tiles, capped. */
function distanceFrom(W: number, H: number, src: Uint8Array, cap: number): Uint8Array {
  const d = new Uint8Array(W * H).fill(cap);
  const q = new Int32Array(W * H);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < W * H; i++) {
    if (!src[i]) continue;
    d[i] = 0;
    q[tail++] = i;
  }
  while (head < tail) {
    const i = q[head++]!;
    const nd = d[i]! + 1;
    if (nd >= cap) continue;
    const x = i % W;
    for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) {
      if (j < 0 || j >= W * H || d[j]! <= nd) continue;
      d[j] = nd;
      q[tail++] = j;
    }
  }
  return d;
}

export function generateRegion(worldSeed: WorldSeed, rx: number, ry: number): GeneratedRegion {
  const S = seedOf(worldSeed);
  const info = regionAt(S, rx, ry);
  const B: BiomeDef = BIOMES[info.biome];
  const W = REGION_SIZE;
  const H = REGION_SIZE;
  const N = W * H;
  const m = new MapBuilder(W, H);
  const r: Rng = rngFor(S, rx, ry, 1000);
  const ox = rx * W;
  const oy = ry * H;
  const idx = (x: number, y: number) => y * W + x;
  // Per-tile dice (stable whatever else changes).
  const dice = (x: number, y: number, k: number) => hash3(S, ox + x, oy + y, k) / 4294967296;
  const field = (k: number, scale: number) => {
    const out = new Float64Array(N);
    const seed = hash(S, k);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) out[idx(x, y)] = fbm(seed, (ox + x) / scale, (oy + y) / scale, 3);
    return out;
  };
  const setOf = (name: keyof typeof EDGE_SETS) => EDGE_SETS[name];
  const putGround = (x: number, y: number, gid: number) => m.put("ground", x, y, gid);

  // ---- arrivals and openings ----
  const MID = 47; // arrival column/row (the opening is 46..49)
  const arrival: Record<Side, [number, number]> = { n: [MID, 3], s: [MID, H - 4], w: [3, MID], e: [W - 4, MID] };
  const inOpening = (x: number, y: number, depth: number) =>
    (x >= OPENING.from && x <= OPENING.to && (y < depth || y >= H - depth)) || (y >= OPENING.from && y <= OPENING.to && (x < depth || x >= W - depth));

  // ---- the road: straight in from each opening, then winding to a crossing near the middle ----
  const road = new Uint8Array(N);
  const brush = (cx: number, cy: number) => {
    for (let dy = 0; dy <= 1; dy++) for (let dx = 0; dx <= 1; dx++) if (m.inside(cx + dx, cy + dy)) road[idx(cx + dx, cy + dy)] = 1;
  };
  const line = (x0: number, y0: number, x1: number, y1: number) => {
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) * 2 + 1;
    for (let i = 0; i <= steps; i++) brush(Math.round(x0 + ((x1 - x0) * i) / steps), Math.round(y0 + ((y1 - y0) * i) / steps));
  };
  const cap = info.capital;
  const town = cap ? townRect(W, H) : null;
  /** Inside the capital's town (grown by a margin)? */
  const inTown = (x: number, y: number, margin: number) => !!town && x >= town.x0 - margin && x <= town.x1 + margin && y >= town.y0 - margin && y <= town.y1 + margin;
  const randomHub = { x: 48 + randInt(r, -8, 8), y: 48 + randInt(r, -8, 8) };
  const hub = cap ? { x: 47, y: 47 } : randomHub;
  for (const side of SIDES) {
    const vertical = side === "n" || side === "s";
    const along = (t: number): [number, number] => (side === "n" ? [0, t] : side === "s" ? [0, H - 1 - t] : side === "w" ? [t, 0] : [W - 1 - t, 0]);
    for (let t = 0; t <= 8; t++) {
      const [ax, ay] = along(t);
      for (const c of [46, 48]) {
        if (vertical) brush(c, ay);
        else brush(ax, c);
      }
    }
    const [sx0, sy0] = along(8);
    let px = vertical ? 47 : sx0;
    let py = vertical ? sy0 : 47;
    for (let k = 1; k <= 4; k++) {
      const f = k / 4;
      const wobble = k < 4 ? (r() - 0.5) * 14 : 0;
      const jitter = cap ? 0 : wobble; // capitals: straight roads to the town gates
      const nx = px + (hub.x - px) * f + (vertical ? jitter : 0);
      const ny = py + (hub.y - py) * f + (vertical ? 0 : jitter);
      line(Math.round(px), Math.round(py), Math.round(nx), Math.round(ny));
      px = nx;
      py = ny;
    }
  }
  const roadDist = distanceFrom(W, H, road, 8);

  // ---- the border band (2..4 tiles deep, wavy) ----
  const border = new Uint8Array(N);
  const depthSeed = hash(S, rx, ry, 51);
  const depth = (side: number, along: number) => 2 + Math.floor(valueNoise(depthSeed + side, along / 5, 0) * 2.999);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const b = y < depth(0, x) || y >= H - depth(1, x) || x < depth(2, y) || x >= W - depth(3, y);
      if (b && !inOpening(x, y, 9)) border[idx(x, y)] = 1;
    }
  }

  // ---- ground ----
  const G = B.ground;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const d = dice(x, y, 1);
      const list = d < G.detailChance ? G.detail : d < G.detailChance + G.altChance ? G.alt : G.main;
      putGround(x, y, rpg(list[Math.floor(dice(x, y, 2) * list.length)]!));
    }
  }

  // ---- water: lakes (and the sea on the coast) ----
  const water = new Uint8Array(N);
  const beach = new Uint8Array(N);
  if (B.sea) {
    const corner = hash(S, rx, ry, 61) % 4;
    const cx = corner & 1 ? W - 1 : 0;
    const cy = corner & 2 ? H - 1 : 0;
    const seaSeed = hash(S, 62);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const v = Math.abs(x - cx) + Math.abs(y - cy) + (fbm(seaSeed, (ox + x) / 10, (oy + y) / 10, 3) - 0.5) * 22;
        if (v < 44 && roadDist[idx(x, y)]! > 2 && !inTown(x, y, 3)) water[idx(x, y)] = 1;
        else if (v < 51) beach[idx(x, y)] = 1;
      }
    }
  }
  if (B.water !== "none" && B.waterAmount > 0) {
    const fW = field(21, 13);
    const thr = quantile(fW, 1 - B.waterAmount);
    for (let y = 6; y < H - 6; y++) {
      for (let x = 6; x < W - 6; x++) {
        const i = idx(x, y);
        if (fW[i]! > thr && roadDist[i]! > 2 && Math.abs(x - hub.x) + Math.abs(y - hub.y) > 6 && !inTown(x, y, 3)) water[i] = 1;
      }
    }
  }

  // ---- patches of a second ground (and the beach) ----
  if (B.patch || B.sea) {
    const fP = field(22, 9);
    const thr = B.patch ? quantile(fP, 1 - B.patch.amount) : 2;
    const patchSet = setOf(B.sea ? "SAND" : B.patch!.set);
    const wet = distanceFrom(W, H, water, 3);
    paintTerrain(W, H, (x, y) => {
      const i = idx(x, y);
      if (roadDist[i]! < 2 || wet[i]! < 1 || inTown(x, y, 1)) return false;
      return beach[i] === 1 || (B.sea && wet[i]! < 2) || (!B.sea && fP[i]! > thr);
    }, patchSet, putGround);
    if (B.sea && B.patch && B.patch.set !== "SAND") {
      const thr2 = quantile(fP, 1 - B.patch.amount);
      paintTerrain(W, H, (x, y) => roadDist[idx(x, y)]! >= 2 && wet[idx(x, y)]! >= 3 && !beach[idx(x, y)] && fP[idx(x, y)]! > thr2, setOf(B.patch.set), putGround);
    }
  }
  const isWater = paintTerrain(W, H, (x, y) => water[idx(x, y)] === 1, setOf(B.waterSet), putGround, (x, y) => {
    const i = idx(x, y);
    return roadDist[i]! > 2 && x > 5 && y > 5 && x < W - 6 && y < H - 6 && Math.abs(x - hub.x) + Math.abs(y - hub.y) > 6 && !inTown(x, y, 3);
  });
  const isSea = (x: number, y: number) => B.sea && isWater(x, y);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (isWater(x, y)) m.solid(x, y);
  // Things floating on the water.
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      if (!isWater(x, y) || !isWater(x - 1, y) || !isWater(x + 1, y) || !isWater(x, y - 1) || !isWater(x, y + 1)) continue;
      if (isSea(x, y) && dice(x, y, 9) < 0.012) m.put("decor", x, y, rpg(T.seaRocks[Math.floor(dice(x, y, 10) * T.seaRocks.length)]!));
      else if (!isSea(x, y) && B.waterDecor.length && dice(x, y, 9) < 0.07) m.put("decor", x, y, rpg(B.waterDecor[Math.floor(dice(x, y, 10) * B.waterDecor.length)]!));
    }
  }

  // ---- the road itself ----
  const isRoad = paintTerrain(W, H, (x, y) => road[idx(x, y)] === 1 && !isWater(x, y) && !inTown(x, y, 0), setOf(B.path), putGround);

  // ---- trees, rocks, bushes, flowers ----
  const treeKind = (x: number, y: number): TreeKind => {
    let total = 0;
    for (const [, w] of B.trees) total += w;
    let roll = dice(x, y, 6) * total;
    for (const [k, w] of B.trees) if ((roll -= w) < 0) return k;
    return B.trees[0]![0];
  };
  const busy = (x: number, y: number) => m.isSolid(x, y) || m.get("walls", x, y) !== 0 || m.get("furniture", x, y) !== 0;
  const tree = (x: number, y: number, kind: TreeKind) => {
    if (busy(x, y) || m.get("above", x, y - 1) || isWater(x, y)) return false;
    const t = TREES[kind];
    m.put("furniture", x, y, rpg(t.trunk), true);
    m.put("above", x, y - 1, rpg(t.top));
    return true;
  };
  const rockAt = (x: number, y: number, list: readonly number[]) => {
    if (busy(x, y) || isWater(x, y) || !list.length) return false;
    m.put("furniture", x, y, rpg(list[Math.floor(dice(x, y, 7) * list.length)]!), true);
    return true;
  };
  const smallTree = (x: number, y: number) => {
    if (busy(x, y) || isWater(x, y) || !B.smallTrees.length) return false;
    let total = 0;
    for (const [, w] of B.smallTrees) total += w;
    let roll = dice(x, y, 8) * total;
    let kind = B.smallTrees[0]![0];
    for (const [k, w] of B.smallTrees) if ((roll -= w) < 0) {
      kind = k;
      break;
    }
    m.put("furniture", x, y, rpg(SMALL_TREES[kind]), true);
    return true;
  };

  // The border: a wall of trees or rocks (every tile solid).
  const borderRocks = B.rocks.length ? B.rocks : T.greyRocks;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = idx(x, y);
      if (!border[i] || isWater(x, y)) continue;
      if (B.border === "trees") {
        if (!tree(x, y, treeKind(x, y)) && !smallTree(x, y)) rockAt(x, y, B.rocks.length ? B.rocks : T.mossRocks);
      } else if (dice(x, y, 11) < 0.15 && B.smallTrees.length) smallTree(x, y);
      else rockAt(x, y, borderRocks);
      m.solid(x, y);
    }
  }

  // The land inside.
  const fF = field(23, 11);
  const thrF = quantile(fF, 1 - B.forestCover);
  const fR = field(24, 7);
  const nearHub = (x: number, y: number, d: number) => Math.abs(x - hub.x) <= d && Math.abs(y - hub.y) <= d;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = idx(x, y);
      if (border[i] || isWater(x, y) || isRoad(x, y) || nearHub(x, y, 3) || inOpening(x, y, 12) || inTown(x, y, 2)) continue;
      const nearRoad = roadDist[i]! < 2;
      const d = dice(x, y, 3);
      const wood = fF[i]! > thrF;
      if (!nearRoad && wood && d < B.treeDensity) tree(x, y, treeKind(x, y));
      else if (!nearRoad && wood && d < B.treeDensity + 0.06) smallTree(x, y);
      else if (!nearRoad && !wood && d < B.treeDensity * 0.04) tree(x, y, treeKind(x, y));
      else if (!nearRoad && d > 0.5 && dice(x, y, 4) < B.rockDensity * (fR[i]! > 0.62 ? 4 : 0.6)) rockAt(x, y, B.rocks);
      else if (!nearRoad && d > 0.5 && dice(x, y, 5) < B.bushDensity) rockAt(x, y, B.bushes);
      else if (!busy(x, y) && B.flowers.length && dice(x, y, 12) < B.flowerDensity * (wood ? 0.6 : 1)) m.put("decor", x, y, rpg(B.flowers[Math.floor(dice(x, y, 13) * B.flowers.length)]!));
    }
  }

  // ---- the capital's town ----
  const required: [number, number][] = [];
  if (cap && town) required.push(...stampTown(m, cap, rngFor(S, rx, ry, 1200), town.x0, town.y0).required);

  // ---- openings, doors and arrival points ----
  for (const side of SIDES) {
    for (let a = OPENING.from; a <= OPENING.to; a++) {
      for (let t = 0; t <= 6; t++) {
        const [x, y] = side === "n" ? [a, t] : side === "s" ? [a, H - 1 - t] : side === "w" ? [t, a] : [W - 1 - t, a];
        if (!isWater(x, y)) m.clearTile(x, y);
        if (t <= 1) required.push([x, y]);
      }
    }
    const [ax, ay] = arrival[side];
    m.point(arrivalName(side), "arrival", ax, ay);
    required.push([ax, ay]);
    const props = { to: neighbourName(rx, ry, side), spot: arrivalName(OPPOSITE[side]) };
    if (side === "n") m.zone(`exit_n`, "door", OPENING.from, 0, 4, 2, props, "door");
    if (side === "s") m.zone(`exit_s`, "door", OPENING.from, H - 2, 4, 2, props, "door");
    if (side === "w") m.zone(`exit_w`, "door", 0, OPENING.from, 2, 4, props, "door");
    if (side === "e") m.zone(`exit_e`, "door", W - 2, OPENING.from, 2, 4, props, "door");
  }
  required.push([hub.x, hub.y]);
  // A signpost at the crossing.
  for (let k = 0; k < (cap ? 0 : 40); k++) {
    const x = hub.x + ((k % 7) - 3);
    const y = hub.y + (Math.floor(k / 7) - 3);
    if (!isRoad(x, y) && roadDist[idx(x, y)] === 1 && !busy(x, y) && !isWater(x, y) && !m.get("above", x, y)) {
      m.clearTile(x, y);
      m.put("furniture", x, y, rpg(T.signpost), true);
      break;
    }
  }

  // ---- sites for places (points of interest and dungeon mouths) ----
  const sites: { x: number; y: number; r: number }[] = [];
  const siteOk = (x: number, y: number, rad: number, minRoad: number) => {
    if (x - rad < 6 || y - rad < 6 || x + rad > W - 7 || y + rad > H - 7) return false;
    if (roadDist[idx(x, y)]! < minRoad || nearHub(x, y, rad + 5) || inTown(x, y, rad + 3)) return false;
    for (const side of SIDES) {
      const [ax, ay] = arrival[side];
      if (Math.abs(ax - x) <= rad + 8 && Math.abs(ay - y) <= rad + 8) return false;
    }
    for (const s of sites) if (Math.abs(s.x - x) <= s.r + rad + 4 && Math.abs(s.y - y) <= s.r + rad + 4) return false;
    for (let dy = -rad - 1; dy <= rad + 1; dy++) for (let dx = -rad - 1; dx <= rad + 1; dx++) {
      const i = idx(x + dx, y + dy);
      if (isWater(x + dx, y + dy) || isRoad(x + dx, y + dy) || border[i]) return false;
    }
    return true;
  };
  const findSite = (rad: number, rs: Rng): { x: number; y: number } => {
    for (const minRoad of [4, 3, 2]) {
      for (let tries = 0; tries < 220; tries++) {
        const x = randInt(rs, 8, W - 9);
        const y = randInt(rs, 8, H - 9);
        if (siteOk(x, y, rad, minRoad)) return { x, y };
      }
    }
    // Last resort: scan outwards from the middle.
    for (let ring = 0; ring < W / 2; ring++) {
      for (let dy = -ring; dy <= ring; dy++) for (let dx = -ring; dx <= ring; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        if (siteOk(48 + dx, 48 + dy, rad, 1)) return { x: 48 + dx, y: 48 + dy };
      }
    }
    return { x: 20, y: 20 };
  };
  const clearArea = (cx: number, cy: number, rad: number) => {
    for (let y = cy - rad; y <= cy + rad; y++) for (let x = cx - rad; x <= cx + rad; x++) if (!isWater(x, y)) m.clearTile(x, y);
  };

  // ---- dungeon mouths ----
  const dangerStr = dangerWord(info.danger);
  for (let n = 1; n <= info.dungeons; n++) {
    const site = findSite(3, rngFor(S, rx, ry, n, 71));
    sites.push({ ...site, r: 3 });
    const { x: cx, y: cy } = site;
    clearArea(cx, cy, 3);
    const theme = dungeonThemeOf(S, rx, ry, n);
    const w = WALLS[THEME_WALLS[theme]];
    const rows = [[w.TL, w.H, w.TR], [w.fUpL, w.fUp, w.fUpR], [w.fLoL, theme === "cave" ? T.darkDoor : T.darkArch, w.fLoR]];
    rows.forEach((row, k) => row.forEach((id, c) => m.put("walls", cx - 1 + c, cy - 2 + k, rpg(id), true)));
    m.open(cx, cy);
    if (theme === "cave") {
      for (const [dx, dy] of [[-2, -1], [-2, 0], [2, -1], [2, 0], [-1, -3], [0, -3], [1, -3], [-2, -2], [2, -2]] as const) rockAt(cx + dx, cy + dy, T.brownRocks);
    } else {
      for (const dx of [-2, 2]) {
        m.put("furniture", cx + dx, cy, rpg(T.pillarBase), true);
        m.put("above", cx + dx, cy - 1, rpg(T.pillarShaft));
        if (theme === "keep") m.put("above", cx + dx, cy - 2, rpg(T.pillarCap));
      }
      m.put("decor", cx - 1, cy + 1, rpg(theme === "crypt" ? T.skull : T.rubble));
    }
    const dname = `dungeon_${n}`;
    m.zone(dname, "door", cx, cy, 1, 1, { to: `d_${rx}_${ry}_${n}_1`, spot: "entry" }, "door");
    m.point(dname, "dungeon_entry", cx, cy);
    m.point(`${dname}_out`, "arrival", cx, cy + 2);
    m.zone(`area_${dname}`, "zone", cx - 3, cy - 3, 7, 7, { mood: "night", ambience: "wind", surface: "grass", name: `${theme === "cave" ? "Cave Mouth" : theme === "crypt" ? "Crypt Door" : "Ruined Keep"}`, danger: dangerStr }, "area");
    required.push([cx, cy], [cx, cy + 2]);
  }

  // ---- points of interest ----
  const rp = rngFor(S, rx, ry, 81);
  const poiCount = randInt(rp, 2, 6);
  const poiKinds: [PoiKind, number][] = [["camp", 3], ["shrine", 2], ["stones", 2], ["ruins", 2], ["hermit", 1], ["cache", 2], ["den", 1.5]];
  const pois: { kind: PoiKind; x: number; y: number; n: number }[] = [];
  let campfires = 0;
  let chests = 0;
  const campfire = (x: number, y: number) => {
    m.clearTile(x, y);
    m.put("decor", x, y, rpg(T.campfire), true);
    m.point(`campfire_${++campfires}`, "campfire", x, y);
  };
  const pillar = (x: number, y: number, broken: boolean) => {
    m.put("furniture", x, y, rpg(T.pillarBase), true);
    m.put("above", x, y - 1, rpg(T.pillarShaft));
    if (!broken) m.put("above", x, y - 2, rpg(T.pillarCap));
  };
  for (let n = 1; n <= poiCount; n++) {
    const kind = pickWeighted(rp, poiKinds);
    const site = findSite(4, rp);
    sites.push({ ...site, r: 4 });
    const { x: cx, y: cy } = site;
    clearArea(cx, cy, 4);
    const pr = rngFor(S, rx, ry, n, 91);
    if (kind === "camp") {
      const [tl, tr] = pr() < 0.5 ? [T.tentL, T.tentR] : [T.tentGreenL, T.tentGreenR];
      m.put("furniture", cx - 2, cy - 1, rpg(tl), true);
      m.put("furniture", cx - 1, cy - 1, rpg(tr), true);
      if (pr() < 0.6) {
        m.put("furniture", cx + 1, cy - 2, rpg(tl), true);
        m.put("furniture", cx + 2, cy - 2, rpg(tr), true);
      }
      campfire(cx, cy + 1);
      for (const [dx, dy] of [[3, 1], [-3, 2], [2, 3]] as const) if (pr() < 0.7) m.put("furniture", cx + dx, cy + dy, rpg(pick(pr, [T.barrel, T.crate, T.crate2])), true);
      m.put("decor", cx - 1, cy + 2, rpg(T.planks));
    } else if (kind === "shrine") {
      m.put("furniture", cx, cy - 1, rpg(T.altar), true);
      m.put("decor", cx - 1, cy - 1, rpg(T.orb));
      m.put("decor", cx + 1, cy - 1, rpg(T.flowers[0]));
      const ring = B.rocks.length ? B.rocks : T.mossRocks;
      for (const [dx, dy] of [[-3, -3], [0, -4], [3, -3], [-4, 0], [4, 0], [-3, 3], [3, 3]] as const) rockAt(cx + dx, cy + dy, ring);
    } else if (kind === "stones") {
      for (const [dx, dy] of [[-3, 0], [3, 0], [0, -3], [-2, -2], [2, -2], [-2, 2], [2, 2]] as const) pillar(cx + dx, cy + dy, pr() < 0.35);
      m.put("decor", cx, cy, rpg(T.brokenRocks));
    } else if (kind === "ruins") {
      const wall = (x0: number, y0: number, len: number, gap: number) => {
        for (let i = 0; i < len; i++) {
          if (i === gap || i === gap + 1 || pr() < 0.12) continue;
          m.put("walls", x0 + i, y0, rpg(i === 0 ? T.ruinBlock : pick(pr, T.ruinTop)), true);
          m.put("walls", x0 + i, y0 + 1, rpg(pick(pr, T.ruinLow)), true);
        }
      };
      wall(cx - 3, cy - 4, 7, -5);
      wall(cx - 3, cy + 2, 7, 2);
      pillar(cx - 3, cy, pr() < 0.5);
      pillar(cx + 3, cy, true);
      for (let k = 0; k < 6; k++) {
        const x = cx + randInt(pr, -2, 2);
        const y = cy + randInt(pr, -1, 1);
        if (!m.isSolid(x, y)) m.put("decor", x, y, rpg(pick(pr, [T.rubble, T.brokenRocks, T.rubble])));
      }
    } else if (kind === "hermit") {
      const g = [[T.gableTL, T.gableT, T.gableTR], [T.gableML, T.gableM, T.gableMR], [T.gableBL, T.gableB, T.gableBR]];
      for (let row = 0; row < 3; row++) for (let c = 0; c < 3; c++) m.put("walls", cx - 1 + c, cy - 3 + row, rpg(g[row]![c]!), true);
      for (let c = 0; c < 3; c++) {
        m.put("walls", cx - 1 + c, cy, rpg(c === 0 ? T.wallUpL : c === 2 ? T.wallUpR : T.wallUp), true);
        m.put("walls", cx - 1 + c, cy + 1, rpg(c === 0 ? T.wallLoL : c === 2 ? T.wallLoR : T.wallLo), true);
      }
      m.put("decor", cx, cy + 1, rpg(T.door));
      campfire(cx + 3, cy + 2);
      m.put("furniture", cx - 3, cy + 1, rpg(T.barrel), true);
      m.point(`poi_hermit_${n}_spot`, "npc_spot", cx, cy + 3);
    } else if (kind === "cache") {
      m.point(`chest_${++chests}`, "chest", cx, cy);
      m.put("decor", cx, cy, rpg(T.coins));
      m.put("decor", cx + 1, cy, rpg(pick(pr, T.gold)));
      for (const [dx, dy] of [[-1, -1], [1, -1]] as const) m.put("furniture", cx + dx, cy + dy, rpg(pick(pr, [T.crate, T.crate2, T.barrel])), true);
      const ring = B.rocks.length ? B.rocks : T.greyRocks;
      for (const [dx, dy] of [[-3, -2], [-2, -3], [2, -3], [3, -2], [3, 1], [-3, 1]] as const) rockAt(cx + dx, cy + dy, ring);
    } else {
      const ring = B.bushes.length ? B.bushes : B.rocks.length ? B.rocks : T.mossRocks;
      for (const [dx, dy] of [[-3, -2], [-2, -3], [0, -4], [2, -3], [3, -2], [-4, 0], [4, 0], [-3, 2], [3, 2]] as const) rockAt(cx + dx, cy + dy, ring);
      m.put("decor", cx, cy, rpg(T.rubble));
      m.zone(`kin_den_${n}`, "kin", cx - 4, cy - 4, 9, 9, { danger: info.danger, rare: 1 }, "spawn");
    }
    pois.push({ kind, x: cx, y: cy, n });
    m.point(`poi_${kind}_${n}`, "poi", cx, cy);
    m.zone(`area_poi_${n}`, "zone", cx - 4, cy - 4, 9, 9, { mood: kind === "ruins" || kind === "den" ? "night" : B.mood, ambience: kind === "camp" || kind === "hermit" ? "fire" : B.ambience, surface: "grass", name: POI_NAMES[kind], danger: dangerStr, poi: kind }, "area");
    required.push([cx, cy + 3]);
  }

  // ---- make sure every way in and out (and every place) can be walked to ----
  const [sx, sy] = arrival.n;
  const blockedCost = (i: number) => {
    const x = i % W;
    const y = (i - x) / W;
    if (border[i] && !inOpening(x, y, 9)) return Infinity;
    if (x === 0 || y === 0 || x === W - 1 || y === H - 1) return inOpening(x, y, 2) ? 1 : Infinity;
    if (!m.collision[i]) return 1;
    if (LAVA_GIDS.has(m.layers.ground[i]!)) return 400;
    if (isWater(x, y)) return 60;
    if (m.layers.walls[i]) return 80;
    return 4;
  };
  const carveTo = (tx: number, ty: number, reach: Uint8Array) => {
    for (const j of cheapestWay(W, H, reach, idx(tx, ty), blockedCost)) {
      const x = j % W;
      const y = (j - x) / W;
      if (isWater(x, y)) {
        m.put("ground", x, y, rpg(T.planks));
        m.put("decor", x, y, 0);
      }
      m.clearTile(x, y);
    }
  };
  for (let pass = 0; pass < 3; pass++) {
    let reach = floodFill(W, H, m.collision, [[sx, sy]]);
    let fixed = false;
    for (const [x, y] of required) {
      if (reach[idx(x, y)]) continue;
      carveTo(x, y, reach);
      reach = floodFill(W, H, m.collision, [[sx, sy]]);
      fixed = true;
    }
    if (!fixed) break;
  }
  const reach = floodFill(W, H, m.collision, [[sx, sy]]);

  // ---- gathering spots ----
  const key = regionKey(rx, ry);
  const reserved = (x: number, y: number) => {
    for (const side of SIDES) if (Math.abs(arrival[side][0] - x) <= 4 && Math.abs(arrival[side][1] - y) <= 4) return true;
    for (const s of sites) if (Math.abs(s.x - x) <= s.r + 1 && Math.abs(s.y - y) <= s.r + 1) return true;
    return nearHub(x, y, 3) || inOpening(x, y, 10) || inTown(x, y, 2);
  };
  const nodes: { x: number; y: number }[] = [];
  const rn = rngFor(S, rx, ry, 101);
  const openAround = (x: number, y: number) => {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (!reach[idx(x + dx, y + dy)] || m.isSolid(x + dx, y + dy)) return false;
    return true;
  };
  const likes = (kind: string, x: number, y: number) => {
    const i = idx(x, y);
    if (kind === "log") return fF[i]! > thrF - 0.04;
    if (kind === "ore") return fR[i]! > 0.55 || B.rockDensity > 0.02;
    if (kind === "mushroom") return fF[i]! > thrF - 0.08 || B.id === "mushroomGrove" || B.id === "swamp";
    return true;
  };
  for (const [kind, base] of B.nodes) {
    const count = Math.max(1, base + randInt(rn, -1, 1));
    const solid = kind === "log" || kind === "ore" || kind === "berry";
    let placed = 0;
    for (let tries = 0; tries < 4000 && placed < count; tries++) {
      const x = randInt(rn, 4, W - 5);
      const y = randInt(rn, 4, H - 5);
      const i = idx(x, y);
      if (!reach[i] || isRoad(x, y) || roadDist[i]! < 1 || reserved(x, y) || m.get("above", x, y) || m.get("walls", x, y)) continue;
      if (!openAround(x, y)) continue;
      if (tries < 2500 && !likes(kind, x, y)) continue;
      if (nodes.some((n) => Math.abs(n.x - x) + Math.abs(n.y - y) < 5)) continue;
      m.clearTile(x, y);
      nodes.push({ x, y });
      placed++;
      m.point(`node_${kind}_${1000 + key * 100 + nodes.length}`, `node_${kind}`, x, y);
      if (solid) m.solid(x, y);
    }
  }

  // ---- banks to fish and drink at ----
  if (B.water === "water") {
    const banks: [number, number][] = [];
    for (let y = 1; y < H - 1; y++) {
      for (let x = 1; x < W - 1; x++) {
        if (!isWater(x, y) || (x + y) % 2 || m.get("ground", x, y) === rpg(T.planks)) continue;
        const shore = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => reach[idx(x + dx!, y + dy!)] && !m.isSolid(x + dx!, y + dy!));
        if (shore) banks.push([x, y]);
      }
    }
    const step = Math.max(1, Math.ceil(banks.length / 60));
    let w = 0;
    for (let k = 0; k < banks.length; k += step) m.point(`water_${++w}`, "water", banks[k]![0], banks[k]![1]);
  }

  // ---- where monsters and Wildkin may appear ----
  const finalReach = floodFill(W, H, m.collision, [[sx, sy]]);
  const rs = rngFor(S, rx, ry, 111);
  const rects: { x: number; y: number; w: number; h: number }[] = [];
  const rectOk = (x: number, y: number, w: number, h: number, awayFromArrivals: number) => {
    if (x < 3 || y < 3 || x + w > W - 3 || y + h > H - 3) return false;
    const cx = x + w / 2;
    const cy = y + h / 2;
    for (const side of SIDES) if (Math.abs(arrival[side][0] - cx) < awayFromArrivals && Math.abs(arrival[side][1] - cy) < awayFromArrivals) return false;
    for (const o of rects) if (x < o.x + o.w && o.x < x + w && y < o.y + o.h && o.y < y + h) return false;
    if (town && x <= town.x1 && town.x0 < x + w && y <= town.y1 && town.y0 < y + h) return false;
    let open = 0;
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) if (finalReach[idx(xx, yy)]) open++;
    return open >= w * h * 0.5;
  };
  const spawnCount = 3 + Math.min(3, Math.floor(info.danger / 3)) + (rs() < 0.5 ? 1 : 0);
  let spawnN = 0;
  for (const p of pois) {
    if (p.kind !== "camp" && p.kind !== "ruins") continue;
    rects.push({ x: p.x - 4, y: p.y - 4, w: 9, h: 9 });
    m.zone(`spawn_${++spawnN}`, "spawn", p.x - 4, p.y - 4, 9, 9, { danger: info.danger + 1, poi: p.kind }, "spawn");
  }
  for (let tries = 0; tries < 400 && spawnN < spawnCount + 2; tries++) {
    const w = randInt(rs, 8, 13);
    const h = randInt(rs, 8, 13);
    const x = randInt(rs, 3, W - 3 - w);
    const y = randInt(rs, 3, H - 3 - h);
    if (!rectOk(x, y, w, h, 16)) continue;
    rects.push({ x, y, w, h });
    m.zone(`spawn_${++spawnN}`, "spawn", x, y, w, h, { danger: info.danger }, "spawn");
    if (spawnN >= spawnCount) break;
  }
  const kinCount = 2 + (rs() < 0.5 ? 1 : 0);
  let kinN = 0;
  for (let tries = 0; tries < 400 && kinN < kinCount; tries++) {
    const w = randInt(rs, 10, 15);
    const h = randInt(rs, 10, 15);
    const x = randInt(rs, 3, W - 3 - w);
    const y = randInt(rs, 3, H - 3 - h);
    if (!rectOk(x, y, w, h, 10)) continue;
    rects.push({ x, y, w, h });
    m.zone(`kin_${++kinN}`, "kin", x, y, w, h, { danger: info.danger }, "spawn");
  }

  // ---- the region as a whole ----
  m.zone("region", "zone", 0, 0, W, H, { mood: B.mood, ambience: B.ambience, surface: "grass", name: info.title, danger: dangerStr, level: info.danger, biome: B.id }, "region");
  const tmj = m.toTmj(info.title, { biome: B.id, danger: info.danger, region: info.name, generated: true });
  return { tmj, info };
}
