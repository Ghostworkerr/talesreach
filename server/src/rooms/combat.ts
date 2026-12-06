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
  UNARMED_COMBO,
  WAKE_HP,
  addStatus,
  aimDirection,
  canHurtPlayer,
  computeDamage,
  dangerAt,
  feetBlocked,
  inArc,
  type AttackStep,
  type ClientMessage,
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
  pending: { at: number; step: AttackStep; index: number; aim: Vec } | null;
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
      lastAttacker: null, revive: null,
    });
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
    const index = now <= f.comboUntil ? (f.combo + 1) % UNARMED_COMBO.length : 0;
    const step = UNARMED_COMBO[index]!;
    if (f.stamina < step.stamina) return this.room.reject(client, "tired");
    f.guardOn = false;
    this.spend(f, step.stamina, now);
    const aim = aimDirection(msg.aim, this.facing(p));
    const windup = step.windupMs * (this.has(f, "chill", now) ? CHILL_WINDUP : 1);
    f.combo = index;
    f.pending = { at: now + windup, step, index, aim };
    f.busyUntil = now + windup + step.recoverMs;
    f.comboUntil = f.busyUntil + COMBO_WINDOW_MS;
    this.face(p, aim);
    this.act(p, `attack${index + 1}`);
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
      this.resolveSwing(sid, f, p, hit, now);
    }
    if (f.revive) this.updateRevive(sid, f, p, now);
    if (p.action.startsWith("attack") && now >= f.busyUntil && !f.pending) this.act(p, f.guardOn ? "guard" : "");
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

  private resolveSwing(sid: string, f: PlayerFighter, p: PlayerState, hit: NonNullable<PlayerFighter["pending"]>, now: number) {
    const map = this.room.maps[p.map];
    if (!map) return;
    const finisher = hit.index === UNARMED_COMBO.length - 1;
    const type: DamageType = "blunt";
    let landed = false;
    for (const m of this.mobs.values()) {
      if (m.state.map !== p.map || m.knockedUntil > now) continue;
      if (!inArc(p, hit.aim, m.state, hit.step.reach + 6, hit.step.arc)) continue;
      landed = true;
      this.hurtMob(m, hit.step.damage, type, f, now, finisher ? "stun" : null, sid);
    }
    const myZone = dangerAt(map, p.x, p.y);
    for (const [tsid, t] of this.players) {
      if (tsid === sid || t.downedUntil > 0) continue;
      const tp = this.player(tsid);
      if (!tp || tp.map !== p.map || !inArc(p, hit.aim, tp, hit.step.reach, hit.step.arc)) continue;
      // Player versus player only in lawless land (outside it, swings pass harmlessly).
      if (!canHurtPlayer(myZone, dangerAt(map, tp.x, tp.y))) continue;
      landed = true;
      this.hurtPlayer(tsid, t, tp, hit.step.damage, type, { sid, f, p }, now, finisher ? "stun" : null);
    }
    this.room.notifyNear(p.map, p.x, p.y, "swing", { id: sid, step: hit.index, landed });
  }

  private hurtMob(m: MobFighter, base: number, type: DamageType, by: PlayerFighter, now: number, status: StatusName | null, bySid: string) {
    const amount = computeDamage(base, { type, resist: m.resist, weakened: this.has(by, "weakened", now), weatherFire: this.room.weatherFire(m.state.map) });
    m.hp = Math.max(0, m.hp - amount);
    m.lastHitAt = now;
    if (status === "stun") addStatus(m.statuses, "stun", now);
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
    const facingIt = inArc(tp, this.facing(tp), from, 9999, GUARD.arc);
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
        return "parried";
      }
      const cost = base * GUARD.staminaPerDamage;
      if (t.stamina >= cost) {
        t.stamina -= cost;
        t.lastSpend = now;
        const amount = computeDamage(base, { type, resist: t.resist, guarded: true, weatherFire: this.room.weatherFire(tp.map) });
        this.applyPlayerDamage(sid, t, tp, amount, type, by, now, null, true);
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
