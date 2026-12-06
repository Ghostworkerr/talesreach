import type { Client } from "@colyseus/core";
import {
  COMBO_WINDOW_MS,
  CHILL_WINDUP,
  DEATH_COIN_SHARE,
  DODGE,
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
  feetBlocked,
  inArc,
  type ClientMessage,
  type Move,
  type SkillId,
  type WeaponId,
  type DamageType,
  type DangerLevel,
  type GameMap,
  type Resistances,
  type StatusName,
  type Vec,
} from "@talesreach/shared";
import { getAccountStore } from "../services.js";
import type { Account } from "../db/store.js";
import { MobState, type PlayerState, type WorldState } from "./WorldState.js";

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
  pending: { at: number; move: Move; index: number; aim: Vec; special: boolean } | null;
  weapon: WeaponId;
  /** Practice per skill (task 2.5 saves these; levels come from levelFromXp). */
  skills: Partial<Record<SkillId, number>>;
  /** When each special move can be used again. */
  cooldowns: Record<string, number>;
  /** The title worn ("<skill>:<rank>") or "". */
  titleId: string;
  dodge: { until: number; invulnerableUntil: number; dir: Vec } | null;
  dodgeReadyAt: number;
  guardOn: boolean;
  guardSince: number;
  downedUntil: number;
  downedAt: number;
  downedDanger: DangerLevel;
  /** The player who last hurt you in lawless land (they take the share if you fall). */
  lastAttacker: { sid: string; accountId: string; at: number } | null;
  revive: { target: string; start: number; from: Vec } | null;
}

type MobKind = "dummy" | "scarecrow";
interface MobFighter extends Fighter {
  mob: true;
  kind: MobKind;
  state: MobState;
  home: Vec;
  nextAttackAt: number;
  windup: { shape: "circle" | "cone"; reach: number; arc: number; at: number; aim: Vec } | null;
  alternate: number;
  knockedUntil: number;
}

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
}

