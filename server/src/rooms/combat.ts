import type { Client } from "@colyseus/core";
import {
  COMBO_WINDOW_MS,
  isPose,
  CHILL_WINDUP,
  DEATH_COIN_SHARE,
  DODGE,
  JUMP,
  DOWNED_MS,
  GUARD,
  HP_REGEN,
  MAX_HP,
  MAX_STAMINA,
  OUT_OF_COMBAT_MS,
  REVIVE_MS,
  REVIVE_RANGE,
  REVIVED_HP,
  STAMINA_REGEN,
  STAMINA_REGEN_DELAY_MS,
  STATUS_DEFS,
  WAKE_HP,
  WEAPONS,
  SKILL_NAMES,
  SKILL_TOTAL_CAP,
  TRAINING_CAP,
  INTERACT_RANGE,
  isBlockedTile,
  levelFromXp,
  skillTotal,
  skillDamageBonus,
  skillTier,
  characterLevel,
  earnedTitles,
  milestoneCrossed,
  titleText,
  xpForLevel,
  SKILLS,
  RANKS,
  addStatus,
  aimDirection,
  canHurtPlayer,
  computeDamage,
  dangerAt,
  SAFE_NEED_FLOOR,
  feetBlocked,
  findPath,
  inArc,
  isNight,
  worldTime,
  zoneAt,
  ITEMS,
  armourFactor,
  maxDurability,
  qualityOf,
  QUALITY_MULT,
  type ClientMessage,
  type EquipSlot,
  type ItemView,
  type Move,
  type SkillId,
  type WeaponId,
  WEAPON_IDS,
  type DamageType,
  type DangerLevel,
  type GameMap,
  type Resistances,
  type StatusName,
  type Vec, ATTACK_MOVE_FACTOR } from "@talesreach/shared";
import { getAccountStore, news } from "../services.js";
import type { Account } from "../db/store.js";
import { MobState, type PlayerState, type WorldState } from "./WorldState.js";
import { MONSTERS, SPAWNS, isFullMoon, spawnRate, type MonsterAttack, type MonsterDef, type MonsterKind, type SpawnArea } from "../world/monsters.js";

interface Status {
  name: StatusName;
  until: number;
  stacks: number;
}

/** Server-only combat data shared by players and mobs. */
interface Fighter {
  id: string;
  mob: boolean;
  hp: number;
  maxHp: number;
  statuses: Status[];
  resist: Resistances;
  lastHitAt: number;
}

interface PlayerFighter extends Fighter {
  mob: false;
  stamina: number;
  lastSpend: number;
  combo: number;
  comboUntil: number;
  busyUntil: number;
  /** Mid-swing until (walking is allowed then, but slower). */
  attackUntil?: number;
  pending: { at: number; move: Move; index: number; aim: Vec; special: boolean } | null;
  weapon: WeaponId;
  /** Practice per skill (task 2.5 saves these; levels come from levelFromXp). */
  skills: Partial<Record<SkillId, number>>;
  /** When each special move can be used again. */
  cooldowns: Record<string, number>;
  /** The title worn ("<skill>:<rank>") or "". */
  titleId: string;
  /** Equipped items (task 2.7) with their durability as it wears in a fight (saved now and then). */
  gear: Partial<Record<EquipSlot, { id: string; def: string; dur: number; quality: number }>>;
  /** Item ids whose durability changed since the last save. */
  worn: Set<string>;
  dodge: { until: number; invulnerableUntil: number; dir: Vec } | null;
  dodgeReadyAt: number;
  /** In the air until (0 = on the ground), and when the next jump is allowed. */
  jumpUntil: number;
  jumpReadyAt: number;
  guardOn: boolean;
  guardSince: number;
  downedUntil: number;
  downedAt: number;
  downedDanger: DangerLevel;
  /** The player who last hurt you in lawless land (they take the share if you fall). */
  lastAttacker: { sid: string; accountId: string; at: number } | null;
  revive: { target: string; start: number; from: Vec } | null;
  /** Hunger, thirst and cold (task 2.8): how fast stamina and health come back. */
  needs: { stamina: number; health: number; power: number; drain: number };
}

type MobKind = "dummy" | "scarecrow" | MonsterKind;
interface MobFighter extends Fighter {
  mob: true;
  kind: MobKind;
  state: MobState;
  home: Vec;
  nextAttackAt: number;
  windup: { shape: string; reach: number; arc: number; at: number; aim: Vec } | null;
  alternate: number;
  knockedUntil: number;
  /** Real monsters (task 2.6): what they are and what they're thinking. */
  def?: MonsterDef;
  brain?: Brain;
}

type Mode = "idle" | "hidden" | "chase" | "windup" | "recover" | "flee" | "return" | "dead";
interface Brain {
  area: AreaState;
  mode: Mode;
  target: string | null;
  /** Damage taken from each player (session id) and their account, for the loot. */
  threat: Map<string, number>;
  accounts: Map<string, string>;
  wanderTo: Vec | null;
  wanderAt: number;
  attack: MonsterAttack | null;
  cooldowns: Record<string, number>;
  until: number;
  dash: { dir: Vec; left: number; speed: number; hit: Set<string>; attack: MonsterAttack } | null;
  stuck: number;
  /** A route around trees and walls (when the straight way is blocked). */
  path: Vec[] | null;
  pathGoal: Vec | null;
  pathAt: number;
  side: Vec | null;
  sideUntil: number;
  /** Fire stops regeneration until then. */
  noRegenUntil: number;
  phase2: boolean;
  /** Stronger (full-moon stag). */
  mult: number;
  diedAt: number;
}

interface AreaState {
  def: SpawnArea;
  alive: Set<string>;
  /** When each fallen monster's replacement comes. */
  waits: number[];
}

/** A fallen monster lies there this long before it fades away. */
const CORPSE_MS = 1600;
/** Monsters can't follow you into town. */
const MONSTER_FREE_ZONES = new Set(["town"]);
/** Fire (and burning) stops a troll healing for this long. */
const FIRE_STOPS_REGEN_MS = 6000;
/** Task 5.1: a world boss rewards everyone who dealt at least this share of its health. */
export const WORLD_BOSS_SHARE = 0.02;
/** Everyday actions (and equipping) that end by themselves when their time is up. */
const CHORES = new Set([
  "equip", "eating", "drinking", "cooking", "camping", "gathering", "chopping", "mining", "fishing", "smithing", "planting", "watering", "harvesting",
  "carpentry", "tailoring", "alchemy", "brewing", "pickpocket", "rocks", "praying", "waystone", "mounting", "sparring", "arresting",
]);

/** The sparring scarecrow's swings: telegraphed (wind-up + red ground marker), dodge or parry them. */
const SCARECROW = {
  hp: 120,
  notice: 52,
  damage: 12,
  cone: { reach: 40, arc: 80, windupMs: 850, status: "weakened" as StatusName },
  circle: { reach: 30, arc: 360, windupMs: 1000, status: "chill" as StatusName },
  restMs: [1500, 2400] as const,
};
const DUMMY_HP = 200;
const MOB_KNOCKED_MS = 2500;
/** A reviver who moves more than this cancels the revive. */
const REVIVE_STAY = 8;
/** Practice for each hit that lands (more for special moves). */
const XP_PER_HIT = 2;
const XP_PER_SPECIAL = 4;
/** Straw targets: practice on them only teaches the basics (TRAINING_CAP). */
const TRAINING_KINDS = new Set<MobKind>(["dummy", "scarecrow"]);
/** Which skill each move trains (its weapon's skill unless the move says otherwise). */
const MOVE_SKILL = new Map<string, SkillId>(
  Object.values(WEAPONS).flatMap((w) => [...w.combo, ...w.specials].map((m) => [m.id, m.skill ?? w.skill] as [string, SkillId])),
);
/** Weapon racks lend weapons to anyone standing this close. */
export const RACK_RANGE = INTERACT_RANGE;

interface Projectile {
  id: number;
  owner: string;
  map: string;
  x: number;
  y: number;
  dir: Vec;
  left: number;
  move: Move;
  special: boolean;
  /** Targets already hit (piercing shots hit each one once). */
  hit: Set<string>;
  /** Thrown or cast by a monster (hits players only). */
  fromMob?: MobFighter;
}

export interface CombatHooks {
  /** A hit landed on a training dummy or scarecrow (the main story's lessons count it). */
  trainingHit?(sessionId: string): void;
  /** Practice multiplier (task 3.6c: Rested after sleeping at home). */
  practiceBonus?(sessionId: string): number;
  state: WorldState;
  maps: Record<string, GameMap>;
  account(sessionId: string): Account | undefined;
  client(sessionId: string): Client | undefined;
  reject(client: Client, reason: string): void;
  /** Fire damage multiplier from the weather where (map, x, y) is. */
  weatherFire(map: string): number;
  /** Send an event to every client on that map within view of (x, y). */
  notifyNear(map: string, x: number, y: number, type: string, msg: unknown): void;
  /** Move a fallen player to their bed or the inn. */
  wake(sessionId: string): Promise<void>;
  /** Tell a client its coins changed. */
  sendWallet(client: Client): Promise<unknown>;
  /** A player's skills changed (the room saves them soon). */
  skillsChanged?(sessionId: string): void;
  /** A player chose a title (the room saves it). */
  titleChanged?(sessionId: string, title: string): void;
  /** Titles earned some other way (reputation, task 3.3). */
  extraTitles?(sessionId: string): string[];
  /** Still in the beginner's lessons: monsters leave them alone unless they strike first (play-test). */
  learning?(sessionId: string): boolean;
  /** Is this player Wanted (anyone may attack them outside safe ground), or shielded as new? (task 3.4) */
  wanted?(sessionId: string): number;
  shielded?(sessionId: string): boolean;
  /** Are these two fighting a trial of arms for the crown (task 4.2)? */
  duelling?(a: string, b: string): boolean;
  /** Someone fell (called as they wake): the law settles bounties, jail and infamy. */
  downedBy?(sessionId: string, killer: string | null, danger: DangerLevel): Promise<void> | void;
  /** Is it night (night-only monsters)? Defaults to the world clock. */
  isNight?(now: number): boolean;
  /** A player's gear wore down (the room saves it soon). */
  gearChanged?(sessionId: string): void;
  /** Items a monster dropped for this player (inventory, task 2.7). */
  onLoot?(sessionId: string, accountId: string, items: string[]): void;
  /** A monster fell; everyone who hurt it gets credit (quests, task 2.10). */
  onKill?(kind: MonsterKind, sessionIds: string[]): void;
  /** Is the Vale at war (Thornmarch raiders come)? And a raider was downed by these players (task 4.3). */
  atWar?(): boolean;
  /** Task 5.2: is this rare world event running (the rat plague brings its own spawns)? */
  eventActive?(id: string): boolean;
  /** Task 5.2: festival and event practice bonus for a skill. */
  eventXp?(skill: SkillId): number;
  onWarKill?(sessionIds: string[]): void;
  /** Task 5.1: a world boss woke (`heroes` empty) or fell (session ids of the players who brought it down). */
  onWorldBoss?(event: "awake" | "slain", name: string, map: string, heroes: string[]): void;
  /** Turn wandering monsters off (some tests). */
  noMonsters?: boolean;
  /** Play-test: the "special move" lesson lets a beginner try their weapon's first special. */
  lessonSpecial?(sessionId: string): boolean;
  /** Wildkin companions (docs/MOUNTS_AND_KIN.md): a guardian blocks this hit; a healer adds regen. */
  companionBlock?(sessionId: string, now: number): boolean;
  regenBonus?(sessionId: string): number;
}

const toHundredths = (v: number) => Math.max(-100, Math.min(100, Math.round(v * 100)));

/**
 * Combat (task 2.3): attacks with combos, dodge rolls with invulnerability, guard and parry,
 * telegraphed enemy attacks, damage types, status effects, downed/revive, and what you lose
 * when you fall in each kind of place. Clients only send intentions (attack toward a direction,
 * dodge, guard on/off, revive someone, give up); everything else is decided here.
 */
export class Combat {
  private readonly players = new Map<string, PlayerFighter>();
  private readonly mobs = new Map<string, MobFighter>();
  private readonly projectiles = new Map<number, Projectile>();
  private nextProjectile = 1;
  private readonly random: () => number;
  /** Monster spawn areas (server-only tables) and hidden ambushers. */
  private readonly areas: AreaState[] = [];
  private readonly hiddenMobs = new WeakSet<MobState>();
  private nextSpawnCheck = 0;
  private nextMonsterId = 1;

  constructor(
    private readonly room: CombatHooks,
    random: () => number = Math.random,
  ) {
    this.random = random;
    for (const [mapName, map] of Object.entries(room.maps)) {
      for (const p of map.points) {
        const kind: MobKind | null = p.type === "dummy" ? "dummy" : p.type === "sparring" ? "scarecrow" : null;
        if (kind) this.addMob(p.name, kind, mapName, p);
      }
    }
    if (!room.noMonsters) for (const a of SPAWNS) if (room.maps[a.map]) this.areas.push({ def: a, alive: new Set(), waits: [] });
  }

