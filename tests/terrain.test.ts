import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Predictor, KIND_HEIGHT, NO_COLOUR, TERRAIN_KINDS, WORLD_MAPS, floorHeight, isBlockedTile, kindAt, parseTerrain, parseTiledMap, rgb24, walkableKind } from "@talesreach/shared";
import { InputStepper, STEP_MS } from "../client/src/core/inputStepper.js";
import { WorldModel } from "../client/src/core/worldModel.js";

// 3D upgrade, step 1: the floor-height layer, and the drawing-free world model.

const INDOOR = ["inn", "chapel", "house", "guildhall", "store", "watchhouse"];
const read = (p: string) => JSON.parse(readFileSync(new URL(`../assets/maps/${p}`, import.meta.url), "utf8")) as unknown;

describe("the floor-height layer", () => {
  it("every map's terrain matches its collision exactly (so 3D and the server agree)", () => {
    for (const name of [...WORLD_MAPS, ...INDOOR]) {
      const map = parseTiledMap(read(`${name}.tmj`));
      const t = parseTerrain(read(`${name}/terrain.json`));
      expect([t.w, t.h], name).toEqual([map.grid.width, map.grid.height]);
      let walls = 0;
      for (let ty = 0; ty < t.h; ty++)
        for (let tx = 0; tx < t.w; tx++) {
          const k = kindAt(t, tx, ty);
          expect(walkableKind(k), `${name} ${tx},${ty}`).toBe(!isBlockedTile(map.grid, tx, ty));
          if (walkableKind(k)) expect(floorHeight(t, tx, ty)).toBe(0);
          if (k === "W") walls++;
          if (walkableKind(k)) expect(t.ground[ty * t.w + tx], `${name} ${tx},${ty} has ground`).not.toBe(NO_COLOUR);
        }
      if (INDOOR.includes(name)) expect(walls, `${name} has walls`).toBeGreaterThan(0);
    }
  });

  it("heights make sense and colours decode", () => {
    expect(KIND_HEIGHT.W).toBeGreaterThan(KIND_HEIGHT.f);
    expect(KIND_HEIGHT.w).toBeLessThan(0);
    expect(TERRAIN_KINDS).toHaveLength(Object.keys(KIND_HEIGHT).length);
    expect(rgb24(0xf00)).toBe(0xff0000);
    expect(rgb24(0x08f)).toBe(0x0088ff);
    const t = parseTerrain({ w: 2, h: 1, kind: ".W", ground: "fff000", top: "---abc", above: "------" });
    expect(kindAt(t, 1, 0)).toBe("W");
    expect(kindAt(t, 5, 5)).toBe("x");
    expect(t.top[0]).toBe(NO_COLOUR);
    expect(t.top[1]).toBe(0xabc);
    expect(() => parseTerrain({ w: 3, h: 1, kind: ".", ground: "", top: "", above: "" })).toThrow();
    // Water in the sea, lava in the ruins.
    const sea = parseTerrain(read("saltcove/terrain.json"));
    expect([...sea.kind].some((k) => TERRAIN_KINDS[k] === "w")).toBe(true);
    const ruins = parseTerrain(read("ruins/terrain.json"));
    expect([...ruins.kind].some((k) => TERRAIN_KINDS[k] === "l")).toBe(true);
  });
});

describe("the drawing-free world model", () => {
  const grid = parseTiledMap(read("inn.tmj")).grid;

  it("the shared stepper sends the same inputs the 2D view always sent", () => {
    const p = new Predictor({ x: 100, y: 100 });
    const s = new InputStepper();
    expect(s.step(p, { x: 1, y: 0 }, STEP_MS / 2)).toHaveLength(0);
    expect(s.step(p, { x: 1, y: 0 }, STEP_MS / 2)).toEqual([{ seq: 1, x: 1, y: 0 }]);
    // A long hitch sends at most two steps.
    expect(s.step(p, { x: 1, y: 0 }, STEP_MS * 10)).toHaveLength(2);
    // Let go after more than half a step: one last step so you don't slide back.
    s.step(p, { x: 0, y: 1 }, STEP_MS * 0.6);
    expect(s.step(p, { x: 0, y: 0 }, 16)).toEqual([{ seq: 4, x: 0, y: 1 }]);
    expect(s.step(p, { x: 0, y: 0 }, 16)).toEqual([]);
  });

  it("tracks everyone on my map, predicts me and only ever sends intentions", () => {
    const sent: { seq: number; x: number; y: number }[] = [];
    const m = new WorldModel("me", grid, (_t, msg) => sent.push(msg));
    const spawn = (() => {
      for (let ty = 0; ty < grid.height; ty++) for (let tx = 0; tx < grid.width; tx++) if (!isBlockedTile(grid, tx, ty) && !isBlockedTile(grid, tx + 1, ty) && !isBlockedTile(grid, tx + 2, ty)) return { x: tx * 16 + 8, y: ty * 16 + 8 };
      throw new Error("no floor");
    })();
    const players = new Map<string, { x: number; y: number; name: string; map: string; ack: number }>([
      ["me", { ...spawn, name: "Me", map: "inn", ack: 0 }],
      ["them", { x: 50, y: 60, name: "Them", map: "inn", ack: 0 }],
      ["far", { x: 50, y: 60, name: "Far", map: "crossroads", ack: 0 }],
    ]);
    const mobs = new Map([["m1", { x: 10, y: 10, kind: "field_rat", map: "inn" }]]);
    const state = { players: { forEach: (cb: (p: never, id: string) => void) => players.forEach((p, id) => cb(p as never, id)) }, mobs: { forEach: (cb: (p: never, id: string) => void) => mobs.forEach((p, id) => cb(p as never, id)) } };
    m.sync(state, 1000);
    expect([...m.entities.keys()].sort()).toEqual(["me", "mob:m1", "them"]);
    expect(m.map).toBe("inn");
    // Walking right sends "input" intentions and moves me locally.
    m.frame(1000, STEP_MS, { x: 1, y: 0 });
    expect(sent.length).toBe(1);
    expect(sent[0]).toEqual({ seq: 1, x: 1, y: 0 });
    const pos = m.frame(1016, STEP_MS, { x: 1, y: 0 }).find((e) => e.me)!;
    expect(pos.x).toBeGreaterThan(spawn.x);
    expect(pos.face).toEqual({ x: 1, y: 0 });
    // Others glide between server updates.
    players.get("them")!.x = 70;
    m.sync(state, 1100);
    const them = m.frame(1150, 0, { x: 0, y: 0 }).find((e) => e.id === "them")!;
    expect(them.x).toBeGreaterThan(50);
    expect(them.x).toBeLessThan(70);
    // Someone leaves: gone from the model.
    players.delete("them");
    m.sync(state, 1200);
    expect(m.entities.has("them")).toBe(false);
  });
});

describe("the 3D beta view (3D upgrade step 2)", () => {
  it("only offers maps that have a terrain layer, and the inn builds into a sensible voxel room", async () => {
    const { BETA_MAPS, blockCount } = await import("../client/src/three/voxels.js");
    expect(BETA_MAPS).toContain("inn");
    for (const name of BETA_MAPS) expect(() => parseTerrain(read(`${name}/terrain.json`))).not.toThrow();
    const inn = blockCount(parseTerrain(read("inn/terrain.json")));
    expect(inn.floors).toBeGreaterThan(300);
    expect(inn.walls).toBeGreaterThan(300);
    expect(inn.props).toBeGreaterThan(10);
    // Small enough for a phone: well under ten thousand blocks.
    expect(inn.floors + inn.walls + inn.props).toBeLessThan(10_000);
  });
});
