/**
 * Skills (GAME_SPEC §6): no classes. Every skill goes 1–100 and rises by using it;
 * each level needs a little more practice than the last, and a total cap forces
 * you to specialise. Shared so the client can show the same numbers the server uses.
 */
import { z } from "zod";
import { reputationTitleText } from "./reputation.js";

export const SKILL_GROUPS = {
  Combat: ["swords", "axes", "spears", "daggers", "bows", "shields", "unarmed", "heavyArmour", "lightArmour"],
  Magic: ["fire", "frost", "storm", "restoration", "warding"],
  Survival: ["foraging", "hunting", "fishing", "cooking", "camping", "riding"],
  Craft: ["smithing", "tailoring", "carpentry", "alchemy", "brewing"],
  Land: ["farming", "husbandry"],
  Social: ["trading", "persuasion", "stealth", "leadership"],
} as const;
export type SkillId = (typeof SKILL_GROUPS)[keyof typeof SKILL_GROUPS][number];
export const SKILLS = Object.values(SKILL_GROUPS).flat() as SkillId[];

export const SKILL_NAMES: Record<SkillId, string> = {
  swords: "Swords", axes: "Axes & Maces", spears: "Spears", daggers: "Daggers", bows: "Bows", shields: "Shields",
  unarmed: "Unarmed", heavyArmour: "Heavy Armour", lightArmour: "Light Armour",
  fire: "Fire Magic", frost: "Frost Magic", storm: "Storm Magic", restoration: "Restoration", warding: "Warding",
  foraging: "Foraging", hunting: "Hunting", fishing: "Fishing", cooking: "Cooking", camping: "Camping", riding: "Riding",
  smithing: "Smithing", tailoring: "Tailoring", carpentry: "Carpentry", alchemy: "Alchemy", brewing: "Brewing",
  farming: "Farming", husbandry: "Animal Husbandry",
  trading: "Trading", persuasion: "Persuasion", stealth: "Stealth & Lockpicking", leadership: "Leadership",
};

export const SKILL_MAX = 100;
/** The sum of all your skill levels can't pass this (a level-100 master of 12 things, or a jack of all trades). */
export const SKILL_TOTAL_CAP = 1200;
/** Practising on straw dummies and scarecrows only teaches you the basics. */
export const TRAINING_CAP = 10;

/** Practice needed to go from `level` to `level + 1`. */
export function xpToNext(level: number): number {
  return Math.round(10 * Math.pow(1.06, level - 1));
}

/** Total practice to reach `level` from level 1. */
export function xpForLevel(level: number): number {
  let total = 0;
  for (let l = 1; l < Math.min(level, SKILL_MAX); l++) total += xpToNext(l);
  return total;
}

/** The level reached with this much practice (1–100). */
export function levelFromXp(xp: number): number {
  let level = 1;
  let need = xpToNext(1);
  let left = Math.max(0, xp);
  while (level < SKILL_MAX && left >= need) {
    left -= need;
    level += 1;
    need = xpToNext(level);
  }
  return level;
}

/** Progress inside the current level, 0..1 (for bars). */
export function levelProgress(xp: number): number {
  const level = levelFromXp(xp);
  if (level >= SKILL_MAX) return 1;
  return (xp - xpForLevel(level)) / xpToNext(level);
}

/** Total of all levels (each skill counts its level minus the free first level). */
export function skillTotal(xp: Partial<Record<SkillId, number>>): number {
  let sum = 0;
  for (const v of Object.values(xp)) sum += levelFromXp(v ?? 0) - 1;
  return sum;
}

/** Titles for skill milestones (25 / 50 / 75 / 100). */
export const MILESTONES = [25, 50, 75, 100] as const;
export const RANKS = ["Apprentice", "Journeyman", "Expert", "Master"] as const;

/** What a master of each skill is called (titles read "Journeyman Archer", "Master Smith"). */
export const SKILL_NOUNS: Record<SkillId, string> = {
  swords: "Swordfighter", axes: "Axe-wielder", spears: "Spearfighter", daggers: "Knife-fighter", bows: "Archer",
  shields: "Shieldbearer", unarmed: "Brawler", heavyArmour: "Ironclad", lightArmour: "Skirmisher",
  fire: "Pyromancer", frost: "Frostcaller", storm: "Stormcaller", restoration: "Healer", warding: "Warden",
  foraging: "Forager", hunting: "Hunter", fishing: "Angler", cooking: "Cook", camping: "Wayfarer", riding: "Rider",
  smithing: "Smith", tailoring: "Tailor", carpentry: "Carpenter", alchemy: "Alchemist", brewing: "Brewer",
  farming: "Farmer", husbandry: "Herder", trading: "Trader", persuasion: "Diplomat", stealth: "Shadow", leadership: "Captain",
};