  private addMob(id: string, kind: MobKind, map: string, at: Vec) {
    const s = new MobState();
    const maxHp = kind === "dummy" ? DUMMY_HP : SCARECROW.hp;
    Object.assign(s, { kind, name: kind === "dummy" ? "Training dummy" : "Sparring scarecrow", map, x: at.x, y: at.y, hp: maxHp, maxHp });
    this.room.state.mobs.set(id, s);
    this.mobs.set(id, {
      id, mob: true, kind, state: s, home: { x: at.x, y: at.y }, hp: maxHp, maxHp, statuses: [], lastHitAt: 0,
      // Straw doesn't mind punches much but burns well (fire comes with weapons and magic).
      resist: { blunt: 0.9, fire: 1.5, pierce: 0.8 },
      nextAttackAt: 0, windup: null, alternate: 0, knockedUntil: 0,
    });
  }

  // ---------- players joining and leaving ----------
  addPlayer(sessionId: string, p: PlayerState) {
    this.players.set(sessionId, {
      id: sessionId, mob: false, hp: MAX_HP, maxHp: MAX_HP, statuses: [], resist: {}, lastHitAt: 0,
      stamina: MAX_STAMINA, lastSpend: 0, combo: 0, comboUntil: 0, busyUntil: 0, pending: null,
      dodge: null, dodgeReadyAt: 0, jumpUntil: 0, jumpReadyAt: 0, guardOn: false, guardSince: 0, downedUntil: 0, downedAt: 0, downedDanger: "safe",
      lastAttacker: null, revive: null, weapon: "unarmed", skills: {}, cooldowns: {}, titleId: "", gear: {}, worn: new Set(),
      needs: { stamina: 1, health: 1, power: 1, drain: 0 },
    });
    p.weapon = "unarmed";
    Object.assign(p, { hp: MAX_HP, maxHp: MAX_HP, stamina: MAX_STAMINA, action: "", statuses: "", downedUntil: 0 });
  }

  removePlayer(sessionId: string) {
    this.players.delete(sessionId);
    for (const f of this.players.values()) if (f.revive?.target === sessionId) f.revive = null;
  }

  /** Walking is not possible while downed, stunned, rolling or swinging. */
  canMove(sessionId: string, now = Date.now()): boolean {
    const f = this.players.get(sessionId);
    if (!f) return true;
    // Owner request: you can walk while swinging (slower, see moveFactor); chores still root you.
    const attacking = this.attacking(f, now);
    return !(f.downedUntil > 0 || this.has(f, "stun", now) || f.dodge || f.revive || (now < f.busyUntil && !attacking));
  }

  private attacking(f: PlayerFighter, now: number): boolean {
    return !!f.pending || now < (f.attackUntil ?? 0);
  }

  /** Walking speed share right now: slower mid-swing. */
  moveFactor(sessionId: string, now = Date.now()): number {
    const f = this.players.get(sessionId);
    return f && this.attacking(f, now) ? ATTACK_MOVE_FACTOR : 1;
  }

  /** Went through a door: anything half-done is dropped. */
  onTravel(sessionId: string) {
    const f = this.players.get(sessionId);
    if (!f) return;
    f.pending = null;
    f.dodge = null;
    f.revive = null;
    f.guardOn = false;
  }

  /** Hunger, thirst and cold slow (or, well fed, speed up) stamina and health coming back. */
  setNeedEffects(sessionId: string, e: { stamina: number; health: number; power?: number; drain?: number }) {
    const f = this.players.get(sessionId);
    if (f) f.needs = { stamina: e.stamina, health: e.health, power: e.power ?? 1, drain: e.drain ?? 0 };
  }

  /**
   * Start an everyday action (eating, drinking, cooking, pitching camp): you stand still for
   * `ms` and everyone sees the animation. Refused (false) while downed, stunned or busy.
   */
  perform(sessionId: string, action: string, ms: number, now = Date.now()): boolean {
    const f = this.players.get(sessionId);
    const p = this.player(sessionId);
    if (!f || !p || f.downedUntil > 0 || this.has(f, "stun", now) || f.dodge || f.pending || f.revive || now < f.busyUntil) return false;
    f.guardOn = false;
    f.busyUntil = now + ms;
    this.act(p, action);
    return true;
  }

  /** Stand up from a chair, bed or fireside (only if still sitting or lying). */
  clearPose(sessionId: string) {
    const p = this.player(sessionId);
    if (p && isPose(p.action)) this.act(p, "");
  }

  /** Everyday skills (cooking, camping) get practice from the survival code. */
  practiseSkill(sessionId: string, skill: SkillId, amount: number) {
    const f = this.players.get(sessionId);
    if (f) this.practise(sessionId, f, skill, amount, false);
  }

  skillLevel(sessionId: string, skill: SkillId): number {
    const f = this.players.get(sessionId);
    return f ? this.level(f, skill) : 1;
  }

  /** How warm a player's clothes keep them (unbroken pieces only). */
  clothingWarmth(sessionId: string): number {
    const f = this.players.get(sessionId);
    if (!f) return 0;
    let w = 0;
    for (const g of Object.values(f.gear)) if (g && g.dur > 0) w += ITEMS[g.def]?.warmth ?? 0;
    return w;
  }

  /** When this player was last hurt (a hit spoils cooking). */
  /** How full each monster area is right now (the quest board posts hunts where they're thriving). */
  areaStatus(): { id: string; kind: MonsterKind; alive: number; count: number; when: string }[] {
    return this.areas.map((a) => ({ id: a.def.id, kind: a.def.kind, alive: a.alive.size, count: a.def.count, when: a.def.when }));
  }

  lastHitAt(sessionId: string): number {
    return this.players.get(sessionId)?.lastHitAt ?? 0;
  }

  /** Is this player still doing that everyday action? */
  isBusyWith(sessionId: string, action: string, now = Date.now()): boolean {
    const f = this.players.get(sessionId);
    const p = this.player(sessionId);
    return !!f && !!p && p.action === action && now < f.busyUntil;
  }

  /**
   * A Wildkin companion nips at the nearest monster that's fighting its owner (docs/MOUNTS_AND_KIN.md).
   * Credited to the owner like their own hit. Returns the monster's id, or null if nothing was near.
   */
  companionStrike(sessionId: string, damage: number, now = Date.now()): string | null {
    const f = this.players.get(sessionId);
    const p = this.player(sessionId);
    if (!f || !p || f.downedUntil > 0) return null;
    let best: MobFighter | null = null;
    let bestD = 90;
    for (const m of this.mobs.values()) {
      if (!m.brain || m.state.map !== p.map || m.hp <= 0 || m.brain.mode === "dead" || m.brain.mode === "hidden") continue;
      if (m.brain.target !== sessionId && !m.brain.threat.has(sessionId)) continue;
      const d = Math.hypot(m.state.x - p.x, m.state.y - p.y);
      if (d < bestD) {
        bestD = d;
        best = m;
      }
    }
    if (!best) return null;
    this.hurtMonster(best, damage, "pierce", f, now, null, sessionId);
    return best.id;
  }

  /** Hit (or hitting) recently: no waystone travel mid-fight. */
  inFight(sessionId: string, now = Date.now()): boolean {
    const f = this.players.get(sessionId);
    return !!f && now - f.lastHitAt < OUT_OF_COMBAT_MS;
  }

  isDowned(sessionId: string): boolean {
    return (this.players.get(sessionId)?.downedUntil ?? 0) > 0;
  }

  // ---------- messages ----------
  attack(client: Client, msg: ClientMessage<"attack">, now = Date.now()) {
    const f = this.players.get(client.sessionId);
    const p = this.player(client.sessionId);
    if (!f || !p) return;
    if (f.downedUntil > 0) return this.room.reject(client, "downed");
    if (this.has(f, "stun", now)) return this.room.reject(client, "stunned");
    if (f.dodge || f.pending || f.revive || now < f.busyUntil) return this.room.reject(client, "busy");
    const combo = WEAPONS[f.weapon].combo;
    const index = now <= f.comboUntil ? (f.combo + 1) % combo.length : 0;
    const move = combo[index]!;
    if (f.stamina < move.stamina) return this.room.reject(client, "tired");
    f.combo = index;
    this.startMove(f, p, move, index, msg.aim, false, now);
    f.comboUntil = f.busyUntil + COMBO_WINDOW_MS;
    this.act(p, `attack${index + 1}`);
  }

  /** A weapon's special move (unlocked by skill level, with a cooldown). */
  special(client: Client, msg: ClientMessage<"special">, now = Date.now()) {
    const f = this.players.get(client.sessionId);
    const p = this.player(client.sessionId);
    if (!f || !p) return;
    if (f.downedUntil > 0) return this.room.reject(client, "downed");
    if (this.has(f, "stun", now)) return this.room.reject(client, "stunned");
    if (f.dodge || f.pending || f.revive || now < f.busyUntil) return this.room.reject(client, "busy");
    const weapon = WEAPONS[f.weapon];
    const move = weapon.specials[msg.slot - 1]!;
    const lesson = move === weapon.specials[0] && !!this.room.lessonSpecial?.(client.sessionId);
    if (!lesson && this.level(f, weapon.skill) < (move.unlockLevel ?? 1)) return this.room.reject(client, "locked");
    if (now < (f.cooldowns[move.id] ?? 0)) return this.room.reject(client, "cooldown");
    if (f.stamina < move.stamina) return this.room.reject(client, "tired");
    f.cooldowns[move.id] = now + (move.cooldownMs ?? 0);
    f.comboUntil = 0;
    this.startMove(f, p, move, msg.slot - 1, msg.aim, true, now);
    this.act(p, `special${msg.slot}`);
    this.sendWeapon(client.sessionId);
  }

  private startMove(f: PlayerFighter, p: PlayerState, move: Move, index: number, rawAim: Vec, special: boolean, now: number) {
    f.guardOn = false;
    this.spend(f, move.stamina, now);
    const aim = aimDirection(rawAim, this.facing(p));
    const windup = move.windupMs * (this.has(f, "chill", now) ? CHILL_WINDUP : 1);
    f.pending = { at: now + windup, move, index, aim, special };
    f.busyUntil = now + windup + move.recoverMs;
    f.attackUntil = f.busyUntil;
    this.face(p, aim);
  }

  /** Take a weapon from a weapon rack (you must be standing at one). */
  equip(client: Client, msg: ClientMessage<"equip">, now = Date.now()) {
    const f = this.players.get(client.sessionId);
    const p = this.player(client.sessionId);
    if (!f || !p) return;
    if (f.downedUntil > 0) return this.room.reject(client, "downed");
    if (f.pending || f.dodge || now < f.busyUntil) return this.room.reject(client, "busy");
    // Your own weapon is in your hands: put it in your bag first.
    if (f.gear.weapon) return this.room.reject(client, "hands full");
    if (!this.nearRack(p)) return this.room.reject(client, "too far");
    if (f.weapon === msg.weapon) return;
    f.weapon = msg.weapon;
    f.combo = 0;
    f.comboUntil = 0;
    p.weapon = msg.weapon;
    this.act(p, "equip");
    this.sendWeapon(client.sessionId);
  }

  /** How skilled this move looks (0–4: Apprentice at 25 … Master at 100), so everyone sees the difference. */
  private tierFor(f: PlayerFighter, move?: Move): number {
    const skill = move ? (move.skill ?? MOVE_SKILL.get(move.id) ?? WEAPONS[f.weapon].skill) : WEAPONS[f.weapon].skill;
    return skillTier(this.level(f, skill));
  }

  private tierOf(sid: string | undefined, move?: Move): number {
    const f = sid ? this.players.get(sid) : undefined;
    return f ? this.tierFor(f, move) : 0;
  }

  /** The practice weapon you hold from a rack (not your own item), to keep it through a logout. */
  borrowedWeapon(sid: string): WeaponId | null {
    const f = this.players.get(sid);
    if (!f || f.gear.weapon || f.weapon === "unarmed") return null;
    return f.weapon;
  }

  /** Back from a logout: still holding the practice weapon you had (your own gear, loaded next, wins). */
  lendWeapon(sid: string, weapon: string) {
    const f = this.players.get(sid);
    const p = this.player(sid);
    if (!f || !p || !(WEAPON_IDS as readonly string[]).includes(weapon)) return;
    f.weapon = weapon as WeaponId;
    p.weapon = f.weapon;
  }

  /** The weapon rack's menu (sent as a dialog with one option per weapon). */
  openRack(client: Client, point: string) {
    const p = this.player(client.sessionId);
    const map = p ? this.room.maps[p.map] : undefined;
    const rack = map?.points.find((pt) => pt.name === point && pt.type === "weapon_rack");
    if (!p || !rack || Math.hypot(rack.x - p.x, rack.y - p.y) > RACK_RANGE) return this.room.reject(client, "too far");
    const f = this.players.get(client.sessionId);
    client.send("dialog", {
      speaker: "Weapon rack",
      point,
      text: "Practice weapons for anyone to borrow. Use one and you'll get better with it — and learn its special moves.",
      options: [
        ...Object.values(WEAPONS).map((w) => ({ id: `equip:${w.id}`, label: `${w.icon} ${w.name}${f?.weapon === w.id ? " (holding)" : ""}` })),
        { id: "bye", label: "Leave" },
      ],
    });
  }

  private nearRack(p: PlayerState): boolean {
    const map = this.room.maps[p.map];
    return !!map?.points.some((pt) => pt.type === "weapon_rack" && Math.hypot(pt.x - p.x, pt.y - p.y) <= RACK_RANGE);
  }

