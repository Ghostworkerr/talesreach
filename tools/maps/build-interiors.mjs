// Builds the small interiors behind town doors (task 3.6a): the Crossroads smithy, general store,
// chapel and Watch House (with the jail), and the Millbrook inn. Each is one room with a doorway
// in the middle of its south wall; stepping into the doorway takes you back outside.
// Run: node tools/maps/build-interiors.mjs   (then node tools/maps/build-chunks.mjs)
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createMap, indoor, rpg, writeMap } from "./lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const out = (name) => resolve(here, `../../assets/maps/${name}.tmj`);

// Tile ids (see docs/STYLE.md and build-inn.mjs).
const T = {
  woodFloor: 119, stoneFloor: 7,
  wTopL: 700, wTop: 698, wTopR: 701, wSide: 756, wJoinL: 757, wJoinR: 758, wCapL: 697, wCapR: 699,
  fUp: 873, fUpL: 872, fUpR: 874, fLo: 868, fLoL: 869, fLoR: 871,
  windowTop: 158, windowBottom: 215,
  rugTL: 922, rugT: 923, rugTR: 924, rugL: 979, rugC: 980, rugR: 981, rugBL: 1036, rugB: 1037, rugBR: 1038,
  hearthLit: 13, oven: 14, barrel: 23, barrel2: 26, keg: 24,
  bedHead: 72, bedFoot: 129,
  chairDown: 190, chairUp: 191, stool: 360,
  tableL: 361, tableM: 362, tableR: 364,
  candle: 418, torch: 416,
  crateFood: 357, crateFood2: 358, crateFood3: 359, crateOrange: 412,
  dresser: 308, shelf: 199, shelfBottom: 256,
};
const I = { counter: 325, counterBottles: 329, counterBottles2: 330, counterEnd: 324 };

/**
 * One room: walls around (x0..x1, y0..yb), floor inside, a 2-wide doorway in the south wall at
 * `door`, and an exit zone below it. `furnish(r)` adds the rest.
 */
function room({ name, display, W, H, x0, x1, y0, yb, door, floor = T.woodFloor, to, spot, mood, ambience = "fire", surface = "wood", furnish }) {
  const m = createMap(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) m.solid(x, y);
  for (let y = y0 + 1; y < yb; y++) for (let x = x0 + 1; x < x1; x++) {
    m.put("ground", x, y, rpg(floor));
    m.clear(x, y);
  }
  const hWall = (a, b, y, capL = T.wTop, capR = T.wTop) => {
    for (let x = a; x <= b; x++) {
      m.put("walls", x, y, rpg(x === a ? capL : x === b ? capR : T.wTop), true);
      m.put("walls", x, y + 1, rpg(x === a ? T.fUpL : x === b ? T.fUpR : T.fUp), true);
      m.put("walls", x, y + 2, rpg(x === a ? T.fLoL : x === b ? T.fLoR : T.fLo), true);
    }
  };
  const vWall = (x, a, b) => {
    for (let y = a; y <= b; y++) m.put("walls", x, y, rpg(T.wSide), true);
  };
  hWall(x0, x1, y0, T.wTopL, T.wTopR);
  vWall(x0, y0 + 1, yb);
  vWall(x1, y0 + 1, yb);
  for (const x of [x0, x1]) for (const y of [y0 + 1, y0 + 2]) m.put("walls", x, y, rpg(T.wSide), true);
  hWall(x0, door - 1, yb, T.wJoinL, T.wCapR);
  hWall(door + 2, x1, yb, T.wCapL, T.wJoinR);
  for (let y = yb; y <= yb + 3 && y < H; y++) for (const x of [door, door + 1]) {
    m.put("ground", x, y, rpg(floor));
    m.clear(x, y);
  }
  const r = {
    m,
    put: (layer, x, y, id, solid = false) => m.put(layer, x, y, id, solid),
    onWall(x, y, id) {
      m.put("decor", x, y, rpg(id));
      m.solid(x, y);
    },
    table(x, y, len, chairs = true) {
      for (let i = 0; i < len; i++) {
        m.put("furniture", x + i, y, rpg(i === 0 ? T.tableL : i === len - 1 ? T.tableR : T.tableM), true);
        if (chairs) {
          m.put("decor", x + i, y - 1, rpg(T.chairDown));
          m.put("decor", x + i, y + 1, rpg(T.chairUp));
        }
      }
    },
    rug(xa, ya, xb, yb2) {
      for (let y = ya; y <= yb2; y++) for (let x = xa; x <= xb; x++) {
        const top = y === ya, bot = y === yb2, left = x === xa, right = x === xb;
        const id = top ? (left ? T.rugTL : right ? T.rugTR : T.rugT) : bot ? (left ? T.rugBL : right ? T.rugBR : T.rugB) : left ? T.rugL : right ? T.rugR : T.rugC;
        m.put("decor", x, y, rpg(id));
      }
    },
    counter(xa, xb, y) {
      for (let x = xa; x <= xb; x++) m.put("furniture", x, y, indoor(x === xa ? I.counterEnd : x % 3 === 0 ? I.counterBottles : I.counter), true);
    },
  };
  furnish(r);
  m.zone(name, "zone", x0, y0, x1 - x0 + 1, yb - y0 + 3, { mood, ambience, surface, danger: "safe", name: display });
  m.zone(`${name}_exit`, "door", door, yb + 2, 2, 2, { to, spot });
  m.point(`${name}_entry`, "arrival", door, yb - 1);
  writeMap(m, out(name), display);
  console.log(`wrote ${out(name)} (${W}x${H}, ${m.objects.length} objects)`);
}

