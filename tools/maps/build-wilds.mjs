// Builds the wild regions of task 5.1 (GAME_SPEC §5 "Later"):
//   assets/maps/highpass.tmj — Greyspire Pass: a trail climbing north from Millbrook's Northwood
//     through rocky foothills, boulder fields and a mountain tarn up to the snowy Frostpeaks.
//     Harpies, rock golems, a frost giant. 64 x 96.
//   assets/maps/saltcove.tmj — Saltcove: the road runs on east from Millbrook to heath, a sandy
//     strand and the sea; smugglers camp in a cove; crabs on the sand, a sea serpent in the surf. 96 x 64.
//   assets/maps/ruins.tmj    — the Ashen Ruins beyond the pass: a burned old town, its graveyard,
//     a sunken temple of cultists, and in the north the scorched lair of Ashmaw the Elder Wyrm. 72 x 72.
// Run: node tools/maps/build-wilds.mjs   (then add-waystones.mjs and build-chunks.mjs; npm run maps does all)
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DIRT, WATER, createMap, makeNoise, makeRandom, paintTerrain, rpg, writeMap } from "./lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const out = (name) => resolve(here, `../../assets/maps/${name}.tmj`);
const shift = (set, by) => Object.fromEntries(Object.entries(set).map(([k, v]) => [k, v + by]));
/** Grey cobbles and pale sand: the same edge layout as the dirt set, further down the sheet. */
const STONE = shift(DIRT, 342);
const SAND = shift(DIRT, 684);

const T = {
  grass: 5, grassAlt: 62, rock: 7, rockAlt: 9, snow: 1527, scorched: 1027, scorchedAlt: 1084, sea: 60, lava: 809,
  treeTop: 583, treeTrunk: 640, pineTop: 588, pineTrunk: 645, fruitTop: 593, fruitTrunk: 650, deadTop: 597, deadTrunk: 654,
  bush: 526, berryBush: 594, roundBush: 538,
  flowers: [541, 595, 652], tufts: [598, 655],
  greyRocks: [1251, 1252, 1253], mossRocks: [1308, 1309, 1310], brownRocks: [1137, 1138, 1139], seaRocks: [1365, 1366, 1367, 1422, 1423, 1424],
  rubble: 671, brokenRocks: 620, orb: 563, altar: 677, gold: [668, 669, 670], coinsSmall: 615,
  graves: [621, 622, 623, 678, 679, 680],
  wallTop: [1106, 1107, 1108], wallLow: [1163, 1164, 1165], wallBlock: 1109,
  pillarBase: 1161, pillarShaft: 1104, pillarCap: 1160,
  tentL: 673, tentR: 674, campfire: 470, barrel: 23, crate: 357, crate2: 358, planks: 119, signpost: 19,
  // Houses (same tiles as the Crossroads; see build-region.mjs).
  roofTL: 1221, roofT: 1222, roofTR: 1223, roofL: 1278, roofM: 1279, roofR: 1280, eaveL: 1335, eave: 1336, eaveR: 1337,
  gableTL: 1217, gableT: 1222, gableTR: 1218, gableML: 1274, gableM: 1279, gableMR: 1275, gableBL: 1331, gableB: 1276, gableBR: 1332,
  wallUpL: 872, wallUp: 873, wallUpR: 874, wallLoL: 869, wallLo: 868, wallLoR: 871,
  door: 32, windowTop: 158, windowBottom: 215, torch: 416,
};

/** A house with a flat roof and a front wall; returns its door tile (walkable). */
function house(m, x0, y0, w, roofRows, door, windows = []) {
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
  m.clear(x0 + door, wy + 1);
  return { x: x0 + door, y: wy + 1 };
}
/** A small gable-roofed cottage (3 wide); returns its door tile. */
function cottageAt(m, x0, y0) {
  const g = [[T.gableTL, T.gableT, T.gableTR], [T.gableML, T.gableM, T.gableMR], [T.gableBL, T.gableB, T.gableBR]];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) m.put("walls", x0 + c, y0 + r, rpg(g[r][c]), true);
  for (let c = 0; c < 3; c++) {
    m.put("walls", x0 + c, y0 + 3, rpg(c === 0 ? T.wallUpL : c === 2 ? T.wallUpR : T.wallUp), true);
    m.put("walls", x0 + c, y0 + 4, rpg(c === 0 ? T.wallLoL : c === 2 ? T.wallLoR : T.wallLo), true);
  }
  m.put("decor", x0 + 1, y0 + 4, rpg(T.door));
  m.clear(x0 + 1, y0 + 4);
  return { x: x0 + 1, y: y0 + 4 };
}