  /** Tell a player about their weapon: skill level, specials (locked or not) and cooldowns. */
  sendWeapon(sid: string) {
    const f = this.players.get(sid);
    const client = this.room.client(sid);
    if (!f || !client) return;
    const w = WEAPONS[f.weapon];
    const level = this.level(f, w.skill);
    client.send("weapon", {
      weapon: w.id,
      skill: w.skill,
      level,
      xp: f.skills[w.skill] ?? 0,
      specials: w.specials.map((m, i) => ({ id: m.id, unlocked: level >= (m.unlockLevel ?? 1) || (i === 0 && !!this.room.lessonSpecial?.(sid)), readyAt: f.cooldowns[m.id] ?? 0 })),
    });
  }

  /** A hit landed: the move's skill gets a little better. */
  private trainOnHit(sid: string, f: PlayerFighter, move: Move, training: boolean) {
    // Real fights wear your weapon down (straw targets don't).
    if (!training) this.wear(sid, f, "weapon");
    const skill = move.skill ?? MOVE_SKILL.get(move.id) ?? WEAPONS[f.weapon].skill;
    this.practise(sid, f, skill, move.cooldownMs ? XP_PER_SPECIAL : XP_PER_HIT, training);
  }

  /** Load a player's saved skills (unknown names and bad numbers are dropped) and their title. */
  loadSkills(sid: string, xp: Record<string, number>, title: string) {
    const f = this.players.get(sid);
    const p = this.player(sid);
    if (!f || !p) return;
    const clean: Partial<Record<SkillId, number>> = {};
    for (const skill of SKILLS) {
      const v = xp[skill];
      if (typeof v === "number" && Number.isFinite(v) && v > 0) clean[skill] = Math.min(v, xpForLevel(100));
    }
    f.skills = clean;
    p.level = characterLevel(clean);
    p.title = this.titlesOf(sid).includes(title) ? titleText(title) : "";
    f.titleId = p.title ? title : "";
  }

  /** What decides whether one player may hurt another (task 3.4). */
  private pvpOpts(attacker: string, target: string): { targetWanted: boolean; shielded: boolean; duel: boolean } {
    return {
      duel: !!this.room.duelling?.(attacker, target),
      targetWanted: (this.room.wanted?.(target) ?? 0) > 0,
      shielded: !!(this.room.shielded?.(attacker) || this.room.shielded?.(target)),
    };
  }

  /** Every title this player has earned: skill milestones plus reputation. */
  titlesOf(sid: string): string[] {
    const f = this.players.get(sid);
    return [...earnedTitles(f?.skills ?? {}), ...(this.room.extraTitles?.(sid) ?? [])];
  }

  /** The skill sheet: every skill's practice, the titles you have earned and the one you wear. */
  sendSkills(sid: string) {
    const f = this.players.get(sid);
    const client = this.room.client(sid);
    if (!f || !client) return;
    client.send("skills", { xp: f.skills, title: f.titleId, titles: this.titlesOf(sid) });
  }

  skillSheet(client: Client) {
    this.sendSkills(client.sessionId);
  }

  /** Wear a title you have earned (or none). */
  setTitle(client: Client, msg: ClientMessage<"setTitle">) {
    const f = this.players.get(client.sessionId);
    const p = this.player(client.sessionId);
    if (!f || !p) return;
    if (msg.title && !this.titlesOf(client.sessionId).includes(msg.title)) return this.room.reject(client, "not earned");
    f.titleId = msg.title;
    p.title = msg.title ? titleText(msg.title) : "";
    this.room.titleChanged?.(client.sessionId, msg.title);
    this.sendSkills(client.sessionId);
  }

  /** Let a skill drop one level (makes room under the total cap). */
  lowerSkill(client: Client, msg: ClientMessage<"lowerSkill">) {
    const f = this.players.get(client.sessionId);
    const p = this.player(client.sessionId);
    if (!f || !p) return;
    const level = this.level(f, msg.skill);
    if (level <= 1) return this.room.reject(client, "already lowest");
    f.skills[msg.skill] = xpForLevel(level - 1);
    const lp = this.player(client.sessionId);
    if (lp) lp.level = characterLevel(f.skills);
    this.room.skillsChanged?.(client.sessionId);
    // A title from a milestone you've dropped below is taken off.
    if (f.titleId && !this.titlesOf(client.sessionId).includes(f.titleId)) {
      f.titleId = "";
      p.title = "";
      this.room.titleChanged?.(client.sessionId, "");
    }
    this.sendSkills(client.sessionId);
    this.sendWeapon(client.sessionId);
  }

  /** For saving: a player's skill practice. */
  skillsOf(sid: string): Partial<Record<SkillId, number>> | undefined {
    return this.players.get(sid)?.skills;
  }

  /** How hard a move hits with your skill behind it (skill beats gear). */
  private power(f: PlayerFighter, move: Move): number {
    const skill = move.skill ?? MOVE_SKILL.get(move.id) ?? WEAPONS[f.weapon].skill;
    // Better-made weapons (task 3.2) hit a little harder.
    const w = f.gear.weapon;
    const made = w && w.dur > 0 && f.weapon !== "unarmed" ? QUALITY_MULT[w.quality]! : 1;
    return move.damage * skillDamageBonus(this.level(f, skill)) * made;
  }

  private level(f: PlayerFighter, skill: SkillId): number {
    return levelFromXp(f.skills[skill] ?? 0);
  }

  /** Practise a skill by using it. Straw targets teach only the basics; the total cap stops all gains. */
  private practise(sid: string, f: PlayerFighter, skill: SkillId, amount: number, training: boolean) {
    const before = this.level(f, skill);
    if (before >= 100 || (training && before >= TRAINING_CAP)) return;
    if (skillTotal(f.skills) >= SKILL_TOTAL_CAP) return;
    f.skills[skill] = (f.skills[skill] ?? 0) + amount * (this.room.practiceBonus?.(sid) ?? 1) * (this.room.eventXp?.(skill) ?? 1);
    this.room.skillsChanged?.(sid);
    const after = this.level(f, skill);
    const p = this.player(sid);
    if (p && after !== before) p.level = characterLevel(f.skills);
    const milestone = milestoneCrossed(before, after);
    if (milestone >= 0 && p) {
      const title = titleText(`${skill}:${milestone}`);
      this.room.client(sid)?.send("notice", { text: `Milestone! ${SKILL_NAMES[skill]} ${after} — you can now call yourself "${title}" (choose it in your skills 📜).` });
      this.room.notifyNear(p.map, p.x, p.y, "milestone", { id: sid, skill, rank: RANKS[milestone], title });
      // The Herald (task 3.8): the first in the realm to reach each rank of each skill.
      const account = this.room.account(sid);
      if (account) void news().first(`skill:${skill}:${milestone}`, [{ name: p.name, dob: account.dob }], (a) => `🏅 First in the realm: ${a} became the first ${title} (${SKILL_NAMES[skill]} ${after}).`);
    }
    if (after > before && p) {
      this.room.notifyNear(p.map, p.x, p.y, "levelUp", { id: sid, skill, name: SKILL_NAMES[skill], level: after });
      const client = this.room.client(sid);
      const w = WEAPONS[f.weapon];
      const unlocked = w.skill === skill ? w.specials.find((m) => m.unlockLevel === after) : undefined;
      if (client && unlocked) client.send("notice", { text: `New move: ${unlocked.name}! (${SKILL_NAMES[skill]} ${after})` });
      if (client && training && after >= TRAINING_CAP) client.send("notice", { text: "You've learned all a straw target can teach. Real foes await in the wilds." });
    }
    this.sendWeapon(sid);
  }

  dodge(client: Client, msg: ClientMessage<"dodge">, now = Date.now()) {
    const f = this.players.get(client.sessionId);
    const p = this.player(client.sessionId);
    if (!f || !p) return;
    if (f.downedUntil > 0) return this.room.reject(client, "downed");
    if (this.has(f, "stun", now)) return this.room.reject(client, "stunned");
    // You can roll out of an attack's recovery, but not in the middle of its wind-up.
    if (f.dodge || f.pending || now < f.dodgeReadyAt) return this.room.reject(client, "busy");
    if (f.stamina < DODGE.stamina) return this.room.reject(client, "tired");
    this.spend(f, DODGE.stamina, now);
    const dir = aimDirection(msg.dir, this.facing(p));
    f.revive = null;
    f.guardOn = false;
    f.busyUntil = 0;
    f.attackUntil = 0;
    f.dodge = { until: now + DODGE.durationMs, invulnerableUntil: now + DODGE.invulnerableMs, dir };
    f.dodgeReadyAt = now + DODGE.durationMs + DODGE.cooldownMs;
    this.face(p, dir);
    this.act(p, "dodge");
  }

  /** A hop, for show: refused when you can't (down, stunned, rolling, mid-swing, seated) or too soon. */
  jump(client: Client, now = Date.now()) {
    const f = this.players.get(client.sessionId);
    const p = this.player(client.sessionId);
    if (!f || !p) return;
    if (f.downedUntil > 0) return this.room.reject(client, "downed");
    if (this.has(f, "stun", now)) return this.room.reject(client, "stunned");
    if (/^(sitting|lying|sittingFire)$/.test(p.action)) return this.room.reject(client, "seated");
    if (f.dodge || f.pending || f.jumpUntil > 0 || now < f.jumpReadyAt) return this.room.reject(client, "busy");
    f.jumpUntil = now + JUMP.durationMs;
    f.jumpReadyAt = now + JUMP.durationMs + JUMP.cooldownMs;
    this.act(p, "jump");
  }

  guard(client: Client, msg: ClientMessage<"guard">, now = Date.now()) {
    const f = this.players.get(client.sessionId);
    const p = this.player(client.sessionId);
    if (!f || !p) return;
    if (!msg.on) {
      if (f.guardOn) {
        f.guardOn = false;
        if (p.action === "guard") this.act(p, "");
      }
      return;
    }
    if (f.downedUntil > 0) return this.room.reject(client, "downed");
    if (this.has(f, "stun", now)) return this.room.reject(client, "stunned");
    if (f.dodge || f.pending || f.revive) return this.room.reject(client, "busy");
    if (f.guardOn) return; // already guarding (a repeat doesn't restart the parry window)
    f.guardOn = true;
    f.guardSince = now;
    this.act(p, "guard");
  }

  revive(client: Client, msg: ClientMessage<"revive">, now = Date.now()) {
    const f = this.players.get(client.sessionId);
    const me = this.player(client.sessionId);
    if (!f || !me) return;
    if (f.downedUntil > 0) return this.room.reject(client, "downed");
    if (f.dodge || f.pending || this.has(f, "stun", now)) return this.room.reject(client, "busy");
    let targetSid: string | null = null;
    this.room.state.players.forEach((p, sid) => {
      if (p.pid === msg.pid) targetSid = sid;
    });
    const target = targetSid ? this.players.get(targetSid) : undefined;
    const tp = targetSid ? this.player(targetSid) : undefined;
    if (!targetSid || !target || !tp || targetSid === client.sessionId) return this.room.reject(client, "no one to revive");
    if (target.downedUntil <= 0) return this.room.reject(client, "not downed");
    if (tp.map !== me.map || Math.hypot(tp.x - me.x, tp.y - me.y) > REVIVE_RANGE) return this.room.reject(client, "too far");
    f.guardOn = false;
    f.revive = { target: targetSid, start: now, from: { x: me.x, y: me.y } };
    this.face(me, { x: tp.x - me.x, y: tp.y - me.y });
    this.act(me, "reviving");
  }

  /** A downed player gives up waiting: wake at your bed or the inn now. */
  async respawn(client: Client) {
    const f = this.players.get(client.sessionId);
    if (!f) return;
    if (f.downedUntil <= 0) return this.room.reject(client, "not downed");
    await this.wake(client.sessionId);
  }

  // ---------- the clock ----------
  update(now = Date.now(), dtSeconds = 0.05) {
    for (const [sid, f] of this.players) this.updatePlayer(sid, f, now, dtSeconds);
    if (now >= this.nextSpawnCheck) {
      this.nextSpawnCheck = now + 1000;
      this.spawner(now);
    }
    for (const m of this.mobs.values()) {
      if (m.brain) this.updateMonster(m, now, dtSeconds);
      else this.updateMob(m, now, dtSeconds);
    }
    if (this.projectiles.size) this.updateProjectiles(now, dtSeconds);
  }