// ---- The Crossroads smithy: a forge, an anvil (mend and smith), racks of iron. ----
room({
  name: "smithy", display: "The Crossroads Smithy", W: 22, H: 15, x0: 3, x1: 18, y0: 1, yb: 10, door: 10, floor: T.stoneFloor,
  to: "crossroads", spot: "smithy_front", mood: "tavern", ambience: "fire", surface: "stone",
  furnish(r) {
    // The forge on the north wall (a fire: warm, and you can cook on it).
    r.put("furniture", 6, 4, rpg(T.hearthLit), true);
    r.put("furniture", 7, 4, rpg(T.oven), true);
    r.m.point("fireplace", "light", 6, 4);
    r.m.point("campfire_forge", "campfire", 6, 5);
    r.onWall(9, 3, T.torch);
    r.onWall(15, 3, T.torch);
    // Anvil (drawn by the game) in front of the forge.
    r.m.point("anvil_smithy", "anvil", 8, 6);
    r.m.solid(8, 6);
    // Barrels of quench water, crates of ore and bars.
    for (const [x, y, id] of [[4, 4, T.barrel], [4, 5, T.barrel2], [16, 4, T.crateFood2], [17, 4, T.crateOrange], [17, 8, T.crateFood3]]) r.put("furniture", x, y, rpg(id), true);
    // Weapon racks on the east wall.
    for (const y of [5, 6]) r.put("furniture", 17, y, rpg(y === 5 ? T.shelf : T.shelfBottom), true);
    r.counter(12, 15, 6);
    for (const [n, x, y] of [["smith", 13, 5], ["smith_forge", 7, 5], ["smith_anvil", 9, 6], ["smith_counter", 14, 5], ["smith_rest", 16, 8]]) r.m.point(n, "npc_spot", x, y);
  },
});

// ---- The general store: shelves of goods and a counter. ----
room({
  name: "store", display: "Pell's General Store", W: 22, H: 15, x0: 3, x1: 18, y0: 1, yb: 10, door: 10,
  to: "crossroads", spot: "store_front", mood: "tavern", ambience: "fire", surface: "wood",
  furnish(r) {
    for (let x = 5; x <= 16; x += 1) if (x !== 10 && x !== 11) r.put("furniture", x, 4, rpg(x % 2 ? T.shelf : T.shelfBottom), true);
    r.counter(6, 11, 6);
    for (const [x, y, id] of [[4, 8, T.crateFood], [5, 8, T.crateFood2], [16, 7, T.crateFood3], [17, 7, T.crateOrange], [17, 8, T.barrel]]) r.put("furniture", x, y, rpg(id), true);
    r.rug(13, 6, 15, 8);
    r.onWall(10, 3, T.windowBottom);
    r.onWall(11, 3, T.windowBottom);
    r.put("decor", 12, 6, rpg(T.candle));
    for (const [n, x, y] of [["grocer", 8, 5], ["grocer_shelf_1", 12, 5], ["grocer_shelf_2", 15, 5], ["grocer_rest", 14, 7]]) r.m.point(n, "npc_spot", x, y);
  },
});

