import { describe, expect, it } from "vitest";
import { KINGDOMS, KINGDOM_IDS, parseTerrain, parseTiledMap, walkableKind, kindAt, type GameMap, type MapZone } from "@talesreach/shared";
// @ts-expect-error plain JS build tool (no type declarations)
import { chunkMap as toolChunkMap } from "../tools/maps/build-chunks.mjs";
import {
  BIOMES, OPENING, REGION_SIZE, chunkMap, clearGeneratedMaps, generateDungeon, generateMap, generateRegion, isDungeonName, isGeneratedMap,
  isRegionName, parseDungeonName, parseRegionName, regionAt, setBiomeRule, type RegionSide,
} from "../shared/src/worldgen/index.js";
import { EDGE_SETS, gidsOf } from "../shared/src/worldgen/tiles.js";
import { configureWorld, worldMap } from "../shared/src/world.js";

const SEED = 20261212;
const T = 16;

const region = (x: number, y: number, seed = SEED) => parseTiledMap(generateMap(seed, `r_${x}_${y}`)!.tmj);
const tileOf = (p: { x: number; y: number }) => [Math.floor(p.x / T), Math.floor(p.y / T)] as const;
const point = (map: GameMap, name: string) => map.points.find((p) => p.name === name);
const door = (map: GameMap, name: string) => map.zones.find((z) => z.type === "door" && z.name === name);

/** Tiles reachable from a point (4 directions over the collision grid). */
function reachFrom(map: GameMap, from: { x: number; y: number }): Uint8Array {
  const { width: W, height: H, blocked } = map.grid;
  const seen = new Uint8Array(W * H);
  const [sx, sy] = tileOf(from);
  const q = [sy * W + sx];
  if (blocked[q[0]!]) return seen;
  seen[q[0]!] = 1;
  for (let h = 0; h < q.length; h++) {
    const i = q[h]!;
    const x = i % W;
    for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) {
      if (j < 0 || j >= W * H || seen[j] || blocked[j]) continue;
      seen[j] = 1;
      q.push(j);
    }
  }
  return seen;
}
const reached = (map: GameMap, reach: Uint8Array, tx: number, ty: number) => reach[ty * map.grid.width + tx] === 1;
const nextToReach = (map: GameMap, reach: Uint8Array, tx: number, ty: number) =>
  [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => reached(map, reach, tx + dx!, ty + dy!));
const zoneTiles = (z: MapZone) => {
  const out: [number, number][] = [];
  for (let y = z.y / T; y < (z.y + z.height) / T; y++) for (let x = z.x / T; x < (z.x + z.width) / T; x++) out.push([x, y]);
  return out;
};

describe("world generator: names", () => {
  it("knows region and dungeon names exactly", () => {
    expect(parseRegionName("r_3_-2")).toEqual({ rx: 3, ry: -2 });
    expect(isRegionName("r_0_0")).toBe(true);
    for (const bad of ["r_03_1", "r_-0_1", "r_1", "r_1_2_3", "r_a_b", "x_1_1", "r_1_2 ", "r_100000_1"]) expect(isRegionName(bad)).toBe(false);
    expect(parseDungeonName("d_3_-2_1_4")).toEqual({ rx: 3, ry: -2, n: 1, depth: 4 });
    for (const bad of ["d_1_1_1_0", "d_1_1_0_1", "d_1_1_1_01", "d_1_1_1", "d_1_1_1_99999"]) expect(isDungeonName(bad)).toBe(false);
    expect(isGeneratedMap("crossroads")).toBe(false);
    expect(generateMap(SEED, "crossroads")).toBeNull();
  });
});