  private updatePlayer(sid: string, f: PlayerFighter, now: number, dt: number) {
    const p = this.player(sid);
    if (!p) return;
    this.expire(f, now);
    this.damageOverTime(f, now, dt, p.map, p);
    if (f.downedUntil > 0) {
      if (now >= f.downedUntil) void this.wake(sid);
      this.sync(p, f, now);
      return;
    }
    if (!f.guardOn && now - f.lastSpend >= STAMINA_REGEN_DELAY_MS) f.stamina = Math.min(MAX_STAMINA, f.stamina + STAMINA_REGEN * f.needs.stamina * dt);
    if (now - f.lastHitAt >= OUT_OF_COMBAT_MS && f.hp < f.maxHp) f.hp = Math.min(f.maxHp, f.hp + (HP_REGEN * f.needs.health + (this.room.regenBonus?.(sid) ?? 0)) * dt);
    // Starving, parched or freezing: health slowly drains (task 3.5 follow-up). Out in the
    // wilds that can knock you out; on safe ground it stops at SAFE_NEED_FLOOR.
    if (f.needs.drain > 0) {
      const map = this.room.maps[p.map];
      const safe = !map || dangerAt(map, p.x, p.y) === "safe";
      const floor = safe ? Math.min(f.hp, SAFE_NEED_FLOOR) : 0;
      f.hp = Math.max(floor, f.hp - f.needs.drain * dt);
      if (f.hp <= 0) {
        this.room.client(sid)?.send("needsDowned", {});
        this.down(sid, f, p, now);
        this.sync(p, f, now);
        return;
      }
    }

    if (f.dodge) {
      const speed = DODGE.distance / (DODGE.durationMs / 1000);
      const grid = this.room.maps[p.map]?.grid;
      const next = slide(p, f.dodge.dir.x * speed * dt, f.dodge.dir.y * speed * dt, grid);
      p.x = next.x;
      p.y = next.y;
      if (now >= f.dodge.until) {
        f.dodge = null;
        if (p.action === "dodge") this.act(p, "");
      }
    }
    if (f.jumpUntil > 0 && now >= f.jumpUntil) {
      f.jumpUntil = 0;
      if (p.action === "jump") this.act(p, "");
    }
    if (f.pending && now >= f.pending.at) {
      const hit = f.pending;
      f.pending = null;
      this.resolveMove(sid, f, p, hit, now);
    }
    if (f.revive) this.updateRevive(sid, f, p, now);
    if ((p.action.startsWith("attack") || p.action.startsWith("special") || CHORES.has(p.action)) && now >= f.busyUntil && !f.pending) this.act(p, f.guardOn ? "guard" : "");
    if (p.action === "stunned" && !this.has(f, "stun", now)) this.act(p, "");
    this.sync(p, f, now);
  }

  private updateRevive(sid: string, f: PlayerFighter, me: PlayerState, now: number) {
    const r = f.revive!;
    const target = this.players.get(r.target);
    const tp = this.player(r.target);
    const moved = Math.hypot(me.x - r.from.x, me.y - r.from.y) > REVIVE_STAY;
    if (!target || !tp || target.downedUntil <= 0 || moved || tp.map !== me.map) {
      f.revive = null;
      if (me.action === "reviving") this.act(me, "");
      return;
    }
    if (now - r.start < REVIVE_MS) return;
    f.revive = null;
    this.act(me, "");
    target.downedUntil = 0;
    target.hp = REVIVED_HP;
    target.lastAttacker = null;
    target.stamina = MAX_STAMINA / 2;
    this.act(tp, "");
    this.room.notifyNear(tp.map, tp.x, tp.y, "revived", { id: r.target, by: sid });
    this.sync(tp, target, now);
  }

  private resolveMove(sid: string, f: PlayerFighter, p: PlayerState, hit: NonNullable<PlayerFighter["pending"]>, now: number) {
    const map = this.room.maps[p.map];
    if (!map) return;
    const move = hit.move;
    if (move.kind === "projectile" && move.projectile) {
      this.launch(sid, p, move, hit.aim, hit.special);
      this.room.notifyNear(p.map, p.x, p.y, "swing", { id: sid, step: hit.index, move: move.id, landed: false, tier: this.tierFor(f, move) });
      return;
    }
    const arc = move.kind === "nova" ? 360 : move.arc;
    let landed = false;
    for (const m of this.mobs.values()) {
      if (m.state.map !== p.map || !this.targetable(m, now)) continue;
      if (!inArc(p, hit.aim, m.state, move.reach + (m.def?.size ?? 6), arc)) continue;
      landed = true;
      this.hurtMob(m, this.power(f, move), move.type, f, now, this.rollStatus(move), sid, move);
    }
    const myZone = dangerAt(map, p.x, p.y);
    for (const [tsid, t] of this.players) {
      if (tsid === sid || t.downedUntil > 0) continue;
      const tp = this.player(tsid);
      if (!tp || tp.map !== p.map || !inArc(p, hit.aim, tp, move.reach, arc)) continue;
      // Player versus player only in lawless land (outside it, swings pass harmlessly).
      if (!canHurtPlayer(myZone, dangerAt(map, tp.x, tp.y), this.pvpOpts(sid, tsid))) continue;
      landed = true;
      this.trainOnHit(sid, f, move, false);
      this.hurtPlayer(tsid, t, tp, this.power(f, move), move.type, { sid, f, p }, now, this.rollStatus(move));
    }
    this.room.notifyNear(p.map, p.x, p.y, "swing", { id: sid, step: hit.index, move: move.id, landed, tier: this.tierFor(f, move) });
  }

  private rollStatus(move: Move): StatusName | null {
    if (!move.status) return null;
    return this.random() < (move.statusChance ?? 1) ? move.status : null;
  }

  /** Arrows and spells fly: the server moves them every tick and decides what they hit. */
  private launch(sid: string, p: PlayerState, move: Move, aim: Vec, special: boolean) {
    const spec = move.projectile!;
    const tier = this.tierOf(sid, move);
    const count = spec.count ?? 1;
    const spread = ((spec.spread ?? 0) * Math.PI) / 180;
    const base = Math.atan2(aim.y, aim.x);
    for (let i = 0; i < count; i++) {
      const a = count === 1 ? base : base - spread / 2 + (spread * i) / (count - 1);
      const dir = { x: Math.cos(a), y: Math.sin(a) };
      const id = this.nextProjectile++;
      // Shots start at chest height in front of you (positions are feet; we keep feet coordinates).
      const pr: Projectile = { id, owner: sid, map: p.map, x: p.x + dir.x * 6, y: p.y + dir.y * 6, dir, left: spec.range, move, special, hit: new Set() };
      this.projectiles.set(id, pr);
      this.room.notifyNear(p.map, p.x, p.y, "shot", { id: pr.id, by: sid, x: pr.x, y: pr.y, dx: dir.x, dy: dir.y, speed: spec.speed, range: spec.range, look: spec.look, tier });
    }
  }

  private updateProjectiles(now: number, dt: number) {
    for (const pr of this.projectiles.values()) {
      const spec = pr.move.projectile!;
      const map = this.room.maps[pr.map];
      // Small steps so fast arrows can't skip over a target.
      let travel = Math.min(pr.left, spec.speed * dt);
      let done = false;
      while (travel > 0 && !done) {
        const step = Math.min(travel, 6);
        travel -= step;
        pr.left -= step;
        pr.x += pr.dir.x * step;
        pr.y += pr.dir.y * step;
        if (!map || isBlockedTile(map.grid, Math.floor(pr.x / map.grid.tile), Math.floor(pr.y / map.grid.tile))) {
          done = true;
          break;
        }
        const target = this.projectileTarget(pr, spec.radius, now);
        if (target) {
          if (spec.explode) {
            done = true;
            break;
          }
          this.projectileHit(pr, target, now);
          if (!spec.pierce) done = true;
        }
      }
      if (pr.left <= 0) done = true;
      if (done) {
        if (spec.explode) this.explode(pr, spec.explode, now);
        this.projectiles.delete(pr.id);
        this.room.notifyNear(pr.map, pr.x, pr.y, "shotEnd", { id: pr.id, x: pr.x, y: pr.y, burst: spec.explode ?? 0 });
      }
    }
  }

  /** The first thing (mob, or player in lawless land) the shot is touching. */
  private projectileTarget(pr: Projectile, radius: number, now: number): { mob?: MobFighter; sid?: string } | null {
    for (const m of this.mobs.values()) {
      if (pr.fromMob) break; // monsters' shots don't hurt monsters
      if (m.state.map !== pr.map || !this.targetable(m, now) || pr.hit.has(m.id)) continue;
      // Aim at the body (a little above the feet).
      if (Math.hypot(m.state.x - pr.x, m.state.y - 6 - pr.y) <= radius + (m.def?.size ?? 4)) return { mob: m };
    }
    if (pr.fromMob) {
      for (const [tsid, t] of this.players) {
        if (t.downedUntil > 0 || pr.hit.has(tsid)) continue;
        const tp = this.player(tsid);
        if (tp && tp.map === pr.map && Math.hypot(tp.x - pr.x, tp.y - 6 - pr.y) <= radius + 3) return { sid: tsid };
      }
      return null;
    }
    const map = this.room.maps[pr.map];
    const owner = this.player(pr.owner);
    if (!map || !owner) return null;
    for (const [tsid, t] of this.players) {
      if (tsid === pr.owner || t.downedUntil > 0 || pr.hit.has(tsid)) continue;
      const tp = this.player(tsid);
      if (!tp || tp.map !== pr.map) continue;
      if (Math.hypot(tp.x - pr.x, tp.y - 6 - pr.y) > radius + 3) continue;
      if (!canHurtPlayer(dangerAt(map, owner.x, owner.y), dangerAt(map, tp.x, tp.y), this.pvpOpts(pr.owner, tsid))) continue;
      return { sid: tsid };
    }
    return null;
  }

  private projectileHit(pr: Projectile, target: { mob?: MobFighter; sid?: string }, now: number) {
    if (pr.fromMob) {
      const t = target.sid ? this.players.get(target.sid) : undefined;
      const tp = target.sid ? this.player(target.sid) : undefined;
      if (!t || !tp || !target.sid) return;
      pr.hit.add(target.sid);
      const from = { x: pr.x - pr.dir.x * 20, y: pr.y - pr.dir.y * 20 };
      this.hurtPlayer(target.sid, t, tp, pr.move.damage * (pr.fromMob.brain?.mult ?? 1), pr.move.type, { mob: pr.fromMob, p: from }, now, this.rollStatus(pr.move));
      return;
    }
    const f = this.players.get(pr.owner);
    if (!f) return;
    const damage = this.power(f, pr.move);
    if (target.mob) {
      pr.hit.add(target.mob.id);
      this.hurtMob(target.mob, damage, pr.move.type, f, now, this.rollStatus(pr.move), pr.owner, pr.move);
    } else if (target.sid) {
      pr.hit.add(target.sid);
      const t = this.players.get(target.sid);
      const tp = this.player(target.sid);
      const op = this.player(pr.owner);
      if (t && tp) this.trainOnHit(pr.owner, f, pr.move, false);
      if (t && tp) this.hurtPlayer(target.sid, t, tp, damage, pr.move.type, { sid: pr.owner, f, p: op ?? { x: pr.x - pr.dir.x * 20, y: pr.y - pr.dir.y * 20 } }, now, this.rollStatus(pr.move));
    }
  }

  private explode(pr: Projectile, radius: number, now: number) {
    for (const m of this.mobs.values()) {
      if (m.state.map !== pr.map || !this.targetable(m, now)) continue;
      if (Math.hypot(m.state.x - pr.x, m.state.y - pr.y) <= radius + (m.def?.size ?? 4)) this.projectileHit(pr, { mob: m }, now);
    }
    const map = this.room.maps[pr.map];
    const owner = this.player(pr.owner);
    if (!map || !owner) return;
    for (const [tsid, t] of this.players) {
      if (tsid === pr.owner || t.downedUntil > 0) continue;
      const tp = this.player(tsid);
      if (!tp || tp.map !== pr.map || Math.hypot(tp.x - pr.x, tp.y - pr.y) > radius) continue;
      if (!canHurtPlayer(dangerAt(map, owner.x, owner.y), dangerAt(map, tp.x, tp.y), this.pvpOpts(pr.owner, tsid))) continue;
      this.projectileHit(pr, { sid: tsid }, now);
    }
  }

  private hurtMob(m: MobFighter, base: number, type: DamageType, by: PlayerFighter, now: number, status: StatusName | null, bySid: string, move?: Move) {
    if (m.brain) return this.hurtMonster(m, base, type, by, now, status, bySid, move);
    if (move) this.trainOnHit(bySid, by, move, TRAINING_KINDS.has(m.kind));
    if (TRAINING_KINDS.has(m.kind)) this.room.trainingHit?.(bySid);
    const amount = computeDamage(base * by.needs.power, { type, resist: m.resist, weakened: this.has(by, "weakened", now), weatherFire: this.room.weatherFire(m.state.map) });
    m.hp = Math.max(0, m.hp - amount);
    m.lastHitAt = now;
    if (status) addStatus(m.statuses, status, now);
    // A stunned scarecrow loses its wind-up.
    if (status === "stun" && m.windup) this.cancelWindup(m);
    this.room.notifyNear(m.state.map, m.state.x, m.state.y, "hit", { id: m.id, mob: true, amount, type, status, by: bySid, tier: this.tierFor(by, move), heavy: !!move?.cooldownMs, kill: m.hp <= 0 });
    if (m.hp <= 0) {
      m.knockedUntil = now + MOB_KNOCKED_MS;
      this.cancelWindup(m);
      this.actMob(m, "down");
    }
    this.syncMob(m, now);
  }