/** Helpers bound to one map. */
function kit(m, seed) {
  const rand = makeRandom(seed);
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const clearSpot = (x, y) => {
    for (const layer of ["decor", "furniture", "above"]) m.put(layer, x, y, 0);
    m.clear(x, y);
  };
  const busy = (x, y) => m.isSolid(x, y) || m.get("walls", x, y) || m.get("furniture", x, y);
  const tree = (x, y, kind) => {
    if (busy(x, y) || busy(x, y - 1) || m.get("above", x, y - 1)) return false;
    const [top, trunk] = kind === "pine" ? [T.pineTop, T.pineTrunk] : kind === "fruit" ? [T.fruitTop, T.fruitTrunk] : kind === "dead" ? [T.deadTop, T.deadTrunk] : [T.treeTop, T.treeTrunk];
    m.put("furniture", x, y, rpg(trunk), true);
    m.put("above", x, y - 1, rpg(top));
    return true;
  };
  const rock = (x, y, list) => {
    if (busy(x, y)) return false;
    m.put("furniture", x, y, rpg(pick(list)), true);
    return true;
  };
  const prop = (name, type, x, y, solid = true) => {
    clearSpot(x, y);
    m.point(name, type, x, y);
    if (solid) m.solid(x, y);
  };
  /** Drinking spots along the shore of a water mask. */
  const waterPoints = (water, prefix = "water") => {
    let n = 0;
    for (let y = 1; y < m.H - 1; y++) {
      for (let x = 1; x < m.W - 1; x++) {
        if (!water(x, y) || (x + y) % 2) continue;
        const shore = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => !water(x + dx, y + dy) && !m.isSolid(x + dx, y + dy));
        if (shore) m.point(`${prefix}_${++n}`, "water", x, y);
      }
    }
    return n;
  };
  const nodes = [];
  const nrand = makeRandom(seed + 1);
  const placeNodes = (kind, count, where, free, solid) => {
    let placed = 0;
    for (let tries = 0; tries < 8000 && placed < count; tries++) {
      const x = Math.floor(nrand() * m.W), y = Math.floor(nrand() * m.H);
      if (x < 3 || y < 3 || x > m.W - 4 || y > m.H - 4) continue;
      if (!where(x, y) || !free(x, y) || busy(x, y) || busy(x, y - 1) || m.get("above", x, y)) continue;
      if (nodes.some((n) => Math.abs(n.x - x) + Math.abs(n.y - y) < 5)) continue;
      clearSpot(x, y);
      nodes.push({ x, y });
      m.point(`node_${kind}_${++placed}`, `node_${kind}`, x, y);
      if (solid) m.solid(x, y);
    }
    if (placed < count) throw new Error(`only ${placed}/${count} ${kind} nodes`);
  };
  return { rand, pick, clearSpot, tree, rock, prop, waterPoints, placeNodes, busy };
}

