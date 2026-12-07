import { describe, expect, it } from "vitest";
import { DEFAULT_APPEARANCE } from "@talesreach/shared";
import { MONSTERS } from "../server/src/world/monsters.js";
import { NPC_LOOKS, buildPerson, lookFromAppearance } from "../client/src/three/characters.js";
import { MONSTER_KINDS, buildMonster } from "../client/src/three/monsters.js";
import { Vox, voxMesh } from "../client/src/three/voxelKit.js";

// 3D art upgrade: everyone is someone, every monster is its own kind.

const cellsOf = (f: ReturnType<typeof buildPerson>) =>
  [f.head, f.torso, f.armL, f.armR, f.legL, f.legR].map((v) => [...v.cells.entries()].sort().join(";")).join("|");

describe("3D monsters", () => {
  it("every monster the server can spawn has its own 3D model", () => {
    for (const kind of Object.keys(MONSTERS)) expect(MONSTER_KINDS as readonly string[]).toContain(kind);
  });

  it("every model has a body and no two kinds look the same", () => {
    const seen = new Set<string>();
    for (const kind of MONSTER_KINDS) {
      const m = buildMonster(kind, 1);
      expect(m.torso.size + m.head.size, kind).toBeGreaterThan(20);
      expect(m.scale, kind).toBeGreaterThan(0);
      const key = cellsOf(m);
      expect(seen.has(key), `${kind} duplicates another monster`).toBe(false);
      seen.add(key);
    }
  });

  it("a crab is small and the giant towers over a person", () => {
    expect(buildMonster("shore_crab").scale).toBeLessThan(1);
    expect(buildMonster("frost_giant").scale).toBeGreaterThan(2);
  });
});

describe("3D people", () => {
  it("different character choices give different 3D people", () => {
    const a = buildPerson(lookFromAppearance(DEFAULT_APPEARANCE, () => null));
    const b = buildPerson(lookFromAppearance({ ...DEFAULT_APPEARANCE, hairStyle: 6, beard: 8, hat: 10 }, () => null));
    expect(cellsOf(a)).not.toBe(cellsOf(b));
  });

  it("villagers each have their own look", () => {
    const looks = Object.keys(NPC_LOOKS).map((id) => cellsOf(buildPerson(NPC_LOOKS[id]!)));
    expect(new Set(looks).size).toBe(looks.length);
  });
});

describe("voxel meshing", () => {
  it("hides faces between touching voxels", () => {
    const one = new Vox().set(0, 0, 0, 0xffffff);
    const two = new Vox().set(0, 0, 0, 0xffffff).set(1, 0, 0, 0xffffff);
    expect(voxMesh(one, 1).idx.length / 6).toBe(6);
    expect(voxMesh(two, 1).idx.length / 6).toBe(10);
  });
});

describe("3D towns and nature", () => {
  it("finds the town's buildings with their doors, and draws them as real houses", async () => {
    const { parseTerrain } = await import("@talesreach/shared");
    const { readFileSync } = await import("node:fs");
    const { findTownscape, buildTownscape } = await import("../client/src/three/buildings.js");
    const t = parseTerrain(JSON.parse(readFileSync(new URL("../assets/maps/crossroads/terrain.json", import.meta.url), "utf8")));
    const town = findTownscape(t, "crossroads");
    expect(town.buildings.length).toBeGreaterThanOrEqual(8);
    // The inn's double door is found (scenery cottages with no door in 2D get one drawn in the middle).
    expect(town.buildings.some((b) => b.doors.length === 2)).toBe(true);
    expect(town.buildings.filter((b) => b.doors.length > 0).length).toBeGreaterThanOrEqual(5);
    const mesh = buildTownscape(town);
    expect(mesh.solid.idx.length).toBeGreaterThan(1000);
    expect(mesh.glow.idx.length).toBeGreaterThan(0);
    expect(mesh.lamps.length).toBeGreaterThan(0);
    // Indoors there are no outdoor buildings.
    expect(findTownscape(t, "inn").buildings).toHaveLength(0);
  });

  it("every prop the maps use has a model, and models face outwards", async () => {
    const { buildProps, PROP_TILES } = await import("../client/src/three/props.js");
    for (const kind of new Set(Object.values(PROP_TILES))) {
      const m = buildProps([{ kind, x: 0, z: 0 }]);
      if (kind === "tentR") continue; // drawn by its left half
      expect(m.idx.length, kind).toBeGreaterThan(0);
    }
    // A ball's top faces point up (so it isn't hollow when seen from above).
    const bush = buildProps([{ kind: "bush", x: 0, z: 0 }]);
    let up = 0;
    let down = 0;
    for (let i = 0; i < bush.nrm.length; i += 3) {
      if (bush.pos[i + 1]! > 0.5 && bush.nrm[i + 1]! > 0.3) up++;
      if (bush.pos[i + 1]! > 0.5 && bush.nrm[i + 1]! < -0.3) down++;
    }
    expect(up).toBeGreaterThan(down);
  });
});
