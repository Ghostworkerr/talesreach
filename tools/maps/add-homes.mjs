// Homes for the villagers' households (owner request: "houses, huts or slums" — the townsfolk need
// real homes, not just the square). Stamps cottages, huts and, on the Crossroads' southern edge, a
// shanty row of shacks with crates and barrels into open grass on the hand-made towns. Exterior
// only: the doors are painted on (solid), like the capitals' houses. Each home gets a point
// `home_<n>` (type "npc_spot", property kind = cottage | hut | shack) on the tile in front of its
// door — the household's own spot (server/src/world/population.ts).
//
// Safe to run again: the tiles it changed are kept in the map property "homesUndo" and put back
// first. Never builds on roads, fields, farm plots, water, monster spawn areas or any object, and
// checks afterwards that every home and every old spot can still be walked to. Run after
// add-gates.mjs and before build-chunks.mjs (npm run maps).
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MAPS = resolve(dirname(fileURLToPath(import.meta.url)), "../../assets/maps");
const rpg = (id) => 1 + id;

// Same tiles as the Crossroads' cottages (build-region.mjs) and the capitals (worldgen/town.ts).
const T = {
  roofTL: 1221, roofT: 1222, roofTR: 1223, roofL: 1278, roofM: 1279, roofR: 1280, eaveL: 1335, eave: 1336, eaveR: 1337,
  gable: [[1217, 1222, 1218], [1274, 1279, 1275], [1331, 1276, 1332]],
  wallUpL: 872, wallUp: 873, wallUpR: 874, wallLoL: 869, wallLo: 868, wallLoR: 871,
  door: 32, windowTop: 158, windowBottom: 215, barrel: 23, crate: 357, crate2: 358, planks: 119,
};
const GRASS = new Set([rpg(5), rpg(62)]);

/**
 * Where homes may go (tiles, inclusive) and what to build, per map. Monster areas (see
 * server/src/world/monsters.ts) are listed so nothing is built in them.
 */
const PLANS = {
  crossroads: {
    from: "inn_front",
    areas: [
      { x0: 42, y0: 84, x1: 61, y1: 99 },
      { x0: 66, y0: 84, x1: 88, y1: 94 },
      { x0: 90, y0: 90, x1: 122, y1: 106 },
    ],
    build: ["cottage", "cottage", "hut", "cottage", "hut", "cottage", "cottage", "hut", "cottage", "hut"],
    // The shanty row: shacks side by side along the southern edge of town.
    shanty: { x0: 66, y0: 93, x1: 104, y1: 102, count: 6 },
    avoid: [
      { x0: 89, y0: 53, x1: 122, y1: 88 }, { x0: 4, y0: 86, x1: 40, y1: 122 }, { x0: 30, y0: 58, x1: 39, y1: 67 },
      { x0: 13, y0: 62, x1: 22, y1: 69 }, { x0: 6, y0: 40, x1: 40, y1: 52 }, { x0: 70, y0: 34, x1: 120, y1: 45 }, { x0: 38, y0: 12, x1: 56, y1: 24 },
    ],
  },
  millbrook: {
    from: "inn_front",
    areas: [
      { x0: 20, y0: 48, x1: 29, y1: 58 },
      { x0: 36, y0: 42, x1: 45, y1: 58 },
      { x0: 61, y0: 42, x1: 73, y1: 58 },
      { x0: 46, y0: 18, x1: 72, y1: 27 },
      { x0: 3, y0: 48, x1: 19, y1: 58 },
    ],
    build: ["cottage", "cottage", "hut", "cottage", "cottage", "hut", "cottage", "hut", "cottage", "cottage"],
    avoid: [
      { x0: 6, y0: 3, x1: 70, y1: 15 }, { x0: 82, y0: 6, x1: 92, y1: 72 }, { x0: 30, y0: 60, x1: 66, y1: 76 },
      { x0: 4, y0: 34, x1: 18, y1: 47 }, { x0: 80, y0: 60, x1: 92, y1: 74 },
    ],
  },
};

/** Footprints (w x h tiles; the door on the bottom row at `door`). */
const SHAPES = { cottage: { w: 3, h: 5, door: 1 }, hut: { w: 3, h: 4, door: 1 }, shack: { w: 3, h: 4, door: 1 } };