// =====================================================================================
// Greyspire Pass (mountains)
// =====================================================================================
{
  const W = 64, H = 96;
  const m = createMap(W, H);
  const { rand, pick, clearSpot, tree, rock, prop, waterPoints, placeNodes } = kit(m, 5101);
  const nEdge = makeNoise(5111, 6);
  const nRock = makeNoise(5121, 5);
  const nWood = makeNoise(5131, 7);
  const grassLine = (x) => 70 + Math.round((nEdge(x, 0) - 0.5) * 8);
  const snowLine = (x) => 26 + Math.round((nEdge(x, 40) - 0.5) * 8);
  const zoneOf = (x, y) => (y >= grassLine(x) ? "grass" : y < snowLine(x) ? "snow" : "rock");
  // The trail winds up the mountain, 3 tiles wide.
  const trailX = (y) => 30 + Math.round(Math.sin(y / 11) * 10 + Math.sin(y / 5) * 2);
  const onTrail = (x, y) => x >= trailX(y) && x <= trailX(y) + 2;
  const nearTrail = (x, y, d) => x >= trailX(y) - d && x <= trailX(y) + 2 + d;
  // A small mountain tarn, ringed by alpine grass.
  const TARN = { cx: 14, cy: 47, rx: 5, ry: 3.4 };
  const tarnD = (x, y) => ((x - TARN.cx) / TARN.rx) ** 2 + ((y - TARN.cy) / TARN.ry) ** 2;
  const inTarn = (x, y) => tarnD(x, y) <= 1;
  const tarnMeadow = (x, y) => tarnD(x, y) <= 2.6;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const z = tarnMeadow(x, y) ? "grass" : zoneOf(x, y);
      const id = z === "grass" ? (rand() < 0.18 ? T.grassAlt : T.grass) : z === "snow" ? T.snow : rand() < 0.3 ? T.rockAlt : T.rock;
      m.put("ground", x, y, rpg(id));
    }
  }
  const water = paintTerrain(m, inTarn, WATER);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (water(x, y)) m.solid(x, y);
  paintTerrain(m, (x, y) => onTrail(x, y) && !water(x, y), DIRT);

  // Boulder fields and crags (never on or right beside the trail).
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (nearTrail(x, y, 2) || water(x, y) || tarnMeadow(x, y)) continue;
      const edge = x < 2 || x > W - 3 || y < 2 || y > H - 3;
      const z = zoneOf(x, y);
      const rocks = z === "grass" ? T.mossRocks : T.greyRocks;
      if (edge) {
        if (z !== "grass" || rand() < 0.5) rock(x, y, rocks);
        else tree(x, y, "pine");
      } else if (nRock(x, y) > 0.7 && rand() < 0.4) rock(x, y, rocks);
      else if (z !== "snow" && y > 34 && nWood(x, y) > 0.55 && rand() < 0.5) tree(x, y, "pine");
      else if (z === "snow" && rand() < 0.012) tree(x, y, "dead");
      else if (z === "grass" && rand() < 0.05) m.put("decor", x, y, rpg(pick([...T.flowers, ...T.tufts])));
      else if (z === "rock" && rand() < 0.02) m.put("decor", x, y, rpg(T.brokenRocks));
    }
  }
  // Bones and rubble on the harpies' crags.
  for (let i = 0; i < 14; i++) {
    const x = 40 + Math.floor(rand() * 18), y = 30 + Math.floor(rand() * 16);
    if (!m.isSolid(x, y) && !onTrail(x, y)) m.put("decor", x, y, rpg(T.rubble));
  }

  // Ways in and out: south down to Millbrook, north over the pass to the Ashen Ruins.
  const south = trailX(H - 2);
  for (let y = H - 3; y < H; y++) for (let x = south - 1; x <= south + 3; x++) clearSpot(x, y);
  m.zone("millbrook_trail", "door", south, H - 2, 3, 2, { to: "millbrook", spot: "north_trail" });
  m.point("south_trail", "arrival", trailX(H - 7) + 1, H - 7);
  const north = trailX(0);
  for (let y = 0; y < 3; y++) for (let x = north - 1; x <= north + 3; x++) clearSpot(x, y);
  m.zone("ruins_gate", "door", north, 0, 3, 2, { to: "ruins", spot: "pass_gate" });
  m.point("ruins_road", "arrival", trailX(5) + 1, 5);
  for (const [x, y] of [[trailX(H - 10) + 4, H - 10], [trailX(8) - 2, 8]]) {
    clearSpot(x, y);
    m.put("furniture", x, y, rpg(T.signpost), true);
  }

  waterPoints(water);
  const free = (x, y) => !nearTrail(x, y, 1) && !water(x, y);
  placeNodes("ore", 12, (x, y) => zoneOf(x, y) === "rock" && !tarnMeadow(x, y), free, true);
  placeNodes("herb", 6, (x, y) => tarnMeadow(x, y) || zoneOf(x, y) === "grass", free, false);
  placeNodes("log", 5, (x, y) => y > 40 && zoneOf(x, y) !== "snow", free, true);
  placeNodes("mushroom", 4, (x, y) => zoneOf(x, y) === "grass", free, false);
  prop("cairn", "landmark", trailX(30) + 4, 30, true);
  // Old Ulric the hermit's camp, beside the tarn (a hidden quest begins here).
  {
    const hx = 21, hy = 52;
    for (let y = hy - 1; y <= hy + 3; y++) for (let x = hx - 2; x <= hx + 4; x++) clearSpot(x, y);
    m.put("furniture", hx, hy, rpg(T.tentL), true);
    m.put("furniture", hx + 1, hy, rpg(T.tentR), true);
    m.put("decor", hx + 3, hy + 2, rpg(T.campfire));
    m.solid(hx + 3, hy + 2);
    m.point("hermit_camp", "npc_spot", hx + 1, hy + 2);
    m.point("hermit_fire", "npc_spot", hx + 2, hy + 3);
    m.point("campfire_hermit", "campfire", hx + 3, hy + 2);
  }

  m.zone("foothills", "zone", 0, 66, W, H - 66, { mood: "forest", ambience: "wind", surface: "grass", name: "Greyspire Foothills", danger: "dangerous" });
  m.zone("peaks", "zone", 0, 0, W, 24, { mood: "forest", ambience: "wind", surface: "grass", name: "The Frostpeaks", danger: "dangerous" });
  m.zone("pass", "zone", 0, 0, W, H, { mood: "forest", ambience: "wind", surface: "grass", name: "Greyspire Pass", danger: "dangerous" });
  writeMap(m, out("highpass"), "Greyspire Pass");
  console.log(`wrote highpass (${W}x${H}, ${m.objects.length} objects)`);
}

