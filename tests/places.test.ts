import { withGenerated } from "./worldMaps.js";
import { describe, expect, it } from "vitest";
import { INDOOR_MAPS, MAP_TITLES, WORLD_MAPS, findPath, isBlockedTile, type GameMap } from "@talesreach/shared";
import { loadMap } from "../server/src/world/maps.js";
import { NPC_DEFS } from "../server/src/world/npcs.js";

// Owner request: "other games have a multitude of places to enter and people to talk to".
// Every door in the world must lead somewhere real, and you must be able to walk back out.

const maps: Record<string, GameMap> = withGenerated(Object.fromEntries(WORLD_MAPS.map((n) => [n, loadMap(n)])));
const open = (m: GameMap, x: number, y: number) => !isBlockedTile(m.grid, Math.floor(x / m.grid.tile), Math.floor(y / m.grid.tile));
const doors = (m: GameMap) => m.zones.filter((z) => z.type === "door" && typeof z.props.to === "string");

describe("places to enter", () => {
  it("has many rooms to walk into, each with a name", () => {
    expect(INDOOR_MAPS.length).toBeGreaterThanOrEqual(18);
    for (const name of INDOOR_MAPS) expect(MAP_TITLES[name as keyof typeof MAP_TITLES], name).toBeTruthy();
  });

  it("every door leads to a real place, onto open floor", () => {
    for (const [name, m] of Object.entries(maps)) {
      for (const d of doors(m)) {
        const to = String(d.props.to);
        // Player houses and guild halls send you to your own plot (the server picks the spot).
        if (name === "house" || name === "guildhall") continue;
        const target = maps[to];
        expect(target, `${name}: ${d.name} → ${to}`).toBeDefined();
        const spot = target!.points.find((p) => p.name === d.props.spot);
        expect(spot, `${name}: ${d.name} → ${to}#${String(d.props.spot)}`).toBeDefined();
        expect(open(target!, spot!.x, spot!.y), `${to}#${spot!.name} is open floor`).toBe(true);
      }
    }
  });

  it("from where you arrive inside a room, you can walk back out of its door", () => {
    for (const name of INDOOR_MAPS) {
      if (name === "house" || name === "guildhall" || name === "inn") continue;
      const m = maps[name]!;
      const entry = m.points.find((p) => p.name === `${name}_entry`);
      const exit = doors(m)[0];
      expect(entry, `${name} has an entry`).toBeDefined();
      expect(exit, `${name} has a way out`).toBeDefined();
      const route = findPath(m.grid, entry!, { x: exit!.x + 8, y: exit!.y + 4 });
      expect(route.length, `${name}: walk from the entry to the door`).toBeGreaterThan(0);
    }
  });

  it("from outside each new door you can walk up to it", () => {
    for (const [name, m] of Object.entries(maps)) {
      if (INDOOR_MAPS.includes(name)) continue;
      for (const d of doors(m)) {
        const to = String(d.props.to);
        if (!INDOOR_MAPS.includes(to)) continue;
        const front = m.points.find((p) => p.name.endsWith("_front") && Math.hypot(p.x - (d.x + 8), p.y - (d.y + 8)) < 48);
        expect(front, `${name}: a spot in front of ${d.name}`).toBeDefined();
        expect(open(m, front!.x, front!.y), `${name}: ${front!.name} is open`).toBe(true);
        const route = findPath(m.grid, front!, { x: d.x + 8, y: d.y + 8 });
        expect(route.length, `${name}: walk from ${front!.name} into ${d.name}`).toBeGreaterThan(0);
      }
    }
  });

  it("everyone's daily spots exist on their map and stand on open floor", () => {
    for (const def of NPC_DEFS) {
      const m = maps[def.map ?? "inn"]!;
      for (const spot of [def.start, ...def.routines.flatMap((r) => r.spots)]) {
        const p = m.points.find((x) => x.name === spot);
        expect(p, `${def.id}: ${spot} on ${def.map ?? "inn"}`).toBeDefined();
        expect(open(m, p!.x, p!.y), `${def.id}: ${spot} is open`).toBe(true);
      }
    }
  });
});