// ---- The chapel: pews, an altar with candles, a long rug. ----
room({
  name: "chapel", display: "Chapel of the Dawn", W: 22, H: 18, x0: 3, x1: 18, y0: 1, yb: 13, door: 10, floor: T.stoneFloor,
  to: "crossroads", spot: "chapel_front", mood: "night", ambience: "fire", surface: "stone",
  furnish(r) {
    // The altar and candles at the north end.
    r.table(9, 4, 4, false);
    for (const x of [8, 13]) r.put("decor", x, 4, rpg(T.candle));
    r.m.point("altar", "altar", 10, 5);
    for (const x of [6, 15]) {
      r.onWall(x, 2, T.windowTop);
      r.onWall(x, 3, T.windowBottom);
    }
    // The aisle and the pews.
    r.rug(10, 5, 11, 12);
    for (const y of [7, 9, 11]) {
      for (let x = 5; x <= 8; x++) r.put("furniture", x, y, rpg(x === 5 ? T.tableL : x === 8 ? T.tableR : T.tableM), true);
      for (let x = 13; x <= 16; x++) r.put("furniture", x, y, rpg(x === 13 ? T.tableL : x === 16 ? T.tableR : T.tableM), true);
      for (let x = 5; x <= 16; x++) if (x < 9 || x > 12) r.put("decor", x, y + 1, rpg(T.chairUp));
    }
    for (const [n, x, y] of [["priestess", 11, 5], ["priestess_altar", 10, 5], ["priestess_pews_1", 9, 8], ["priestess_pews_2", 12, 10], ["priestess_rest", 16, 5]]) r.m.point(n, "npc_spot", x, y);
  },
});

// ---- The Watch House: the captain's desk, a rack of spears and the jail cell. ----
room({
  name: "watchhouse", display: "The Watch House", W: 24, H: 15, x0: 3, x1: 20, y0: 1, yb: 10, door: 8, floor: T.stoneFloor,
  to: "crossroads", spot: "watch_front", mood: "night", ambience: "fire", surface: "stone",
  furnish(r) {
    r.table(5, 5, 3, false);
    r.put("decor", 6, 4, rpg(T.chairDown));
    r.put("decor", 5, 5, rpg(T.candle));
    r.onWall(10, 3, T.torch);
    for (const y of [4, 5]) r.put("furniture", 4, y + 2, rpg(y === 4 ? T.shelf : T.shelfBottom), true);
    r.put("furniture", 11, 4, rpg(T.barrel), true);
    // The cell in the east half: a wall of bars drawn by the game around the prisoner's spot.
    r.m.point("jail_cell", "jail", 16, 5);
    r.m.point("jail_exit", "place", 13, 7);
    r.put("furniture", 18, 4, rpg(T.bedHead), true);
    r.put("furniture", 18, 5, rpg(T.bedFoot), true);
    for (const [n, x, y] of [["captain", 6, 4], ["captain_desk", 7, 6], ["captain_cell", 13, 5], ["captain_door", 9, 7]]) r.m.point(n, "npc_spot", x, y);
  },
});

// ---- The Millbrook inn: a small riverside tavern with a hearth. ----
room({
  name: "millbrook_inn", display: "The Mill Wheel Inn", W: 24, H: 16, x0: 3, x1: 20, y0: 1, yb: 11, door: 11,
  to: "millbrook", spot: "inn_front", mood: "tavern", ambience: "fire", surface: "wood",
  furnish(r) {
    r.put("furniture", 6, 4, rpg(T.hearthLit), true);
    r.m.point("fireplace", "light", 6, 4);
    r.m.point("campfire_hearth", "campfire", 6, 5);
    r.counter(13, 18, 5);
    for (const [x, g] of [[14, T.barrel], [15, T.keg], [17, T.barrel2]]) r.put("furniture", x, 3, rpg(g), true);
    r.table(6, 8, 3);
    r.table(13, 8, 3);
    r.onWall(10, 3, T.torch);
    r.rug(10, 6, 12, 7);
    for (const [n, x, y] of [["host", 16, 4], ["host_bar_1", 14, 4], ["host_bar_2", 18, 4], ["host_tables", 10, 9], ["host_hearth", 7, 5]]) r.m.point(n, "npc_spot", x, y);
  },
});