// =====================================================================================
// Saltcove (coast)
// =====================================================================================
{
  const W = 96, H = 64;
  const m = createMap(W, H);
  const { rand, pick, clearSpot, tree, rock, waterPoints, placeNodes } = kit(m, 5201);
  const nWood = makeNoise(5211, 6);
  const nDune = makeNoise(5221, 5);
  const ROAD_Y = [30, 31];
  const shore = (y) => 76 + Math.round(Math.sin(y / 7) * 3 + Math.sin(y / 3) * 1);
  const beachFrom = (y) => shore(y) - 12 - Math.round(nDune(0, y) * 5);
  const isSea = (x, y) => x > shore(y);
  const onBeach = (x, y) => x >= beachFrom(y) && x <= shore(y) + 1;
  const COVE = { x0: 54, y0: 3, x1: 72, y1: 15 };
  const inCove = (x, y) => x >= COVE.x0 && x <= COVE.x1 && y >= COVE.y0 && y <= COVE.y1;
  const POND = { cx: 22, cy: 45, rx: 4, ry: 3 };
  const inPond = (x, y) => ((x - POND.cx) / POND.rx) ** 2 + ((y - POND.cy) / POND.ry) ** 2 <= 1;
  const roadEnd = 58;
  const onRoad = (x, y) => (ROAD_Y.includes(y) && x <= roadEnd) || (x >= roadEnd - 1 && x <= roadEnd && y >= ROAD_Y[0] && y <= 36);

  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) m.put("ground", x, y, rpg(x >= beachFrom(y) + 3 ? T.sea : rand() < 0.18 ? T.grassAlt : T.grass));
  // The sand covers the land side; the sea shows under the sand's seaward edge.
  paintTerrain(m, (x, y) => onBeach(x, y) || inCove(x, y), SAND);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (isSea(x, y) && x > shore(y) + 1) m.solid(x, y);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (x === shore(y) + 1) m.solid(x, y);
  const pond = paintTerrain(m, inPond, WATER);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (pond(x, y)) m.solid(x, y);
  paintTerrain(m, (x, y) => onRoad(x, y) && !onBeach(x, y), DIRT);
  // Rocks in the surf.
  for (let i = 0; i < 40; i++) {
    const y = 1 + Math.floor(rand() * (H - 2));
    const x = shore(y) + 3 + Math.floor(rand() * (W - shore(y) - 4));
    if (x < W) m.put("decor", x, y, rpg(pick(T.seaRocks)));
  }
  // The smugglers' camp: two tents, a fire, barrels and crates of contraband.
  for (const [x, y] of [[58, 6], [66, 6]]) {
    m.put("furniture", x, y, rpg(T.tentL), true);
    m.put("furniture", x + 1, y, rpg(T.tentR), true);
  }
  m.put("decor", 63, 10, rpg(T.campfire));
  m.solid(63, 10);
  for (const [x, y] of [[56, 12], [57, 12], [70, 9], [70, 10], [69, 13]]) m.put("furniture", x, y, rpg(pick([T.barrel, T.crate, T.crate2])), true);
  // A wreck washed up on the strand.
  for (const [x, y] of [[66, 50], [67, 50], [68, 51], [66, 52], [69, 52]]) m.put("decor", x, y, rpg(T.planks));
  for (const [x, y] of [[65, 51], [70, 50]]) m.put("furniture", x, y, rpg(pick([T.barrel, T.crate])), true);

  // Heath: wind-bent trees, bushes, rocks; the cove backed by a rocky bluff.
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (onRoad(x, y) || ROAD_Y.includes(y - 1) || ROAD_Y.includes(y + 1) || onBeach(x, y) || isSea(x, y) || pond(x, y) || inCove(x, y)) continue;
      const edge = x < 2 || y < 2 || y > H - 3;
      const bluff = x >= COVE.x0 - 3 && x <= COVE.x1 + 2 && y <= COVE.y1 + 2 && !inCove(x, y);
      if (edge && !(x < 2 && ROAD_Y.includes(y))) tree(x, y, rand() < 0.5 ? "pine" : "leafy");
      else if (bluff && rand() < 0.7) rock(x, y, T.greyRocks);
      else if (nWood(x, y) > 0.6 && rand() < 0.5) tree(x, y, rand() < 0.3 ? "fruit" : "leafy");
      else if (rand() < 0.02) rock(x, y, T.mossRocks);
      else if (rand() < 0.03) m.put("furniture", x, y, rpg(pick([T.bush, T.berryBush, T.roundBush])), true);
      else if (rand() < 0.05) m.put("decor", x, y, rpg(pick([...T.flowers, ...T.tufts])));
    }
  }
  // The cove opens onto the beach on its south side.
  for (let x = COVE.x0 + 4; x <= COVE.x0 + 9; x++) for (let y = COVE.y1 + 1; y <= COVE.y1 + 3; y++) clearSpot(x, y);

  // Saltcove hamlet (owner request: more places to enter, more people): a fishing village where the
  // road meets the sand — the Salty Gull tavern, the net-mender's shack and a fisher's cottage.
  const HAMLET = { x0: 34, y0: 17, x1: 58, y1: 29 };
  const inHamlet = (x, y) => x >= HAMLET.x0 && x <= HAMLET.x1 && y >= HAMLET.y0 && y <= HAMLET.y1;
  for (let y = HAMLET.y0; y <= HAMLET.y1; y++) for (let x = HAMLET.x0; x <= HAMLET.x1; x++) {
    for (const layer of ["walls", "decor", "furniture", "above"]) m.put(layer, x, y, 0);
    m.clear(x, y);
  }
  const gull = house(m, 42, 19, 9, 4, 4, [1, 7]);
  m.put("decor", gull.x - 1, gull.y, rpg(T.torch));
  m.put("decor", gull.x + 1, gull.y, rpg(T.torch));
  const shack = cottageAt(m, 36, 21);
  cottageAt(m, 54, 21);
  // A lane of trodden earth down to the road, drying racks and barrels of salt fish.
  paintTerrain(m, (x, y) => (x === gull.x && y > gull.y && y < ROAD_Y[0]) || (y === 27 && x >= 37 && x <= 55), DIRT);
  for (const [x, y] of [[39, 27 - 2], [52, 25], [53, 25], [40, 25]]) m.put("furniture", x, y, rpg(pick([T.barrel, T.crate, T.crate2])), true);
  m.zone("gull_door", "door", gull.x, gull.y, 1, 1, { to: "gull_tavern", spot: "gull_tavern_entry" });
  m.point("gull_front", "arrival", gull.x, gull.y + 2);
  m.zone("gilly_door", "door", shack.x, shack.y, 1, 1, { to: "gilly_house", spot: "gilly_house_entry" });
  m.point("gilly_house_front", "arrival", shack.x, shack.y + 2);
  for (const [n, x, y] of [["hamlet_square", 46, 27], ["hamlet_east", 55, 27], ["hamlet_west", 38, 27], ["net_racks", 60, 33], ["strand_walk", 64, 40]]) m.point(n, "npc_spot", x, y);
  // The wreck on the strand: something glints in it (a hidden quest's clue).
  m.point("wreck", "clue", 67, 51);

  m.zone("millbrook_road", "door", 0, ROAD_Y[0], 2, 2, { to: "millbrook", spot: "east_gate" });
  m.point("west_road", "arrival", 4, ROAD_Y[0]);
  clearSpot(6, ROAD_Y[0] - 2);
  m.put("furniture", 6, ROAD_Y[0] - 2, rpg(T.signpost), true);
  waterPoints(pond);
  const free = (x, y) => !onRoad(x, y) && !pond(x, y) && !isSea(x, y) && !inHamlet(x, y);
  placeNodes("herb", 6, (x) => x < 50, free, false);
  placeNodes("berry", 6, (x) => x < 50, free, true);
  placeNodes("log", 5, (x) => x < 48, free, true);
  placeNodes("ore", 3, (x, y) => x >= COVE.x0 - 3 && x <= COVE.x1 + 2 && y <= COVE.y1 + 2 && !inCove(x, y), free, true);
  placeNodes("mushroom", 3, (x) => x < 40, free, false);

  m.zone("hamlet", "zone", HAMLET.x0, HAMLET.y0, HAMLET.x1 - HAMLET.x0 + 1, HAMLET.y1 - HAMLET.y0 + 4, { mood: "day", ambience: "wind", surface: "grass", name: "Saltcove Hamlet", danger: "safe" });
  m.zone("cove", "zone", COVE.x0, COVE.y0, COVE.x1 - COVE.x0 + 1, COVE.y1 - COVE.y0 + 1, { mood: "night", ambience: "wind", surface: "grass", name: "Smugglers' Cove", danger: "dangerous" });
  m.zone("strand", "zone", 60, 0, W - 60, H, { mood: "day", ambience: "wind", surface: "grass", name: "Saltcove Strand", danger: "dangerous" });
  m.zone("heath", "zone", 0, 0, W, H, { mood: "day", ambience: "wind", surface: "grass", name: "Saltcove Heath", danger: "dangerous" });
  writeMap(m, out("saltcove"), "Saltcove");
  console.log(`wrote saltcove (${W}x${H}, ${m.objects.length} objects)`);
}

