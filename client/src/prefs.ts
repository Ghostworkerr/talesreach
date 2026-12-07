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
}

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
  return { quality: weak ? "low" : mid ? "medium" : "high", lowData: hints.saveData === true, lang: "auto", region: "auto", view: "2d" };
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

class PrefsStore {
  private value: Prefs;
  private listeners: ((p: Prefs) => void)[] = [];

  constructor() {
    let raw: string | null = null;
    try {
      raw = typeof localStorage === "undefined" ? null : localStorage.getItem(KEY);
    } catch {
      /* private mode */
    }
    this.value = parsePrefs(raw, defaultPrefs(deviceHints()));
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
