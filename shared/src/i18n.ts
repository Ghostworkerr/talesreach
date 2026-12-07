/**
 * Task 5.3: languages. The game's words live in language files (client/src/lang/*.ts), one per
 * language, all with the same keys as English. Missing words fall back to English. Text written
 * by players (names, chat, signs) is never translated.
 */
export const LANGS = ["en", "es", "fr", "pt", "de"] as const;
export type Lang = (typeof LANGS)[number];
/** Each language's own name for itself (shown in the picker). */
export const LANG_NAMES: Record<Lang, string> = { en: "English", es: "Español", fr: "Français", pt: "Português", de: "Deutsch" };

export function isLang(v: unknown): v is Lang {
  return typeof v === "string" && (LANGS as readonly string[]).includes(v);
}

/** The best language for this browser ("pt-BR" → pt), English if none fit. */
export function pickLang(preferred: readonly string[]): Lang {
  for (const p of preferred) {
    const base = p.toLowerCase().split(/[-_]/)[0];
    if (isLang(base)) return base;
  }
  return "en";
}

/** Fill {name} slots in a sentence. Unknown slots are left as they are. */
export function fillIn(template: string, vars: Record<string, string | number> = {}): string {
  return template.replace(/\{(\w+)\}/g, (all, k: string) => (k in vars ? String(vars[k]) : all));
}

/** The {slots} a sentence uses, sorted (so translations can be checked against English). */
export function slotsOf(template: string): string[] {
  return [...template.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();
}

/**
 * Task 5.3: more server regions. A build can list several world servers ("eu=wss://…,us=wss://…").
 * Each region is its own world with its own characters; the game picks the fastest one unless the
 * player chooses.
 */
export interface ServerRegion {
  id: string;
  url: string;
}
export const REGION_NAMES: Record<string, string> = { eu: "Europe", us: "Americas", af: "Africa", as: "Asia", oc: "Oceania", main: "Main" };

export function parseRegions(raw: string | undefined | null): ServerRegion[] {
  if (!raw) return [];
  const out: ServerRegion[] = [];
  for (const part of raw.split(",")) {
    const m = /^\s*([a-z]{2,8})\s*=\s*(wss?:\/\/[^\s,]+)\s*$/.exec(part);
    if (m && !out.some((r) => r.id === m[1])) out.push({ id: m[1]!, url: m[2]! });
  }
  return out;
}

/** The region with the lowest ping; unreachable ones (Infinity / NaN) only if nothing answered. */
export function fastestRegion(pings: Record<string, number>, regions: ServerRegion[]): string | null {
  let best: string | null = null;
  let bestMs = Infinity;
  for (const r of regions) {
    const ms = pings[r.id];
    if (ms !== undefined && Number.isFinite(ms) && ms < bestMs) {
      best = r.id;
      bestMs = ms;
    }
  }
  return best ?? regions[0]?.id ?? null;
}
