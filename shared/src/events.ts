import { z } from "zod";
import { SEASON_MS, WORLD_EPOCH_MS, type Season } from "./clock.js";
import type { SkillId } from "./skills.js";

/**
 * Task 5.2: the calendar — seasonal festivals and rare world events (GAME_SPEC §12).
 *
 * - **Festivals**: each season (one real week) has its festival on its fourth real day, for 24
 *   real hours: the Planting Fair (spring), the Summer Tournament, the Harvest Festival (autumn)
 *   and the Winter Feast. Each gives bonuses everyone shares and a gift each character may collect
 *   once at any quest board.
 * - **Rare events**: every few hours the server may roll one: a rat plague, comet day, or a
 *   dragon sighting (Ashmaw wakes early). Nobody knows in advance; everyone online hears it.
 * Everything is decided on the server; the client only shows the calendar.
 */

export const REAL_DAY_MS = 24 * 3_600_000;
/** Festivals start this long after the season begins, and last FESTIVAL_MS. */
export const FESTIVAL_OFFSET_MS = 3 * REAL_DAY_MS;
export const FESTIVAL_MS = REAL_DAY_MS;

export type FestivalId = "planting_fair" | "summer_tournament" | "harvest_festival" | "winter_feast";
export interface Festival {
  id: FestivalId;
  season: Season;
  name: string;
  icon: string;
  blurb: string;
  /** Practice multiplier per skill while it runs. */
  xp: Partial<Record<SkillId, number>>;
  /** Crops grow faster. */
  growth: number;
  /** Shops pay more for these kinds of thing (food). */
  sellFood: number;
  gift: { def: string; qty: number }[];
}

const COMBAT: SkillId[] = ["swords", "axes", "spears", "daggers", "bows", "shields", "unarmed", "heavyArmour", "lightArmour", "fire", "frost", "storm"];
const each = (skills: SkillId[], m: number) => Object.fromEntries(skills.map((s) => [s, m])) as Partial<Record<SkillId, number>>;

export const FESTIVALS: Record<FestivalId, Festival> = {
  planting_fair: {
    id: "planting_fair", season: "Spring", name: "The Planting Fair", icon: "🌷",
    blurb: "Ribbons on every fence and seed-swaps on the square. Crops grow half again as fast; farming and foraging come easier.",
    xp: { farming: 1.5, foraging: 1.25, husbandry: 1.25 }, growth: 1.5, sellFood: 1,
    gift: [{ def: "carrot_seeds", qty: 6 }, { def: "flax_seeds", qty: 4 }, { def: "apple", qty: 2 }],
  },
  summer_tournament: {
    id: "summer_tournament", season: "Summer", name: "The Summer Tournament", icon: "🏆",
    blurb: "Pennants fly and heralds cry the lists. Every fighting skill and spell is practised half again as fast.",
    xp: each(COMBAT, 1.5), growth: 1, sellFood: 1,
    gift: [{ def: "healing_draught", qty: 2 }, { def: "stamina_tonic", qty: 1 }],
  },
  harvest_festival: {
    id: "harvest_festival", season: "Autumn", name: "The Harvest Festival", icon: "🌾",
    blurb: "Lanterns and corn dollies everywhere. The shops pay a quarter more for food; cooking and farming come easier.",
    xp: { cooking: 1.5, farming: 1.25, brewing: 1.25 }, growth: 1, sellFood: 1.25,
    gift: [{ def: "bread", qty: 2 }, { def: "apple", qty: 3 }, { def: "ale", qty: 1 }],
  },
  winter_feast: {
    id: "winter_feast", season: "Winter", name: "The Winter Feast", icon: "🎄",
    blurb: "Candles in every window and long tables at the inns. Cooking, brewing and the crafts come easier through the cold.",
    xp: { cooking: 1.5, brewing: 1.5, tailoring: 1.25, carpentry: 1.25, smithing: 1.25 }, growth: 1, sellFood: 1,
    gift: [{ def: "mushroom_stew", qty: 2 }, { def: "ale", qty: 2 }, { def: "candle_stand", qty: 1 }],
  },
};
const BY_SEASON: FestivalId[] = ["planting_fair", "summer_tournament", "harvest_festival", "winter_feast"];