// =====================================================================================
// The Ashen Ruins and the dragon's lair
// =====================================================================================
{
  const W = 72, H = 72;
  const m = createMap(W, H);
  const { rand, pick, clearSpot, tree, rock, prop, placeNodes } = kit(m, 5301);
  const nAsh = makeNoise(5311, 5);
  const LAIR = { x0: 16, y0: 2, x1: 55, y1: 22 };
  const inLair = (x, y) => x >= LAIR.x0 && x <= LAIR.x1 && y >= LAIR.y0 && y <= LAIR.y1;
  const TEMPLE = { x0: 28, y0: 34, x1: 44, y1: 46 };
  const inTemple = (x, y) => x >= TEMPLE.x0 && x <= TEMPLE.x1 && y >= TEMPLE.y0 && y <= TEMPLE.y1;
  const GRAVES = { x0: 6, y0: 30, x1: 20, y1: 44 };
  const inGraves = (x, y) => x >= GRAVES.x0 && x <= GRAVES.x1 && y >= GRAVES.y0 && y <= GRAVES.y1;
  const onRoad = (x, y) => (x >= 34 && x <= 37 && y >= 22) || (y >= 52 && y <= 53 && x >= 10 && x <= 62);
  // Pools of fire (the sheet's rimmed orange pool: 3 x 3 tiles, stretched to any size).
  const POOLS = [{ x0: 18, y0: 6, x1: 22, y1: 12 }, { x0: 49, y0: 9, x1: 53, y1: 15 }, { x0: 32, y0: 2, x1: 40, y1: 4 }];
  const LAVA = { TL: 751, T: 752, TR: 753, L: 808, C: 809, R: 810, BL: 865, B: 866, BR: 867 };
  const poolAt = (x, y) => POOLS.find((p) => x >= p.x0 && x <= p.x1 && y >= p.y0 && y <= p.y1);
  const lavaAt = (x, y) => !!poolAt(x, y);
  const lavaTile = (x, y) => {
    const p = poolAt(x, y);
    const v = y === p.y0 ? "T" : y === p.y1 ? "B" : "";
    const h = x === p.x0 ? "L" : x === p.x1 ? "R" : "";
    return LAVA[v + h] ?? LAVA[v || h || "C"];
  };

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const scorched = y < 26 + Math.round((nAsh(x, 0) - 0.5) * 6);
      const id = scorched ? (rand() < 0.3 ? T.scorchedAlt : T.scorched) : nAsh(x, y) > 0.7 ? (rand() < 0.2 ? T.grassAlt : T.grass) : rand() < 0.35 ? T.rockAlt : T.rock;
      m.put("ground", x, y, rpg(id));
      if (lavaAt(x, y)) {
        m.put("decor", x, y, rpg(lavaTile(x, y)));
        m.solid(x, y);
      }
    }
  }
  paintTerrain(m, (x, y) => (onRoad(x, y) || inTemple(x, y)) && !lavaAt(x, y), STONE);

  // Broken walls of the old town: short runs two tiles tall, with gaps.
  const wall = (x0, y0, len) => {
    for (let i = 0; i < len; i++) {
      const x = x0 + i;
      if (onRoad(x, y0) || onRoad(x, y0 + 1) || inTemple(x, y0) || inTemple(x, y0 + 1)) continue;
      if (rand() < 0.15) continue; // a fallen gap
      m.put("walls", x, y0, rpg(i === 0 ? T.wallBlock : pick(T.wallTop)), true);
      m.put("walls", x, y0 + 1, rpg(pick(T.wallLow)), true);
    }
  };
  for (const [x, y, len] of [[8, 26, 9], [24, 26, 8], [42, 26, 10], [56, 28, 9], [46, 48, 7], [22, 48, 8], [52, 38, 6], [56, 58, 8], [12, 58, 7], [26, 60, 5], [44, 60, 6]]) wall(x, y, len);
  const pillar = (x, y, broken) => {
    if (m.isSolid(x, y) || m.isSolid(x, y - 1)) return;
    m.put("furniture", x, y, rpg(T.pillarBase), true);
    m.put("above", x, y - 1, rpg(T.pillarShaft));
    if (!broken) m.put("above", x, y - 2, rpg(T.pillarCap));
  };
  // The temple: a ring of pillars around the cultists' altar.
  for (const [x, y] of [[29, 36], [43, 36], [29, 45], [43, 45], [33, 35], [39, 35]]) pillar(x, y, (x + y) % 3 === 0);
  prop("altar", "landmark", 36, 40, true);
  m.put("furniture", 36, 40, rpg(T.altar), true);
  for (const [x, y] of [[34, 39], [38, 39]]) m.put("decor", x, y, rpg(T.orb));
  prop("old_well", "well", 30, 50, true);
  // The graveyard.
  for (let y = GRAVES.y0 + 1; y < GRAVES.y1; y += 3) for (let x = GRAVES.x0 + 1; x < GRAVES.x1; x += 3) if (rand() < 0.8) m.put("furniture", x, y, rpg(pick(T.graves)), true);
  // The lair: bones, rubble and the wyrm's hoard of gold.
  for (let i = 0; i < 30; i++) {
    const x = LAIR.x0 + 4 + Math.floor(rand() * (LAIR.x1 - LAIR.x0 - 8));
    const y = LAIR.y0 + 3 + Math.floor(rand() * (LAIR.y1 - LAIR.y0 - 6));
    if (m.isSolid(x, y) || lavaAt(x, y)) continue;
    m.put("decor", x, y, rpg(i % 3 === 0 ? T.rubble : i % 3 === 1 ? pick(T.gold) : T.coinsSmall));
  }
  // Scorched dead trees, crags at the edges.
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (onRoad(x, y) || inTemple(x, y) || lavaAt(x, y) || m.isSolid(x, y)) continue;
      const edge = x < 2 || x > W - 3 || y < 2 || y > H - 3;
      if (edge && !(y > H - 3 && x >= 33 && x <= 38)) rock(x, y, y < 26 ? T.brownRocks : T.greyRocks);
      else if (inLair(x, y)) {
        if (rand() < 0.03) rock(x, y, T.brownRocks);
      } else if (inGraves(x, y)) {
        if (rand() < 0.04) tree(x, y, "dead");
      } else if (rand() < 0.035) tree(x, y, "dead");
      else if (rand() < 0.03) rock(x, y, T.greyRocks);
      else if (rand() < 0.04) m.put("decor", x, y, rpg(pick([T.rubble, T.brokenRocks])));
    }
  }
  // The pass back down to Greyspire.
  for (let y = H - 3; y < H; y++) for (let x = 33; x <= 38; x++) clearSpot(x, y);
  m.zone("pass_down", "door", 35, H - 2, 2, 2, { to: "highpass", spot: "ruins_road" });
  m.point("pass_gate", "arrival", 35, H - 6);
  clearSpot(39, H - 8);
  m.put("furniture", 39, H - 8, rpg(T.signpost), true);

  const free = (x, y) => !onRoad(x, y) && !lavaAt(x, y) && !inTemple(x, y);
  placeNodes("ore", 6, (x, y) => !inLair(x, y), free, true);
  placeNodes("mushroom", 4, (x, y) => inGraves(x, y) || y > 50, free, false);
  placeNodes("herb", 3, (x, y) => y > 50, free, false);

  m.zone("lair", "zone", LAIR.x0, LAIR.y0, LAIR.x1 - LAIR.x0 + 1, LAIR.y1 - LAIR.y0 + 1, { mood: "combat", ambience: "fire", surface: "grass", name: "The Wyrm's Lair", danger: "dangerous" });
  m.zone("temple", "zone", TEMPLE.x0, TEMPLE.y0, TEMPLE.x1 - TEMPLE.x0 + 1, TEMPLE.y1 - TEMPLE.y0 + 1, { mood: "night", ambience: "wind", surface: "grass", name: "The Sunken Temple", danger: "dangerous" });
  m.zone("graves", "zone", GRAVES.x0, GRAVES.y0, GRAVES.x1 - GRAVES.x0 + 1, GRAVES.y1 - GRAVES.y0 + 1, { mood: "night", ambience: "wind", surface: "grass", name: "The Ashen Graves", danger: "dangerous" });
  m.zone("ruins", "zone", 0, 0, W, H, { mood: "night", ambience: "wind", surface: "grass", name: "The Ashen Ruins", danger: "dangerous" });
  writeMap(m, out("ruins"), "The Ashen Ruins");
  console.log(`wrote ruins (${W}x${H}, ${m.objects.length} objects)`);
}
