/**
 * Generated dungeons `d_<x>_<y>_<n>_<depth>` (docs/WORLDS_AND_KINGDOMS.md): the floors under
 * dungeon mouth n of region r_<x>_<y>. Rooms joined by corridors (a minimum spanning tree plus a
 * few loops), walls drawn like the hand-made interiors (wall tops, two rows of wall face above
 * each floor), torches, chests in dead ends, and stairs down to the next floor, without end.
 *
 * Conventions:
 * - "entry" (arrival) is where you come in. The "exit" door zone above it leads back up: on
 *   depth 1 to the region (spot `dungeon_<n>_out`), deeper to the floor above (spot
 *   "stairs_down_out").
 * - "stairs_down" (point type "stairs_down" and a door zone of that name) leads to depth + 1
 *   (spot "entry"); "stairs_down_out" (arrival) is where you come back up to.
 * - Points type "chest" (`chest_<n>`) in dead-end rooms; zones type "spawn" for every room but
 *   the first (prop `danger` = the region's danger + depth, and `depth`).
 */
import { MapBuilder, floodFill, type TmjMap } from "./builder.js";
import { hash01, pick, randInt, rngFor, seedOf, type WorldSeed } from "./random.js";
import { MAX_COORD, THEME_WALLS, dangerWord, dungeonThemeOf, regionAt, regionName, type DungeonTheme, type RegionInfo } from "./region.js";
import { T, WALLS, rpg, wallTop } from "./tiles.js";

/** Deepest floor the generator makes (deeper names are refused). */
export const MAX_DEPTH = 9999;

export const dungeonName = (rx: number, ry: number, n: number, depth: number): string => `d_${rx}_${ry}_${n}_${depth}`;

/** "d_3_-2_1_4" → its parts; null unless exactly in that form (and within limits). */
export function parseDungeonName(name: string): { rx: number; ry: number; n: number; depth: number } | null {
  const m = /^d_(-?\d{1,5})_(-?\d{1,5})_(\d)_(\d{1,4})$/.exec(name);
  if (!m) return null;
  const [rx, ry, n, depth] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  if (Math.abs(rx) > MAX_COORD || Math.abs(ry) > MAX_COORD || n < 1 || depth < 1 || depth > MAX_DEPTH) return null;
  if (dungeonName(rx, ry, n, depth) !== name) return null;
  return { rx, ry, n, depth };
}
export const isDungeonName = (name: string): boolean => parseDungeonName(name) !== null;

export interface DungeonInfo {
  name: string;
  rx: number;
  ry: number;
  n: number;
  depth: number;
  theme: DungeonTheme;
  danger: number;
  title: string;
  region: RegionInfo;
}
export interface GeneratedDungeon {
  tmj: TmjMap;
  info: DungeonInfo;
}

interface Room {
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
}

const THEME_NAMES: Record<DungeonTheme, string> = { crypt: "Crypt", cave: "Caves", keep: "Ruined Keep" };
const FLOORS: Record<DungeonTheme, { main: number[]; alt: number[]; altChance: number }> = {
  crypt: { main: [T.stone], alt: [T.stoneAlt, T.gravel], altChance: 0.2 },
  cave: { main: [T.dirt], alt: [T.dirtAlt, T.gravel], altChance: 0.25 },
  keep: { main: [T.planks], alt: [T.stoneAlt], altChance: 0.06 },
};

/** The theme of one floor: mostly the mouth's own, sometimes a cave breaks through deeper down. */
function floorTheme(S: number, rx: number, ry: number, n: number, depth: number): DungeonTheme {
  const base = dungeonThemeOf(S, rx, ry, n);
  if (depth > 1 && base !== "cave" && hash01(S, rx, ry, n, depth, 17) < 0.25) return "cave";
  return base;
}