describe("world generator: regions", () => {
  it("is deterministic: same seed, same land; another seed, other land", () => {
    const a = JSON.stringify(generateRegion(SEED, 2, -3).tmj);
    const b = JSON.stringify(generateRegion(SEED, 2, -3).tmj);
    expect(a).toBe(b);
    const c = JSON.stringify(generateRegion(SEED + 1, 2, -3).tmj);
    expect(c).not.toBe(a);
    expect(JSON.stringify(generateRegion("a string seed", 2, -3).tmj)).toBe(JSON.stringify(generateRegion("a string seed", 2, -3).tmj));
    clearGeneratedMaps();
    expect(JSON.stringify(generateMap(SEED, "r_2_-3")!.tmj)).toBe(a);
  });

  it("makes maps parseTiledMap accepts, with all the layers", () => {
    const g = generateMap(SEED, "r_1_1")!;
    expect(g.tmj.width).toBe(REGION_SIZE);
    expect(g.tmj.layers.map((l) => l.name)).toEqual(["Ground", "Walls", "Decor", "Furniture", "Above", "Collision", "Objects"]);
    const map = parseTiledMap(g.tmj);
    expect(map.name).toBe(g.title);
    expect(map.grid.width).toBe(96);
    expect(map.points.filter((p) => p.type === "arrival").length).toBeGreaterThanOrEqual(4);
    expect(map.points.filter((p) => p.type.startsWith("node_")).length).toBeGreaterThan(3);
    expect(map.zones.filter((z) => z.type === "spawn").length).toBeGreaterThan(0);
    expect(map.zones.filter((z) => z.type === "kin").length).toBeGreaterThan(0);
    const pois = map.points.filter((p) => p.type === "poi");
    expect(pois.length).toBeGreaterThanOrEqual(2);
    expect(pois.length).toBeLessThanOrEqual(6);
    for (const p of pois) expect(p.name).toMatch(/^poi_(camp|shrine|stones|ruins|hermit|cache|den)_\d+$/);
    for (const z of map.zones.filter((z) => z.type === "spawn")) expect(typeof z.props.danger).toBe("number");
    // The region-wide zone comes after the places' own zones (zoneAt finds the first).
    const areas = map.zones.filter((z) => z.type === "zone");
    expect(areas.at(-1)!.name).toBe("region");
  });

  it("keeps every way in and out, the road and every place reachable", () => {
    for (let y = -2; y <= 2; y++) {
      for (let x = -2; x <= 2; x++) {
        const g = generateMap(SEED, `r_${x}_${y}`)!;
        const map = parseTiledMap(g.tmj);
        const reach = reachFrom(map, point(map, "from_n")!);
        const where = `r_${x}_${y} (${g.biome})`;
        for (const side of ["n", "s", "e", "w"] as RegionSide[]) {
          const [tx, ty] = tileOf(point(map, `from_${side}`)!);
          expect(reached(map, reach, tx, ty), `${where} from_${side}`).toBe(true);
          for (const [dx, dy] of zoneTiles(door(map, `exit_${side}`)!)) expect(reached(map, reach, dx, dy), `${where} exit_${side}`).toBe(true);
        }
        for (const p of map.points) {
          const [tx, ty] = tileOf(p);
          if (p.type === "arrival" || p.type === "dungeon_entry" || p.type === "chest") expect(reached(map, reach, tx, ty), `${where} ${p.name}`).toBe(true);
          if (p.type.startsWith("node_") || p.type === "water" || p.type === "campfire") expect(nextToReach(map, reach, tx, ty), `${where} ${p.name}`).toBe(true);
        }
        for (const z of map.zones.filter((z) => z.type === "door" && z.name.startsWith("dungeon_"))) {
          expect(zoneTiles(z).some(([zx, zy]) => reached(map, reach, zx, zy)), `${where} ${z.name}`).toBe(true);
        }
        // The road: one unbroken run of road tiles joins the four openings, all of it walkable.
        const path = gidsOf(EDGE_SETS[BIOMES[g.biome].path]);
        const ground = (g.tmj.layers.find((l) => l.name === "Ground") as { data: number[] }).data;
        const W = map.grid.width;
        const [rx0, ry0] = tileOf(point(map, "from_n")!);
        const onRoad = new Uint8Array(W * W);
        const q = [ry0 * W + rx0];
        onRoad[q[0]!] = 1;
        for (let h = 0; h < q.length; h++) {
          const i = q[h]!;
          const tx = i % W;
          for (const j of [tx > 0 ? i - 1 : -1, tx < W - 1 ? i + 1 : -1, i - W, i + W]) {
            if (j < 0 || j >= W * W || onRoad[j] || !path.has(ground[j]!)) continue;
            onRoad[j] = 1;
            q.push(j);
          }
        }
        for (const side of ["s", "e", "w"]) {
          const [tx, ty] = tileOf(point(map, `from_${side}`)!);
          expect(onRoad[ty * W + tx], `${where} road to from_${side}`).toBe(1);
        }
        onRoad.forEach((on, i) => {
          if (on) expect(reach[i], `${where} road ${i % W},${Math.floor(i / W)}`).toBe(1);
        });
      }
    }
  });

  it("blocks the edges except a 4-tile opening in the middle of each side", () => {
    for (const [x, y] of [[0, 0], [3, -1], [-4, 2]] as const) {
      const map = region(x, y);
      const { width: W, height: H, blocked } = map.grid;
      for (let k = 0; k < W; k++) {
        const opening = k >= OPENING.from && k <= OPENING.to;
        expect(!blocked[k], `top ${k}`).toBe(opening);
        expect(!blocked[(H - 1) * W + k], `bottom ${k}`).toBe(opening);
        expect(!blocked[k * W], `left ${k}`).toBe(opening);
        expect(!blocked[k * W + W - 1], `right ${k}`).toBe(opening);
      }
    }
  });

  it("pairs every edge door with the neighbour's arrival point (and back)", () => {
    const sides: [RegionSide, number, number, RegionSide][] = [["n", 0, -1, "s"], ["s", 0, 1, "n"], ["e", 1, 0, "w"], ["w", -1, 0, "e"]];
    for (const [x, y] of [[0, 0], [5, -2], [-3, 4]] as const) {
      const here = region(x, y);
      for (const [side, dx, dy, back] of sides) {
        const d = door(here, `exit_${side}`)!;
        expect(d.props.to).toBe(`r_${x + dx}_${y + dy}`);
        expect(d.props.spot).toBe(`from_${back}`);
        const there = region(x + dx, y + dy);
        const arrive = point(there, `from_${back}`)!;
        expect(arrive.type).toBe("arrival");
        // You arrive just inside the opening you came through, not on its door.
        expect(there.zones.some((z) => z.type === "door" && arrive.x >= z.x && arrive.x < z.x + z.width && arrive.y >= z.y && arrive.y < z.y + z.height)).toBe(false);
        const home = door(there, `exit_${back}`)!;
        expect(home.props.to).toBe(`r_${x}_${y}`);
        expect(home.props.spot).toBe(`from_${side}`);
      }
    }
  });

  it("varies the biomes across a 9 × 9 block, and lets a rule limit them", () => {
    const seen = new Set<string>();
    for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) seen.add(regionAt(SEED, x, y).biome);
    expect(seen.size).toBeGreaterThanOrEqual(4);
    try {
      setBiomeRule((_rx, ry) => (ry > 100 ? ["desert", "badlands"] : null));
      expect(["desert", "badlands"]).toContain(regionAt(SEED, 0, 101).biome);
      expect(generateMap(SEED, "r_0_101")!.biome === "desert" || generateMap(SEED, "r_0_101")!.biome === "badlands").toBe(true);
    } finally {
      setBiomeRule(null);
    }
  });

  it("gets more dangerous further from the Vale", () => {
    expect(regionAt(SEED, 0, 0).danger).toBe(0);
    expect(regionAt(SEED, 12, -9).danger).toBeGreaterThan(regionAt(SEED, 2, 1).danger);
  });

  it("builds one region in under 150 ms", () => {
    generateRegion(SEED, 40, 40); // warm up
    for (const [x, y] of [[41, 40], [-30, 12], [7, -50]] as const) {
      const t0 = performance.now();
      generateRegion(SEED, x, y);
      expect(performance.now() - t0).toBeLessThan(150);
    }
  });

  it("makes the client's files: meta, chunks, terrain and mini-map", () => {
    const g = generateMap(SEED, "r_-1_2")!;
    expect(g.meta.layers.map((l) => l.name)).toEqual(["Collision", "Objects"]);
    expect(g.meta.properties.find((p) => p.name === "chunks")!.value).toBe("32:3x3");
    // Same shapes as the build tool makes for hand-made maps.
    const tool = toolChunkMap(g.tmj) as { meta: unknown; chunks: Map<string, unknown> };
    const mine = chunkMap(g.tmj);
    expect(JSON.stringify(mine.meta)).toBe(JSON.stringify(tool.meta));
    for (const [key, chunk] of tool.chunks) expect(JSON.stringify(mine.chunks.get(key))).toBe(JSON.stringify(chunk));
    expect(g.chunk(2, 2)!.layers.Ground!.length).toBe(32);
    expect(g.chunk(3, 0)).toBeNull();
    // Terrain: walkable exactly where the collision grid is.
    const terrain = parseTerrain(g.terrain);
    const map = parseTiledMap(g.tmj);
    for (let ty = 0; ty < 96; ty++) for (let tx = 0; tx < 96; tx++) expect(walkableKind(kindAt(terrain, tx, ty))).toBe(!map.grid.blocked[ty * 96 + tx]);
    expect(g.minimap.w).toBe(96);
    expect(g.minimap.px).toMatch(new RegExp(`^[0-9a-f]{${96 * 96 * 3}}$`));
  });
});

