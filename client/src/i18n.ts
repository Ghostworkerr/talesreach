import { LANGS, fillIn, isLang, pickLang, type Lang } from "@talesreach/shared";
import { EN, type LangFile, type LangKey } from "./lang/en";
import { prefs } from "./prefs";

/**
 * Task 5.3: the game's words in the player's language. English is built in; other languages are
 * small files fetched only when chosen, so they cost nothing for anyone else.
 */
const LOADERS: Record<Exclude<Lang, "en">, () => Promise<LangFile>> = {
  es: () => import("./lang/es").then((m) => m.ES),
  fr: () => import("./lang/fr").then((m) => m.FR),
  pt: () => import("./lang/pt").then((m) => m.PT),
  de: () => import("./lang/de").then((m) => m.DE),
};

let dict: LangFile = EN;
let current: Lang = "en";

/** The language to use: the player's choice, else the browser's. */
export function wantedLang(): Lang {
  const chosen = prefs.get().lang;
  if (isLang(chosen)) return chosen;
  return pickLang(typeof navigator === "undefined" ? [] : navigator.languages ?? [navigator.language]);
}

/** Load the language before the first screen is drawn. Never fails: English is the fallback. */
export async function initLang(): Promise<void> {
  const want = wantedLang();
  if (want !== "en") {
    try {
      dict = await LOADERS[want]();
      current = want;
    } catch {
      dict = EN;
    }
  }
  if (typeof document !== "undefined") document.documentElement.lang = current;
}

export function lang(): Lang {
  return current;
}

/** A sentence in the player's language, with {slots} filled in. */
export function t(key: LangKey, vars?: Record<string, string | number>): string {
  return fillIn(dict[key] || EN[key], vars);
}

export { LANGS };
