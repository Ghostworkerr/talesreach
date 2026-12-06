// Builds assets/maps/ward.tmj — the Hearthside Ward (task 3.6b): a lane of twelve cottages north
// of Millbrook's East Road. Each cottage is a plot a player can buy; its door leads into that
// owner's own copy of the house interior (an instance), so the street is shared but every home
// is private. Plots 1–6 are the north row (west to east), 7–12 the south row.
// Run: node tools/maps/build-ward.mjs   (then node tools/maps/build-chunks.mjs)
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DIRT, createMap, makeRandom, paintTerrain, rpg, writeMap } from "./lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(here, "../../assets/maps/ward.tmj");
const W = 56;
const H = 44;
const m = createMap(W, H);
const rand = makeRandom(3612);
const pick = (list) => list[Math.floor(rand() * list.length)];

const T = {
  grass: 5, grassAlt: 62,
  treeTop: 583, treeTrunk: 640, pineTop: 588, pineTrunk: 645, fruitTop: 593, fruitTrunk: 650,
  bush: 526, berryBush: 594, roundBush: 538,
  flowers: [541, 595, 652], tufts: [598, 655],
  signpost: 19, barrel: 23, crate: 357, lamp: 416,
  gableTL: 1217, gableT: 1222, gableTR: 1218, gableML: 1274, gableM: 1279, gableMR: 1275, gableBL: 1331, gableB: 1276, gableBR: 1332,
  wallUpL: 872, wallUp: 873, wallUpR: 874, wallLoL: 869, wallLo: 868, wallLoR: 871,
  door: 32,
};

for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) m.put("ground", x, y, rpg(rand() < 0.15 ? T.grassAlt : T.grass));

// Plots: three each side of the central lane, two rows.
const COLS = [4, 11, 18, 33, 40, 47];
const ROWS = [6, 22];
const PLOTS = [];
for (const y0 of ROWS) for (const x0 of COLS) PLOTS.push({ n: PLOTS.length + 1, x0, y0 });
const LANE_X = [27, 28];
const streetRows = ROWS.flatMap((y0) => [y0 + 5, y0 + 6]);
const isStreet = (x, y) => (streetRows.includes(y) && x >= 3 && x <= W - 4) || (LANE_X.includes(x) && y >= ROWS[0] + 5 && y < H);
// Each house gets a short path from its door to the street.
const isPath = (x, y) => PLOTS.some((p) => x === p.x0 + 1 && y === p.y0 + 5);
paintTerrain(m, (x, y) => isStreet(x, y) || isPath(x, y), DIRT);

function cottage(x0, y0) {
  const g = [[T.gableTL, T.gableT, T.gableTR], [T.gableML, T.gableM, T.gableMR], [T.gableBL, T.gableB, T.gableBR]];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) m.put("walls", x0 + c, y0 + r, rpg(g[r][c]), true);
  for (let c = 0; c < 3; c++) {
    m.put("walls", x0 + c, y0 + 3, rpg(c === 0 ? T.wallUpL : c === 2 ? T.wallUpR : T.wallUp), true);
    m.put("walls", x0 + c, y0 + 4, rpg(c === 0 ? T.wallLoL : c === 2 ? T.wallLoR : T.wallLo), true);
  }
  m.put("decor", x0 + 1, y0 + 4, rpg(T.door));
}

