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
