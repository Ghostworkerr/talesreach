import { describe, expect, it } from "vitest";
import { PARTICLE_SCALE, defaultPrefs, parsePrefs, preloadTiles } from "../client/src/prefs.js";

describe("graphics quality and low-data mode (2.12)", () => {
  it("guesses from the device", () => {
    expect(defaultPrefs({ deviceMemory: 2, cores: 8 })).toEqual({ quality: "low", lowData: false, lang: "auto", region: "auto", view: "2d" as const });
    expect(defaultPrefs({ deviceMemory: 4, cores: 8 }).quality).toBe("medium");
    expect(defaultPrefs({ deviceMemory: 8, cores: 8 }).quality).toBe("high");
    expect(defaultPrefs({}).quality).toBe("high");
    expect(defaultPrefs({ saveData: true }).lowData).toBe(true);
  });

  it("reads saved prefs and survives junk", () => {
    const fb = { quality: "medium" as const, lowData: false, lang: "auto", region: "auto", view: "2d" as const };
    expect(parsePrefs(null, fb)).toEqual(fb);
    expect(parsePrefs("not json", fb)).toEqual(fb);
    expect(parsePrefs('{"quality":"ultra","lowData":"yes"}', fb)).toEqual(fb);
    expect(parsePrefs('{"quality":"low","lowData":true}', fb)).toEqual({ ...fb, quality: "low", lowData: true });
    expect(parsePrefs('{"lang":"fr","region":"eu","view":"3d"}', fb)).toMatchObject({ lang: "fr", region: "eu", view: "3d" });
    expect(parsePrefs('{"view":"4d"}', fb).view).toBe("2d");
    expect(parsePrefs('{"lang":"<script>","region":"x y"}', fb)).toMatchObject({ lang: "auto", region: "auto", view: "2d" as const });
  });

  it("low settings do less work", () => {
    expect(PARTICLE_SCALE.low).toBeLessThan(PARTICLE_SCALE.medium);
    expect(PARTICLE_SCALE.medium).toBeLessThan(PARTICLE_SCALE.high);
    expect(preloadTiles({ quality: "high", lowData: true, lang: "auto", region: "auto", view: "2d" as const })).toBeLessThan(preloadTiles({ quality: "high", lowData: false, lang: "auto", region: "auto", view: "2d" as const }));
  });
});
