// Builds assets/maps/millbrook.tmj — Millbrook (task 3.6a): a farming village east of the
// Crossroads along the road. A river with a bridge, a water mill, the Mill Wheel Inn, a market
// stall with its own Trading Post, a quest board and a well; forest to the north and open
// meadows across the river (dangerous). 96 x 80 tiles.
// Run: node tools/maps/build-millbrook.mjs   (then node tools/maps/build-chunks.mjs)
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DIRT, WATER, createMap, makeNoise, makeRandom, paintTerrain, rpg, writeMap } from "./lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(here, "../../assets/maps/millbrook.tmj");
const W = 96;
const H = 80;
const m = createMap(W, H);
const rand = makeRandom(7311);
const pick = (list) => list[Math.floor(rand() * list.length)];

const T = {
  grass: 5, grassAlt: 62,
  treeTop: 583, treeTrunk: 640, pineTop: 588, pineTrunk: 645, fruitTop: 593, fruitTrunk: 650,
  bush: 526, berryBush: 594, roundBush: 538,
  flowers: [541, 595, 652], tufts: [598, 655], sprouts: [592, 649], lily: 652,
  signpost: 19, barrel: 23, crate: 357, crate2: 358,
  awningRed: 10, awningGreen: 11, stallRed: 67, stallGreen: 68,
  roofTL: 1221, roofT: 1222, roofTR: 1223, roofL: 1278, roofM: 1279, roofR: 1280, eaveL: 1335, eave: 1336, eaveR: 1337,
  gableTL: 1217, gableT: 1222, gableTR: 1218, gableML: 1274, gableM: 1279, gableMR: 1275, gableBL: 1331, gableB: 1276, gableBR: 1332,
  wallUpL: 872, wallUp: 873, wallUpR: 874, wallLoL: 869, wallLo: 868, wallLoR: 871,
  door: 32, windowTop: 158, windowBottom: 215, torch: 416,
};

const noiseForest = makeNoise(51, 7);
const noiseMeadow = makeNoise(77, 5);

for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) m.put("ground", x, y, rpg(rand() < 0.18 ? T.grassAlt : T.grass));

// ---- areas ----
const ROAD_Y = [40, 41];
const RIVER_X = [74, 77];
const VILLAGE = { x0: 28, y0: 22, x1: 70, y1: 58 };
const inVillage = (x, y) => x >= VILLAGE.x0 && x <= VILLAGE.x1 && y >= VILLAGE.y0 && y <= VILLAGE.y1;
const isSquare = (x, y) => x >= 44 && x <= 57 && y >= 43 && y <= 51;
const BRIDGE = (x, y) => ROAD_Y.includes(y) || y === ROAD_Y[0] - 1 || y === ROAD_Y[1] + 1;
// The river bends a little as it runs south.
const riverAt = (x, y) => {
  const bend = Math.round(Math.sin(y / 9) * 1.5);
  return x >= RIVER_X[0] + bend && x <= RIVER_X[1] + bend + (y > 60 ? 1 : 0);
};
const isRiver = (x, y) => riverAt(x, y) && !BRIDGE(x, y);
const water = paintTerrain(m, isRiver, WATER);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (water(x, y)) m.solid(x, y);

// The lane north to the Hearthside Ward (task 3.6b) leaves the road at x 14–15.
const WARD_LANE = (x, y) => (x === 14 || x === 15) && y >= 28 && y < ROAD_Y[0];
const roadMask = (x, y) => ROAD_Y.includes(y) || WARD_LANE(x, y) || isSquare(x, y) || ((x === 40 || x === 41) && y >= 36 && y <= 41) || ((x === 66 || x === 67) && y >= 36 && y <= 41);
const FIELDS = [];
for (let fy = 0; fy < 2; fy++) for (let fx = 0; fx < 4; fx++) FIELDS.push({ x0: 30 + fx * 10, y0: 60 + fy * 9, x1: 36 + fx * 10, y1: 65 + fy * 9 });
const inField = (x, y) => FIELDS.some((f) => x >= f.x0 && x <= f.x1 && y >= f.y0 && y <= f.y1);
paintTerrain(m, (x, y) => (roadMask(x, y) || inField(x, y)) && !water(x, y), DIRT);
// Planks on the bridge (it reads as a wooden crossing over the water).
for (const y of [ROAD_Y[0] - 1, ...ROAD_Y, ROAD_Y[1] + 1]) for (let x = RIVER_X[0] - 2; x <= RIVER_X[1] + 3; x++) if (riverAt(x, y)) m.put("ground", x, y, rpg(119));
for (const f of FIELDS) for (let y = f.y0 + 1; y < f.y1; y += 2) for (let x = f.x0 + 1; x < f.x1; x++) if (rand() < 0.85) m.put("decor", x, y, rpg(pick(T.sprouts)));

