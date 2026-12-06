/**
 * Survival (GAME_SPEC §7, task 2.8): hunger, thirst and warmth. Being fed helps; going
 * without slows you down but never kills. Cold comes from night, rain and snow; warmth
 * from fires, coats, the inn. Needs pause while you're logged out. The server owns the
 * numbers; these rules are shared so the screen shows the same thing the server decides.
 */
import { z } from "zod";

export interface Needs {
  /** 100 = full, 0 = starving. */
  hunger: number;
  /** 100 = not thirsty, 0 = parched. */
  thirst: number;
  /** 100 = toasty, 0 = freezing. */
  warmth: number;
}

export const FULL_NEEDS: Needs = { hunger: 100, thirst: 100, warmth: 100 };

/** Real minutes for a full belly / full waterskin to run out while active. */
export const HUNGER_EMPTY_MINUTES = 90;
export const THIRST_EMPTY_MINUTES = 60;
/** How fast warmth drifts toward what your surroundings allow (points per second). */
export const WARMTH_DRIFT = 0.5;

/** Where you are and what you wear decide how warm you can get. */
export interface Climate {
  indoors: boolean;
  /** 0 = day, 1 = deepest night. */
  darkness: number;
  season: "Spring" | "Summer" | "Autumn" | "Winter";
  /** Weather "wet"ness 0..1 (rain, storm) and snow. */
  wet: number;
  snow: boolean;
  /** Standing by a fire. */
  nearFire: boolean;
  /** Warmth from clothes (each piece adds a little). */
  clothing: number;
}

const SEASON_BASE = { Spring: 72, Summer: 92, Autumn: 62, Winter: 38 } as const;

/** The warmth your surroundings settle you at (0..100). */
export function warmthTarget(c: Climate): number {
  if (c.indoors || c.nearFire) return 100;
  let t = SEASON_BASE[c.season];
  t -= c.darkness * 22;
  t -= c.wet * 18;
  if (c.snow) t -= 18;
  t += c.clothing;
  return Math.max(0, Math.min(100, t));
}

/** Move needs forward by dt seconds (hunger and thirst fall; warmth drifts to the target). */
export function tickNeeds(n: Needs, c: Climate, dt: number): Needs {
  const target = warmthTarget(c);
  const drift = WARMTH_DRIFT * dt * (target > n.warmth ? 3 : 1); // warming up is quicker than cooling down
  const warmth = target > n.warmth ? Math.min(target, n.warmth + drift) : Math.max(target, n.warmth - drift);
  // Being cold makes you hungrier.
  const coldHunger = n.warmth < 30 ? 1.4 : 1;
  return {
    hunger: Math.max(0, n.hunger - (100 / (HUNGER_EMPTY_MINUTES * 60)) * dt * coldHunger),
    thirst: Math.max(0, n.thirst - (100 / (THIRST_EMPTY_MINUTES * 60)) * dt * (c.season === "Summer" && !c.indoors ? 1.3 : 1)),
    warmth,
  };
}

export type NeedState = "fed" | "hungry" | "starving" | "thirsty" | "parched" | "cold" | "freezing";

/** The feelings that matter right now (shown as little icons, and above your head to others). */
export function needStates(n: Needs): NeedState[] {
  const out: NeedState[] = [];
  if (n.hunger >= 70 && n.thirst >= 70) out.push("fed");
  if (n.hunger <= 0) out.push("starving");
  else if (n.hunger < 25) out.push("hungry");
  if (n.thirst <= 0) out.push("parched");
  else if (n.thirst < 25) out.push("thirsty");
  if (n.warmth < 10) out.push("freezing");
  else if (n.warmth < 30) out.push("cold");
  return out;
}

