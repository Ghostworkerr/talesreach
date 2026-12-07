/**
 * Graphics quality and low-data mode (task 2.12). Saved on this device only.
 *
 * - Quality Low/Medium/High: fewer rain drops and snowflakes, no flickering extra lights
 *   and no swaying crops on Low, so older phones keep a smooth frame rate.
 * - Low-data mode: no music or ambience downloads (sound effects are tiny and stay), and the
 *   map loads fewer chunks ahead of you. Turned on automatically if the phone asks to save data.
 */
export type Quality = "low" | "medium" | "high";

export interface Prefs {
  quality: Quality;
  lowData: boolean;
  /** Task 5.3: a language code, or "auto" for the browser's language. */
  lang: string;
  /** Task 5.3: a world server region id, or "auto" for the fastest. */
  region: string;
  /** 3D upgrade step 2: the classic 2D view, or the opt-in 3D beta. */
  view: "2d" | "3d";
  /** 3D upgrade step 4: soft shadows (3D view). */
  shadows: boolean;
  /** "reduced": no screen shake, no lightning flashes, fewer particles (also kinder to motion-sensitive players). */
  effects: "full" | "reduced";
  /** Frames per second cap: 0 = as fast as the screen allows. */
  fpsCap: 0 | 30 | 60;
  /** 3D upgrade step 5: the player picked 2D or 3D themselves (then we never switch it for them). */
  viewChosen: boolean;
}

export const FPS_CAPS: readonly (0 | 30 | 60)[] = [0, 60, 30];

const KEY = "talesreach.prefs";
const QUALITIES: Quality[] = ["low", "medium", "high"];

/** How much of the full particle count to draw at each quality. */
export const PARTICLE_SCALE: Record<Quality, number> = { low: 0.35, medium: 0.7, high: 1 };
/** Tiles of map loaded beyond the screen edge. */
export function preloadTiles(p: Prefs): number {
  return p.lowData ? 4 : 12;
}

interface DeviceHints {
  saveData?: boolean;
  deviceMemory?: number;
  cores?: number;
}

/** A sensible first guess from what the browser tells us about the device. */
export function defaultPrefs(hints: DeviceHints): Prefs {
  const weak = (hints.deviceMemory !== undefined && hints.deviceMemory <= 2) || (hints.cores !== undefined && hints.cores <= 2);
  const mid = (hints.deviceMemory !== undefined && hints.deviceMemory <= 4) || (hints.cores !== undefined && hints.cores <= 4);
  const quality: Quality = weak ? "low" : mid ? "medium" : "high";
  return { quality, lowData: hints.saveData === true, lang: "auto", region: "auto", view: "2d", shadows: quality !== "low", effects: "full", fpsCap: weak ? 30 : 0, viewChosen: false };
}

/** What the graphics check found (WebGL, the GPU's name, the device). */
export interface GpuHints extends DeviceHints {
  webgl2: boolean;
  /** The graphics chip's name, if the browser shares it. */
  renderer?: string;
  mobile?: boolean;
}

/** Software renderers (no real graphics chip): 3D would crawl. */
const SOFTWARE_GPU = /swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic/i;
/** Older or low-end phone chips that manage 2D fine but not 3D. */
const WEAK_GPU = /mali-4|mali-t[67]|adreno \(tm\) [34]\d\d|adreno [34]\d\d|powervr sgx|powervr rogue ge|videocore|intel\(r\) hd graphics [2-5]\d{2,3}/i;

/**
 * 3D upgrade step 4: "Auto-detect" picks view, quality, shadows and frame-rate cap for this device.
 * 3D only where there's WebGL 2 and a real graphics chip that isn't a weak one.
 */