for (const p of PLOTS) {
  cottage(p.x0, p.y0);
  const door = { x: p.x0 + 1, y: p.y0 + 4 };
  m.clear(door.x, door.y);
  m.zone(`plot_door_${p.n}`, "door", door.x, door.y, 1, 1, { to: "house", spot: "house_entry", plot: p.n });
  m.point(`plot_${p.n}_front`, "arrival", door.x, p.y0 + 6);
  // The name sign beside the door (the game writes the owner's name on it).
  m.put("furniture", p.x0 + 3, p.y0 + 4, rpg(T.signpost), true);
  m.point(`plot_${p.n}_sign`, "house_sign", p.x0 + 3, p.y0 + 4);
  // A little garden: flowers either side, a hedge marking the plot's edges.
  for (const [dx, dy] of [[-1, 4], [-1, 3], [4, 3]]) if (!m.isSolid(p.x0 + dx, p.y0 + dy)) m.put("decor", p.x0 + dx, p.y0 + dy, rpg(pick(T.flowers)));
  for (let y = p.y0 + 1; y <= p.y0 + 3; y++) for (const x of [p.x0 - 2, p.x0 + 5]) if (x > 1 && x < W - 2 && !LANE_X.includes(x)) m.put("furniture", x, y, rpg(pick([T.bush, T.roundBush])), true);
  m.put("furniture", p.x0 + 4, p.y0 + 1, rpg(rand() < 0.5 ? T.barrel : T.crate), true);
}
// Task 3.6d: the Guild Hall at the head of the lane, a long building between the two north rows.
// Every guild with a hall gets its own copy of the inside (an instance), like the cottages.
{
  const x0 = 24, y0 = 6, w = 7;
  for (let c = 0; c < w; c++) {
    const col = c === 0 ? 0 : c === w - 1 ? 2 : 1;
    const g = [[T.gableTL, T.gableT, T.gableTR], [T.gableML, T.gableM, T.gableMR], [T.gableBL, T.gableB, T.gableBR]];
    for (let r = 0; r < 3; r++) m.put("walls", x0 + c, y0 + r, rpg(g[r][col]), true);
    m.put("walls", x0 + c, y0 + 3, rpg(col === 0 ? T.wallUpL : col === 2 ? T.wallUpR : T.wallUp), true);
    m.put("walls", x0 + c, y0 + 4, rpg(col === 0 ? T.wallLoL : col === 2 ? T.wallLoR : T.wallLo), true);
  }
  for (const x of LANE_X) {
    m.put("decor", x, y0 + 4, rpg(T.door));
    m.clear(x, y0 + 4);
  }
  m.zone("guildhall_door", "door", LANE_X[0], y0 + 4, 2, 1, { to: "guildhall", spot: "guildhall_entry" });
  m.point("guildhall_front", "arrival", LANE_X[0], y0 + 6);
  // Guild flags either side of the doors (drawn by the game).
  m.point("guildhall_flag_w", "guild_flag", x0 + 1, y0 + 4);
  m.point("guildhall_flag_e", "guild_flag", x0 + w - 2, y0 + 4);
}
// Lamps along the lane.
for (const y of [15, 19, 31, 35, 39]) for (const x of [26, 29]) if (!m.isSolid(x, y)) m.put("decor", x, y, rpg(T.lamp));

// Trees around the edge (the lane out at the south gate stays open), flowers in the grass.
function tree(x, y, kind) {
  if (m.isSolid(x, y) || m.isSolid(x, y - 1) || isStreet(x, y) || isStreet(x, y + 1) || isPath(x, y) || m.get("walls", x, y - 1) || m.get("walls", x, y + 1)) return;
  const [top, trunk] = kind === "pine" ? [T.pineTop, T.pineTrunk] : kind === "fruit" ? [T.fruitTop, T.fruitTrunk] : [T.treeTop, T.treeTrunk];
  m.put("furniture", x, y, rpg(trunk), true);
  m.put("above", x, y - 1, rpg(top));
}
for (let y = 1; y < H; y++) for (let x = 0; x < W; x++) {
  const edge = x < 2 || x > W - 3 || y < 3 || y > H - 3;
  if (edge && !(LANE_X.includes(x) && y > H - 4)) tree(x, y, rand() < 0.5 ? "pine" : "leafy");
  else if (y > 30 && !isStreet(x, y) && !m.isSolid(x, y) && !m.get("walls", x, y) && rand() < 0.05) tree(x, y, "fruit");
  else if (!m.isSolid(x, y) && !isStreet(x, y) && !m.get("walls", x, y) && !m.get("decor", x, y) && rand() < 0.05) m.put("decor", x, y, rpg(pick([...T.flowers, ...T.tufts])));
}
// The edge must be closed even where no tree grew.
for (let x = 0; x < W; x++) for (const y of [0, H - 1]) if (!(LANE_X.includes(x) && y === H - 1)) m.solid(x, y);
for (let y = 0; y < H; y++) for (const x of [0, W - 1]) m.solid(x, y);

// Out through the south gate, back down the lane to the East Road.
m.zone("ward_gate", "door", LANE_X[0], H - 2, 2, 2, { to: "millbrook", spot: "ward_lane" });
m.point("gate", "arrival", LANE_X[0], H - 6);
m.zone("ward", "zone", 0, 0, W, H, { mood: "day", ambience: "forest", surface: "grass", name: "Hearthside Ward", danger: "safe" });

writeMap(m, OUT, "Hearthside Ward");
console.log(`wrote ${OUT} (${W}x${H}, ${m.objects.length} objects)`);