export const NEED_LABELS: Record<NeedState, { icon: string; text: string; hint: string }> = {
  fed: { icon: "😊", text: "Well fed", hint: "Stamina and health come back faster." },
  hungry: { icon: "🍞", text: "Hungry", hint: "Eat something (🎒). Stamina comes back slower." },
  starving: { icon: "🦴", text: "Starving", hint: "You're weak, slow and losing health. Eat!" },
  thirsty: { icon: "💧", text: "Thirsty", hint: "Drink at a well or a pond." },
  parched: { icon: "🏜️", text: "Parched", hint: "You're weak, slow and losing health. Find water!" },
  cold: { icon: "🥶", text: "Cold", hint: "Find a fire, go indoors, or wear something warm." },
  freezing: { icon: "❄️", text: "Freezing", hint: "You're slow, tire quickly and the cold hurts. Get warm!" },
};

/** Health lost each second while starving / parched / freezing. 100 HP lasts about 4 / 3 / 5 minutes. */
export const STARVING_DRAIN = 0.4;
export const PARCHED_DRAIN = 0.55;
export const FREEZING_DRAIN = 0.3;
/** On safe ground (towns) hunger and thirst wear you down to this but never knock you out. */
export const SAFE_NEED_FLOOR = 10;

export interface NeedEffects {
  /** Stamina and health regeneration multipliers. */
  stamina: number;
  health: number;
  /** Walking speed multiplier. */
  speed: number;
  /** Damage you deal (1 = normal): an empty belly makes weak blows. */
  power: number;
  /** Health lost per second. */
  drain: number;
}

/**
 * What needs do to you. Hungry or thirsty: tired and a little weaker. Starving, parched or
 * freezing: slow, weak, no natural healing and health slowly drains away — in the wilds it can
 * knock you out; in town it wears you down but never past SAFE_NEED_FLOOR.
 */
export function needEffects(n: Needs): NeedEffects {
  const s = needStates(n);
  let stamina = 1;
  let health = 1;
  let speed = 1;
  let power = 1;
  let drain = 0;
  if (s.includes("fed")) {
    stamina *= 1.25;
    health *= 1.5;
  }
  if (s.includes("hungry") || s.includes("thirsty")) {
    stamina *= 0.75;
    power *= 0.9;
  }
  if (s.includes("cold")) stamina *= 0.75;
  if (s.includes("starving")) {
    speed *= 0.8;
    stamina *= 0.6;
    health = 0;
    power *= 0.75;
    drain += STARVING_DRAIN;
  }
  if (s.includes("parched")) {
    speed *= 0.85;
    stamina *= 0.6;
    health = 0;
    power *= 0.8;
    drain += PARCHED_DRAIN;
  }
  if (s.includes("freezing")) {
    speed *= 0.85;
    stamina *= 0.5;
    drain += FREEZING_DRAIN;
  }
  return { stamina, health, speed: Math.max(0.6, speed), power: Math.max(0.5, power), drain };
}

/** What eating or drinking something gives (food items in shared/src/items.ts point here). */
export interface Nourishment {
  hunger?: number;
  thirst?: number;
  warmth?: number;
  /** Potions (task 3.2): health and stamina back at once. */
  heal?: number;
  stamina?: number;
}

/** Cooking: raw thing → cooked thing (at a campfire). */
export const RECIPES_COOK: Record<string, string> = {
  raw_meat: "cooked_meat",
  raw_fish: "cooked_fish",
};

/** How long a camp lasts (real ms) and how close its fire warms you (px). */
export const CAMP_MS = 30 * 60 * 1000;
export const FIRE_WARM_RANGE = 48;
/** Cooking one thing takes this long (you stand still). */
export const COOK_MS = 2000;

/** "useItem": eat, drink or use something from your bags (e.g. pitch a camp). */
export const UseItemMessage = z.object({ id: z.string().uuid() }).strict();
/** "drink": drink from the water you're standing at (a well, a pond). */
export const DrinkMessage = z.object({}).strict();
/** "cook": cook one of a raw item at the fire you're standing at. */
export const CookMessage = z.object({ id: z.string().uuid() }).strict();
