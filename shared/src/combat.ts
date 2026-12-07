/**
 * Combat rules (task 2.3), shared by server and client. The server decides every hit,
 * every point of damage and every status; the client only shows them (and predicts
 * nothing but its own animations).
 */
import { z } from "zod";
import type { GameMap } from "./map.js";

// ---------- health and stamina ----------
export const MAX_HP = 100;
export const MAX_STAMINA = 100;
/** Stamina comes back this fast (per second) once you stop spending it for a moment. */
export const STAMINA_REGEN = 24;
export const STAMINA_REGEN_DELAY_MS = 700;
/** Health slowly comes back out of combat. */
export const HP_REGEN = 1.5;
export const OUT_OF_COMBAT_MS = 6000;

// ---------- attacks ----------
export interface AttackStep {
  /** Wind-up before the hit lands (ms), and recovery after it. */
  windupMs: number;
  recoverMs: number;
  stamina: number;
  damage: number;
  /** How far the swing reaches (px from your feet) and how wide it is (degrees). */
  reach: number;
  arc: number;
}

/** Unarmed for now (weapons with their own movesets arrive in task 2.4): jab, cross, haymaker. */
export const UNARMED_COMBO: AttackStep[] = [
  { windupMs: 110, recoverMs: 240, stamina: 9, damage: 6, reach: 22, arc: 100 },
  { windupMs: 110, recoverMs: 260, stamina: 11, damage: 8, reach: 22, arc: 100 },
  { windupMs: 200, recoverMs: 420, stamina: 18, damage: 14, reach: 26, arc: 150 },
];
/** Press attack again within this long after a swing ends to continue the combo. */
export const COMBO_WINDOW_MS = 600;
/** The combo's third hit (the finisher) stuns for STATUS_DEFS.stun.durationMs. */

// ---------- dodge / guard ----------
export const DODGE = { stamina: 22, durationMs: 320, distance: 44, invulnerableMs: 260, cooldownMs: 450 } as const;
/**
 * A jump: just for fun and for show (everyone nearby sees it). It doesn't dodge attacks, cross
 * walls or cost stamina; you keep walking while in the air. A short cooldown stops spamming.
 */
export const JUMP = { durationMs: 520, cooldownMs: 280, height: 10 } as const;
/** Guarding: frontal hits are softened; guarding just before a hit lands is a parry. */
export const GUARD = { arc: 140, damageTaken: 0.2, staminaPerDamage: 1.2, parryWindowMs: 220, parryStunMs: 1200, playerStaggerMs: 500 } as const;

// ---------- downed / revive / death ----------
export const DOWNED_MS = 30_000;
export const REVIVE_RANGE = 28;
export const REVIVE_MS = 3000;
/** Health after being revived by a friend, or after waking at your bed. */
export const REVIVED_HP = 30;
export const WAKE_HP = 50;

// ---------- damage types and status effects ----------
export const DAMAGE_TYPES = ["slash", "pierce", "blunt", "fire", "frost", "lightning", "holy", "poison"] as const;
export type DamageType = (typeof DAMAGE_TYPES)[number];

export const STATUSES = ["bleed", "burn", "chill", "stun", "poison", "weakened"] as const;
export type StatusName = (typeof STATUSES)[number];

export interface StatusDef {
  durationMs: number;
  /** Damage per second per stack (damage over time), if any. */
  dps?: number;
  dotType?: DamageType;
  maxStacks: number;
}

/** Short effects with capped stacks (GAME_SPEC §4). */
export const STATUS_DEFS: Record<StatusName, StatusDef> = {
  bleed: { durationMs: 4000, dps: 2, dotType: "slash", maxStacks: 3 },
  burn: { durationMs: 3000, dps: 3, dotType: "fire", maxStacks: 3 },
  chill: { durationMs: 3000, maxStacks: 1 }, // attacks wind up 40% slower
  stun: { durationMs: 1000, maxStacks: 1 }, // can't act
  poison: { durationMs: 6000, dps: 1.5, dotType: "poison", maxStacks: 3 },
  weakened: { durationMs: 5000, maxStacks: 1 }, // deal 25% less damage
};
export const CHILL_WINDUP = 1.4;
export const WEAKENED_DAMAGE = 0.75;

/** Resistances: damage multipliers per type (1 = normal, <1 resists, >1 weak). */
export type Resistances = Partial<Record<DamageType, number>>;

export interface DamageContext {
  type: DamageType;
  resist?: Resistances;
  /** Attacker is weakened. */
  weakened?: boolean;
  /** Weather multiplier for fire (rain and storms weaken fire outdoors). */
  weatherFire?: number;
  /** Target guarded the hit from the front. */
  guarded?: boolean;
  /** Share of damage that gets through the guard (a shield lets less through). */
  guardFactor?: number;
}