// ---- buildings ----
function building(x0, y0, w, roofRows, { door = Math.floor(w / 2), windows = [] } = {}) {
  for (let r = 0; r < roofRows; r++) {
    const top = r === 0, eave = r === roofRows - 1;
    for (let x = x0; x < x0 + w; x++) {
      const left = x === x0, right = x === x0 + w - 1;
      const id = top ? (left ? T.roofTL : right ? T.roofTR : T.roofT) : eave ? (left ? T.eaveL : right ? T.eaveR : T.eave) : left ? T.roofL : right ? T.roofR : T.roofM;
      m.put("walls", x, y0 + r, rpg(id), true);
    }
  }
  const wy = y0 + roofRows;
  for (let x = x0; x < x0 + w; x++) {
    const left = x === x0, right = x === x0 + w - 1;
    m.put("walls", x, wy, rpg(left ? T.wallUpL : right ? T.wallUpR : T.wallUp), true);
    m.put("walls", x, wy + 1, rpg(left ? T.wallLoL : right ? T.wallLoR : T.wallLo), true);
  }
  for (const wx of windows) {
    m.put("decor", x0 + wx, wy, rpg(T.windowTop));
    m.put("decor", x0 + wx, wy + 1, rpg(T.windowBottom));
  }
  m.put("decor", x0 + door, wy + 1, rpg(T.door));
  return { x: x0 + door, y: wy + 1 };
}
function cottage(x0, y0) {
  const g = [[T.gableTL, T.gableT, T.gableTR], [T.gableML, T.gableM, T.gableMR], [T.gableBL, T.gableB, T.gableBR]];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) m.put("walls", x0 + c, y0 + r, rpg(g[r][c]), true);
  for (let c = 0; c < 3; c++) {
    m.put("walls", x0 + c, y0 + 3, rpg(c === 0 ? T.wallUpL : c === 2 ? T.wallUpR : T.wallUp), true);
    m.put("walls", x0 + c, y0 + 4, rpg(c === 0 ? T.wallLoL : c === 2 ? T.wallLoR : T.wallLo), true);
  }
  m.put("decor", x0 + 1, y0 + 4, rpg(T.door));
}

// The Mill Wheel Inn: its door leads inside.
const inn = building(35, 28, 12, 6, { door: 5, windows: [2, 8, 10] });
m.clear(inn.x, inn.y);
m.put("decor", inn.x - 1, inn.y, rpg(T.torch));
m.put("decor", inn.x + 1, inn.y, rpg(T.torch));
// The water mill by the river (the wheel turns in the game's drawing).
const mill = building(61, 28, 9, 5, { door: 5, windows: [2, 7] });
for (const [x, y] of [[49, 26], [55, 26], [30, 46], [61, 50], [32, 53]]) cottage(x, y);
// Doors you can go through (owner request: more places to enter): the mill and two cottages.
const homes = [["mill", mill.x, mill.y], ["lise_house", 31, 50], ["agnes_house", 62, 54]];
for (const [, x, y] of homes) {
  m.clear(x, y);
  for (let yy = y + 1; yy <= y + 3; yy++) {
    for (const layer of ["decor", "furniture", "above"]) m.put(layer, x, yy, 0);
    m.clear(x, yy);
  }
}
// Market stall (with Millbrook's own Trading Post) and crates on the square.
for (const [x, y, red] of [[46, 44, true], [49, 44, false]]) {
  m.put("above", x, y, rpg(red ? T.awningRed : T.awningGreen));
  m.put("furniture", x, y + 1, rpg(red ? T.stallRed : T.stallGreen), true);
}
for (const [x, y] of [[56, 50], [57, 50], [44, 51]]) m.put("furniture", x, y, rpg(pick([T.barrel, T.crate, T.crate2])), true);
m.put("furniture", 12, 38, rpg(T.signpost), true);