  private hurtPlayer(
    sid: string,
    t: PlayerFighter,
    tp: PlayerState,
    base: number,
    type: DamageType,
    by: { sid?: string; f?: Fighter; p?: { x: number; y: number }; mob?: MobFighter },
    now: number,
    status: StatusName | null,
  ): "dodged" | "parried" | "guarded" | "hit" {
    const from = by.p ?? by.mob?.state ?? tp;
    if (t.dodge && now < t.dodge.invulnerableUntil) {
      this.room.notifyNear(tp.map, tp.x, tp.y, "dodged", { id: sid });
      return "dodged";
    }
    // A guardian companion throws itself in the way now and then (it says so itself).
    if (this.room.companionBlock?.(sid, now)) return "dodged";
    const base0 = WEAPONS[t.weapon].guard;
    // A shield gets better with the Shields skill (up to 40% less damage through, cheaper blocks).
    const shieldSkill = t.weapon === "sword" ? this.level(t, "shields") : 1;
    const guard = { ...base0, damageTaken: base0.damageTaken * (1 - (shieldSkill - 1) * 0.004), staminaPerDamage: base0.staminaPerDamage * (1 - (shieldSkill - 1) * 0.003) };
    const facingIt = inArc(tp, this.facing(tp), from, 9999, guard.arc);
    if (t.guardOn && facingIt) {
      if (now - t.guardSince <= GUARD.parryWindowMs) {
        // Perfect timing: no damage, and the attacker is left reeling.
        if (by.mob) {
          addStatus(by.mob.statuses, "stun", now);
          by.mob.statuses.find((s) => s.name === "stun")!.until = now + GUARD.parryStunMs;
          this.cancelWindup(by.mob);
          this.syncMob(by.mob, now);
        } else if (by.sid && by.f) {
          addStatus(by.f.statuses, "stun", now);
          by.f.statuses.find((s) => s.name === "stun")!.until = now + GUARD.playerStaggerMs;
          const bp = this.player(by.sid);
          if (bp) this.act(bp, "stunned");
        }
        this.room.notifyNear(tp.map, tp.x, tp.y, "parry", { id: sid, by: by.sid ?? by.mob?.id });
        if (t.weapon === "sword") this.practise(sid, t, "shields", 3, !!by.mob && TRAINING_KINDS.has(by.mob.kind));
        return "parried";
      }
      const cost = base * guard.staminaPerDamage;
      if (t.stamina >= cost) {
        t.stamina -= cost;
        t.lastSpend = now;
        const amount = computeDamage(base, { type, resist: t.resist, guarded: true, guardFactor: guard.damageTaken, weatherFire: this.room.weatherFire(tp.map) });
        this.applyPlayerDamage(sid, t, tp, amount, type, by, now, null, true);
        if (t.weapon === "sword") this.practise(sid, t, "shields", 1, !!by.mob && TRAINING_KINDS.has(by.mob.kind));
        return "guarded";
      }
      // Out of stamina: the guard breaks.
      t.stamina = 0;
      t.guardOn = false;
      status = "stun";
    }
    const weakened = by.f ? this.has(by.f, "weakened", now) : by.mob ? this.has(by.mob, "weakened", now) : false;
    const might = by.f && "needs" in by.f ? (by.f as PlayerFighter).needs.power : 1;
    const amount = computeDamage(base * might, { type, resist: t.resist, weakened, weatherFire: this.room.weatherFire(tp.map) });
    this.applyPlayerDamage(sid, t, tp, amount, type, by, now, status, false);
    return "hit";
  }

  private applyPlayerDamage(
    sid: string,
    t: PlayerFighter,
    tp: PlayerState,
    amount: number,
    type: DamageType,
    by: { sid?: string; mob?: MobFighter },
    now: number,
    status: StatusName | null,
    guarded: boolean,
  ) {
    // Armour takes the edge off every hit, and wears a little each time.
    const armour = this.armourOf(t);
    if (armour > 0) amount = Math.max(1, Math.round(amount * armourFactor(armour)));
    if (!guarded) for (const slot of ["head", "body", "feet"] as const) if (t.gear[slot]) this.wear(sid, t, slot);
    t.hp = Math.max(0, t.hp - amount);
    t.lastHitAt = now;
    if (by.sid) {
      const acc = this.room.account(by.sid);
      if (acc) t.lastAttacker = { sid: by.sid, accountId: acc.id, at: now };
    }
    if (status) {
      addStatus(t.statuses, status, now);
      if (status === "stun") {
        t.pending = null;
        t.revive = null;
        this.act(tp, "stunned");
      }
    }
    if (t.revive) {
      t.revive = null; // getting hit interrupts reviving someone
      if (tp.action === "reviving") this.act(tp, "");
    }
    this.room.notifyNear(tp.map, tp.x, tp.y, "hit", { id: sid, mob: false, amount, type, status, guarded, by: by.sid ?? by.mob?.id, tier: this.tierOf(by.sid), kill: t.hp <= 0 });
    if (t.hp <= 0) this.down(sid, t, tp, now);
    this.sync(tp, t, now);
  }

  private down(sid: string, t: PlayerFighter, tp: PlayerState, now: number) {
    const map = this.room.maps[tp.map];
    t.downedUntil = now + DOWNED_MS;
    t.downedAt = now;
    t.downedDanger = map ? dangerAt(map, tp.x, tp.y) : "safe";
    t.statuses = [];
    t.pending = null;
    t.dodge = null;
    t.guardOn = false;
    t.revive = null;
    this.act(tp, "downed");
    this.room.notifyNear(tp.map, tp.x, tp.y, "downed", { id: sid });
    for (const f of this.players.values()) if (f.revive?.target === sid) f.revive = null;
  }

  /** Wake at your bed (or the inn) after falling: what you lose depends on where you fell. */
  private async wake(sid: string) {
    const t = this.players.get(sid);
    const tp = this.player(sid);
    if (!t || !tp || t.downedUntil <= 0) return;
    t.downedUntil = 0;
    const account = this.room.account(sid);
    const client = this.room.client(sid);
    const danger = t.downedDanger;
    // The share goes to a player only if they hurt you shortly before you fell — in lawless land,
    // or anywhere if you were a Wanted criminal (task 3.4). Criminals lose twice the share.
    const wanted = (this.room.wanted?.(sid) ?? 0) > 0;
    const recent = t.lastAttacker && t.downedAt - t.lastAttacker.at <= 30_000 ? t.lastAttacker : null;
    const killer = danger === "lawless" || wanted ? recent : null;
    t.lastAttacker = null;
    t.hp = WAKE_HP;
    t.stamina = MAX_STAMINA;
    t.statuses = [];
    this.act(tp, "");
    let lost = 0;
    const share = Math.min(0.5, DEATH_COIN_SHARE[danger] * (wanted ? 2 : 1) + (wanted && danger === "safe" ? 0.1 : 0));
    if (account && share > 0) {
      lost = await getAccountStore().deathLoss(account.id, share, killer?.accountId ?? null);
    }
    await this.room.wake(sid);
    await this.room.downedBy?.(sid, recent?.sid ?? null, danger);
    this.sync(tp, t, Date.now());
    if (client) {
      const where = danger === "safe" ? "You wake up, sore but safe. Nothing was lost." : lost > 0 ? `You wake up… ${lost} coins are gone from your purse.` : "You wake up, sore. Luckily your purse was empty.";
      client.send("notice", { text: where });
      if (lost > 0) await this.room.sendWallet(client);
    }
    if (killer && lost > 0) {
      const kc = this.room.client(killer.sid);
      if (kc) {
        kc.send("notice", { text: `You took ${lost} coins from ${tp.name}.` });
        kc.send("sound", { name: "coins" });
        await this.room.sendWallet(kc);
      }
    }
  }

  // ---------- mobs ----------
  private updateMob(m: MobFighter, now: number, dt: number) {
    this.expire(m, now);
    this.damageOverTime(m, now, dt, m.state.map, null);
    if (m.knockedUntil) {
      if (now >= m.knockedUntil) {
        m.knockedUntil = 0;
        m.hp = m.maxHp;
        m.statuses = [];
        this.actMob(m, "");
      }
      this.syncMob(m, now);
      return;
    }
    // Dummies patch themselves up when left alone.
    if (now - m.lastHitAt > 3000 && m.hp < m.maxHp) m.hp = Math.min(m.maxHp, m.hp + 40 * dt);
    if (m.kind === "scarecrow") this.scarecrow(m, now);
    if (m.state.action === "stunned" && !this.has(m, "stun", now)) this.actMob(m, "");
    this.syncMob(m, now);
  }

  private scarecrow(m: MobFighter, now: number) {
    if (this.has(m, "stun", now)) {
      if (m.state.action !== "stunned") this.actMob(m, "stunned");
      return;
    }
    if (m.windup) {
      if (now < m.windup.at) return;
      const w = m.windup;
      this.cancelWindup(m);
      const spec = w.shape === "cone" ? SCARECROW.cone : SCARECROW.circle;
      for (const [sid, t] of this.players) {
        const tp = this.player(sid);
        if (!tp || tp.map !== m.state.map || t.downedUntil > 0) continue;
        if (!inArc(m.state, w.aim, tp, w.reach, w.arc)) continue;
        this.hurtPlayer(sid, t, tp, SCARECROW.damage, "blunt", { mob: m }, now, spec.status);
      }
      this.actMob(m, `swing_${w.shape}`);
      m.nextAttackAt = now + SCARECROW.restMs[0] + this.random() * (SCARECROW.restMs[1] - SCARECROW.restMs[0]);
      return;
    }
    if (now < m.nextAttackAt) return;
    // Someone close enough to spar with?
    let target: PlayerState | null = null;
    let best = SCARECROW.notice;
    for (const [sid, t] of this.players) {
      const tp = this.player(sid);
      if (!tp || tp.map !== m.state.map || t.downedUntil > 0) continue;
      const d = Math.hypot(tp.x - m.state.x, tp.y - m.state.y);
      if (d < best) {
        best = d;
        target = tp;
      }
    }
    if (!target) return;
    const shape = m.alternate++ % 2 === 0 ? "cone" : "circle";
    const spec = shape === "cone" ? SCARECROW.cone : SCARECROW.circle;
    const aim = aimDirection({ x: target.x - m.state.x, y: target.y - m.state.y });
    m.windup = { shape, reach: spec.reach, arc: spec.arc, at: now + spec.windupMs, aim };
    Object.assign(m.state, { telegraph: shape, teleReach: spec.reach, teleArc: Math.min(255, spec.arc), teleStart: now, teleAt: now + spec.windupMs });
    m.state.faceX = toHundredths(aim.x);
    m.state.faceY = toHundredths(aim.y);
    this.actMob(m, `windup_${shape}`);
  }

  private cancelWindup(m: MobFighter) {
    m.windup = null;
    m.state.telegraph = "";
    m.state.teleAt = 0;
  }

  // ---------- equipment (task 2.7) ----------
  /** The player's equipped items changed (or they joined): weapon moves and armour follow. */
  setGear(sid: string, items: ItemView[]) {
    const f = this.players.get(sid);
    const p = this.player(sid);
    if (!f || !p) return;
    const hadItemWeapon = !!f.gear.weapon;
    f.gear = {};
    for (const it of items) {
      const def = ITEMS[it.def];
      if (def?.slot && it.place === def.slot) f.gear[def.slot] = { id: it.id, def: it.def, dur: it.dur, quality: qualityOf(it) };
    }
    const w = f.gear.weapon;
    const weapon = w && w.dur > 0 ? (ITEMS[w.def]?.weapon ?? "unarmed") : hadItemWeapon || w ? "unarmed" : f.weapon;
    if (weapon !== f.weapon) {
      f.weapon = weapon;
      f.combo = 0;
      f.comboUntil = 0;
      p.weapon = weapon;
      this.act(p, "equip");
    }
    this.sendWeapon(sid);
  }

  /** Would a potion with this much healing / stamina do anything right now? */
  needsRestoring(sid: string, heal: number, stamina: number): boolean {
    const f = this.players.get(sid);
    if (!f || f.downedUntil > 0) return false;
    return (heal > 0 && f.hp < f.maxHp) || (stamina > 0 && f.stamina < MAX_STAMINA - 1);
  }

  /** A potion (task 3.2): health and stamina back. Returns false if it would do nothing. */
  restore(sid: string, heal: number, stamina: number): boolean {
    const f = this.players.get(sid);
    if (!f || f.downedUntil > 0) return false;
    const before = f.hp + f.stamina;
    if (heal > 0) f.hp = Math.min(f.maxHp, f.hp + heal);
    if (stamina > 0) f.stamina = Math.min(MAX_STAMINA, f.stamina + stamina);
    const p = this.player(sid);
    if (p) {
      p.hp = Math.round(f.hp);
      p.stamina = Math.round(f.stamina);
    }
    return f.hp + f.stamina > before;
  }

  /** Total armour from worn pieces that aren't broken. */
  private armourOf(f: PlayerFighter): number {
    let n = 0;
    for (const slot of ["head", "body", "feet"] as const) {
      const g = f.gear[slot];
      if (g && g.dur > 0) n += (ITEMS[g.def]?.armour ?? 0) * QUALITY_MULT[g.quality]!;
    }
    return n;
  }

  /** One point of wear on a piece of gear; at zero it breaks (a weapon then fights like fists). */
  private wear(sid: string, f: PlayerFighter, slot: EquipSlot) {
    const g = f.gear[slot];
    if (!g || g.dur <= 0) return;
    g.dur -= 1;
    f.worn.add(g.id);
    this.room.gearChanged?.(sid);
    const client = this.room.client(sid);
    const def = ITEMS[g.def];
    const max = def ? Math.max(1, maxDurability(def, g.quality)) : 1;
    if (g.dur % 5 === 0 || g.dur === Math.floor(max * 0.2)) client?.send("wear", { id: g.id, dur: g.dur });
    if (g.dur === Math.floor(max * 0.2)) client?.send("notice", { text: `Your ${def?.name ?? "gear"} is badly worn. An anvil will mend it.` });
    if (g.dur === 0) {
      client?.send("notice", { text: `Your ${def?.name ?? "gear"} broke! Mend it at the anvil by the inn.` });
      const p = this.player(sid);
      if (p) this.room.notifyNear(p.map, p.x, p.y, "broke", { id: sid, slot });
      if (slot === "weapon" && p) {
        f.weapon = "unarmed";
        p.weapon = "unarmed";
        f.combo = 0;
        this.sendWeapon(sid);
      }
    }
  }