// ---- A Hearthside cottage (task 3.6b): every owner gets their own copy of this room. ----
// The exit door's "spot" is replaced by the server with the owner's own plot front.
room({
  name: "house", display: "Your Cottage", W: 24, H: 16, x0: 2, x1: 21, y0: 1, yb: 11, door: 11,
  to: "ward", spot: "gate", mood: "tavern", ambience: "fire", surface: "wood",
  furnish(r) {
    // Task 3.6c: a roomy, mostly bare cottage — the owner furnishes it in build mode.
    r.put("furniture", 5, 4, rpg(T.hearthLit), true);
    r.m.point("fireplace", "light", 5, 4);
    r.m.point("campfire_home", "campfire", 5, 5);
    r.put("furniture", 19, 4, rpg(T.bedHead), true);
    r.put("furniture", 19, 5, rpg(T.bedFoot), true);
    r.m.point("home_bed", "home_bed", 18, 5);
    r.m.point("strongbox", "strongbox", 8, 4);
    r.m.solid(8, 4);
    r.onWall(12, 3, T.windowBottom);
    r.onWall(15, 3, T.windowBottom);
  },
});

// ---- The Guild Hall (task 3.6d): every guild with a hall gets its own copy of this room. ----
// The hearth, the guild's banner over the long tables and the shared chest are always there;
// the workstations along the walls appear as the guild buys upgrades (the game draws them).
room({
  name: "guildhall", display: "Guild Hall", W: 30, H: 18, x0: 2, x1: 27, y0: 1, yb: 13, door: 14,
  to: "ward", spot: "guildhall_front", mood: "tavern", ambience: "fire", surface: "wood",
  furnish(r) {
    r.put("furniture", 6, 4, rpg(T.hearthLit), true);
    r.m.point("fireplace", "light", 6, 4);
    r.m.point("campfire_hall", "campfire", 6, 5);
    r.onWall(10, 3, T.torch);
    r.onWall(19, 3, T.torch);
    r.onWall(23, 3, T.windowBottom);
    // The banner hangs on the north wall over the head of the tables.
    r.m.point("guild_banner", "guild_banner", 14, 3);
    r.m.point("guild_chest", "guild_chest", 15, 4);
    r.m.solid(15, 4);
    r.table(10, 8, 9);
    r.table(10, 11, 9);
    r.rug(12, 5, 17, 6);
    for (const [x, y, id] of [[4, 4, T.barrel], [25, 4, T.keg], [25, 11, T.crateFood]]) r.put("furniture", x, y, rpg(id), true);
    // Workstation spots (task 3.6d upgrades): solid, drawn only once bought.
    for (const [name, x, y] of [["gh_workbench", 21, 5], ["gh_loom", 23, 5], ["gh_anvil", 4, 8], ["gh_brewery", 25, 7], ["gh_alchemy", 25, 9]]) {
      r.m.point(name, name, x, y);
      r.m.solid(x, y);
    }
  },
});

// =====================================================================================
// Homes and workshops behind more doors (owner request: "other games have a multitude of places
// to enter and people to talk to"). Small rooms, each lived in by someone with a story.
// =====================================================================================

/** A cosy home: hearth, bed, table, a rug, and whatever the owner's trade needs. */
function home({ name, display, to, spot, owner, extra, bed = true }) {
  room({
    name, display, W: 18, H: 13, x0: 2, x1: 15, y0: 1, yb: 8, door: 8,
    to, spot, mood: "tavern", ambience: "fire", surface: "wood",
    furnish(r) {
      r.put("furniture", 4, 4, rpg(T.hearthLit), true);
      r.m.point("fireplace", "light", 4, 4);
      r.m.point(`campfire_${name}`, "campfire", 4, 5);
      r.onWall(8, 3, T.windowBottom);
      if (bed) {
        r.put("furniture", 13, 4, rpg(T.bedHead), true);
        r.put("furniture", 13, 5, rpg(T.bedFoot), true);
      }
      r.put("furniture", 14, 7, rpg(T.dresser), true);
      r.table(6, 6, 2);
      r.rug(9, 5, 11, 6);
      r.put("decor", 6, 6, rpg(T.candle));
      extra?.(r);
      for (const [n, x, y] of [[owner, 10, 5], [`${owner}_hearth`, 5, 5], [`${owner}_table`, 8, 7], [`${owner}_rest`, 12, 6]]) r.m.point(n, "npc_spot", x, y);
    },
  });
}

