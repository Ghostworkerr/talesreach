import { withGenerated } from "./worldMaps.js";
import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { QUESTS, findPath, isBlockedTile, nextDoor, type GameMap } from "@talesreach/shared";
import { loadMap } from "../server/src/world/maps.js";
import { SPAWNS } from "../server/src/world/monsters.js";

// Owner question: "do all the quests and roads connect and lead well in both 3D and 2D?"
// Both views walk the same maps with the same collision, so one check covers both: every door
// leads somewhere real, every place can be walked to, and every quest goal can be reached from
// the inn (and the quest arrow can find the way there).

const names = readdirSync("assets/maps")
  .filter((f) => f.endsWith(".tmj"))
  .map((f) => f.replace(".tmj", ""));
const maps: Record<string, GameMap> = withGenerated(Object.fromEntries(names.map((n) => [n, loadMap(n)])));
const doors = (m: GameMap) => m.zones.filter((z) => z.type === "door");
const centre = (z: { x: number; y: number; width: number; height: number }) => ({ x: z.x + z.width / 2, y: z.y + z.height / 2 });
/** A big search budget: the overworld is 128×128 tiles. */
const walk = (m: GameMap, a: { x: number; y: number }, b: { x: number; y: number }) => {
  if (Math.floor(a.x / 16) === Math.floor(b.x / 16) && Math.floor(a.y / 16) === Math.floor(b.y / 16)) return true;
  return findPath(m.grid, a, b, 40_000).length > 0;
};
/** Where you appear on a map (every door's arrival spot there). */
const arrivals = (name: string) =>
  names.flatMap((n) => doors(maps[n]!).filter((z) => z.props.to === name)).map((z) => maps[name]!.points.find((p) => p.name === z.props.spot)!);

describe("roads and doors", () => {
  it("every door leads to a real map and a real arrival spot on open ground", () => {
    for (const [name, m] of Object.entries(maps))
      for (const z of doors(m)) {
        const to = maps[String(z.props.to)];
        expect(to, `${name}: door to ${z.props.to}`).toBeDefined();
        const spot = to!.points.find((p) => p.name === z.props.spot);
        expect(spot, `${name} → ${z.props.to}@${z.props.spot}`).toBeDefined();
        expect(isBlockedTile(to!.grid, Math.floor(spot!.x / 16), Math.floor(spot!.y / 16)), `${z.props.to}@${z.props.spot} is inside a wall`).toBe(false);
      }
  });

  it("you never arrive standing in a door (which would bounce you straight back)", () => {
    for (const name of names)
      for (const spot of arrivals(name))
        for (const z of doors(maps[name]!)) {
          const inside = spot.x >= z.x && spot.x < z.x + z.width && spot.y >= z.y && spot.y < z.y + z.height;
          expect(inside, `${name}@${spot.name} is inside the door to ${z.props.to}`).toBe(false);
        }
  });

  it("from wherever you arrive, every door on that map can be walked to", () => {
    for (const name of names) {
      const m = maps[name]!;
      for (const spot of arrivals(name))
        for (const z of doors(m)) expect(walk(m, spot, centre(z)), `${name}: from ${spot.name} to the door to ${z.props.to}`).toBe(true);
    }
  });

  it("every map can be reached from the inn, and the inn from every map (private houses aside)", () => {
    for (const name of names) {
      if (name === "inn" || name === "house") continue;
      expect(nextDoor(maps, "inn", name), `inn → ${name}`).not.toBeNull();
      expect(nextDoor(maps, name, "inn"), `${name} → inn`).not.toBeNull();
    }
  });

  it("every waystone, quest board, well and landmark stands where you can walk to it", () => {
    for (const name of names) {
      const m = maps[name]!;
      const from = arrivals(name)[0];
      if (!from) continue;
      for (const p of m.points.filter((q) => ["waystone", "quest_board", "landmark", "place", "well", "anvil", "workbench"].includes(q.type)))
        expect(walk(m, from, p), `${name}: ${p.type} ${p.name}`).toBe(true);
    }
  });
});

describe("quests lead somewhere you can go", () => {
  /** Walkable from the map's entrance (the hunt's middle may be a tree: try nearby tiles). */
  const reachable = (map: string, at: { x: number; y: number }) => {
    const m = maps[map]!;
    const from = map === "inn" ? m.points.find((p) => p.type === "spawn")! : arrivals(map)[0]!;
    return walk(m, from, at);
  };

  for (const q of QUESTS)
    it(`${q.id}: every goal can be reached from the inn`, () => {
      for (const o of q.objectives) {
        if (o.type === "visit") {
          const at = names.map((n) => ({ n, p: maps[n]!.points.find((p) => p.name === o.place) })).find((x) => x.p);
          expect(at, `place ${o.place}`).toBeDefined();
          expect(at!.n === "inn" || nextDoor(maps, "inn", at!.n) !== null).toBe(true);
          expect(reachable(at!.n, at!.p!), `walk to ${o.place}`).toBe(true);
        } else if (o.type === "kill") {
          const grounds = SPAWNS.filter((s) => s.kind === o.monster || s.mix?.kind === o.monster);
          expect(grounds.length, `somewhere ${o.monster} live`).toBeGreaterThan(0);
          const ok = grounds.some((s) => {
            const mid = { x: ((s.area.x0 + s.area.x1 + 1) / 2) * 16, y: ((s.area.y0 + s.area.y1 + 1) / 2) * 16 };
            return (s.map === "inn" || nextDoor(maps, "inn", s.map) !== null) && reachable(s.map, mid);
          });
          expect(ok, `walk to a ${o.monster} hunting ground`).toBe(true);
        } else if (o.type === "bring") {
          // Things to bring: somewhere to gather or make them must exist.
          const source: Record<string, string> = { mushroom: "node_mushroom", herbs: "node_herb", iron_ingot: "node_ore", iron_ore: "node_ore", logs: "node_log", wheat: "farm_plot" };
          const kind = source[o.def];
          expect(kind, `a source for ${o.def}`).toBeDefined();
          const near = names.find((n) => maps[n]!.points.some((p) => p.type === kind && reachable(n, p)));
          expect(near, `a reachable ${kind} for ${o.def}`).toBeDefined();
        }
      }
    });
});