describe("world generator: dungeons", () => {
  /** A region near the Vale that has at least one dungeon mouth. */
  const withDungeon = (() => {
    for (let r = 0; r < 10; r++) for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (regionAt(SEED, x, y).dungeons > 0) return { x, y };
    throw new Error("no dungeons near the Vale");
  })();
  const { x, y } = withDungeon;

  it("refuses dungeons a region doesn't have", () => {
    const none = (() => {
      for (let k = 0; k < 50; k++) if (regionAt(SEED, k, 7).dungeons === 0) return k;
      return -1;
    })();
    expect(none).toBeGreaterThanOrEqual(0);
    expect(generateDungeon(SEED, `d_${none}_7_1_1`)).toBeNull();
    expect(generateMap(SEED, `d_${x}_${y}_3_1`)).toBeNull();
    expect(generateMap(SEED, "d_nope")).toBeNull();
  });

  it("is deterministic and parses", () => {
    const name = `d_${x}_${y}_1_2`;
    const a = JSON.stringify(generateDungeon(SEED, name)!.tmj);
    expect(JSON.stringify(generateDungeon(SEED, name)!.tmj)).toBe(a);
    expect(JSON.stringify(generateDungeon(SEED + 7, name)?.tmj ?? null)).not.toBe(a);
    const g = generateMap(SEED, name)!;
    expect(g.indoor).toBe(true);
    expect(g.tmj.width).toBeGreaterThanOrEqual(48);
    expect(g.tmj.width).toBeLessThanOrEqual(72);
    const map = parseTiledMap(g.tmj);
    expect(map.points.filter((p) => p.type === "chest").length).toBeGreaterThan(0);
    expect(map.zones.filter((z) => z.type === "spawn").length).toBeGreaterThan(0);
  });

  it("chains region → floors → back up, all reachable, danger rising with depth", () => {
    const here = region(x, y);
    const mouth = door(here, "dungeon_1")!;
    expect(mouth.props).toEqual({ to: `d_${x}_${y}_1_1`, spot: "entry" });
    expect(point(here, "dungeon_1_out")?.type).toBe("arrival");
    expect(point(here, "dungeon_1")?.type).toBe("dungeon_entry");
    let lastDanger = -1;
    for (let depth = 1; depth <= 4; depth++) {
      const g = generateMap(SEED, `d_${x}_${y}_1_${depth}`)!;
      const map = parseTiledMap(g.tmj);
      const entry = point(map, "entry")!;
      const reach = reachFrom(map, entry);
      // Way up.
      const exit = door(map, "exit")!;
      expect(exit.props.to).toBe(depth === 1 ? `r_${x}_${y}` : `d_${x}_${y}_1_${depth - 1}`);
      expect(exit.props.spot).toBe(depth === 1 ? "dungeon_1_out" : "stairs_down_out");
      const above = depth === 1 ? here : parseTiledMap(generateMap(SEED, `d_${x}_${y}_1_${depth - 1}`)!.tmj);
      expect(point(above, exit.props.spot as string)?.type).toBe("arrival");
      // Way down.
      const down = door(map, "stairs_down")!;
      expect(down.props).toEqual({ to: `d_${x}_${y}_1_${depth + 1}`, spot: "entry" });
      expect(point(map, "stairs_down_out")?.type).toBe("arrival");
      for (const z of [exit, down]) for (const [zx, zy] of zoneTiles(z)) expect(reached(map, reach, zx, zy), `${g.name} ${z.name}`).toBe(true);
      for (const p of map.points) {
        const [tx, ty] = tileOf(p);
        expect(reached(map, reach, tx, ty), `${g.name} ${p.name}`).toBe(true);
      }
      // Every floor tile is reachable (nothing walled off).
      const ground = g.tmj.layers.find((l) => l.name === "Ground") as { data: number[] };
      ground.data.forEach((gid, i) => {
        if (gid && !map.grid.blocked[i]) expect(reach[i], `${g.name} floor ${i}`).toBe(1);
      });
      const danger = Math.min(...map.zones.filter((z) => z.type === "spawn").map((z) => z.props.danger as number));
      expect(danger).toBeGreaterThan(lastDanger);
      lastDanger = danger;
      expect(g.danger).toBe(danger);
    }
  });
});