export function autoGraphics(h: GpuHints): Pick<Prefs, "view" | "quality" | "shadows" | "fpsCap"> {
  const base = defaultPrefs(h);
  const gpu = h.renderer ?? "";
  const software = SOFTWARE_GPU.test(gpu);
  const weakGpu = WEAK_GPU.test(gpu);
  const can3d = h.webgl2 && !software && !weakGpu && base.quality !== "low";
  let quality = base.quality;
  if (software || weakGpu) quality = "low";
  else if (h.mobile && quality === "high" && (h.deviceMemory ?? 8) < 6) quality = "medium";
  return {
    view: can3d ? "3d" : "2d",
    quality,
    shadows: can3d && quality === "high",
    fpsCap: quality === "low" ? 30 : 0,
  };
}

/** Read saved prefs, falling back to the defaults for anything missing or broken. */
export function parsePrefs(raw: string | null, fallback: Prefs): Prefs {
  if (!raw) return { ...fallback };
  try {
    const v = JSON.parse(raw) as Partial<Prefs>;
    return {
      quality: QUALITIES.includes(v.quality as Quality) ? (v.quality as Quality) : fallback.quality,
      lowData: typeof v.lowData === "boolean" ? v.lowData : fallback.lowData,
      lang: typeof v.lang === "string" && /^[a-z]{2,8}$/.test(v.lang) ? v.lang : fallback.lang,
      region: typeof v.region === "string" && /^[a-z]{2,8}$/.test(v.region) ? v.region : fallback.region,
      view: v.view === "3d" || v.view === "2d" ? v.view : fallback.view,
      shadows: typeof v.shadows === "boolean" ? v.shadows : fallback.shadows,
      effects: v.effects === "full" || v.effects === "reduced" ? v.effects : fallback.effects,
      fpsCap: v.fpsCap === 0 || v.fpsCap === 30 || v.fpsCap === 60 ? v.fpsCap : fallback.fpsCap,
      viewChosen: typeof v.viewChosen === "boolean" ? v.viewChosen : fallback.viewChosen,
    };
  } catch {
    return { ...fallback };
  }
}

function deviceHints(): DeviceHints {
  if (typeof navigator === "undefined") return {};
  const nav = navigator as Navigator & { connection?: { saveData?: boolean }; deviceMemory?: number };
  return { saveData: nav.connection?.saveData, deviceMemory: nav.deviceMemory, cores: nav.hardwareConcurrency };
}

/**
 * 3D upgrade step 5: what to change at start-up. 3D is the default where the device can carry it,
 * 2D stays the low-end mode; a player's own choice always wins. A first visit also gets the
 * detected quality, shadows and frame rate.
 */
export function startupGraphics(p: Prefs, fresh: boolean, h: GpuHints): Partial<Prefs> {
  const pick = autoGraphics(h);
  const change: Partial<Prefs> = fresh ? { quality: pick.quality, shadows: pick.shadows, fpsCap: pick.fpsCap } : {};
  if (!p.viewChosen && p.view !== pick.view) change.view = pick.view;
  return change;
}

/** 3D is too slow here (frames per second over the last few seconds): drop back to 2D? */
export function tooSlowFor3d(fps: number, p: Prefs): boolean {
  return !p.viewChosen && p.view === "3d" && fps > 0 && fps < 22;
}

class PrefsStore {
  private value: Prefs;
  /** Nothing was saved on this device yet (a first visit). */
  readonly fresh: boolean;
  private listeners: ((p: Prefs) => void)[] = [];

  constructor() {
    let raw: string | null = null;
    try {
      raw = typeof localStorage === "undefined" ? null : localStorage.getItem(KEY);
    } catch {
      /* private mode */
    }
    this.value = parsePrefs(raw, defaultPrefs(deviceHints()));
    this.fresh = raw === null;
  }

  get(): Prefs {
    return this.value;
  }

  set(change: Partial<Prefs>) {
    this.value = { ...this.value, ...change };
    try {
      localStorage.setItem(KEY, JSON.stringify(this.value));
    } catch {
      /* private mode */
    }
    for (const l of this.listeners) l(this.value);
  }

  onChange(fn: (p: Prefs) => void) {
    this.listeners.push(fn);
  }
}

export const prefs = new PrefsStore();
