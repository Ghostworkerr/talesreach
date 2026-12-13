/**
 * Kingdom capitals (docs/WORLDS_AND_KINGDOMS.md): a walled town stamped in the middle of a
 * capital's region, 48 × 40 tiles, with four gates on the region's roads. Each style has its own
 * ground, walls, roofs and touches (snowy roofs in the north, sandstone and tan roofs in the
 * south, a hedge wall in the grove, a harbour with piers by the sea, scorched ground in the ash).
 *
 * Buildings are exteriors only for now: their doors are painted on and solid (no door zones).
 *
 * Points (tile centres): "well" (type well), "quest_board" (quest_board), `market_<kingdom>`
 * (market, on the first stall), "throne" (throne) and "regent_spot" (npc_spot) before the throne
 * hall, "merchant_spot" (npc_spot) by the stalls, `townsfolk_<i>` (npc_spot), `home_<i>` (npc_spot,
 * property kind cottage | hut | shack: the tile before a family home's door — nine cottages, a few
 * huts in the gardens and a poorer quarter's lane of shacks), `waystone_<kingdom>`
 * (waystone, solid) with `waystone_<kingdom>_arrive` (arrival) two tiles below it, harbour banks
 * `water_<900+i>` (water). Zone: the town itself (type "zone", named after the capital,
 * mood "town", danger "safe").
 */
import { floodFill, type MapBuilder } from "./builder.js";
import { pick, randInt, shuffled, type Rng } from "./random.js";
import { EDGE_SETS, T, TREES, WALLS, paintTerrain, rpg, wallTop, type EdgeSetName, type TreeKind, type WallStyle } from "./tiles.js";

export const TOWN_STYLES = ["timber", "stone", "sandstone", "snow", "harbour", "obsidian", "grove"] as const;
export type TownStyle = (typeof TOWN_STYLES)[number];

/** What makes a region a capital (given by the realm rules through setCapitalRule). */
export interface CapitalSpec {
  kingdom: string;
  name: string;
  /** Banner colours (0xRRGGBB). */
  banner: [number, number];
  style: TownStyle;
}

export const TOWN_W = 48;
export const TOWN_H = 40;

/** Where the town stands in a region of this size (centred). */
export function townRect(W: number, H: number) {
  const x0 = Math.floor((W - TOWN_W) / 2);
  const y0 = Math.floor((H - TOWN_H) / 2);
  return { x0, y0, x1: x0 + TOWN_W - 1, y1: y0 + TOWN_H - 1 };
}

interface StyleDef {
  ground: readonly number[];
  groundAlt: readonly number[];
  /** Streets and the square. */
  street: EdgeSetName;
  square: EdgeSetName;
  /** Town wall (or a hedge). */
  wall: WallStyle | "hedge";
  /** Roof colour: 0 brown, 7 snowy white, 14 tan. */
  roof: 0 | 7 | 14;
  /** House fronts. */
  front: 0 | 7 | 21;
  props: readonly number[];
  trees: TreeKind | null;
  flowers: readonly number[];
}

