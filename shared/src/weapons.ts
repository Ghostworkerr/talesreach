/**
 * Weapons (task 2.4): each weapon has its own combo and three special moves that unlock
 * as its skill rises with use (GAME_SPEC §4 and §6). The server reads these numbers to
 * decide every hit; the client reads them to draw the moves and show the buttons.
 */
import { z } from "zod";
import type { DamageType, StatusName } from "./combat.js";
import type { SkillId } from "./skills.js";

export const WEAPON_IDS = ["unarmed", "sword", "bow", "staff"] as const;
export type WeaponId = (typeof WEAPON_IDS)[number];

export interface ProjectileSpec {
  /** Look on screen. */
  look: "arrow" | "firebolt" | "fireball" | "spear" | "wisp" | "dagger";
  speed: number;
  range: number;
  /** How close (px) it must pass to hit. */
  radius: number;
  /** Goes through targets instead of stopping at the first. */
  pierce?: boolean;
  /** Several at once in a fan (degrees between the outer ones). */
  count?: number;
  spread?: number;
  /** Bursts where it lands, hurting everything this close. */
  explode?: number;
}

export interface Move {
  id: string;
  name: string;
  /** melee: a swing in front; nova: all around you; projectile: something that flies. */
  kind: "melee" | "nova" | "projectile";
  windupMs: number;
  recoverMs: number;
  stamina: number;
  damage: number;
  type: DamageType;
  /** Melee/nova reach in px, and the arc in degrees (melee). */
  reach: number;
  arc: number;
  status?: StatusName;
  /** Chance the status lands (1 = always). */
  statusChance?: number;
  projectile?: ProjectileSpec;
  /** Special moves only: time before it can be used again, and the skill level that unlocks it. */
  cooldownMs?: number;
  unlockLevel?: number;
  /** Trains a different skill than the weapon's own (e.g. the staff's frost spell). */
  skill?: SkillId;
  icon: string;
}