// ---- trees, forest, meadows ----
function tree(x, y, kind) {
  if (m.isSolid(x, y) || m.isSolid(x, y - 1) || roadMask(x, y) || roadMask(x, y - 1) || roadMask(x, y + 1) || inField(x, y) || water(x, y + 1)) return;
  if (m.get("walls", x, y - 1) || m.get("walls", x, y) || m.get("walls", x, y + 1)) return;
  const [top, trunk] = kind === "pine" ? [T.pineTop, T.pineTrunk] : kind === "fruit" ? [T.fruitTop, T.fruitTrunk] : [T.treeTop, T.treeTrunk];
  m.put("furniture", x, y, rpg(trunk), true);
  m.put("above", x, y - 1, rpg(top));
}
for (let y = 1; y < H; y++) {
  for (let x = 0; x < W; x++) {
    if (inVillage(x, y) || ROAD_Y.includes(y) || ROAD_Y.includes(y - 1) || ROAD_Y.includes(y + 1) || water(x, y)) continue;
    const edge = x < 2 || x > W - 3 || y < 2 || y > H - 3;
    const forest = y < 18 && noiseForest(x, y) > 0.35;
    const meadow = noiseMeadow(x, y) > 0.8 && rand() < 0.3;
    if (edge && !(x < 2 && ROAD_Y.includes(y))) tree(x, y, rand() < 0.5 ? "pine" : "leafy");
    else if (forest && rand() < 0.55) tree(x, y, rand() < 0.6 ? "pine" : "leafy");
    else if (meadow) tree(x, y, x > 80 ? "fruit" : "leafy");
    else if (!m.isSolid(x, y) && !roadMask(x, y) && !inField(x, y) && rand() < 0.04) m.put("decor", x, y, rpg(pick([...T.flowers, ...T.tufts])));
  }
}
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (water(x, y) && rand() < 0.04) m.put("decor", x, y, rpg(T.lily));
// Hedges around the village edge (with gaps for the road), bushes on the green.
for (let i = 0; i < 26; i++) {
  const x = VILLAGE.x0 + Math.floor(rand() * (VILLAGE.x1 - VILLAGE.x0));
  const y = VILLAGE.y0 + Math.floor(rand() * (VILLAGE.y1 - VILLAGE.y0));
  if (!m.isSolid(x, y) && !roadMask(x, y) && !m.get("walls", x, y) && !m.get("walls", x, y + 1) && !m.get("decor", x, y) && Math.abs(y - 37) > 1) {
    m.put("furniture", x, y, rpg(pick([T.bush, T.berryBush, T.roundBush])), true);
  }
}

// ---- objects ----
const clearSpot = (x, y) => {
  for (const layer of ["decor", "furniture", "above"]) m.put(layer, x, y, 0);
  m.clear(x, y);
};
// Task 5.1: a trail north through the Northwood up to Greyspire Pass (cut after the trees so the
// rest of the village is unchanged), and the road runs on east to Saltcove.
const NORTH_TRAIL = (x, y) => (x === 22 || x === 23) && y < ROAD_Y[0];
for (let y = 0; y <= ROAD_Y[0]; y++) {
  for (let x = 21; x <= 24; x++) {
    if (m.get("furniture", x, y) === rpg(T.pineTrunk) || m.get("furniture", x, y) === rpg(T.treeTrunk) || m.get("furniture", x, y) === rpg(T.fruitTrunk)) {
      m.put("furniture", x, y, 0);
      m.put("above", x, y - 1, 0);
      m.clear(x, y);
    }
    if (NORTH_TRAIL(x, y)) clearSpot(x, y);
  }
}
paintTerrain(m, (x, y) => (roadMask(x, y) || inField(x, y) || NORTH_TRAIL(x, y)) && !water(x, y), DIRT);
m.zone("north_trail_exit", "door", 22, 0, 2, 2, { to: "highpass", spot: "south_trail" });
m.point("north_trail", "arrival", 22, 5);
clearSpot(25, 36);
m.put("furniture", 25, 36, rpg(T.signpost), true);
m.zone("east_road_exit", "door", W - 2, ROAD_Y[0], 2, 2, { to: "saltcove", spot: "west_road" });
m.point("east_gate", "arrival", W - 6, ROAD_Y[0]);
m.zone("inn_door", "door", inn.x, inn.y, 1, 1, { to: "millbrook_inn", spot: "millbrook_inn_entry" });
for (const [name, x, y] of homes) {
  m.zone(`${name}_door`, "door", x, y, 1, 1, { to: name, spot: `${name}_entry` });
  m.point(`${name}_front`, "arrival", x, y + 2);
}
m.point("inn_front", "arrival", inn.x, inn.y + 2);
// Back west along the road to the Crossroads.
m.zone("west_road_exit", "door", 0, ROAD_Y[0], 2, 2, { to: "crossroads", spot: "east_road" });
m.point("west_gate", "arrival", 4, ROAD_Y[0]);
// North up the lane to the Hearthside Ward (houses for sale).
for (let y = 26; y < 30; y++) for (const x of [14, 15]) clearSpot(x, y);
m.zone("ward_lane_door", "door", 14, 27, 2, 2, { to: "ward", spot: "gate" });
m.point("ward_lane", "arrival", 14, 33);
clearSpot(16, 37);
m.put("furniture", 16, 37, rpg(T.signpost), true);
// Places.
const prop = (name, type, x, y, solid = true) => {
  clearSpot(x, y);
  m.point(name, type, x, y);
  if (solid) m.solid(x, y);
};
prop("quest_board_2", "quest_board", 53, 44);
prop("well_2", "well", 51, 48);
m.point("market_2", "market", 46, 45); // the red stall (already solid)
prop("mill_wheel", "mill_wheel", 70, 32);
for (const [name, x, y] of [["miller", 66, 36], ["miller_door", 67, 37], ["miller_fields", 44, 58], ["miller_square", 52, 46], ["miller_rest", 64, 37]]) {
  clearSpot(x, y);
  m.point(name, "npc_spot", x, y);
}
// Water to drink: the river banks.
let w = 0;
for (let y = 1; y < H - 1; y++) {
  for (let x = 1; x < W - 1; x++) {
    if (!water(x, y) || (x + y) % 2) continue;
    const shore = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => !water(x + dx, y + dy) && !m.isSolid(x + dx, y + dy));
    if (shore) m.point(`water_${++w}`, "water", x, y);
  }
}
// Gathering spots.
const nrand = makeRandom(3606);
const nodes = [];
const freeTile = (x, y) =>
  x > 2 && y > 2 && x < W - 3 && y < H - 3 && !m.isSolid(x, y) && !m.isSolid(x, y - 1) && !roadMask(x, y) && !NORTH_TRAIL(x, y) && !NORTH_TRAIL(x - 1, y) && !NORTH_TRAIL(x + 1, y) && !inVillage(x, y) && !inField(x, y) && !water(x, y) && !m.get("walls", x, y) && !m.get("above", x, y);