describe("world generator: kingdom capitals", () => {
  // The shared world wires the capitals (and the kingdoms' biomes) in; this block runs last.
  const capitals = KINGDOM_IDS.filter((k) => k !== "vale").map((k) => ({ k, ...KINGDOMS[k].capital }));
  const overlaps = (a: MapZone, b: MapZone) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

  it("stamps a safe walled town with everything in it, all reachable, in all six capitals", () => {
    configureWorld();
    expect(capitals).toHaveLength(6);
    for (const c of capitals) {
      const g = worldMap(`r_${c.x}_${c.y}`)!;
      const where = `${c.k} (${g.biome})`;
      expect(g.title.startsWith(c.name), where).toBe(true);
      const map = parseTiledMap(g.tmj);
      const town = map.zones.find((z) => z.type === "zone" && z.name === c.name)!;
      expect(town, where).toBeTruthy();
      expect(town.props).toMatchObject({ name: c.name, mood: "town", danger: "safe" });
      // The town's zone comes before the region-wide one (zoneAt finds the first).
      expect(map.zones.indexOf(town)).toBeLessThan(map.zones.findIndex((z) => z.name === "region"));
      const inTown = (p: { x: number; y: number }) => p.x >= town.x && p.x < town.x + town.width && p.y >= town.y && p.y < town.y + town.height;
      for (const z of map.zones) if (z.type === "spawn" || z.type === "kin") expect(overlaps(z, town), `${where} ${z.name} in town`).toBe(false);

      const reach = reachFrom(map, point(map, "from_n")!);
      const need = (name: string, type: string, solid: boolean) => {
        const p = point(map, name);
        expect(p?.type, `${where} ${name}`).toBe(type);
        expect(inTown(p!), `${where} ${name} in town`).toBe(true);
        const [tx, ty] = tileOf(p!);
        if (solid) expect(nextToReach(map, reach, tx, ty), `${where} ${name} reachable`).toBe(true);
        else expect(reached(map, reach, tx, ty), `${where} ${name} reachable`).toBe(true);
        return p!;
      };
      need("well", "well", true);
      need("quest_board", "quest_board", true);
      need(`market_${c.k}`, "market", true);
      need("throne", "throne", false);
      need("regent_spot", "npc_spot", false);
      need("merchant_spot", "npc_spot", false);
      const stone = need(`waystone_${c.k}`, "waystone", true);
      const arrive = need(`waystone_${c.k}_arrive`, "arrival", false);
      expect(arrive.x).toBe(stone.x);
      expect(arrive.y).toBeGreaterThan(stone.y);
      const folk = map.points.filter((p) => /^townsfolk_\d+$/.test(p.name));
      expect(folk.length, where).toBeGreaterThanOrEqual(14);
      expect(folk.length, where).toBeLessThanOrEqual(24);
      for (const p of folk) need(p.name, "npc_spot", false);
      // The ways in and out still work, and the roads still join all four openings through the town.
      for (const side of ["n", "s", "e", "w"]) {
        const [tx, ty] = tileOf(point(map, `from_${side}`)!);
        expect(reached(map, reach, tx, ty), `${where} from_${side}`).toBe(true);
        for (const [dx, dy] of zoneTiles(door(map, `exit_${side}`)!)) expect(reached(map, reach, dx, dy), `${where} exit_${side}`).toBe(true);
      }
      for (const p of map.points) {
        const [tx, ty] = tileOf(p);
        if (p.type === "arrival" || p.type === "dungeon_entry" || p.type === "chest" || p.type === "npc_spot") expect(reached(map, reach, tx, ty), `${where} ${p.name}`).toBe(true);
        if (p.type.startsWith("node_") || p.type === "water" || p.type === "campfire") expect(nextToReach(map, reach, tx, ty), `${where} ${p.name}`).toBe(true);
      }
      // Buildings' doors are painted on: no door zones inside the town.
      for (const z of map.zones.filter((z) => z.type === "door")) expect(overlaps(z, town), `${where} door ${z.name}`).toBe(false);
    }
  });

  it("builds the same capital every time, and only where the rule says", () => {
    configureWorld();
    const c = capitals[0]!;
    const a = JSON.stringify(generateRegion(SEED, c.x, c.y).tmj);
    clearGeneratedMaps();
    expect(JSON.stringify(generateRegion(SEED, c.x, c.y).tmj)).toBe(a);
    expect(regionAt(SEED, c.x, c.y).capital?.kingdom).toBe(c.k);
    expect(regionAt(SEED, c.x + 1, c.y).capital).toBeNull();
    expect(parseTiledMap(generateRegion(SEED, c.x + 1, c.y).tmj).points.some((p) => p.type === "throne")).toBe(false);
  });
});