const STYLES: Record<TownStyle, StyleDef> = {
  timber: { ground: [T.grassAlt], groundAlt: [T.grass], street: "DIRT", square: "STONE", wall: "brown", roof: 0, front: 21, props: [T.barrel, T.crate, T.crate2], trees: "darkPine", flowers: T.tufts },
  stone: { ground: [T.grass], groundAlt: [T.grassAlt], street: "STONE", square: "STONE", wall: "grey", roof: 0, front: 7, props: [T.barrel, T.crate], trees: "leafy", flowers: T.flowers },
  sandstone: { ground: [T.sand], groundAlt: [T.sandAlt], street: "STONE", square: "STONE", wall: "beige", roof: 14, front: 0, props: [T.barrel, T.crate2, T.crate], trees: null, flowers: T.tufts },
  snow: { ground: [T.snow], groundAlt: [T.snow], street: "STONE", square: "STONE", wall: "grey", roof: 7, front: 7, props: [T.barrel, T.crate], trees: "pine", flowers: [T.brokenRocks] },
  harbour: { ground: [T.grass], groundAlt: [T.grassAlt], street: "STONE", square: "STONE", wall: "grey", roof: 14, front: 0, props: [T.barrel, T.crate, T.crate2], trees: "leafy", flowers: T.flowers },
  obsidian: { ground: [T.scorched], groundAlt: [T.scorchedEmbers], street: "STONE", square: "STONE", wall: "grey", roof: 0, front: 21, props: [T.barrel, T.rubble], trees: "dead", flowers: [T.rubble, T.skull] },
  grove: { ground: [T.grass], groundAlt: [T.grassAlt], street: "DIRT", square: "DIRT", wall: "hedge", roof: 14, front: 0, props: [T.barrel, ...T.mushrooms.slice(0, 2)], trees: "fruit", flowers: [...T.flowers, ...T.mushrooms] },
};

/** Banner tiles (red, teal, green): a one-tile banner with a crest. */
const BANNERS: readonly { rgb: [number, number, number]; tile: number }[] = [
  { rgb: [190, 80, 40], tile: 50 },
  { rgb: [50, 170, 175], tile: 221 },
  { rgb: [120, 190, 50], tile: 392 },
];
/** The banner tile closest to either of the kingdom's colours. */
export function bannerTile(banner: readonly [number, number]): number {
  let best = BANNERS[0]!.tile;
  let bestD = Infinity;
  for (const c of banner) {
    const rgb = [(c >> 16) & 255, (c >> 8) & 255, c & 255];
    for (const b of BANNERS) {
      const d = (rgb[0]! - b.rgb[0]) ** 2 + (rgb[1]! - b.rgb[1]) ** 2 + (rgb[2]! - b.rgb[2]) ** 2;
      if (d < bestD) {
        bestD = d;
        best = b.tile;
      }
    }
  }
  return best;
}

const ROOF = { TL: 1221, T: 1222, TR: 1223, L: 1278, M: 1279, R: 1280, eaveL: 1335, eave: 1336, eaveR: 1337 };
const GABLE = [[1217, 1222, 1218], [1274, 1279, 1275], [1331, 1276, 1332]];
const FRONT = { upL: 872, up: 873, upR: 874, loL: 869, lo: 868, loR: 871 };
const WINDOW = { top: 158, bottom: 215 };

export interface StampedTown {
  /** Tiles that must be walkable and reachable (gates, spots, arrival). */
  required: [number, number][];
  /** Tiles next to which you must be able to stand (solid things you use: well, board, waystone, stall). */
  besides: [number, number][];
}

/**
 * Draw the town into the map (over whatever is there). Gates sit where the region's roads arrive:
 * the middle 4 tiles of each side.
 */
