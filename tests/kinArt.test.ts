import { describe, expect, it } from "vitest";
import { KIN, KIN_SPECIES } from "@talesreach/shared";
import { animateKin3, buildKin3 } from "../client/src/three/kin3d.js";
import { drawKin, kinHeight } from "../client/src/kinArt.js";

// Wildkin art (docs/MOUNTS_AND_KIN.md): every species has a 3D model and every part moves.

describe("Wildkin 3D models", () => {
  it("every species builds a model with parts and a height", () => {
    for (const s of KIN_SPECIES) {
      const k = buildKin3(s, true);
      expect(k, s).not.toBeNull();
      expect(k!.group.children.length, s).toBeGreaterThan(0);
      expect(k!.height, s).toBeGreaterThan(0);
      expect(k!.height, s).toBeLessThan(1.5); // smaller than a person
    }
  });

  it("animates moving and standing still without throwing, and something actually moves", () => {
    for (const s of KIN_SPECIES) {
      const k = buildKin3(s, false)!;
      const snap = () => {
        const out: number[] = [];
        k.group.traverse((o) => out.push(o.position.x, o.position.y, o.position.z, o.rotation.x, o.rotation.y, o.rotation.z, o.scale.y));
        return out.join(",");
      };
      expect(() => animateKin3(k, 0, 60, 0)).not.toThrow();
      const a = snap();
      for (let i = 1; i < 40; i++) animateKin3(k, i * 0.4, 60, i * 0.1);
      expect(snap(), `${s} moving`).not.toBe(a);
      for (let i = 0; i < 40; i++) expect(() => animateKin3(k, 0, 0, i * 0.37)).not.toThrow();
    }
  });

  it("flyers hover above the ground; walkers stand on it", () => {
    for (const s of KIN_SPECIES) {
      const k = buildKin3(s, false)!;
      animateKin3(k, 0, 0, 1);
      const flyer = ["moth", "owl", "bat", "finch", "wisp", "drake"].includes(KIN[s].shape);
      if (flyer) expect(k.rig.position.y, s).toBeGreaterThan(0.2);
      else expect(k.rig.position.y, s).toBeLessThan(0.05);
    }
  });

  it("unknown species build nothing", () => {
    expect(buildKin3("dragonKing", false)).toBeNull();
  });
});

describe("Wildkin 2D art", () => {
  /** A stand-in for Phaser Graphics that records the rectangles drawn. */
  const fake = () => {
    const rects: number[][] = [];
    const g = { clear: () => (rects.length = 0), fillStyle: () => g, fillRect: (x: number, y: number, w: number, h: number) => rects.push([x, y, w, h]) };
    return { g: g as never, rects };
  };

  it("every species draws in whole pixels, on or above the ground, about as tall as kinHeight says", () => {
    for (const s of KIN_SPECIES) {
      const { g, rects } = fake();
      const h = kinHeight(s);
      expect(h, s).toBeGreaterThan(4);
      for (const moving of [false, true]) {
        for (let i = 0; i < 60; i++) {
          drawKin(g, s, (i * 0.137) % 1, moving, i * 0.23);
          expect(rects.length, s).toBeGreaterThan(5);
          for (const [x, y, w, hh] of rects) {
            for (const v of [x, y, w, hh]) expect(Number.isInteger(v), `${s} ${v}`).toBe(true);
            expect(y! + hh!, s).toBeLessThanOrEqual(0);
            expect(y!, s).toBeGreaterThanOrEqual(-(h + 4));
            expect(Math.abs(x!), s).toBeLessThan(16);
          }
        }
      }
    }
  });

  it("legs and wings move from frame to frame", () => {
    for (const s of KIN_SPECIES) {
      const { g, rects } = fake();
      const frames = new Set<string>();
      for (let i = 0; i < 10; i++) {
        drawKin(g, s, i / 10, true, i * 0.05);
        frames.add(JSON.stringify(rects));
      }
      expect(frames.size, s).toBeGreaterThan(2);
    }
  });

  it("an unknown species draws nothing", () => {
    const { g, rects } = fake();
    drawKin(g, "dragonKing", 0, false, 0);
    expect(rects.length).toBe(0);
    expect(kinHeight("dragonKing")).toBe(0);
  });
});