/**
 * A title id is "<skill>:<rank 0-3>"; its text is e.g. "Journeyman Archer". Reputation titles
 * ("rep:crossroads", "fame:1", task 3.3) read e.g. "Pride of the Crossroads", "the Renowned".
 */
export function titleText(id: string): string {
  const rep = reputationTitleText(id);
  if (rep) return rep;
  const [skill, rank] = id.split(":");
  const noun = SKILL_NOUNS[skill as SkillId];
  const r = RANKS[Number(rank)];
  return noun && r ? `${r} ${noun}` : "";
}

/** Every title earned with this much practice (one per milestone reached in each skill). */
export function earnedTitles(xp: Partial<Record<SkillId, number>>): string[] {
  const out: string[] = [];
  for (const skill of SKILLS) {
    const level = levelFromXp(xp[skill] ?? 0);
    MILESTONES.forEach((m, i) => {
      if (level >= m) out.push(`${skill}:${i}`);
    });
  }
  return out;
}

/** The milestone (index into MILESTONES) just crossed going from `before` to `after`, if any. */
export function milestoneCrossed(before: number, after: number): number {
  for (let i = MILESTONES.length - 1; i >= 0; i--) if (before < MILESTONES[i]! && after >= MILESTONES[i]!) return i;
  return -1;
}

/** Skill beats gear: each level of the weapon's skill adds 1% damage (level 100 hits about twice as hard as level 1). */
export function skillDamageBonus(level: number): number {
  return 1 + (Math.max(1, Math.min(SKILL_MAX, level)) - 1) * 0.01;
}

/**
 * How a skill looks in a fight (owner request: levels you can see). 0 below 25, then
 * Apprentice 1, Journeyman 2, Expert 3, Master 4: bigger flashes, sparks and finishers.
 */
export function skillTier(level: number): 0 | 1 | 2 | 3 | 4 {
  return level >= 100 ? 4 : level >= 75 ? 3 : level >= 50 ? 2 : level >= 25 ? 1 : 0;
}

/**
 * Your character level, shown by your name: every skill level you've earned past the first
 * (a new character is Lv 1).
 */
export function characterLevel(xp: Partial<Record<SkillId, number>>): number {
  let lv = 1;
  for (const id of SKILLS) lv += levelFromXp(xp[id] ?? 0) - 1;
  return lv;
}

/** Name colours by character level: the higher you climb, the brighter your name. */
export const LEVEL_BANDS = [
  { from: 1000, colour: "#ff9d4d", glow: "#ffd34d", name: "Legend" },
  { from: 600, colour: "#ffd34d", glow: "#ffae00", name: "Hero" },
  { from: 300, colour: "#d59bff", glow: "#9a4dff", name: "Veteran" },
  { from: 150, colour: "#8fd0ff", glow: "#2f8fff", name: "Seasoned" },
  { from: 50, colour: "#a6f08a", glow: "", name: "Adventurer" },
  { from: 1, colour: "#ffffff", glow: "", name: "" },
] as const;
export function levelBand(level: number) {
  return LEVEL_BANDS.find((b) => level >= b.from) ?? LEVEL_BANDS[LEVEL_BANDS.length - 1]!;
}

const SkillIdSchema = z.enum(SKILLS as [SkillId, ...SkillId[]]);
/** "skills": ask for your skill sheet (the server answers with a "skills" message). */
export const SkillsRequestMessage = z.object({}).strict();
/** "setTitle": wear a title you have earned ("" for none). */
export const SetTitleMessage = z.object({ title: z.union([z.literal(""), z.string().regex(/^(?:[a-zA-Z]{2,16}:[0-3]|rep:[a-z]{2,16})$/)]) }).strict();
/** "lowerSkill": let a skill drop one level, to make room under the total cap. */
export const LowerSkillMessage = z.object({ skill: SkillIdSchema }).strict();