export function stampTown(m: MapBuilder, spec: CapitalSpec, r: Rng, x0: number, y0: number): StampedTown {
  const st = STYLES[spec.style];
  const required: [number, number][] = [];
  const besides: [number, number][] = [];
  const at = (lx: number, ly: number): [number, number] => [x0 + lx, y0 + ly];
  const put = (layer: Parameters<MapBuilder["put"]>[0], lx: number, ly: number, id: number, solid = false) => m.put(layer, x0 + lx, y0 + ly, id, solid);
  const W = TOWN_W;
  const H = TOWN_H;
  const GATE = [22, 25] as const; // N/S gate columns (local), the region road's 46..49
  const GATE_Y = [18, 21] as const; // W/E gate rows

  // ---- clear and lay the ground ----
  for (let ly = 0; ly < H; ly++) for (let lx = 0; lx < W; lx++) {
    const [x, y] = at(lx, ly);
    m.clearTile(x, y);
    m.put("above", x, y, 0);
    const list = r() < 0.15 ? st.groundAlt : st.ground;
    m.put("ground", x, y, rpg(pick(r, list)));
  }

  // ---- the harbour's water (south side, a causeway to the south gate, two piers) ----
  const harbour = spec.style === "harbour";
  const waterTiles: [number, number][] = [];
  const inWater = (lx: number, ly: number) => harbour && ly >= 34 && ly <= 37 && lx >= 1 && lx <= W - 2 && !(lx >= 20 && lx <= 27) && !(lx >= 7 && lx <= 8) && !(lx >= 38 && lx <= 39);

  // ---- streets and the square ----
  const inSquare = (lx: number, ly: number) => lx >= 13 && lx <= 33 && ly >= 12 && ly <= 25;
  const inStreet = (lx: number, ly: number) =>
    (lx >= GATE[0] && lx <= GATE[1] && ly >= 0 && ly <= H - 1) || (ly >= GATE_Y[0] && ly <= GATE_Y[1] && lx >= 0 && lx <= W - 1) ||
    (lx >= 32 && lx <= 35 && ly >= 10 && ly <= 12); // up to the throne hall
  const local = (x: number, y: number): [number, number] => [x - x0, y - y0];
  const insideTown = (x: number, y: number) => x >= x0 && y >= y0 && x < x0 + W && y < y0 + H;
  const putGround = (x: number, y: number, gid: number) => m.put("ground", x, y, gid);
  const sameSet = st.street === st.square;
  paintTerrain(m.W, m.H, (x, y) => {
    if (!insideTown(x, y)) return false;
    const [lx, ly] = local(x, y);
    return !inWater(lx, ly) && (inStreet(lx, ly) || (sameSet && inSquare(lx, ly)));
  }, EDGE_SETS[st.street], putGround);
  if (!sameSet) paintTerrain(m.W, m.H, (x, y) => insideTown(x, y) && inSquare(...local(x, y)), EDGE_SETS[st.square], putGround);
  if (harbour) {
    const water = paintTerrain(m.W, m.H, (x, y) => insideTown(x, y) && inWater(...local(x, y)), EDGE_SETS.WATER, putGround);
    for (let ly = 34; ly <= 37; ly++) for (let lx = 1; lx < W - 1; lx++) {
      const [x, y] = at(lx, ly);
      if (!water(x, y)) {
        if (inWater(lx, ly)) continue;
        if ((lx >= 7 && lx <= 8) || (lx >= 38 && lx <= 39)) put("ground", lx, ly, rpg(T.planks)); // piers
        continue;
      }
      m.solid(x, y);
      waterTiles.push([x, y]);
    }
    for (const [lx, ly] of [[19, 33], [28, 33], [6, 37], [41, 37]] as const) put("furniture", lx, ly, rpg(pick(r, st.props)), true);
  }

  // ---- the wall around the town, with four gates ----
  const gateN = (lx: number) => lx >= GATE[0] && lx <= GATE[1];
  const gateW = (ly: number) => ly >= GATE_Y[0] && ly <= GATE_Y[1];
  const ring = (lx: number, ly: number) => {
    if (ly === 0 || ly === H - 2) return !gateN(lx);
    if (ly === H - 1) return false;
    if (lx === 0 || lx === W - 1) return !gateW(ly);
    return false;
  };
  if (st.wall === "hedge") {
    for (let ly = 0; ly < H - 1; ly++) for (let lx = 0; lx < W; lx++) if (ring(lx, ly)) put("furniture", lx, ly, rpg(T.hedges[(lx + ly) % 2]!), true);
    // The south side: just the hedge (row H-2); the last row stays open ground outside it.
  } else {
    const ws = WALLS[st.wall];
    const isTop = (lx: number, ly: number) => lx >= 0 && ly >= 0 && lx < W && ly < H && ring(lx, ly);
    for (let ly = 0; ly < H - 1; ly++) for (let lx = 0; lx < W; lx++) {
      if (!ring(lx, ly)) continue;
      put("walls", lx, ly, rpg(wallTop(ws, isTop(lx, ly - 1), isTop(lx, ly + 1), isTop(lx + 1, ly), isTop(lx - 1, ly))), true);
    }
    // The north wall's face seen from inside, and the south wall's face seen from outside.
    for (let lx = 1; lx < W - 1; lx++) {
      if (gateN(lx)) continue;
      const left = gateN(lx - 1) || lx === 1;
      const right = gateN(lx + 1) || lx === W - 2;
      put("walls", lx, 1, rpg(left ? ws.fUpL : right ? ws.fUpR : ws.fUp), true);
      put("walls", lx, 2, rpg(left ? ws.fLoL : right ? ws.fLoR : ws.fLo), true);
    }
    for (let lx = 0; lx < W; lx++) {
      if (gateN(lx)) continue;
      put("walls", lx, H - 1, rpg(lx === 0 || gateN(lx - 1) ? ws.fLoL : lx === W - 1 || gateN(lx + 1) ? ws.fLoR : ws.fLo), true);
    }
  }
  const banner = rpg(bannerTile(spec.banner));
  const faceRow = st.wall === "hedge" ? -1 : 2;
  for (const lx of [4, 11, 18, 29, 36, 43]) if (faceRow > 0) put("decor", lx, faceRow, banner);
  // Torches at the gates.
  for (const [lx, ly] of [[GATE[0] - 1, 3], [GATE[1] + 1, 3], [GATE[0] - 1, H - 4], [GATE[1] + 1, H - 4], [2, GATE_Y[0] - 1], [2, GATE_Y[1] + 1], [W - 3, GATE_Y[0] - 1], [W - 3, GATE_Y[1] + 1]] as const) {
    put("decor", lx, ly, rpg(T.torch));
  }

  // ---- buildings (exteriors only: painted, solid doors) ----
  const front = st.front;
  const roof = st.roof;
  const building = (bx: number, by: number, w: number, roofRows: number, door: number[], windows: number[], sign?: number) => {
    for (let rr = 0; rr < roofRows; rr++) {
      const top = rr === 0;
      const eave = rr === roofRows - 1;
      for (let i = 0; i < w; i++) {
        const left = i === 0;
        const right = i === w - 1;
        const id = top ? (left ? ROOF.TL : right ? ROOF.TR : ROOF.T) : eave ? (left ? ROOF.eaveL : right ? ROOF.eaveR : ROOF.eave) : left ? ROOF.L : right ? ROOF.R : ROOF.M;
        put("walls", bx + i, by + rr, rpg(id + roof), true);
      }
    }
    const wy = by + roofRows;
    for (let i = 0; i < w; i++) {
      const left = i === 0;
      const right = i === w - 1;
      put("walls", bx + i, wy, rpg((left ? FRONT.upL : right ? FRONT.upR : FRONT.up) + front), true);
      put("walls", bx + i, wy + 1, rpg((left ? FRONT.loL : right ? FRONT.loR : FRONT.lo) + front), true);
    }
    for (const i of windows) {
      put("decor", bx + i, wy, rpg(WINDOW.top));
      put("decor", bx + i, wy + 1, rpg(WINDOW.bottom));
    }
    for (const i of door) put("decor", bx + i, wy + 1, rpg(T.door));
    if (sign !== undefined) put("decor", bx + sign, wy, banner);
    return wy + 1;
  };
  const cottage = (bx: number, by: number) => {
    for (let rr = 0; rr < 3; rr++) for (let c = 0; c < 3; c++) put("walls", bx + c, by + rr, rpg(GABLE[rr]![c]! + roof), true);
    for (let c = 0; c < 3; c++) {
      put("walls", bx + c, by + 3, rpg((c === 0 ? FRONT.upL : c === 2 ? FRONT.upR : FRONT.up) + front), true);
      put("walls", bx + c, by + 4, rpg((c === 0 ? FRONT.loL : c === 2 ? FRONT.loR : FRONT.lo) + front), true);
    }
    put("decor", bx + 1, by + 4, rpg(T.door));
  };
  // The throne hall: north-east of the square, its great doors facing the square.
  const hallY = building(27, 3, 15, 5, [6, 7], [2, 4, 10, 12], undefined);
  put("decor", 31, hallY - 1, banner);
  put("decor", 36, hallY - 1, banner);
  put("decor", 32, hallY + 1, rpg(T.torch));
  put("decor", 35, hallY + 1, rpg(T.torch));
  // The inn (north-west), the smithy (west) and the general store (east).
  const innY = building(3, 3, 12, 4, [5], [1, 3, 8, 10], 6);
  put("furniture", 10, innY + 1, rpg(T.signpost), true);
  building(3, 22, 8, 3, [3], [1, 6]);
  put("decor", 2, 26, rpg(T.torch));
  put("furniture", 11, 26, rpg(T.barrel), true);
  building(34, 22, 8, 3, [3], [1, 6]);
  put("furniture", 33, 26, rpg(T.crate), true);
  put("furniture", 42, 26, rpg(T.crate2), true);
  // Houses: the townsfolk's family homes (owner request: real homes for the households). Each
  // home's spot is the tile before its painted door (server/src/world/population.ts uses them).
  const homes: { lx: number; ly: number; kind: "cottage" | "hut" | "shack" }[] = [];
  const spots: [number, number][] = [[3, 11], [9, 11], [43, 3], [43, 10], [17, 3], [28, 28], [33, 28], [38, 28], [43, 28]];
  for (const [hx, hy] of shuffled(r, spots)) {
    cottage(hx, hy);
    homes.push({ lx: hx + 1, ly: hy + 5, kind: "cottage" });
  }

  // ---- the square: well, quest board, stalls, waystone ----
  const point = (name: string, type: string, lx: number, ly: number) => m.point(name, type, x0 + lx, y0 + ly);
  const usable = (name: string, type: string, lx: number, ly: number) => {
    put("decor", lx, ly, 0);
    point(name, type, lx, ly);
    m.solid(x0 + lx, y0 + ly);
    besides.push(at(lx, ly));
    required.push(at(lx, ly + 1));
  };
  usable("well", "well", 19, 15);
  usable("quest_board", "quest_board", 29, 14);
  usable(`waystone_${spec.kingdom}`, "waystone", 15, 13);
  point(`waystone_${spec.kingdom}_arrive`, "arrival", 15, 15);
  required.push(at(15, 15));
  // Market stalls along the south of the square (the first one is the trading post).
  const stallXs = [15, 17, 19, 28, 30, 32];
  stallXs.forEach((lx, i) => {
    const red = i % 2 === 0;
    put("above", lx, 22, rpg(red ? 10 : 11));
    put("furniture", lx, 23, rpg(red ? 67 : 68), true);
  });
  point(`market_${spec.kingdom}`, "market", 15, 23);
  besides.push(at(15, 23));
  required.push(at(15, 24));
  point("merchant_spot", "npc_spot", 16, 24);
  required.push(at(16, 24));
  for (const [lx, ly] of [[14, 23], [33, 23]] as const) put("furniture", lx, ly, rpg(pick(r, st.props)), true);
  // The throne and the regent before the hall.
  point("throne", "throne", 33, hallY + 1);
  point("regent_spot", "npc_spot", 34, hallY + 2);
  required.push(at(33, hallY + 1), at(34, hallY + 2));
  // Lamps around the square and along the streets.
  for (const [lx, ly] of [[13, 12], [33, 12], [13, 25], [33, 25], [21, 6], [26, 6], [21, 31], [26, 31], [7, 17], [40, 17], [7, 22], [40, 22]] as const) put("decor", lx, ly, rpg(T.torch));

  // ---- huts and the poorer quarter (owner request: "houses, huts or slums") ----
  // Small huts in the gardens, then a lane of shacks with crates and barrels in the alleys. Each
  // stands on open ground with a free ring round it and two free tiles before its door.
  const homeSpot = (lx: number, ly: number) => homes.some((h) => Math.abs(h.lx - lx) <= 1 && Math.abs(h.ly - ly) <= 1);
  const fixedSpot = (lx: number, ly: number) => [[19, 15], [29, 14], [15, 13], [15, 15], [16, 24], [33, hallY + 1], [34, hallY + 2], [15, 23]].some(([a, b]) => Math.abs(a! - lx) <= 1 && Math.abs(b! - ly) <= 1);
  const openAt = (lx: number, ly: number) => {
    if (lx < 1 || ly < 3 || lx > W - 2 || ly > H - 3) return false;
    const [x, y] = at(lx, ly);
    return !m.isSolid(x, y) && !m.get("walls", x, y) && !m.get("furniture", x, y) && !inWater(lx, ly) && !fixedSpot(lx, ly) && !homeSpot(lx, ly);
  };
  const HUT_W = 3;
  const HUT_H = 4;
  const fitsHut = (lx: number, ly: number) => {
    for (let ty = ly - 1; ty <= ly + HUT_H; ty++) for (let tx = lx - 1; tx <= lx + HUT_W; tx++) {
      const body = tx >= lx && tx < lx + HUT_W && ty >= ly && ty < ly + HUT_H;
      if (body && (!openAt(tx, ty) || inStreet(tx, ty) || inSquare(tx, ty))) return false;
      if (!body && !openAt(tx, ty)) return false;
    }
    // Its door opens onto two free tiles.
    return openAt(lx + 1, ly + HUT_H) && openAt(lx + 1, ly + HUT_H + 1);
  };
  const hut = (lx: number, ly: number, kind: "hut" | "shack") => {
    for (let ty = ly; ty < ly + HUT_H; ty++) for (let tx = lx; tx < lx + HUT_W; tx++) put("decor", tx, ty, 0);
    building(lx, ly, HUT_W, 2, [1], kind === "hut" ? [2] : []);
    if (kind === "shack") put("ground", lx + 1, ly + HUT_H, rpg(T.planks));
    homes.push({ lx: lx + 1, ly: ly + HUT_H, kind });
  };
  // The poorer quarter: the longest run of shacks (3 to 5) that fits along one row.
  let lane: { lx: number; ly: number; n: number } | null = null;
  for (let ly = H - 3 - HUT_H; ly >= 3 && (!lane || lane.n < 5); ly--) {
    for (let lx = 1; lx < W; lx++) {
      let n = 0;
      while (n < 5 && fitsHut(lx + n * (HUT_W + 1), ly)) n++;
      if (n >= 3 && (!lane || n > lane.n)) lane = { lx, ly, n };
    }
  }
  if (lane) {
    for (let i = 0; i < lane.n; i++) hut(lane.lx + i * (HUT_W + 1), lane.ly, "shack");
    for (let i = 0; i < lane.n - 1; i++) put("furniture", lane.lx + i * (HUT_W + 1) + HUT_W, lane.ly + 1, rpg(i % 2 ? T.barrel : T.crate), true);
  }
  // Huts in what garden room is left.
  let huts = 0;
  for (const [lx, ly] of shuffled(r, Array.from({ length: W * H }, (_, i) => [i % W, Math.floor(i / W)] as [number, number]))) {
    if (huts >= 4) break;
    if (!fitsHut(lx, ly)) continue;
    hut(lx, ly, "hut");
    huts++;
  }
  homes.forEach((h, i) => {
    m.point(`home_${i + 1}`, "npc_spot", x0 + h.lx, y0 + h.ly, "point", h.kind);
    required.push(at(h.lx, h.ly));
  });

  // ---- trees and flowers in the gardens ----
  const free = (lx: number, ly: number) => {
    const [x, y] = at(lx, ly);
    return !m.isSolid(x, y) && !m.get("walls", x, y) && !m.get("furniture", x, y) && !m.get("decor", x, y) && !inStreet(lx, ly) && !inSquare(lx, ly) && !inWater(lx, ly) && !homeSpot(lx, ly) && ly > 2 && ly < H - 2 && lx > 1 && lx < W - 2;
  };
  for (let ly = 3; ly < H - 2; ly++) for (let lx = 2; lx < W - 2; lx++) {
    if (!free(lx, ly)) continue;
    const roll = r();
    if (st.trees && roll < (spec.style === "grove" ? 0.05 : 0.015) && free(lx, ly - 1) && free(lx - 1, ly) && free(lx + 1, ly) && free(lx, ly + 1) && !m.get("above", x0 + lx, y0 + ly - 1)) {
      const t = TREES[st.trees === "fruit" && r() < 0.5 ? "leafy" : st.trees];
      put("furniture", lx, ly, rpg(t.trunk), true);
      put("above", lx, ly - 1, rpg(t.top));
    } else if (roll > 0.93) put("decor", lx, ly, rpg(pick(r, st.flowers)));
  }

  // ---- townsfolk spots around the square and along the streets ----
  const taken: [number, number][] = [];
  const reserved = (lx: number, ly: number) => [[19, 15], [29, 14], [15, 13], [15, 15], [16, 24], [33, hallY + 1], [34, hallY + 2], [15, 23]].some(([a, b]) => Math.abs(a! - lx) <= 1 && Math.abs(b! - ly) <= 1);
  const candidates: [number, number][] = [];
  for (let ly = 3; ly < H - 2; ly++) for (let lx = 1; lx < W - 1; lx++) {
    const [x, y] = at(lx, ly);
    if ((inSquare(lx, ly) || inStreet(lx, ly)) && !m.isSolid(x, y) && !inWater(lx, ly) && !reserved(lx, ly) && (lx < 20 || lx > 27 || inSquare(lx, ly))) candidates.push([lx, ly]);
  }
  const want = randInt(r, 14, 24);
  let n = 0;
  for (const [lx, ly] of shuffled(r, candidates)) {
    if (n >= want) break;
    if (taken.some(([a, b]) => Math.abs(a - lx) < 3 && Math.abs(b - ly) < 3)) continue;
    taken.push([lx, ly]);
    point(`townsfolk_${++n}`, "npc_spot", lx, ly);
    required.push(at(lx, ly));
  }

  // ---- harbour banks to fish at (water next to open ground) ----
  let banks = 0;
  const reach = waterTiles.length ? floodFill(m.W, m.H, m.collision, [at(GATE[0], GATE_Y[0])]) : null;
  for (const [x, y] of waterTiles) {
    if ((x + y) % 2 || banks >= 24) continue;
    const shore = [[0, -1], [-1, 0], [1, 0], [0, 1]].some(([dx, dy]) => reach![(y + dy!) * m.W + x + dx!] === 1);
    if (shore) m.point(`water_${900 + ++banks}`, "water", x, y);
  }

  // ---- gates must be open ----
  for (let lx = GATE[0]; lx <= GATE[1]; lx++) required.push(at(lx, 0), at(lx, H - 1));
  for (let ly = GATE_Y[0]; ly <= GATE_Y[1]; ly++) required.push(at(0, ly), at(W - 1, ly));

  // ---- the town is safe ground ----
  m.zone(spec.name, "zone", x0, y0, W, H, { mood: "town", ambience: spec.style === "harbour" ? "wind" : "fire", surface: "grass", name: spec.name, danger: "safe", kingdom: spec.kingdom, capital: true }, "area");
  return { required, besides };
}
