import { describe, expect, it } from "vitest";
import { PARTICLE_SCALE, autoGraphics, defaultPrefs, parsePrefs, preloadTiles, startupGraphics, tooSlowFor3d } from "../client/src/prefs.js";

describe("graphics quality and low-data mode (2.12)", () => {
  it("guesses from the device", () => {
    expect(defaultPrefs({ deviceMemory: 2, cores: 8 })).toEqual({ quality: "low", lowData: false, lang: "auto", region: "auto", view: "2d" as const, shadows: false, effects: "full" as const, fpsCap: 30 as const, viewChosen: false });
    expect(defaultPrefs({ deviceMemory: 4, cores: 8 }).quality).toBe("medium");
    expect(defaultPrefs({ deviceMemory: 8, cores: 8 }).quality).toBe("high");
    expect(defaultPrefs({}).quality).toBe("high");
    expect(defaultPrefs({ saveData: true }).lowData).toBe(true);
  });

  it("reads saved prefs and survives junk", () => {
    const fb = { quality: "medium" as const, lowData: false, lang: "auto", region: "auto", view: "2d" as const, shadows: true, effects: "full" as const, fpsCap: 0 as const, viewChosen: false };
    expect(parsePrefs(null, fb)).toEqual(fb);
    expect(parsePrefs("not json", fb)).toEqual(fb);
    expect(parsePrefs('{"quality":"ultra","lowData":"yes"}', fb)).toEqual(fb);
    expect(parsePrefs('{"quality":"low","lowData":true}', fb)).toEqual({ ...fb, quality: "low", lowData: true });
    expect(parsePrefs('{"lang":"fr","region":"eu","view":"3d"}', fb)).toMatchObject({ lang: "fr", region: "eu", view: "3d" });
    expect(parsePrefs('{"view":"4d"}', fb).view).toBe("2d");
    expect(parsePrefs('{"lang":"<script>","region":"x y"}', fb)).toMatchObject({ lang: "auto", region: "auto", view: "2d" as const, shadows: true, effects: "full" as const, fpsCap: 0 as const, viewChosen: false });
  });

  it("low settings do less work", () => {
    expect(PARTICLE_SCALE.low).toBeLessThan(PARTICLE_SCALE.medium);
    expect(PARTICLE_SCALE.medium).toBeLessThan(PARTICLE_SCALE.high);
    expect(preloadTiles({ quality: "high", lowData: true, lang: "auto", region: "auto", view: "2d" as const, shadows: true, effects: "full" as const, fpsCap: 0 as const, viewChosen: false })).toBeLessThan(preloadTiles({ quality: "high", lowData: false, lang: "auto", region: "auto", view: "2d" as const, shadows: true, effects: "full" as const, fpsCap: 0 as const, viewChosen: false }));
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

describe("3D by default on capable devices (3D upgrade step 5)", () => {
  const strong = { webgl2: true, renderer: "ANGLE (NVIDIA GeForce RTX 3060)", deviceMemory: 8, cores: 8 };
  const weak = { webgl2: true, renderer: "Mali-400 MP", deviceMemory: 2, cores: 4 };
  it("starts capable devices in 3D and weak ones in 2D, but never overrides a player's choice", () => {
    const p = defaultPrefs({ deviceMemory: 8, cores: 8 });
    expect(startupGraphics(p, true, strong)).toEqual({ quality: "high", shadows: true, fpsCap: 0, view: "3d" });
    expect(startupGraphics(defaultPrefs({ deviceMemory: 2, cores: 4 }), true, weak)).toEqual({ quality: "low", shadows: false, fpsCap: 30 });
    // A returning player who never picked: moved to 3D, their quality untouched.
    expect(startupGraphics({ ...p, quality: "low" }, false, strong)).toEqual({ view: "3d" });
    // Picked 2D themselves: stays 2D.
    expect(startupGraphics({ ...p, viewChosen: true }, false, strong)).toEqual({});
    // A weak device that was put in 3D automatically goes back to 2D.
    expect(startupGraphics({ ...p, view: "3d" }, false, weak)).toEqual({ view: "2d" });
    expect(parsePrefs('{"viewChosen":true}', p).viewChosen).toBe(true);
  });

  it("drops back to 2D when 3D runs slowly, unless the player chose 3D", () => {
    const p = { ...defaultPrefs({ deviceMemory: 8, cores: 8 }), view: "3d" as const };
    expect(tooSlowFor3d(15, p)).toBe(true);
    expect(tooSlowFor3d(0, p)).toBe(false); // not measured yet
    expect(tooSlowFor3d(45, p)).toBe(false);
    expect(tooSlowFor3d(15, { ...p, viewChosen: true })).toBe(false);
    expect(tooSlowFor3d(15, { ...p, view: "2d" })).toBe(false);
  });
});