  /** Wear to save (item id → durability left), and forget it. */
  takeWear(sid: string): Record<string, number> {
    const f = this.players.get(sid);
    if (!f || !f.worn.size) return {};
    const out: Record<string, number> = {};
    for (const g of Object.values(f.gear)) if (g && f.worn.has(g.id)) out[g.id] = g.dur;
    f.worn.clear();
    return out;
  }

  // ---------- monsters (task 2.6) ----------
  /** Can players hit it right now (not knocked down, dead or hiding)? */
  private targetable(m: MobFighter, now: number): boolean {
    if (m.knockedUntil > now) return false;
    return !m.brain || (m.brain.mode !== "dead" && m.brain.mode !== "hidden");
  }

  /** Hidden ambushers are left out of every client's view (interest management). */
  mobVisible(s: MobState): boolean {
    return !this.hiddenMobs.has(s);
  }

  private night(now: number): boolean {
    return this.room.isNight ? this.room.isNight(now) : isNight(now);
  }

  /** A generated region or dungeon was loaded: its spawn areas join the rest (server-decided kinds). */
  addSpawns(areas: SpawnArea[]) {
    if (this.room.noMonsters) return;
    for (const a of areas) if (!this.areas.some((x) => x.def.id === a.id)) this.areas.push({ def: a, alive: new Set(), waits: [] });
  }

  /** Is this spawn area in use right now (time of day, war, a plague)? */
  private areaActive(def: SpawnArea, night: boolean): boolean {
    if (def.when === "war") return !!this.room.atWar?.();
    if (def.when === "plague") return !!this.room.eventActive?.("rat_plague");
    // Notable figures: the Gravecaller's ritual, the dead near the towns at night, the Killer's hideout.
    if (def.when === "ritual") return !!this.room.eventActive?.("gravecaller_ritual");
    if (def.when === "undead") return night && !!this.room.eventActive?.("undead_walk");
    if (def.when === "killer") return !!this.room.eventActive?.(`killer:${def.id}`);
    return def.when === "always" || (def.when === "night") === night;
  }

  /** Task 5.2 (a dragon sighting): sleeping world bosses wake now instead of after their wait. */
  wakeBosses() {
    for (const a of this.areas) if (MONSTERS[a.def.kind].worldBoss) a.waits = a.waits.map(() => 0);
  }

  /** Once a second: fill spawn areas, bring back the fallen, send night creatures away at dawn. */
  private spawner(now: number) {
    const rate = spawnRate();
    const night = this.night(now);
    for (const a of this.areas) {
      const active = this.areaActive(a.def, night);
      const want = active ? Math.round(a.def.count * rate) : 0;
      if (!active) {
        a.waits = [];
        // Daylight: night creatures still idling slink away (ones in a fight stay till it ends).
        for (const id of a.alive) {
          const m = this.mobs.get(id);
          if (m?.brain && (m.brain.mode === "idle" || m.brain.mode === "hidden" || m.brain.mode === "return")) this.despawn(m, true);
        }
        continue;
      }
      // Fresh areas (server start, nightfall) fill at once; the fallen come back after a wait.
      let owed = want - a.alive.size - a.waits.length;
      const due = a.waits.filter((t) => t <= now).length;
      a.waits = a.waits.filter((t) => t > now);
      owed += due;
      for (let i = 0; i < owed && a.alive.size < want; i++) this.spawnMonster(a, now);
    }
  }

  private spawnMonster(a: AreaState, now: number) {
    const map = this.room.maps[a.def.map];
    if (!map) return;
    const { x0, y0, x1, y1 } = a.def.area;
    const tile = map.grid.tile;
    let at: Vec | null = null;
    for (let i = 0; i < 24 && !at; i++) {
      const tx = x0 + Math.floor(this.random() * (x1 - x0 + 1));
      const ty = y0 + Math.floor(this.random() * (y1 - y0 + 1));
      const p = { x: tx * tile + tile / 2, y: ty * tile + tile / 2 };
      if (!feetBlocked(map.grid, p.x, p.y)) at = p;
    }
    if (!at) return;
    const n = a.alive.size + a.waits.length;
    const kind: MonsterKind = a.def.mix && n % a.def.mix.every === a.def.mix.every - 1 ? a.def.mix.kind : a.def.kind;
    const def = MONSTERS[kind];
    const moon = kind === "hollow_stag" && isFullMoon(worldTime(now).day);
    const maxHp = Math.round(def.hp * (moon ? 1.5 : 1));
    const id = `${a.def.id}_${this.nextMonsterId++}`;
    const s = new MobState();
    Object.assign(s, { kind, name: moon ? `${def.name} (moonlit)` : (a.def.name ?? def.name), map: a.def.map, x: at.x, y: at.y, hp: maxHp, maxHp });
    const brain: Brain = {
      area: a, mode: def.ambush ? "hidden" : "idle", target: null, threat: new Map(), accounts: new Map(),
      wanderTo: null, wanderAt: now + 1000 + this.random() * 3000, attack: null, cooldowns: {}, until: 0, dash: null,
      stuck: 0, path: null, pathGoal: null, pathAt: 0, side: null, sideUntil: 0, noRegenUntil: 0, phase2: false, mult: moon ? 1.25 : 1, diedAt: 0,
    };
    if (def.ambush) this.hiddenMobs.add(s);
    this.mobs.set(id, {
      id, mob: true, kind, state: s, home: { ...at }, hp: maxHp, maxHp, statuses: [], lastHitAt: 0, resist: def.resist,
      nextAttackAt: 0, windup: null, alternate: 0, knockedUntil: 0, def, brain,
    });
    this.room.state.mobs.set(id, s);
    a.alive.add(id);
    if (def.worldBoss) this.room.onWorldBoss?.("awake", def.name, a.def.map, []);
  }

  /** Helpers a summoner has raised that are still standing. */
  private readonly raised = new Map<string, Set<string>>();

  private summoned(m: MobFighter, kind: MonsterKind): number {
    const ids = this.raised.get(m.id);
    if (!ids) return 0;
    let n = 0;
    for (const id of [...ids]) {
      const o = this.mobs.get(id);
      if (!o || o.brain?.mode === "dead") ids.delete(id);
      else if (o.kind === kind) n++;
    }
    return n;
  }

  /**
   * The Gravecaller raises the dead: helpers rise on open ground around the caster and join the
   * fight at once. They belong to no spawn area, so once they fall they stay down (no respawn).
   */
  private summon(m: MobFighter, s: NonNullable<MonsterAttack["summon"]>, now: number) {
    const map = this.room.maps[m.state.map];
    if (!map) return;
    const def = MONSTERS[s.kind];
    const ids = this.raised.get(m.id) ?? new Set<string>();
    this.raised.set(m.id, ids);
    const tile = map.grid.tile;
    const home: AreaState = {
      def: { id: `${m.id}_raised`, kind: s.kind, map: m.state.map, area: { x0: 0, y0: 0, x1: 0, y1: 0 }, count: 0, respawnMs: 0, when: "always" },
      alive: new Set(), waits: [],
    };
    let made = 0;
    for (let i = 0; i < 16 && made < s.count && this.summoned(m, s.kind) < s.max; i++) {
      const ang = this.random() * Math.PI * 2;
      const r = 24 + this.random() * 30;
      const at = { x: m.state.x + Math.cos(ang) * r, y: m.state.y + Math.sin(ang) * r };
      if (at.x < tile || at.y < tile || at.x > map.pixelWidth - tile || at.y > map.pixelHeight - tile || feetBlocked(map.grid, at.x, at.y)) continue;
      const id = `${m.id}_r${this.nextMonsterId++}`;
      const st = new MobState();
      Object.assign(st, { kind: s.kind, name: def.name, map: m.state.map, x: at.x, y: at.y, hp: def.hp, maxHp: def.hp });
      const brain: Brain = {
        area: home, mode: "idle", target: null, threat: new Map(), accounts: new Map(),
        wanderTo: null, wanderAt: now + 600, attack: null, cooldowns: {}, until: 0, dash: null,
        stuck: 0, path: null, pathGoal: null, pathAt: 0, side: null, sideUntil: 0, noRegenUntil: 0, phase2: false, mult: 1, diedAt: 0,
      };
      this.mobs.set(id, {
        id, mob: true, kind: s.kind, state: st, home: { ...at }, hp: def.hp, maxHp: def.hp, statuses: [], lastHitAt: 0, resist: def.resist,
        nextAttackAt: 0, windup: null, alternate: 0, knockedUntil: 0, def, brain,
      });
      this.room.state.mobs.set(id, st);
      home.alive.add(id);
      ids.add(id);
      made++;
      this.room.notifyNear(st.map, st.x, st.y, "mobRaised", { id, by: m.id });
    }
  }

  /**
   * A wandering hero clears the road (notable figures): up to `max` ordinary monsters idling within
   * `radius` of (x, y) are driven off — they fade, and come back after their usual wait. Never a
   * boss, never one already fighting a player. Returns the kinds driven off. Cheap: one pass.
   */
  cull(map: string, x: number, y: number, radius: number, max: number, now = Date.now()): MonsterKind[] {
    const out: MonsterKind[] = [];
    for (const m of this.mobs.values()) {
      if (out.length >= max) break;
      const b = m.brain;
      const def = m.def;
      if (!b || !def || m.state.map !== map || def.worldBoss || def.danger >= 5 || def.attacks.some((a) => a.summon)) continue;
      if (b.mode !== "idle" && b.mode !== "hidden" && b.mode !== "return") continue;
      if (Math.hypot(m.state.x - x, m.state.y - y) > radius) continue;
      if (this.areas.includes(b.area)) b.area.waits.push(now + b.area.def.respawnMs / Math.max(0.25, spawnRate()));
      this.despawn(m, true);
      out.push(def.kind);
    }
    return out;
  }

  /** Take a monster out of the world (it faded after dying, or slunk away at dawn). */
  private despawn(m: MobFighter, fade = false) {
    if (fade) this.room.notifyNear(m.state.map, m.state.x, m.state.y, "mobGone", { id: m.id });
    m.brain?.area.alive.delete(m.id);
    // The dead a summoner raised crumble when it goes.
    const raised = this.raised.get(m.id);
    this.raised.delete(m.id);
    for (const id of raised ?? []) {
      const o = this.mobs.get(id);
      if (o) this.despawn(o, true);
    }
    this.mobs.delete(m.id);
    this.hiddenMobs.delete(m.state);
    this.room.state.mobs.delete(m.id);
  }

  private updateMonster(m: MobFighter, now: number, dt: number) {
    const b = m.brain!;
    const def = m.def!;
    if (b.mode === "dead") {
      if (now - b.diedAt >= CORPSE_MS) this.despawn(m);
      return;
    }
    this.expire(m, now);
    this.damageOverTime(m, now, dt, m.state.map, null);
    if (m.hp <= 0) return this.die(m, now);
    // Trolls knit their wounds back together, unless fire has touched them lately.
    if (def.regen && m.hp < m.maxHp && now >= b.noRegenUntil) m.hp = Math.min(m.maxHp, m.hp + def.regen * dt);
    if (b.mode === "hidden") return this.lurk(m, now);
    if (b.dash) {
      this.updateDash(m, now, dt);
      this.syncMob(m, now);
      return;
    }
    if (this.has(m, "stun", now)) {
      if (m.windup) {
        this.cancelWindup(m);
        b.mode = "chase";
      }
      if (m.state.action !== "stunned") this.actMob(m, "stunned");
      this.syncMob(m, now);
      return;
    }
    if (m.state.action === "stunned") this.actMob(m, "");
    // Led too far from home: it gives up (even mid-swing).
    if ((b.mode === "windup" || b.mode === "recover" || b.mode === "chase") && Math.hypot(m.state.x - m.home.x, m.state.y - m.home.y) > def.leash) this.startReturn(m);
    switch (b.mode) {
      case "idle":
        this.idle(m, now, dt);
        break;
      case "chase":
        this.chase(m, now, dt);
        break;
      case "windup":
        if (m.windup && now >= m.windup.at) this.strike(m, now);
        break;
      case "recover":
        if (now >= b.until) b.mode = "chase";
        break;
      case "flee": {
        const t = b.target ? this.player(b.target) : undefined;
        if (!t || now >= b.until) {
          b.mode = "return";
          break;
        }
        const away = aimDirection({ x: m.state.x - t.x, y: m.state.y - t.y });
        this.walkMob(m, { x: m.state.x + away.x * 40, y: m.state.y + away.y * 40 }, def.chaseSpeed, now, dt);
        break;
      }
      case "return":
        this.goHome(m, now, dt);
        break;
    }
    this.syncMob(m, now);
  }