function placeNodes(kind, count, where, solid) {
  let placed = 0;
  for (let tries = 0; tries < 6000 && placed < count; tries++) {
    const x = Math.floor(nrand() * W), y = Math.floor(nrand() * H);
    if (!where(x, y) || !freeTile(x, y) || nodes.some((n) => Math.abs(n.x - x) + Math.abs(n.y - y) < 5)) continue;
    clearSpot(x, y);
    nodes.push({ x, y });
    m.point(`node_${kind}_${++placed}`, `node_${kind}`, x, y);
    if (solid) m.solid(x, y);
  }
}
placeNodes("herb", 10, (x, y) => y < 22 || x > 78, false);
placeNodes("mushroom", 8, (x, y) => y < 20, false);
placeNodes("log", 8, (x, y) => y < 24, true);
placeNodes("berry", 10, (x, y) => x > 78 || y > 60, true);
placeNodes("ore", 6, (x, y) => x > 82 && (y < 30 || y > 60), true);

// Areas.
m.zone("village", "zone", VILLAGE.x0, VILLAGE.y0, VILLAGE.x1 - VILLAGE.x0 + 1, VILLAGE.y1 - VILLAGE.y0 + 1, { mood: "day", ambience: "forest", surface: "grass", name: "Millbrook", danger: "safe" });
m.zone("fields", "zone", 28, 58, 44, 20, { mood: "day", ambience: "forest", surface: "grass", name: "Millbrook Fields", danger: "safe" });
m.zone("lane", "zone", 12, 26, 6, 10, { mood: "day", ambience: "forest", surface: "grass", name: "Hearthside Lane", danger: "safe" });
m.zone("road", "zone", 0, 36, 28, 10, { mood: "day", ambience: "forest", surface: "grass", name: "The East Road", danger: "safe" });
m.zone("forest", "zone", 0, 0, W, 20, { mood: "forest", ambience: "forest", surface: "grass", name: "Northwood", danger: "dangerous" });
m.zone("meadows", "zone", 78, 0, W - 78, H, { mood: "forest", ambience: "forest", surface: "grass", name: "Eastmeadow", danger: "dangerous" });
m.zone("wilds", "zone", 0, 0, W, H, { mood: "day", ambience: "forest", surface: "grass", name: "Millbrook Vale", danger: "dangerous" });

writeMap(m, OUT, "Millbrook");
console.log(`wrote ${OUT} (${W}x${H}, ${m.objects.length} objects)`);
