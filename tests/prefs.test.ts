import { describe, expect, it } from "vitest";
import { PARTICLE_SCALE, autoGraphics, defaultPrefs, parsePrefs, preloadTiles } from "../client/src/prefs.js";

describe("graphics quality and low-data mode (2.12)", () => {
  it("guesses from the device", () => {
    expect(defaultPrefs({ deviceMemory: 2, cores: 8 })).toEqual({ quality: "low", lowData: false, lang: "auto", region: "auto", view: "2d" as const, shadows: false, effects: "full" as const, fpsCap: 30 as const });
    expect(defaultPrefs({ deviceMemory: 4, cores: 8 }).quality).toBe("medium");
    expect(defaultPrefs({ deviceMemory: 8, cores: 8 }).quality).toBe("high");
    expect(defaultPrefs({}).quality).toBe("high");
    expect(defaultPrefs({ saveData: true }).lowData).toBe(true);
  });

  it("reads saved prefs and survives junk", () => {
    const fb = { quality: "medium" as const, lowData: false, lang: "auto", region: "auto", view: "2d" as const, shadows: true, effects: "full" as const, fpsCap: 0 as const };
    expect(parsePrefs(null, fb)).toEqual(fb);
    expect(parsePrefs("not json", fb)).toEqual(fb);
    expect(parsePrefs('{"quality":"ultra","lowData":"yes"}', fb)).toEqual(fb);
    expect(parsePrefs('{"quality":"low","lowData":true}', fb)).toEqual({ ...fb, quality: "low", lowData: true });
    expect(parsePrefs('{"lang":"fr","region":"eu","view":"3d"}', fb)).toMatchObject({ lang: "fr", region: "eu", view: "3d" });
    expect(parsePrefs('{"view":"4d"}', fb).view).toBe("2d");
    expect(parsePrefs('{"lang":"<script>","region":"x y"}', fb)).toMatchObject({ lang: "auto", region: "auto", view: "2d" as const, shadows: true, effects: "full" as const, fpsCap: 0 as const });
  });

  it("low settings do less work", () => {
    expect(PARTICLE_SCALE.low).toBeLessThan(PARTICLE_SCALE.medium);
    expect(PARTICLE_SCALE.medium).toBeLessThan(PARTICLE_SCALE.high);
    expect(preloadTiles({ quality: "high", lowData: true, lang: "auto", region: "auto", view: "2d" as const, shadows: true, effects: "full" as const, fpsCap: 0 as const })).toBeLessThan(preloadTiles({ quality: "high", lowData: false, lang: "auto", region: "auto", view: "2d" as const, shadows: true, effects: "full" as const, fpsCap: 0 as const }));
  });
});

describe("graphics settings (3D upgrade step 4)", () => {
  it("reads shadows, effects and the frame-rate cap strictly", () => {
    const fb = defaultPrefs({ deviceMemory: 8, cores: 8 });
    expect(fb).toMatchObject({ shadows: true, effects: "full", fpsCap: 0 });
    expect(parsePrefs('{"shadows":false,"effects":"reduced","fpsCap":30}', fb)).toMatchObject({ shadows: false, effects: "reduced", fpsCap: 30 });
    expect(parsePrefs('{"shadows":"no","effects":"wild","fpsCap":144}', fb)).toMatchObject({ shadows: true, effects: "full", fpsCap: 0 });
  });

  it("auto-detect gives 3D only to devices that can carry it", () => {
    const strong = { webgl2: true, renderer: "ANGLE (NVIDIA GeForce RTX 3060)", deviceMemory: 8, cores: 8 };
    expect(autoGraphics(strong)).toEqual({ view: "3d", quality: "high", shadows: true, fpsCap: 0 });
    // A mid phone: 3D, medium, no shadows.
    expect(autoGraphics({ webgl2: true, renderer: "Adreno (TM) 642L", deviceMemory: 4, cores: 8, mobile: true })).toEqual({ view: "3d", quality: "medium", shadows: false, fpsCap: 0 });
    // No WebGL 2, a software renderer, an old chip or a weak device: 2D.
    expect(autoGraphics({ ...strong, webgl2: false }).view).toBe("2d");
    expect(autoGraphics({ ...strong, renderer: "Google SwiftShader" })).toEqual({ view: "2d", quality: "low", shadows: false, fpsCap: 30 });
    expect(autoGraphics({ ...strong, renderer: "Mali-400 MP" }).view).toBe("2d");
    expect(autoGraphics({ webgl2: true, deviceMemory: 2, cores: 4 }).view).toBe("2d");
  });
});