  /** Ambushers wait unseen until someone walks too close, then leap out. */
  private lurk(m: MobFighter, now: number) {
    const def = m.def!;
    const near = this.nearestPlayer(m, def.ambush ?? 0);
    if (!near) return;
    this.hiddenMobs.delete(m.state);
    this.actMob(m, "emerge");
    this.room.notifyNear(m.state.map, m.state.x, m.state.y, "ambush", { id: m.id });
    this.aggro(m, near, now);
    // A short moment to react before its first attack.
    m.brain!.until = now + 500;
    m.brain!.mode = "recover";
  }

  private idle(m: MobFighter, now: number, dt: number) {
    const b = m.brain!;
    const def = m.def!;
    if (!def.passive) {
      const near = this.nearestPlayer(m, def.aggro);
      if (near) return this.aggro(m, near, now);
    }
    if (b.wanderTo) {
      const d = Math.hypot(b.wanderTo.x - m.state.x, b.wanderTo.y - m.state.y);
      const moved = this.walkMob(m, b.wanderTo, def.speed, now, dt);
      if (d < 3 || moved === 0) {
        b.wanderTo = null;
        b.wanderAt = now + 2000 + this.random() * 4000;
      }
    } else if (now >= b.wanderAt) {
      const a = this.random() * Math.PI * 2;
      const r = this.random() * def.wander;
      b.wanderTo = { x: m.home.x + Math.cos(a) * r, y: m.home.y + Math.sin(a) * r };
    }
  }

  /** Start fighting `sid` (and call the rest of the pack). */
  private aggro(m: MobFighter, sid: string, now: number, fromPack = false) {
    const b = m.brain!;
    if (b.mode === "dead" || b.mode === "return") return;
    if (b.mode === "hidden") {
      this.hiddenMobs.delete(m.state);
      this.actMob(m, "emerge");
    }
    const wasCalm = b.mode === "idle" || b.mode === "hidden";
    b.target = sid;
    if (wasCalm) {
      b.mode = "chase";
      this.room.notifyNear(m.state.map, m.state.x, m.state.y, "aggro", { id: m.id });
    }
    if (m.def!.pack && !fromPack) {
      for (const o of this.mobs.values()) {
        if (o === m || o.brain?.area !== b.area) continue;
        if (Math.hypot(o.state.x - m.state.x, o.state.y - m.state.y) <= 170) this.aggro(o, sid, now, true);
      }
    }
  }

  private chase(m: MobFighter, now: number, dt: number) {
    const b = m.brain!;
    const def = m.def!;
    // The target fell, left or went indoors: anyone else who hurt us, or anyone near, else home.
    let tp = b.target ? this.player(b.target) : undefined;
    if (!tp || !this.fightable(b.target!, tp, m)) {
      b.target = null;
      for (const sid of [...b.threat.keys()].sort((x, y) => (b.threat.get(y) ?? 0) - (b.threat.get(x) ?? 0))) {
        const p = this.player(sid);
        if (p && this.fightable(sid, p, m) && Math.hypot(p.x - m.state.x, p.y - m.state.y) < def.leash) {
          b.target = sid;
          break;
        }
      }
      b.target ??= this.nearestPlayer(m, def.passive ? 0 : def.aggro);
      tp = b.target ? this.player(b.target) : undefined;
      if (!tp) return this.startReturn(m);
    }
    if (Math.hypot(m.state.x - m.home.x, m.state.y - m.home.y) > def.leash) return this.startReturn(m);
    if (def.fleeBelow && m.hp < m.maxHp * def.fleeBelow && !b.cooldowns.flee) {
      b.cooldowns.flee = now; // flee once
      b.mode = "flee";
      b.until = now + 2500;
      this.actMob(m, "flee");
      return;
    }
    const dx = tp.x - m.state.x;
    const dy = tp.y - m.state.y;
    const d = Math.hypot(dx, dy);
    this.faceMob(m, { x: dx, y: dy });
    // No attacking through trees: get round them first.
    const grid = this.room.maps[m.state.map]?.grid;
    const clear = !grid || !lineBlocked(grid, m.state, tp);
    if (now >= b.until && clear) {
      const choice = this.pickAttack(m, d, now);
      if (choice) return this.startWindup(m, choice, { x: dx, y: dy }, now);
    }
    // Close in until something can reach (stop a little short so it doesn't stand on you).
    const reach = Math.min(...def.attacks.filter((a) => a.shape !== "heal").map((a) => a.range[1]));
    if (d > reach * 0.8 || !clear) this.walkMob(m, tp, def.chaseSpeed * (b.phase2 ? 1.15 : 1), now, dt);
  }

  /** Can this monster fight that player (same map, up, not inside town)? */
  private fightable(sid: string, p: PlayerState, m: MobFighter): boolean {
    const f = this.players.get(sid);
    if (!f || f.downedUntil > 0 || p.map !== m.state.map) return false;
    const map = this.room.maps[p.map];
    return !map || !MONSTER_FREE_ZONES.has(zoneAt(map, p.x, p.y)?.name ?? "");
  }

  private nearestPlayer(m: MobFighter, range: number): string | null {
    let best: string | null = null;
    let bestD = range;
    for (const sid of this.players.keys()) {
      const p = this.player(sid);
      if (!p || !this.fightable(sid, p, m) || this.room.learning?.(sid)) continue;
      const d = Math.hypot(p.x - m.state.x, p.y - m.state.y);
      if (d <= bestD) {
        bestD = d;
        best = sid;
      }
    }
    return best;
  }

  private pickAttack(m: MobFighter, distance: number, now: number): MonsterAttack | null {
    const b = m.brain!;
    const options = m.def!.attacks.filter((a) => {
      if (a.phase2 && !b.phase2) return false;
      if ((b.cooldowns[a.id] ?? 0) > now) return false;
      // A summoner only calls more help while it has fewer than its limit about.
      if (a.summon) return this.summoned(m, a.summon.kind) < a.summon.max && distance <= a.range[1];
      // Healers only mend when someone (it or a friend) is hurt.
      if (a.shape === "heal") return this.hurtFriends(m, a.reach) > 0;
      return distance >= a.range[0] && distance <= a.range[1];
    });
    if (!options.length) return null;
    const total = options.reduce((s, a) => s + (a.weight ?? 1), 0);
    let r = this.random() * total;
    for (const a of options) {
      r -= a.weight ?? 1;
      if (r <= 0) return a;
    }
    return options[options.length - 1]!;
  }

  /** How many monsters near this one (itself included) are missing a fair bit of health. */
  private hurtFriends(m: MobFighter, reach: number): number {
    let n = 0;
    for (const o of this.mobs.values()) {
      if (!o.brain || o.brain.mode === "dead" || o.state.map !== m.state.map) continue;
      if (Math.hypot(o.state.x - m.state.x, o.state.y - m.state.y) <= reach && o.hp < o.maxHp * 0.7) n++;
    }
    return n;
  }

  private startWindup(m: MobFighter, a: MonsterAttack, toward: Vec, now: number) {
    const b = m.brain!;
    const aim = aimDirection(toward, this.mobFacing(m));
    // Chilled monsters wind up slower; an angry boss faster.
    const slow = (this.has(m, "chill", now) ? CHILL_WINDUP : 1) * (b.phase2 ? 0.8 : 1);
    const ms = Math.round(a.windupMs * slow);
    b.attack = a;
    b.mode = "windup";
    b.cooldowns[a.id] = now + a.cooldownMs;
    const reach = a.shape === "heal" ? a.reach : a.reach;
    m.windup = { shape: a.shape, reach, arc: a.arc, at: now + ms, aim };
    Object.assign(m.state, { telegraph: a.shape, teleReach: Math.min(255, reach), teleArc: Math.min(255, a.arc), teleStart: now, teleAt: now + ms });
    this.faceMob(m, aim);
    this.actMob(m, `windup_${a.shape}`);
  }

  /** The wind-up is over: the attack lands (or the heal happens). */
  private strike(m: MobFighter, now: number) {
    const b = m.brain!;
    const a = b.attack!;
    const w = m.windup!;
    this.cancelWindup(m);
    b.attack = null;
    b.mode = "recover";
    // A breather after each attack (more for the weak ones): a window to hit back.
    b.until = now + a.recoverMs + (250 + this.random() * 500) * (m.def!.danger <= 2 ? 1.5 : 1);
    const damage = a.damage * b.mult;
    const roll = () => (a.status && this.random() < (a.statusChance ?? 1) ? a.status : null);
    if (a.summon) {
      this.summon(m, a.summon, now);
      this.actMob(m, "swing_heal");
      return;
    }
    if (a.shape === "heal") {
      for (const o of this.mobs.values()) {
        if (!o.brain || o.brain.mode === "dead" || o.state.map !== m.state.map) continue;
        if (Math.hypot(o.state.x - m.state.x, o.state.y - m.state.y) > a.reach || o.hp >= o.maxHp) continue;
        const amount = Math.min(o.maxHp - o.hp, a.heal ?? 0);
        o.hp += amount;
        this.syncMob(o, now);
        this.room.notifyNear(o.state.map, o.state.x, o.state.y, "healed", { id: o.id, amount: Math.round(amount) });
      }
      this.actMob(m, "swing_heal");
      return;
    }
    if (a.shape === "bolt" && a.bolt) {
      this.mobLaunch(m, a, w.aim);
      this.actMob(m, "swing_bolt");
      return;
    }
    if (a.shape === "line" && a.dash) {
      b.dash = { dir: w.aim, left: a.reach, speed: Math.max(220, a.reach / 0.3), hit: new Set(), attack: a };
      this.actMob(m, "dash");
      return;
    }
    for (const [sid, t] of this.players) {
      const tp = this.player(sid);
      if (!tp || !this.fightable(sid, tp, m)) continue;
      const inside = a.shape === "line" ? inLine(m.state, w.aim, tp, a.reach, a.arc / 2 + 4) : inArc(m.state, w.aim, tp, a.reach + 4, a.shape === "circle" ? 360 : a.arc);
      if (inside) this.hurtPlayer(sid, t, tp, damage, a.type, { mob: m }, now, roll());
    }
    this.actMob(m, `swing_${a.shape}`);
  }

  /** A charge: the monster rushes along the marked line, hurting whoever it runs into. */
  private updateDash(m: MobFighter, now: number, dt: number) {
    const b = m.brain!;
    const d = b.dash!;
    const step = Math.min(d.left, d.speed * dt);
    const grid = this.room.maps[m.state.map]?.grid;
    const next = slide(m.state, d.dir.x * step, d.dir.y * step, grid);
    const moved = Math.hypot(next.x - m.state.x, next.y - m.state.y);
    if (!this.monsterMayStand(m, next)) d.left = 0;
    else {
      m.state.x = next.x;
      m.state.y = next.y;
      d.left -= step;
    }
    for (const [sid, t] of this.players) {
      if (d.hit.has(sid)) continue;
      const tp = this.player(sid);
      if (!tp || !this.fightable(sid, tp, m)) continue;
      if (Math.hypot(tp.x - m.state.x, tp.y - m.state.y) > (m.def?.size ?? 8) + 6) continue;
      d.hit.add(sid);
      const status = d.attack.status && this.random() < (d.attack.statusChance ?? 1) ? d.attack.status : null;
      this.hurtPlayer(sid, t, tp, d.attack.damage * b.mult, d.attack.type, { mob: m }, now, status);
    }
    if (d.left <= 0 || moved < step * 0.3) {
      b.dash = null;
      this.actMob(m, "swing_line");
    }
  }

  private mobLaunch(m: MobFighter, a: MonsterAttack, aim: Vec) {
    const spec = a.bolt!;
    const move = this.boltMove(a);
    const count = spec.count ?? 1;
    const spread = ((spec.spread ?? 0) * Math.PI) / 180;
    const base = Math.atan2(aim.y, aim.x);
    for (let i = 0; i < count; i++) {
      const ang = count === 1 ? base : base - spread / 2 + (spread * i) / (count - 1);
      const dir = { x: Math.cos(ang), y: Math.sin(ang) };
      const id = this.nextProjectile++;
      const pr: Projectile = { id, owner: m.id, map: m.state.map, x: m.state.x + dir.x * 8, y: m.state.y - 6 + dir.y * 8, dir, left: a.reach, move, special: false, hit: new Set(), fromMob: m };
      this.projectiles.set(id, pr);
      this.room.notifyNear(pr.map, pr.x, pr.y, "shot", { id, by: m.id, x: pr.x, y: pr.y, dx: dir.x, dy: dir.y, speed: spec.speed, range: a.reach, look: spec.look });
    }
  }

  private readonly boltMoves = new Map<MonsterAttack, Move>();
  /** A monster's throw or spell as a flying move (so it shares the arrow code). */
  private boltMove(a: MonsterAttack): Move {
    let mv = this.boltMoves.get(a);
    if (!mv) {
      mv = {
        id: a.id, name: a.id, kind: "projectile", windupMs: a.windupMs, recoverMs: a.recoverMs, stamina: 0, damage: a.damage, type: a.type,
        reach: 0, arc: 0, status: a.status, statusChance: a.statusChance, icon: "",
        projectile: { look: a.bolt!.look, speed: a.bolt!.speed, range: a.reach, radius: a.bolt!.radius },
      };
      this.boltMoves.set(a, mv);
    }
    return mv;
  }

  private startReturn(m: MobFighter) {
    const b = m.brain!;
    this.cancelWindup(m);
    b.mode = "return";
    b.target = null;
    b.threat.clear();
    b.accounts.clear();
    b.stuck = 0;
    this.actMob(m, "");
  }