export interface CombatHooks {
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
      dodge: null, dodgeReadyAt: 0, guardOn: false, guardSince: 0, downedUntil: 0, downedAt: 0, downedDanger: "safe",
      lastAttacker: null, revive: null, weapon: "unarmed", skills: {}, cooldowns: {}, titleId: "",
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
    return !(f.downedUntil > 0 || this.has(f, "stun", now) || f.dodge || f.pending || f.revive || now < f.busyUntil);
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
    if (this.level(f, weapon.skill) < (move.unlockLevel ?? 1)) return this.room.reject(client, "locked");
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
    this.face(p, aim);
  }

  /** Take a weapon from a weapon rack (you must be standing at one). */
  equip(client: Client, msg: ClientMessage<"equip">, now = Date.now()) {
    const f = this.players.get(client.sessionId);
    const p = this.player(client.sessionId);
    if (!f || !p) return;
    if (f.downedUntil > 0) return this.room.reject(client, "downed");
    if (f.pending || f.dodge || now < f.busyUntil) return this.room.reject(client, "busy");
    if (!this.nearRack(p)) return this.room.reject(client, "too far");
    if (f.weapon === msg.weapon) return;
    f.weapon = msg.weapon;
    f.combo = 0;
    f.comboUntil = 0;
    p.weapon = msg.weapon;
    this.act(p, "equip");
    this.sendWeapon(client.sessionId);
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
      specials: w.specials.map((m) => ({ id: m.id, unlocked: level >= (m.unlockLevel ?? 1), readyAt: f.cooldowns[m.id] ?? 0 })),
    });
  }

  /** A hit landed: the move's skill gets a little better. */
  private trainOnHit(sid: string, f: PlayerFighter, move: Move, training: boolean) {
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
    p.title = earnedTitles(clean).includes(title) ? titleText(title) : "";
    f.titleId = p.title ? title : "";
  }

  /** The skill sheet: every skill's practice, the titles you have earned and the one you wear. */
  sendSkills(sid: string) {
    const f = this.players.get(sid);
    const client = this.room.client(sid);
    if (!f || !client) return;
    client.send("skills", { xp: f.skills, title: f.titleId, titles: earnedTitles(f.skills) });
  }

  skillSheet(client: Client) {
    this.sendSkills(client.sessionId);
  }

  /** Wear a title you have earned (or none). */
  setTitle(client: Client, msg: ClientMessage<"setTitle">) {
    const f = this.players.get(client.sessionId);
    const p = this.player(client.sessionId);
    if (!f || !p) return;
    if (msg.title && !earnedTitles(f.skills).includes(msg.title)) return this.room.reject(client, "not earned");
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
    this.room.skillsChanged?.(client.sessionId);
    // A title from a milestone you've dropped below is taken off.
    if (f.titleId && !earnedTitles(f.skills).includes(f.titleId)) {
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
    return move.damage * skillDamageBonus(this.level(f, skill));
  }

  private level(f: PlayerFighter, skill: SkillId): number {
    return levelFromXp(f.skills[skill] ?? 0);
  }

  /** Practise a skill by using it. Straw targets teach only the basics; the total cap stops all gains. */
  private practise(sid: string, f: PlayerFighter, skill: SkillId, amount: number, training: boolean) {
    const before = this.level(f, skill);
    if (before >= 100 || (training && before >= TRAINING_CAP)) return;
    if (skillTotal(f.skills) >= SKILL_TOTAL_CAP) return;
    f.skills[skill] = (f.skills[skill] ?? 0) + amount;
    this.room.skillsChanged?.(sid);
    const after = this.level(f, skill);
    const p = this.player(sid);
    const milestone = milestoneCrossed(before, after);
    if (milestone >= 0 && p) {
      const title = titleText(`${skill}:${milestone}`);
      this.room.client(sid)?.send("notice", { text: `Milestone! ${SKILL_NAMES[skill]} ${after} — you can now call yourself "${title}" (choose it in your skills 📜).` });
      this.room.notifyNear(p.map, p.x, p.y, "milestone", { id: sid, skill, rank: RANKS[milestone], title });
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
    f.dodge = { until: now + DODGE.durationMs, invulnerableUntil: now + DODGE.invulnerableMs, dir };
    f.dodgeReadyAt = now + DODGE.durationMs + DODGE.cooldownMs;
    this.face(p, dir);
    this.act(p, "dodge");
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
    for (const m of this.mobs.values()) this.updateMob(m, now, dtSeconds);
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
    if (!f.guardOn && now - f.lastSpend >= STAMINA_REGEN_DELAY_MS) f.stamina = Math.min(MAX_STAMINA, f.stamina + STAMINA_REGEN * dt);
    if (now - f.lastHitAt >= OUT_OF_COMBAT_MS && f.hp < f.maxHp) f.hp = Math.min(f.maxHp, f.hp + HP_REGEN * dt);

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
    if (f.pending && now >= f.pending.at) {
      const hit = f.pending;
      f.pending = null;
      this.resolveMove(sid, f, p, hit, now);
    }
    if (f.revive) this.updateRevive(sid, f, p, now);
    if ((p.action.startsWith("attack") || p.action.startsWith("special") || p.action === "equip") && now >= f.busyUntil && !f.pending) this.act(p, f.guardOn ? "guard" : "");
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
      this.room.notifyNear(p.map, p.x, p.y, "swing", { id: sid, step: hit.index, move: move.id, landed: false });
      return;
    }
    const arc = move.kind === "nova" ? 360 : move.arc;
    let landed = false;
    for (const m of this.mobs.values()) {
      if (m.state.map !== p.map || m.knockedUntil > now) continue;
      if (!inArc(p, hit.aim, m.state, move.reach + 6, arc)) continue;
      landed = true;
      this.hurtMob(m, this.power(f, move), move.type, f, now, this.rollStatus(move), sid, move);
    }
    const myZone = dangerAt(map, p.x, p.y);
    for (const [tsid, t] of this.players) {
      if (tsid === sid || t.downedUntil > 0) continue;
      const tp = this.player(tsid);
      if (!tp || tp.map !== p.map || !inArc(p, hit.aim, tp, move.reach, arc)) continue;
      // Player versus player only in lawless land (outside it, swings pass harmlessly).
      if (!canHurtPlayer(myZone, dangerAt(map, tp.x, tp.y))) continue;
      landed = true;
      this.trainOnHit(sid, f, move, false);
      this.hurtPlayer(tsid, t, tp, this.power(f, move), move.type, { sid, f, p }, now, this.rollStatus(move));
    }
    this.room.notifyNear(p.map, p.x, p.y, "swing", { id: sid, step: hit.index, move: move.id, landed });
  }

  private rollStatus(move: Move): StatusName | null {
    if (!move.status) return null;
    return this.random() < (move.statusChance ?? 1) ? move.status : null;
  }

  /** Arrows and spells fly: the server moves them every tick and decides what they hit. */
  private launch(sid: string, p: PlayerState, move: Move, aim: Vec, special: boolean) {
    const spec = move.projectile!;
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
      this.room.notifyNear(p.map, p.x, p.y, "shot", { id: pr.id, by: sid, x: pr.x, y: pr.y, dx: dir.x, dy: dir.y, speed: spec.speed, range: spec.range, look: spec.look });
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
      if (m.state.map !== pr.map || m.knockedUntil > now || pr.hit.has(m.id)) continue;
      // Aim at the body (a little above the feet).
      if (Math.hypot(m.state.x - pr.x, m.state.y - 6 - pr.y) <= radius + 4) return { mob: m };
    }
    const map = this.room.maps[pr.map];
    const owner = this.player(pr.owner);
    if (!map || !owner) return null;
    for (const [tsid, t] of this.players) {
      if (tsid === pr.owner || t.downedUntil > 0 || pr.hit.has(tsid)) continue;
      const tp = this.player(tsid);
      if (!tp || tp.map !== pr.map) continue;
      if (Math.hypot(tp.x - pr.x, tp.y - 6 - pr.y) > radius + 3) continue;
      if (!canHurtPlayer(dangerAt(map, owner.x, owner.y), dangerAt(map, tp.x, tp.y))) continue;
      return { sid: tsid };
    }
    return null;
  }

  private projectileHit(pr: Projectile, target: { mob?: MobFighter; sid?: string }, now: number) {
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
      if (m.state.map !== pr.map || m.knockedUntil > now) continue;
      if (Math.hypot(m.state.x - pr.x, m.state.y - pr.y) <= radius + 4) this.projectileHit(pr, { mob: m }, now);
    }
    const map = this.room.maps[pr.map];
    const owner = this.player(pr.owner);
    if (!map || !owner) return;
    for (const [tsid, t] of this.players) {
      if (tsid === pr.owner || t.downedUntil > 0) continue;
      const tp = this.player(tsid);
      if (!tp || tp.map !== pr.map || Math.hypot(tp.x - pr.x, tp.y - pr.y) > radius) continue;
      if (!canHurtPlayer(dangerAt(map, owner.x, owner.y), dangerAt(map, tp.x, tp.y))) continue;
      this.projectileHit(pr, { sid: tsid }, now);
    }
  }

  private hurtMob(m: MobFighter, base: number, type: DamageType, by: PlayerFighter, now: number, status: StatusName | null, bySid: string, move?: Move) {
    if (move) this.trainOnHit(bySid, by, move, TRAINING_KINDS.has(m.kind));
    const amount = computeDamage(base, { type, resist: m.resist, weakened: this.has(by, "weakened", now), weatherFire: this.room.weatherFire(m.state.map) });
    m.hp = Math.max(0, m.hp - amount);
    m.lastHitAt = now;
    if (status) addStatus(m.statuses, status, now);
    // A stunned scarecrow loses its wind-up.
    if (status === "stun" && m.windup) this.cancelWindup(m);
    this.room.notifyNear(m.state.map, m.state.x, m.state.y, "hit", { id: m.id, mob: true, amount, type, status, by: bySid });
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
    const amount = computeDamage(base, { type, resist: t.resist, weakened, weatherFire: this.room.weatherFire(tp.map) });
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
    this.room.notifyNear(tp.map, tp.x, tp.y, "hit", { id: sid, mob: false, amount, type, status, guarded, by: by.sid ?? by.mob?.id });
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
    // The share goes to a player only if they hurt you shortly before you fell.
    const killer = danger === "lawless" && t.lastAttacker && t.downedAt - t.lastAttacker.at <= 30_000 ? t.lastAttacker : null;
    t.lastAttacker = null;
    t.hp = WAKE_HP;
    t.stamina = MAX_STAMINA;
    t.statuses = [];
    this.act(tp, "");
    let lost = 0;
    if (account && DEATH_COIN_SHARE[danger] > 0) {
      lost = await getAccountStore().deathLoss(account.id, DEATH_COIN_SHARE[danger], killer?.accountId ?? null);
    }
    await this.room.wake(sid);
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
      f.hp = Math.max(p ? 0 : 1, f.hp - def.dps * s.stacks * fire * dt);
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

  /** For tests: the server-side numbers of a player. */
  debugPlayer(sid: string) {
    return this.players.get(sid);
  }
}

/** Move by (dx, dy) with wall sliding (each axis on its own), like walking. */
function slide(pos: Vec, dx: number, dy: number, grid: GameMap["grid"] | undefined): Vec {
  if (!grid) return { x: pos.x + dx, y: pos.y + dy };
  let { x, y } = pos;
  if (!feetBlocked(grid, x + dx, y)) x += dx;
  if (!feetBlocked(grid, x, y + dy)) y += dy;
  return { x, y };
}