/** One festival on the calendar: which, and when (epoch ms). */
export interface FestivalDate {
  id: FestivalId;
  startsAt: number;
  endsAt: number;
}

/** The festival of the n-th season since the world began. */
function festivalOfSeason(n: number): FestivalDate {
  const startsAt = WORLD_EPOCH_MS + n * SEASON_MS + FESTIVAL_OFFSET_MS;
  return { id: BY_SEASON[((n % 4) + 4) % 4]!, startsAt, endsAt: startsAt + FESTIVAL_MS };
}

/** The festival running now, or null. */
export function festivalAt(now: number): FestivalDate | null {
  const f = festivalOfSeason(Math.floor((now - WORLD_EPOCH_MS) / SEASON_MS));
  return now >= f.startsAt && now < f.endsAt ? f : null;
}

/** The next `count` festivals that haven't ended yet (the current one first, if any). */
export function upcomingFestivals(now: number, count = 4): FestivalDate[] {
  const out: FestivalDate[] = [];
  for (let n = Math.floor((now - WORLD_EPOCH_MS) / SEASON_MS); out.length < count; n++) {
    const f = festivalOfSeason(n);
    if (f.endsAt > now) out.push(f);
  }
  return out;
}

export type RareEventId = "rat_plague" | "comet_day" | "dragon_sighting";
export interface RareEvent {
  id: RareEventId;
  name: string;
  icon: string;
  blurb: string;
  ms: number;
  /** How likely it is to be the one rolled. */
  weight: number;
  /** Practice multiplier for every skill while it lasts. */
  xpAll: number;
}
export const RARE_EVENTS: Record<RareEventId, RareEvent> = {
  rat_plague: {
    id: "rat_plague", name: "The Rat Plague", icon: "🐀", ms: 3 * 3_600_000, weight: 4, xpAll: 1,
    blurb: "Rats pour out of the barns and fields of the Crossroads and Millbrook, day and night. Every rat counts on the board!",
  },
  comet_day: {
    id: "comet_day", name: "Comet Day", icon: "☄️", ms: 4 * 3_600_000, weight: 3, xpAll: 1.5,
    blurb: "A comet blazes across the sky. Folk say it brings luck: every skill is practised half again as fast.",
  },
  dragon_sighting: {
    id: "dragon_sighting", name: "Dragon Sighting", icon: "🐉", ms: 2 * 3_600_000, weight: 1, xpAll: 1,
    blurb: "Shepherds saw wings over Greyspire. Ashmaw is awake early — the Ashen Ruins call for heroes.",
  },
};
export const RARE_EVENT_IDS = Object.keys(RARE_EVENTS) as RareEventId[];
/** How often the server considers starting a rare event, and how likely one starts. */
export const RARE_ROLL_MS = 6 * 3_600_000;
export const RARE_CHANCE = 0.3;

/** Pick a rare event from a roll in 0..1 (by weight). */
export function pickRareEvent(roll: number): RareEventId {
  const total = RARE_EVENT_IDS.reduce((n, id) => n + RARE_EVENTS[id].weight, 0);
  let at = Math.max(0, Math.min(0.999999, roll)) * total;
  for (const id of RARE_EVENT_IDS) {
    at -= RARE_EVENTS[id].weight;
    if (at < 0) return id;
  }
  return "rat_plague";
}

/** What the 📅 calendar shows. */
export interface CalendarView {
  festival: (FestivalDate & { name: string; icon: string; blurb: string; gift: { def: string; qty: number }[]; giftTaken: boolean }) | null;
  upcoming: (FestivalDate & { name: string; icon: string })[];
  rare: { id: RareEventId; name: string; icon: string; blurb: string; endsAt: number } | null;
}

export const CalendarMessage = z.object({}).strict();
/** Collect this festival's gift (at a quest board). */
export const FestivalGiftMessage = z.object({}).strict();