/** null if the name isn't a dungeon, or that region has no such mouth. */
export function generateDungeon(worldSeed: WorldSeed, name: string): GeneratedDungeon | null {
  const p = parseDungeonName(name);
  if (!p) return null;
  const S = seedOf(worldSeed);
  const region = regionAt(S, p.rx, p.ry);
  if (p.n > region.dungeons) return null;
  const { rx, ry, n, depth } = p;
  const r = rngFor(S, rx, ry, n, depth, 500);
  const size = 48 + 2 * randInt(r, 0, 12);
  const W = size;
  const H = size;
  const theme = floorTheme(S, rx, ry, n, depth);
  const walls = WALLS[THEME_WALLS[theme]];
  const m = new MapBuilder(W, H);
  const floor = new Uint8Array(W * H);
  const idx = (x: number, y: number) => y * W + x;
  const isFloor = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && floor[idx(x, y)] === 1;

  // ---- rooms ----
  const rooms: Room[] = [];
  const want = Math.floor((W * H) / 250);
  for (let tries = 0; tries < 600 && rooms.length < want; tries++) {
    const w = randInt(r, 5, 11);
    const h = randInt(r, 4, 8);
    const x = randInt(r, 2, W - w - 3);
    const y = randInt(r, 5, H - h - 3);
    if (rooms.some((o) => x - 3 < o.x + o.w && o.x - 3 < x + w && y - 5 < o.y + o.h && o.y - 5 < y + h)) continue;
    rooms.push({ x, y, w, h, cx: x + Math.floor(w / 2), cy: y + Math.floor(h / 2) });
  }
  for (const room of rooms) for (let y = room.y; y < room.y + room.h; y++) for (let x = room.x; x < room.x + room.w; x++) floor[idx(x, y)] = 1;

  // ---- corridors: a minimum spanning tree over the rooms, plus a few loops ----
  const edges: [number, number][] = [];
  const d2 = (a: Room, b: Room) => (a.cx - b.cx) ** 2 + (a.cy - b.cy) ** 2;
  const inTree = new Set<number>([0]);
  while (inTree.size < rooms.length) {
    let best: [number, number] | null = null;
    let bestD = Infinity;
    for (const i of inTree) for (let j = 0; j < rooms.length; j++) {
      if (inTree.has(j)) continue;
      const d = d2(rooms[i]!, rooms[j]!);
      if (d < bestD) {
        bestD = d;
        best = [i, j];
      }
    }
    edges.push(best!);
    inTree.add(best![1]);
  }
  for (let i = 0; i < rooms.length; i++) for (let j = i + 1; j < rooms.length; j++) {
    if (edges.some(([a, b]) => (a === i && b === j) || (a === j && b === i))) continue;
    if (d2(rooms[i]!, rooms[j]!) < 22 * 22 && r() < 0.15) edges.push([i, j]);
  }
  const carve = (x: number, y: number) => {
    if (x >= 1 && y >= 3 && x < W - 1 && y < H - 1) floor[idx(x, y)] = 1;
  };
  for (const [i, j] of edges) {
    const a = rooms[i]!;
    const b = rooms[j]!;
    const hFirst = r() < 0.5;
    const [cx, cy] = hFirst ? [b.cx, a.cy] : [a.cx, b.cy];
    const hLeg = (y: number, x0: number, x1: number) => {
      for (let x = Math.min(x0, x1); x <= Math.max(x0, x1) + 1; x++) {
        carve(x, y);
        carve(x, y + 1);
      }
    };
    const vLeg = (x: number, y0: number, y1: number) => {
      for (let y = Math.min(y0, y1); y <= Math.max(y0, y1) + 1; y++) {
        carve(x, y);
        carve(x + 1, y);
      }
    };
    if (hFirst) {
      hLeg(a.cy, a.cx, cx);
      vLeg(cx, cy, b.cy);
    } else {
      vLeg(a.cx, a.cy, cy);
      hLeg(cy, cx, b.cx);
    }
  }

  // ---- doorways in the north wall of a room (for the way up and the stairs down) ----
  const doorwayOf = (room: Room): number | null => {
    const y = room.y - 1;
    const xs: number[] = [];
    for (let x = room.x + 1; x <= room.x + room.w - 2; x++) {
      if (!isFloor(x, y) && !isFloor(x, y - 1) && !isFloor(x - 1, y) && !isFloor(x + 1, y) && !isFloor(x, y - 2)) xs.push(x);
    }
    if (!xs.length) return null;
    return xs.sort((a, b) => Math.abs(a - room.cx) - Math.abs(b - room.cx))[0]!;
  };
  let entryIdx = rooms.findIndex((room) => doorwayOf(room) !== null);
  if (entryIdx < 0) entryIdx = 0;
  const entry = rooms[entryIdx]!;
  const entryX = doorwayOf(entry) ?? entry.cx;
  // The stairs: the room farthest to walk to from the entry.
  const dist = new Int32Array(W * H).fill(-1);
  {
    const q = [idx(entry.cx, entry.cy)];
    dist[q[0]!] = 0;
    for (let head = 0; head < q.length; head++) {
      const i = q[head]!;
      const x = i % W;
      for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) {
        if (j < 0 || j >= W * H || dist[j]! >= 0 || !floor[j]) continue;
        dist[j] = dist[i]! + 1;
        q.push(j);
      }
    }
  }
  const order = rooms
    .map((room, i) => ({ i, d: dist[idx(room.cx, room.cy)]! }))
    .filter((o) => o.i !== entryIdx)
    .sort((a, b) => b.d - a.d || a.i - b.i);
  let stairsIdx = order.find((o) => doorwayOf(rooms[o.i]!) !== null)?.i ?? order[0]?.i ?? entryIdx;
  if (stairsIdx === entryIdx && rooms.length > 1) stairsIdx = order[0]!.i;
  const stairs = rooms[stairsIdx]!;
  let stairsX = doorwayOf(stairs) ?? stairs.cx;
  if (stairsIdx === entryIdx && stairsX === entryX) stairsX = entry.x + (entryX > entry.x + 1 ? 1 : entry.w - 2);

  // ---- floors, walls, wall faces ----
  const F = FLOORS[theme];
  const FACE_LO = 1;
  const FACE_UP = 2;
  const TOP = 3;
  const cls = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (isFloor(x, y)) continue;
    if (isFloor(x, y + 1)) cls[idx(x, y)] = FACE_LO;
    else if (isFloor(x, y + 2) && !isFloor(x, y + 1)) cls[idx(x, y)] = FACE_UP;
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (isFloor(x, y) || cls[idx(x, y)]) continue;
    let near = false;
    for (let dy = -1; dy <= 1 && !near; dy++) for (let dx = -1; dx <= 1 && !near; dx++) {
      if (isFloor(x + dx, y + dy) || (x + dx >= 0 && y + dy >= 0 && x + dx < W && y + dy < H && (cls[idx(x + dx, y + dy)] === FACE_LO || cls[idx(x + dx, y + dy)] === FACE_UP))) near = true;
    }
    if (near) cls[idx(x, y)] = TOP;
  }
  const isTop = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && cls[idx(x, y)] === TOP;
  const isFace = (x: number, y: number, c: number) => x >= 0 && y >= 0 && x < W && y < H && cls[idx(x, y)] === c;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = idx(x, y);
      if (floor[i]) {
        const list = hash01(S, rx, ry, n, depth, x, y) < F.altChance ? F.alt : F.main;
        m.put("ground", x, y, rpg(list[Math.floor(hash01(S, n, depth, x, y, 3) * list.length)]!));
        continue;
      }
      m.solid(x, y);
      const c = cls[i];
      if (c === FACE_LO) m.put("walls", x, y, rpg(!isFace(x - 1, y, FACE_LO) ? walls.fLoL : !isFace(x + 1, y, FACE_LO) ? walls.fLoR : walls.fLo));
      else if (c === FACE_UP) m.put("walls", x, y, rpg(!isFace(x - 1, y, FACE_UP) ? walls.fUpL : !isFace(x + 1, y, FACE_UP) ? walls.fUpR : walls.fUp));
      else if (c === TOP) m.put("walls", x, y, rpg(wallTop(walls, isTop(x, y - 1), isTop(x, y + 1), isTop(x + 1, y), isTop(x - 1, y))));
    }
  }

  // ---- the way up and the way down ----
  const up = depth === 1 ? { to: regionName(rx, ry), spot: `dungeon_${n}_out` } : { to: dungeonName(rx, ry, n, depth - 1), spot: "stairs_down_out" };
  const doorway = (x: number, room: Room, gid: number) => {
    const y = room.y - 1;
    m.put("ground", x, y, m.get("ground", x, room.y));
    m.put("walls", x, y, gid);
    m.open(x, y);
    for (const dx of [-1, 1]) if (m.get("walls", x + dx, y - 1)) m.put("decor", x + dx, y - 1, rpg(T.torch));
  };
  doorway(entryX, entry, rpg(theme === "cave" ? T.darkDoor : T.darkArch));
  m.zone("exit", "door", entryX, entry.y - 1, 1, 1, up, "door");
  m.point("entry", "arrival", entryX, entry.y + 1);
  doorway(stairsX, stairs, rpg(T.darkDoor));
  m.put("decor", stairsX, stairs.y, rpg(T.skull));
  m.zone("stairs_down", "door", stairsX, stairs.y - 1, 1, 1, { to: dungeonName(rx, ry, n, depth + 1), spot: "entry" }, "door");
  m.point("stairs_down", "stairs_down", stairsX, stairs.y - 1);
  m.point("stairs_down_out", "arrival", stairsX, stairs.y + 1);

  // ---- torches along the wall faces ----
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (cls[idx(x, y)] !== FACE_UP || m.get("decor", x, y)) continue;
    if ((x + y * 3) % 6 === 0 && isFace(x - 1, y, FACE_UP) && isFace(x + 1, y, FACE_UP)) m.put("decor", x, y, rpg(T.torch));
  }

  // ---- things in the rooms (solid ones only where they can't block a way) ----
  const reserved = new Set([idx(entryX, entry.y), idx(entryX, entry.y + 1), idx(stairsX, stairs.y), idx(stairsX, stairs.y + 1)]);
  const openAround = (x: number, y: number) => {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (!isFloor(x + dx, y + dy) || m.isSolid(x + dx, y + dy)) return false;
    return !reserved.has(idx(x, y));
  };
  const corner = (room: Room, k: number): [number, number] | null => {
    const x = k & 1 ? room.x + room.w - 1 : room.x;
    const y = k & 2 ? room.y + room.h - 1 : room.y;
    const ox = k & 1 ? x + 1 : x - 1;
    const oy = k & 2 ? y + 1 : y - 1;
    if (isFloor(ox, y) || isFloor(x, oy) || reserved.has(idx(x, y)) || m.isSolid(x, y)) return null;
    return [x, y];
  };
  const solidProp = (x: number, y: number, gid: number) => {
    m.put("furniture", x, y, gid, true);
  };
  rooms.forEach((room, ri) => {
    const rr = rngFor(S, rx, ry, n, depth, ri, 600);
    for (let k = 0; k < 4; k++) {
      const c = corner(room, k);
      if (!c || rr() > 0.55) continue;
      if (theme === "keep") solidProp(c[0], c[1], rpg(pick(rr, [T.barrel, T.crate, T.crate2])));
      else if (theme === "cave") solidProp(c[0], c[1], rpg(pick(rr, depth > 2 ? [...T.brownRocks, ...T.crystalsBig] : T.brownRocks)));
      else solidProp(c[0], c[1], rpg(pick(rr, T.graves)));
    }
    if (ri !== entryIdx && room.w >= 7 && room.h >= 6 && rr() < 0.5) {
      const x = room.x + 2 + Math.floor(rr() * (room.w - 4));
      const y = room.y + 2 + Math.floor(rr() * (room.h - 4));
      if (openAround(x, y)) {
        if (theme === "cave") solidProp(x, y, rpg(pick(rr, T.brownRocks)));
        else {
          solidProp(x, y, rpg(T.pillarBase));
          m.put("above", x, y - 1, rpg(T.pillarShaft));
        }
      }
    }
    for (let k = 0; k < 3; k++) {
      const x = room.x + Math.floor(rr() * room.w);
      const y = room.y + Math.floor(rr() * room.h);
      if (m.isSolid(x, y) || m.get("decor", x, y) || reserved.has(idx(x, y))) continue;
      const bits = theme === "cave" ? [T.rubble, T.brokenRocks, ...T.mushrooms.slice(0, 2), ...(depth > 2 ? T.crystalsSmall : [])] : [T.rubble, T.skull, T.brokenRocks];
      m.put("decor", x, y, rpg(pick(rr, bits)));
    }
  });

  // ---- chests in dead ends ----
  const degree = rooms.map((_, i) => edges.filter(([a, b]) => a === i || b === i).length);
  let chestRooms = rooms.map((_, i) => i).filter((i) => i !== entryIdx && i !== stairsIdx && degree[i] === 1);
  if (!chestRooms.length) {
    const others = rooms.map((_, i) => i).filter((i) => i !== entryIdx && i !== stairsIdx).sort((a, b) => degree[a]! - degree[b]! || a - b);
    chestRooms = others.length ? [others[0]!] : [stairsIdx];
  }
  let chests = 0;
  for (const i of chestRooms) {
    const room = rooms[i]!;
    let spot: [number, number] | null = null;
    for (const [x, y] of [[room.cx, room.cy], [room.cx + 1, room.cy], [room.cx, room.cy + 1], [room.x + 1, room.y + room.h - 2]] as const) {
      if (!m.isSolid(x, y) && !reserved.has(idx(x, y))) {
        spot = [x, y];
        break;
      }
    }
    if (!spot) continue;
    m.put("decor", spot[0], spot[1], rpg(T.coins));
    m.point(`chest_${++chests}`, "chest", spot[0], spot[1]);
  }

  // ---- every floor tile must be reachable from the entry; if a prop walls something off, drop it ----
  for (let pass = 0; pass < 4; pass++) {
    const reach = floodFill(W, H, m.collision, [[entryX, entry.y + 1]]);
    let lost = false;
    for (let i = 0; i < W * H; i++) {
      if (!floor[i] || reach[i] || !m.collision[i]) continue;
      // A solid prop on a floor tile: clear it.
      m.clearTile(i % W, Math.floor(i / W), true);
      lost = true;
    }
    if (!lost) break;
  }

  // ---- danger ----
  const danger = region.danger + depth;
  rooms.forEach((room, i) => {
    if (i === entryIdx) return;
    m.zone(`spawn_${i}`, "spawn", room.x, room.y, room.w, room.h, { danger, depth }, "spawn");
  });
  const title = `${region.placeName} ${THEME_NAMES[theme]}, depth ${depth}`;
  m.zone("dungeon", "zone", 0, 0, W, H, { mood: "night", ambience: theme === "cave" ? "wind" : "fire", surface: theme === "keep" ? "wood" : "grass", name: title, danger: dangerWord(danger), level: danger, depth }, "region");
  const tmj = m.toTmj(title, { dungeon: true, theme, depth, danger, region: region.name, generated: true });
  return { tmj, info: { name, rx, ry, n, depth, theme, danger, title, region } };
}