function addHomes(name, plan) {
  const path = resolve(MAPS, `${name}.tmj`);
  const tmj = JSON.parse(readFileSync(path, "utf8"));
  const W = tmj.width;
  const H = tmj.height;
  const layer = (n) => tmj.layers.find((l) => l.name === n && l.type === "tilelayer").data;
  const L = { Ground: layer("Ground"), Walls: layer("Walls"), Decor: layer("Decor"), Furniture: layer("Furniture"), Above: layer("Above"), Collision: layer("Collision") };
  const objects = tmj.layers.find((l) => l.type === "objectgroup");
  tmj.properties = tmj.properties ?? [];

  // ---- undo the last run ----
  const undoProp = tmj.properties.find((p) => p.name === "homesUndo");
  if (undoProp) {
    for (const [ln, i, gid] of JSON.parse(undoProp.value)) L[ln][i] = gid;
    tmj.properties = tmj.properties.filter((p) => p.name !== "homesUndo");
  }
  objects.objects = objects.objects.filter((o) => !/^home_\d+$/.test(o.name ?? ""));
  const undo = [];
  const set = (ln, x, y, gid) => {
    const i = y * W + x;
    if (L[ln][i] === gid) return;
    undo.push([ln, i, L[ln][i]]);
    L[ln][i] = gid;
  };
  const solidGid = L.Collision.find((g) => g) ?? rpg(756);
  const from = objects.objects.find((o) => o.name === plan.from);
  const reachable = () => flood(W, H, L.Collision, Math.floor(from.x / 16), Math.floor(from.y / 16));
  const before = reachable();

  // ---- what's taken ----
  const busy = new Uint8Array(W * H); // objects (points, doors, places) and a ring around them
  for (const o of objects.objects) {
    const big = o.width >= 10 * 16 || o.height >= 10 * 16; // area zones (town, forest, wilds…) don't block
    if (big && o.type !== "farm_plot") continue;
    const x0 = Math.floor(o.x / 16) - 1;
    const y0 = Math.floor(o.y / 16) - 1;
    const x1 = Math.floor((o.x + Math.max(0, o.width - 1)) / 16) + 1;
    const y1 = Math.floor((o.y + Math.max(0, o.height - 1)) / 16) + 1;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (x >= 0 && y >= 0 && x < W && y < H) busy[y * W + x] = 1;
  }
  const inRect = (r, x, y) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1;
  const open = (x, y) => {
    if (x < 2 || y < 2 || x >= W - 2 || y >= H - 2) return false;
    const i = y * W + x;
    return !L.Collision[i] && !L.Walls[i] && !L.Furniture[i] && !L.Above[i] && !busy[i] && !plan.avoid.some((r) => inRect(r, x, y));
  };
  /** Can a building of w x h stand with its top-left at (x, y), a free ring round it and two free tiles before the door? */
  const fits = (x, y, w, h, door, area) => {
    for (let ty = y - 1; ty <= y + h + 1; ty++) for (let tx = x - 1; tx <= x + w; tx++) {
      if (!inRect(area, tx, ty) && (tx < x || tx >= x + w || ty < y || ty >= y + h)) {
        // The ring may spill out of the area, but must still be open ground.
        if (!open(tx, ty)) return false;
        continue;
      }
      if (!open(tx, ty)) return false;
      if (tx >= x && tx < x + w && ty >= y && ty < y + h && !GRASS.has(L.Ground[ty * W + tx])) return false;
    }
    return open(x + door, y + h + 1) && inRect(area, x, y) && inRect(area, x + w - 1, y + h - 1);
  };
  const claim = (x, y, w, h) => {
    for (let ty = y - 1; ty <= y + h + 1; ty++) for (let tx = x - 1; tx <= x + w; tx++) if (tx >= 0 && ty >= 0 && tx < W && ty < H) busy[ty * W + tx] = 1;
  };

  // ---- builders ----
  const wallRows = (x, wy, w, windows, door) => {
    for (let c = 0; c < w; c++) {
      const left = c === 0, right = c === w - 1;
      set("Walls", x + c, wy, rpg(left ? T.wallUpL : right ? T.wallUpR : T.wallUp));
      set("Walls", x + c, wy + 1, rpg(left ? T.wallLoL : right ? T.wallLoR : T.wallLo));
    }
    for (const c of windows) {
      set("Decor", x + c, wy, rpg(T.windowTop));
      set("Decor", x + c, wy + 1, rpg(T.windowBottom));
    }
    set("Decor", x + door, wy + 1, rpg(T.door));
  };
  const flatRoof = (x, y, w, rows) => {
    for (let r = 0; r < rows; r++) for (let c = 0; c < w; c++) {
      const top = r === 0, eave = r === rows - 1, left = c === 0, right = c === w - 1;
      const id = top ? (left ? T.roofTL : right ? T.roofTR : T.roofT) : eave ? (left ? T.eaveL : right ? T.eaveR : T.eave) : left ? T.roofL : right ? T.roofR : T.roofM;
      set("Walls", x + c, y + r, rpg(id));
    }
  };
  const stamp = (kind, x, y) => {
    const s = SHAPES[kind];
    for (let ty = y; ty < y + s.h; ty++) for (let tx = x; tx < x + s.w; tx++) {
      set("Decor", tx, ty, 0);
      set("Collision", tx, ty, solidGid);
    }
    if (kind === "cottage") {
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) set("Walls", x + c, y + r, rpg(T.gable[r][c]));
      wallRows(x, y + 3, 3, [], s.door);
    } else if (kind === "hut") {
      flatRoof(x, y, 3, 2);
      wallRows(x, y + 2, 3, [2], s.door);
    } else {
      // A shack: a patched flat roof, no window, planks before the door.
      flatRoof(x, y, 3, 2);
      wallRows(x, y + 2, 3, [], s.door);
      set("Decor", x + s.door, y + s.h, 0);
      set("Ground", x + s.door, y + s.h, rpg(T.planks));
    }
    return { x: x + s.door, y: y + s.h };
  };

  const homes = [];
  let nextId = Math.max(0, ...tmj.layers.flatMap((l) => (l.objects ?? []).map((o) => o.id))) + 1;
  const addHome = (kind, spot) => {
    homes.push({ kind, ...spot });
    objects.objects.push({
      id: nextId++, name: `home_${homes.length}`, type: "npc_spot", point: true, x: spot.x * 16 + 8, y: spot.y * 16 + 8, rotation: 0, visible: true, width: 0, height: 0,
      properties: [{ name: "kind", type: "string", value: kind }],
    });
  };
  if (plan.shanty) {
    // Shacks with a one-tile alley between them, crates and barrels in the alleys.
    const r = plan.shanty;
    const s = SHAPES.shack;
    let made = 0;
    const shacks = [];
    for (let y = r.y0; y <= r.y1 && made < r.count; y++) {
      for (let x = r.x0; x <= r.x1 - s.w + 1 && made < r.count; x++) {
        if (!fits(x, y, s.w, s.h, s.door, r)) continue;
        claim(x, y, s.w, s.h);
        addHome("shack", stamp("shack", x, y));
        shacks.push([x, y]);
        made++;
        x += s.w;
      }
    }
    if (made < r.count) throw new Error(`${name}: only ${made} shacks fit`);
    // A crate or barrel in the alley beside each shack (off the path to the doors).
    shacks.forEach(([x, y], i) => {
      const px = x + s.w;
      const k = (y + 1) * W + px;
      if (L.Collision[k] || L.Walls[k] || L.Furniture[k]) return;
      set("Furniture", px, y + 1, rpg(i % 2 ? T.barrel : i % 3 ? T.crate : T.crate2));
      set("Collision", px, y + 1, solidGid);
    });
  }

  // Then the cottages and huts.
  for (const kind of plan.build) {
    const s = SHAPES[kind];
    let done = false;
    for (const area of plan.areas) {
      for (let y = area.y0; y <= area.y1 && !done; y++) for (let x = area.x0; x <= area.x1 && !done; x++) {
        if (!fits(x, y, s.w, s.h, s.door, area)) continue;
        claim(x, y, s.w, s.h);
        addHome(kind, stamp(kind, x, y));
        done = true;
      }
      if (done) break;
    }
    if (!done) throw new Error(`${name}: no room for a ${kind} (after ${homes.length} homes)`);
  }
  // ---- everyone can still get everywhere ----
  const reach = reachable();
  for (const h of homes) if (!reach[h.y * W + h.x]) throw new Error(`${name}: home at ${h.x},${h.y} can't be reached`);
  for (const o of objects.objects) {
    if (!o.point) continue;
    const i = Math.floor(o.y / 16) * W + Math.floor(o.x / 16);
    if (before[i] && !reach[i]) throw new Error(`${name}: ${o.name} cut off`);
  }

  tmj.properties.push({ name: "homesUndo", type: "string", value: JSON.stringify(undo) });
  tmj.nextobjectid = nextId;
  writeFileSync(path, JSON.stringify(tmj));
  console.log(`${name}: ${homes.length} homes (${homes.filter((h) => h.kind === "shack").length} shacks)`);
}

/** Tiles you can walk to from a spot (4-way, over the collision layer). */
function flood(W, H, collision, sx, sy) {
  const reach = new Uint8Array(W * H);
  const stack = [[sx, sy]];
  reach[sy * W + sx] = 1;
  while (stack.length) {
    const [x, y] = stack.pop();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H || reach[ny * W + nx] || collision[ny * W + nx]) continue;
      reach[ny * W + nx] = 1;
      stack.push([nx, ny]);
    }
  }
  return reach;
}

for (const [name, plan] of Object.entries(PLANS)) addHomes(name, plan);