// ---- The Crossroads ----
home({
  name: "bakery", display: "Hilde's Bakery", to: "crossroads", spot: "bakery_front", owner: "baker", bed: false,
  extra(r) {
    r.put("furniture", 5, 4, rpg(T.oven), true);
    r.counter(11, 13, 4);
    for (const [x, y, id] of [[3, 7, T.crateFood], [3, 6, T.crateFood2], [14, 4, T.barrel]]) r.put("furniture", x, y, rpg(id), true);
  },
});
home({
  name: "rook_house", display: "Mother Rook's Cottage", to: "crossroads", spot: "rook_house_front", owner: "herbalist",
  extra(r) {
    for (const x of [9, 10, 11]) r.put("furniture", x, 3 + 1, rpg(x % 2 ? T.shelf : T.shelfBottom), true);
    r.put("furniture", 3, 7, rpg(T.barrel2), true);
    r.put("decor", 7, 6, rpg(T.candle));
  },
});
home({
  name: "scribe_house", display: "Quill's Study", to: "crossroads", spot: "scribe_house_front", owner: "scribe",
  extra(r) {
    for (const x of [9, 10, 11, 12]) r.put("furniture", x, 4, rpg(x % 2 ? T.shelf : T.shelfBottom), true);
    r.put("decor", 7, 6, rpg(T.candle));
  },
});
home({ name: "nell_house", display: "Nell's Cottage", to: "crossroads", spot: "nell_house_front", owner: "woodcarver",
  extra(r) {
    for (const [x, y, id] of [[3, 7, T.barrel], [14, 6, T.crateFood2]]) r.put("furniture", x, y, rpg(id), true);
  },
});
home({ name: "tam_house", display: "Tam & Bess's Farmhouse", to: "crossroads", spot: "tam_house_front", owner: "farmwife",
  extra(r) {
    for (const [x, y, id] of [[3, 7, T.crateFood], [3, 6, T.crateFood3], [14, 6, T.barrel], [12, 4, T.bedHead], [12, 5, T.bedFoot]]) r.put("furniture", x, y, rpg(id), true);
  },
});

// ---- Millbrook ----
room({
  name: "mill", display: "The Water Mill", W: 20, H: 14, x0: 2, x1: 17, y0: 1, yb: 9, door: 9, floor: T.woodFloor,
  to: "millbrook", spot: "mill_front", mood: "day", ambience: "fire", surface: "wood",
  furnish(r) {
    // Millstones and sacks of flour; the great wheel turns outside.
    r.table(7, 5, 3, false);
    for (const [x, y, id] of [[3, 4, T.crateFood], [4, 4, T.crateFood2], [3, 5, T.crateFood3], [15, 4, T.barrel], [15, 5, T.barrel2], [15, 7, T.crateOrange]]) r.put("furniture", x, y, rpg(id), true);
    r.onWall(12, 3, T.windowBottom);
    r.onWall(6, 3, T.torch);
    for (const [n, x, y] of [["millhand", 10, 4], ["millhand_table", 8, 7], ["millhand_hearth", 5, 6], ["millhand_rest", 13, 7]]) r.m.point(n, "npc_spot", x, y);
  },
});
home({ name: "lise_house", display: "The Shepherd's Hut", to: "millbrook", spot: "lise_house_front", owner: "hob" });
home({ name: "agnes_house", display: "Agnes's Cottage", to: "millbrook", spot: "agnes_house_front", owner: "beekeeper",
  extra(r) {
    for (const [x, y, id] of [[3, 7, T.barrel], [3, 6, T.barrel2], [14, 6, T.crateFood]]) r.put("furniture", x, y, rpg(id), true);
  },
});

// ---- Saltcove ----
room({
  name: "gull_tavern", display: "The Salty Gull", W: 22, H: 15, x0: 3, x1: 18, y0: 1, yb: 10, door: 10,
  to: "saltcove", spot: "gull_front", mood: "tavern", ambience: "fire", surface: "wood",
  furnish(r) {
    r.put("furniture", 6, 4, rpg(T.hearthLit), true);
    r.m.point("fireplace", "light", 6, 4);
    r.m.point("campfire_gull", "campfire", 6, 5);
    r.counter(12, 16, 5);
    for (const [x, g] of [[13, T.barrel], [14, T.keg], [17, T.barrel2]]) r.put("furniture", x, 4, rpg(g), true);
    r.table(5, 8, 3);
    r.table(11, 8, 3);
    r.onWall(10, 3, T.torch);
    for (const [n, x, y] of [["barkeep", 15, 4], ["barkeep_bar", 16, 4], ["barkeep_tables", 9, 9], ["sailor", 7, 7], ["sailor_hearth", 7, 5], ["sailor_bar", 11, 6]]) r.m.point(n, "npc_spot", x, y);
  },
});
home({ name: "gilly_house", display: "The Net-Mender's Shack", to: "saltcove", spot: "gilly_house_front", owner: "netmender",
  extra(r) {
    for (const [x, y, id] of [[3, 7, T.barrel], [14, 6, T.crateFood2], [3, 6, T.crateFood]]) r.put("furniture", x, y, rpg(id), true);
  },
});