/** How much damage a hit does after resistances, weakness, weather and guarding (whole points, at least 1 unless parried). */
export function computeDamage(base: number, ctx: DamageContext): number {
  let d = base * (ctx.resist?.[ctx.type] ?? 1);
  if (ctx.weakened) d *= WEAKENED_DAMAGE;
  if (ctx.type === "fire") d *= ctx.weatherFire ?? 1;
  if (ctx.guarded) d *= ctx.guardFactor ?? GUARD.damageTaken;
  return Math.max(1, Math.round(d));
}

/** Add a status: refresh its timer and add a stack, up to the cap. */
export function addStatus(list: { name: StatusName; until: number; stacks: number }[], name: StatusName, now: number) {
  const def = STATUS_DEFS[name];
  const have = list.find((s) => s.name === name);
  if (have) {
    have.stacks = Math.min(def.maxStacks, have.stacks + 1);
    have.until = now + def.durationMs;
  } else list.push({ name, until: now + def.durationMs, stacks: 1 });
}

// ---------- geometry ----------
export interface Vec {
  x: number;
  y: number;
}

/** Normalise an aim direction; (0,0) or garbage gives `fallback`. */
export function aimDirection(aim: Vec, fallback: Vec = { x: 0, y: 1 }): Vec {
  const len = Math.hypot(aim.x, aim.y);
  if (!Number.isFinite(len) || len < 0.01) return fallback;
  return { x: aim.x / len, y: aim.y / len };
}

/** Is `target` within `reach` px of `from`, inside an arc of `arcDeg` degrees around `facing`? */
export function inArc(from: Vec, facing: Vec, target: Vec, reach: number, arcDeg: number): boolean {
  const dx = target.x - from.x;
  const dy = target.y - from.y;
  const d = Math.hypot(dx, dy);
  if (d > reach) return false;
  if (d < 4) return true; // standing on top of each other
  const f = aimDirection(facing);
  const cos = (dx * f.x + dy * f.y) / d;
  return cos >= Math.cos(((arcDeg / 2) * Math.PI) / 180);
}

// ---------- zones: safe, dangerous, lawless ----------
export const DANGER_LEVELS = ["safe", "dangerous", "lawless"] as const;
export type DangerLevel = (typeof DANGER_LEVELS)[number];

/** How dangerous a place is (zone property `danger`; places without one are dangerous). */
export function dangerAt(map: GameMap, x: number, y: number): DangerLevel {
  for (const z of map.zones) {
    if (z.type === "door" || typeof z.props.danger !== "string") continue;
    if (x >= z.x && x < z.x + z.width && y >= z.y && y < z.y + z.height) {
      return (DANGER_LEVELS as readonly string[]).includes(z.props.danger) ? (z.props.danger as DangerLevel) : "dangerous";
    }
  }
  return "dangerous";
}

/**
 * Player versus player (task 3.4): anywhere both stand in lawless land; and a Wanted criminal
 * may be attacked by anyone anywhere outside safe ground. Never when either player is still
 * under the new-player shield.
 */
export function canHurtPlayer(
  attackerZone: DangerLevel,
  targetZone: DangerLevel,
  opts: { targetWanted?: boolean; shielded?: boolean; duel?: boolean } = {},
): boolean {
  // A trial of arms (task 4.2): both agreed to fight each other, wherever they stand.
  if (opts.duel) return true;
  if (opts.shielded) return false;
  if (attackerZone === "lawless" && targetZone === "lawless") return true;
  return !!opts.targetWanted && attackerZone !== "safe" && targetZone !== "safe";
}

/**
 * What you lose when you fall (GAME_SPEC §4): in safe places only durability (task 2.7);
 * elsewhere a share of the coins you carry (never equipped gear, never your chest).
 * In lawless land a player who downed you takes that share; otherwise it is lost.
 */
export const DEATH_COIN_SHARE: Record<DangerLevel, number> = { safe: 0, dangerous: 0.1, lawless: 0.15 };
export function deathCoinLoss(danger: DangerLevel, carried: number): number {
  return Math.floor(Math.max(0, carried) * DEATH_COIN_SHARE[danger]);
}

// ---------- client → server messages ----------
const Dir = z.number().min(-1).max(1);

/** "attack": swing toward `aim` (a direction, never a target position or damage). The server picks the combo step. */
export const AttackMessage = z.object({ aim: z.object({ x: Dir, y: Dir }).strict() }).strict();
/** "dodge": roll toward `dir`. */
export const DodgeMessage = z.object({ dir: z.object({ x: Dir, y: Dir }).strict() }).strict();
/** "jump": hop on the spot (no payload: the server decides if you can). */
export const JumpMessage = z.object({}).strict();
/** "guard": start (true) or stop (false) guarding. */
export const GuardMessage = z.object({ on: z.boolean() }).strict();
/** "revive": help a downed player up (you must stay close for a few seconds). */
export const ReviveMessage = z.object({ pid: z.string().regex(/^[a-f0-9]{12}$/) }).strict();