export interface WeaponDef {
  id: WeaponId;
  name: string;
  icon: string;
  skill: SkillId;
  combo: Move[];
  /** Unlock at skill 5, 15 and 40 (the third is the one everyone chases). */
  specials: [Move, Move, Move];
  /** How well you block with it (a shield blocks best). */
  guard: { damageTaken: number; staminaPerDamage: number; arc: number };
  /** Short text for the weapon rack. */
  blurb: string;
}

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  unarmed: {
    id: "unarmed",
    name: "Fists",
    icon: "✊",
    skill: "unarmed",
    blurb: "Jab, cross, haymaker. The haymaker stuns.",
    combo: [
      { id: "jab", name: "Jab", kind: "melee", windupMs: 110, recoverMs: 240, stamina: 9, damage: 6, type: "blunt", reach: 22, arc: 100, icon: "✊" },
      { id: "cross", name: "Cross", kind: "melee", windupMs: 110, recoverMs: 260, stamina: 11, damage: 8, type: "blunt", reach: 22, arc: 100, icon: "✊" },
      { id: "haymaker", name: "Haymaker", kind: "melee", windupMs: 200, recoverMs: 420, stamina: 18, damage: 14, type: "blunt", reach: 26, arc: 150, status: "stun", icon: "✊" },
    ],
    specials: [
      { id: "sweep", name: "Leg Sweep", kind: "nova", windupMs: 220, recoverMs: 380, stamina: 20, damage: 7, type: "blunt", reach: 26, arc: 360, status: "stun", cooldownMs: 8000, unlockLevel: 5, icon: "🦵" },
      { id: "ironfist", name: "Iron Fist", kind: "melee", windupMs: 420, recoverMs: 420, stamina: 24, damage: 24, type: "blunt", reach: 24, arc: 90, status: "weakened", cooldownMs: 10_000, unlockLevel: 15, icon: "👊" },
      { id: "thunderpalm", name: "Thunder Palm", kind: "melee", windupMs: 480, recoverMs: 460, stamina: 30, damage: 38, type: "lightning", reach: 28, arc: 120, status: "stun", cooldownMs: 16_000, unlockLevel: 40, icon: "⚡" },
    ],
    guard: { damageTaken: 0.2, staminaPerDamage: 1.2, arc: 140 },
  },
  sword: {
    id: "sword",
    name: "Sword & shield",
    icon: "🗡️",
    skill: "swords",
    blurb: "Quick slashes that make foes bleed; the shield blocks best of all.",
    combo: [
      { id: "slash1", name: "Slash", kind: "melee", windupMs: 140, recoverMs: 260, stamina: 10, damage: 9, type: "slash", reach: 26, arc: 110, icon: "🗡️" },
      { id: "slash2", name: "Backslash", kind: "melee", windupMs: 140, recoverMs: 280, stamina: 12, damage: 11, type: "slash", reach: 26, arc: 110, icon: "🗡️" },
      { id: "thrust", name: "Thrust", kind: "melee", windupMs: 220, recoverMs: 440, stamina: 18, damage: 16, type: "pierce", reach: 32, arc: 50, status: "bleed", icon: "🗡️" },
    ],
    specials: [
      { id: "bash", name: "Shield Bash", kind: "melee", windupMs: 160, recoverMs: 360, stamina: 18, damage: 8, type: "blunt", reach: 20, arc: 100, status: "stun", cooldownMs: 6000, unlockLevel: 5, icon: "🛡️" },
      { id: "whirlwind", name: "Whirlwind", kind: "nova", windupMs: 300, recoverMs: 500, stamina: 30, damage: 14, type: "slash", reach: 32, arc: 360, status: "bleed", cooldownMs: 10_000, unlockLevel: 15, icon: "🌀" },
      { id: "cleave", name: "Executioner's Cleave", kind: "melee", windupMs: 520, recoverMs: 480, stamina: 32, damage: 42, type: "slash", reach: 34, arc: 150, status: "bleed", cooldownMs: 15_000, unlockLevel: 40, icon: "🪓" },
    ],
    guard: { damageTaken: 0.1, staminaPerDamage: 0.8, arc: 160 },
  },
  bow: {
    id: "bow",
    name: "Hunting bow",
    icon: "🏹",
    skill: "bows",
    blurb: "Shoot from afar. Keep your distance — it blocks poorly.",
    combo: [
      { id: "shot", name: "Shot", kind: "projectile", windupMs: 280, recoverMs: 260, stamina: 8, damage: 9, type: "pierce", reach: 0, arc: 0, projectile: { look: "arrow", speed: 320, range: 170, radius: 8 }, icon: "🏹" },
    ],
    specials: [
      { id: "powershot", name: "Power Shot", kind: "projectile", windupMs: 700, recoverMs: 360, stamina: 22, damage: 24, type: "pierce", reach: 0, arc: 0, status: "bleed", projectile: { look: "arrow", speed: 460, range: 220, radius: 8, pierce: true }, cooldownMs: 7000, unlockLevel: 5, icon: "🎯" },
      { id: "volley", name: "Volley", kind: "projectile", windupMs: 420, recoverMs: 420, stamina: 26, damage: 7, type: "pierce", reach: 0, arc: 0, projectile: { look: "arrow", speed: 300, range: 150, radius: 8, count: 5, spread: 44 }, cooldownMs: 12_000, unlockLevel: 15, icon: "🎆" },
      { id: "thunderarrow", name: "Thunder Arrow", kind: "projectile", windupMs: 640, recoverMs: 400, stamina: 30, damage: 28, type: "lightning", reach: 0, arc: 0, status: "stun", statusChance: 0.5, projectile: { look: "arrow", speed: 420, range: 220, radius: 9, pierce: true, explode: 26 }, cooldownMs: 14_000, unlockLevel: 40, icon: "🌩️" },
    ],
    guard: { damageTaken: 0.45, staminaPerDamage: 1.6, arc: 110 },
  },
  staff: {
    id: "staff",
    name: "Fire staff",
    icon: "🔥",
    skill: "fire",
    blurb: "Firebolts that set foes burning. Weaker in the rain.",
    combo: [
      { id: "firebolt", name: "Firebolt", kind: "projectile", windupMs: 300, recoverMs: 300, stamina: 12, damage: 8, type: "fire", reach: 0, arc: 0, status: "burn", statusChance: 0.35, projectile: { look: "firebolt", speed: 220, range: 140, radius: 9 }, icon: "🔥" },
    ],
    specials: [
      { id: "frostnova", name: "Frost Nova", kind: "nova", windupMs: 260, recoverMs: 420, stamina: 24, damage: 6, type: "frost", reach: 38, arc: 360, status: "chill", cooldownMs: 8000, unlockLevel: 5, skill: "frost", icon: "❄️" },
      { id: "fireball", name: "Fireball", kind: "projectile", windupMs: 520, recoverMs: 420, stamina: 30, damage: 16, type: "fire", reach: 0, arc: 0, status: "burn", projectile: { look: "fireball", speed: 170, range: 150, radius: 10, explode: 34 }, cooldownMs: 10_000, unlockLevel: 15, icon: "☄️" },
      { id: "meteor", name: "Meteor", kind: "projectile", windupMs: 820, recoverMs: 480, stamina: 36, damage: 34, type: "fire", reach: 0, arc: 0, status: "burn", projectile: { look: "fireball", speed: 150, range: 160, radius: 12, explode: 52 }, cooldownMs: 18_000, unlockLevel: 40, icon: "🌋" },
    ],
    guard: { damageTaken: 0.4, staminaPerDamage: 1.5, arc: 110 },
  },
};

/** "equip": take a weapon from a weapon rack you are standing at (the server checks you are). */
export const EquipMessage = z.object({ weapon: z.enum(WEAPON_IDS) }).strict();
/** "special": use special move 1, 2 or 3 of your weapon toward `aim` (a direction). */
export const SpecialMessage = z
  .object({ slot: z.union([z.literal(1), z.literal(2), z.literal(3)]), aim: z.object({ x: z.number().min(-1).max(1), y: z.number().min(-1).max(1) }).strict() })
  .strict();