  /** Walk home, mending as it goes; it ignores everyone until it's back. */
  private goHome(m: MobFighter, now: number, dt: number) {
    const b = m.brain!;
    m.hp = Math.min(m.maxHp, m.hp + m.maxHp * 0.25 * dt);
    m.statuses = [];
    const d = Math.hypot(m.home.x - m.state.x, m.home.y - m.state.y);
    this.walkMob(m, m.home, m.def!.chaseSpeed, now, dt);
    // Stuck behind trees for too long: it slips back home through the undergrowth.
    if (b.stuck > 2.5) {
      m.state.x = m.home.x;
      m.state.y = m.home.y;
    }
    if (d < 4 || b.stuck > 2.5) {
      m.hp = m.maxHp;
      b.stuck = 0;
      b.phase2 = false;
      if (m.def!.ambush) {
        b.mode = "hidden";
        this.hiddenMobs.add(m.state);
        this.actMob(m, "hide");
      } else b.mode = "idle";
    }
  }

  /** Monsters stay out of town (they won't follow you to safety there). */
  private monsterMayStand(m: MobFighter, at: Vec): boolean {
    const map = this.room.maps[m.state.map];
    return !map || !MONSTER_FREE_ZONES.has(zoneAt(map, at.x, at.y)?.name ?? "");
  }

  /** Step toward `to`, sliding along walls and side-stepping when stuck. Returns px moved. */
  private walkMob(m: MobFighter, to: Vec, speed: number, now: number, dt: number): number {
    const b = m.brain!;
    const dist = Math.hypot(to.x - m.state.x, to.y - m.state.y);
    if (dist < 0.5) return 0;
    const grid0 = this.room.maps[m.state.map]?.grid;
    // Trees in the way: find a route around them (re-planned now and then as the target moves).
    if (grid0 && (lineBlocked(grid0, m.state, to) || b.stuck > 0.4)) {
      const stale = !b.path || !b.pathGoal || Math.hypot(b.pathGoal.x - to.x, b.pathGoal.y - to.y) > 16;
      if (stale && now - b.pathAt > 600) {
        b.pathAt = now;
        b.pathGoal = { ...to };
        b.path = findPath(grid0, m.state, to, 1200);
        if (!b.path.length) b.path = null;
      }
    } else if (b.stuck <= 0.4) b.path = null;
    let goal = to;
    if (b.path) {
      while (b.path.length && Math.hypot(b.path[0]!.x - m.state.x, b.path[0]!.y - m.state.y) < 4) b.path.shift();
      if (b.path.length) goal = b.path[0]!;
      else b.path = null;
    }
    let dir = aimDirection({ x: goal.x - m.state.x, y: goal.y - m.state.y });
    if (b.side && now < b.sideUntil) dir = aimDirection({ x: dir.x * 0.3 + b.side.x, y: dir.y * 0.3 + b.side.y });
    const step = Math.min(dist, speed * dt);
    const grid = this.room.maps[m.state.map]?.grid;
    const next = slide(m.state, dir.x * step, dir.y * step, grid);
    if (!this.monsterMayStand(m, next)) return 0;
    const moved = Math.hypot(next.x - m.state.x, next.y - m.state.y);
    m.state.x = next.x;
    m.state.y = next.y;
    if (moved < step * 0.3) {
      b.stuck += dt;
      if (now >= b.sideUntil) {
        const sign = this.random() < 0.5 ? 1 : -1;
        b.side = { x: -dir.y * sign, y: dir.x * sign };
        b.sideUntil = now + 700;
      }
    } else if (now >= b.sideUntil) b.stuck = Math.max(0, b.stuck - dt);
    if (moved > 0.1 && b.mode !== "windup") this.faceMob(m, dir);
    return moved;
  }

  private faceMob(m: MobFighter, dir: Vec) {
    const d = aimDirection(dir, this.mobFacing(m));
    m.state.faceX = toHundredths(d.x);
    m.state.faceY = toHundredths(d.y);
  }

  private mobFacing(m: MobFighter): Vec {
    return aimDirection({ x: m.state.faceX / 100, y: m.state.faceY / 100 });
  }

  private hurtMonster(m: MobFighter, base: number, type: DamageType, by: PlayerFighter, now: number, status: StatusName | null, bySid: string, move?: Move) {
    const b = m.brain!;
    const def = m.def!;
    if (b.mode === "dead" || b.mode === "hidden") return;
    // Walking home after giving up: it shrugs everything off (no luring it away and back).
    if (b.mode === "return") {
      this.room.notifyNear(m.state.map, m.state.x, m.state.y, "evade", { id: m.id });
      return;
    }
    if (move) this.trainOnHit(bySid, by, move, false);
    const amount = computeDamage(base * by.needs.power, { type, resist: m.resist, weakened: this.has(by, "weakened", now), weatherFire: this.room.weatherFire(m.state.map) });
    m.hp = Math.max(0, m.hp - amount);
    m.lastHitAt = now;
    if (type === "fire") b.noRegenUntil = now + FIRE_STOPS_REGEN_MS;
    if (status) addStatus(m.statuses, status, now);
    b.threat.set(bySid, (b.threat.get(bySid) ?? 0) + amount);
    const acc = this.room.account(bySid);
    if (acc) b.accounts.set(bySid, acc.id);
    this.room.notifyNear(m.state.map, m.state.x, m.state.y, "hit", { id: m.id, mob: true, amount, type, status, by: bySid, tier: this.tierFor(by, move), heavy: !!move?.cooldownMs, kill: m.hp <= 0 });
    // Interrupt a heal by hitting the caster (the shaman's weakness).
    if (b.mode === "windup" && b.attack?.shape === "heal") {
      this.cancelWindup(m);
      b.attack = null;
      b.mode = "recover";
      b.until = now + 700;
      this.actMob(m, "interrupted");
      this.room.notifyNear(m.state.map, m.state.x, m.state.y, "interrupted", { id: m.id });
    }
    if (status === "stun" && m.windup) {
      this.cancelWindup(m);
      b.mode = "chase";
    }
    if (m.hp <= 0) return this.die(m, now);
    if (b.mode === "idle" || !b.target) this.aggro(m, bySid, now);
    // The boss's second phase.
    if (def.phase2Below && !b.phase2 && m.hp < m.maxHp * def.phase2Below) {
      b.phase2 = true;
      this.cancelWindup(m);
      b.mode = "recover";
      b.until = now + 1200;
      this.actMob(m, "roar");
      this.room.notifyNear(m.state.map, m.state.x, m.state.y, "phase", { id: m.id, text: def.phase2Text ?? `${def.name} grows fierce!` });
    }
    this.syncMob(m, now);
  }

  /** It falls: loot for whoever did the most damage, then it fades and another comes later. */
  private die(m: MobFighter, now: number) {
    const b = m.brain!;
    const def = m.def!;
    if (b.mode === "dead") return;
    this.cancelWindup(m);
    b.mode = "dead";
    b.dash = null;
    b.diedAt = now;
    m.hp = 0;
    m.statuses = [];
    this.actMob(m, "die");
    this.syncMob(m, now);
    b.area.alive.delete(m.id);
    if (this.areaActive(b.area.def, this.night(now))) {
      b.area.waits.push(now + b.area.def.respawnMs / Math.max(0.25, spawnRate()));
    }
    this.room.onKill?.(def.kind, [...b.threat.keys()]);
    if (b.area.def.when === "war") this.room.onWarKill?.([...b.threat.keys()]);
    if (def.worldBoss) {
      // Everyone who did a real share of the work gets their own loot.
      const heroes = [...b.threat].filter(([, dmg]) => dmg >= m.maxHp * WORLD_BOSS_SHARE).map(([sid]) => sid);
      for (const sid of heroes) this.loot(m, sid, b.accounts.get(sid));
      this.room.onWorldBoss?.("slain", def.name, m.state.map, heroes);
      return;
    }
    let top: string | null = null;
    for (const [sid, dmg] of b.threat) if (!top || dmg > (b.threat.get(top) ?? 0)) top = sid;
    if (top) this.loot(m, top, b.accounts.get(top));
  }

  /** Coins and drops from a fallen monster, for one player. */
  private loot(m: MobFighter, sid: string, accountId: string | undefined) {
    const def = m.def!;
    if (!accountId) return;
    const top = sid;
    const coins = def.coins[0] + Math.floor(this.random() * (def.coins[1] - def.coins[0] + 1));
    const items = def.drops.filter((d) => this.random() < d.chance).map((d) => d.item);
    const f = this.players.get(top);
    if (f && def.huntingXp) this.practise(top, f, "hunting", def.huntingXp, false);
    if (items.length) this.room.onLoot?.(top, accountId, items);
    void (async () => {
      const after = coins > 0 ? await getAccountStore().reward(accountId, coins, `loot:${def.kind}`) : null;
      const client = this.room.client(sid);
      if (!client) return;
      client.send("loot", { id: m.id, name: def.name, coins: after !== null ? coins : 0, items });
      if (after !== null) await this.room.sendWallet(client);
    })();
  }

  // ---------- helpers ----------
  private player(sid: string): PlayerState | undefined {
    return this.room.state.players.get(sid);
  }

  private has(f: Fighter, name: StatusName, now: number): boolean {
    return f.statuses.some((s) => s.name === name && s.until > now);
  }

  private expire(f: Fighter, now: number) {
    if (f.statuses.length) f.statuses = f.statuses.filter((s) => s.until > now);
  }

  private damageOverTime(f: Fighter, now: number, dt: number, map: string, p: PlayerState | null) {
    for (const s of f.statuses) {
      const def = STATUS_DEFS[s.name];
      if (!def.dps) continue;
      const fire = def.dotType === "fire" ? this.room.weatherFire(map) : 1;
      const monster = (f as MobFighter).brain;
      f.hp = Math.max(p || monster ? 0 : 1, f.hp - def.dps * s.stacks * fire * dt);
      if (monster && def.dotType === "fire") monster.noRegenUntil = now + FIRE_STOPS_REGEN_MS;
      f.lastHitAt = now; // still in combat: no healing while it burns or bleeds
    }
    if (p && f.hp <= 0 && !(f as PlayerFighter).downedUntil) this.down(f.id, f as PlayerFighter, p, now);
  }

  private spend(f: PlayerFighter, amount: number, now: number) {
    f.stamina = Math.max(0, f.stamina - amount);
    f.lastSpend = now;
  }

  private facing(p: { faceX: number; faceY: number }): Vec {
    return aimDirection({ x: p.faceX / 100, y: p.faceY / 100 });
  }

  private face(p: PlayerState, dir: Vec) {
    const d = aimDirection(dir, this.facing(p));
    p.faceX = toHundredths(d.x);
    p.faceY = toHundredths(d.y);
  }

  private act(p: PlayerState, action: string) {
    p.action = action;
    p.actionSeq = (p.actionSeq + 1) % 65536;
  }

  private actMob(m: MobFighter, action: string) {
    m.state.action = action;
    m.state.actionSeq = (m.state.actionSeq + 1) % 65536;
  }

  private statusText(f: Fighter, now: number): string {
    return f.statuses.filter((s) => s.until > now).map((s) => s.name).join(",");
  }

  private sync(p: PlayerState, f: PlayerFighter, now: number) {
    p.hp = Math.round(f.hp);
    p.maxHp = f.maxHp;
    p.stamina = Math.floor(f.stamina);
    p.statuses = this.statusText(f, now);
    p.downedUntil = f.downedUntil;
  }

  private syncMob(m: MobFighter, now: number) {
    m.state.hp = Math.round(m.hp);
    m.state.statuses = this.statusText(m, now);
  }

  /** For tests: a mob's server-side numbers. */
  debugMob(id: string) {
    return this.mobs.get(id);
  }

  /** For tests: the server-side numbers of a player. */
  debugPlayer(sid: string) {
    return this.players.get(sid);
  }
}

/** Is there a wall or tree tile between a and b (checked every few px)? */
function lineBlocked(grid: GameMap["grid"], a: Vec, b: Vec): boolean {
  const d = Math.hypot(b.x - a.x, b.y - a.y);
  const steps = Math.ceil(d / 6);
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    if (isBlockedTile(grid, Math.floor((a.x + (b.x - a.x) * t) / grid.tile), Math.floor((a.y + (b.y - a.y) * t) / grid.tile))) return true;
  }
  return false;
}

/** Is `p` inside the strip `length` long and `halfWidth` either side, starting at `from` along `dir`? */
function inLine(from: Vec, dir: Vec, p: Vec, length: number, halfWidth: number): boolean {
  const dx = p.x - from.x;
  const dy = p.y - from.y;
  const along = dx * dir.x + dy * dir.y;
  if (along < -4 || along > length + 4) return false;
  return Math.abs(dx * dir.y - dy * dir.x) <= halfWidth;
}

/** Move by (dx, dy) with wall sliding (each axis on its own), like walking. */
function slide(pos: Vec, dx: number, dy: number, grid: GameMap["grid"] | undefined): Vec {
  if (!grid) return { x: pos.x + dx, y: pos.y + dy };
  let { x, y } = pos;
  if (!feetBlocked(grid, x + dx, y)) x += dx;
  if (!feetBlocked(grid, x, y + dy)) y += dy;
  return { x, y };
}
