import Phaser from "phaser";
import type { Room } from "@colyseus/sdk";
import {
  DODGE,
  REVIVE_RANGE,
  WEAPONS,
  aimDirection,
  canHurtPlayer,
  dangerAt,
  type DangerLevel,
  type GameMap,
  type Move,
  type Vec2,
  type WeaponId,
} from "@talesreach/shared";
import { snap, type CharacterView } from "./character";
import { WORLD_ZOOM } from "./display";
import { audio, type SfxName } from "./audio";
import type { CombatUi } from "./ui/combatUi";

/** Combat state the server sends for a player (loose: the server owns it). */
export interface FighterView {
  pid: string;
  name: string;
  map: string;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  stamina: number;
  action: string;
  actionSeq: number;
  faceX: number;
  faceY: number;
  statuses: string;
  downedUntil: number;
  weapon: string;
}
export interface MobView {
  kind: string;
  name: string;
  map: string;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  action: string;
  actionSeq: number;
  faceX: number;
  faceY: number;
  statuses: string;
  telegraph: string;
  teleReach: number;
  teleArc: number;
  teleStart: number;
  teleAt: number;
}

/** What the world scene shares with combat. */
export interface CombatHost {
  room: Room;
  map(): GameMap;
  mapName(): string;
  myPosition(): Vec2 | null;
  /** The direction you're walking right now (keys / joystick), or zero. */
  moveDirection(): Vec2;
  avatar(sessionId: string): CharacterView | undefined;
  /** The server's clock (ms), for telegraph timing. */
  serverNow(): number;
}

interface MobAvatar {
  id: string;
  kind: string;
  root: Phaser.GameObjects.Container;
  body: Phaser.GameObjects.Container;
  hpBar: Phaser.GameObjects.Graphics;
  label: Phaser.GameObjects.Text;
  tele: Phaser.GameObjects.Graphics;
  seq: number;
  action: string;
  hp: number;
  maxHp: number;
  barAlpha: number;
  stars: number;
  state: MobView;
}

interface PlayerFx {
  seq: number;
  action: string;
  shield?: Phaser.GameObjects.Graphics;
  stars: number;
}

/** Colour of floating damage numbers by damage type. */
const TYPE_COLOUR: Record<string, string> = {
  slash: "#ffffff", pierce: "#f3e6c8", blunt: "#ffe3a3", fire: "#ff9a3c", frost: "#9fd8ff",
  lightning: "#fff36b", holy: "#fff7c4", poison: "#9fe36b",
};
const STATUS_TEXT: Record<string, string> = {
  bleed: "Bleeding", burn: "Burning", chill: "Chilled", stun: "Stunned", poison: "Poisoned", weakened: "Weakened",
};
/** Auto-aim picks the nearest target this close. */
const AUTO_AIM_RANGE = 60;
const DEPTH_FX = 190_000;
const DEPTH_TELE = 2.4;

/**
 * Everything combat looks and sounds like on screen: mobs, red danger markers before
 * enemy attacks, swings, rolls, shields, hit flashes, damage numbers and the
 * downed pose. It sends only intentions ("attack toward here", "dodge", "guard");
 * the server decides what actually happens.
 */
export class CombatView {
  private readonly mobs = new Map<string, MobAvatar>();
  private readonly fx = new Map<string, PlayerFx>();
  /** Last direction you walked or aimed (used to aim when nothing is near). */
  private facing: Vec2 = { x: 0, y: 1 };
  private lockUntil = 0;
  private guarding = false;
  private danger: DangerLevel | null = null;
  private reviveTarget: { sid: string; pid: string; name: string } | null = null;
  private lastPos: Vec2 | null = null;
  /** Arrows and spells in flight (the server decides what they hit; we fly them). */
  private readonly shots = new Map<number, { obj: Phaser.GameObjects.Container; tween: Phaser.Tweens.Tween; look: string; trail: number }>();
  /** Weapon racks drawn for the current map. */
  private racks: Phaser.GameObjects.GameObject[] = [];
  private racksMap = "";

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly host: CombatHost,
    private readonly ui: CombatUi,
  ) {
    const room = host.room;
    room.onMessage("swing", (m: { id: string; step: number; landed: boolean }) => this.onSwing(m));
    room.onMessage("hit", (m: { id: string; mob: boolean; amount: number; type: string; status: string | null; guarded: boolean; by?: string }) => this.onHit(m));
    room.onMessage("dodged", (m: { id: string }) => this.floatText(m.id, "Dodged!", "#cfe0ff"));
    room.onMessage("parry", (m: { id: string; by?: string }) => this.onParry(m));
    room.onMessage("downed", (m: { id: string }) => this.onDowned(m.id));
    room.onMessage("revived", (m: { id: string; by: string }) => {
      this.floatText(m.id, "Back up!", "#9fe3c8");
      if (m.id === room.sessionId || m.by === room.sessionId) audio.play("confirm", { volume: 0.6 });
    });
    room.onMessage("shot", (m: { id: number; by: string; x: number; y: number; dx: number; dy: number; speed: number; range: number; look: string }) => this.onShot(m));
    room.onMessage("shotEnd", (m: { id: number; x: number; y: number; burst: number }) => this.onShotEnd(m));
    room.onMessage("levelUp", (m: { id: string; name: string; level: number }) => this.onLevelUp(m));
    room.onMessage("milestone", (m: { id: string; title: string }) => {
      this.floatText(m.id, `« ${m.title} »`, "#fff3c4", 12);
      const view = this.host.avatar(m.id);
      if (view) {
        this.sparkles(view.feet.x, view.feet.y - 8, 0xffe3a3, 24);
        this.dustRing(view.feet.x, view.feet.y);
      }
      if (m.id === this.host.room.sessionId) {
        audio.play("jingleWelcome", { volume: 0.5 });
        this.scene.cameras.main.flash(250, 255, 236, 180, false);
      }
    });
    room.onMessage("weapon", (m: { weapon: WeaponId; skill: string; level: number; xp: number; specials: { id: string; unlocked: boolean; readyAt: number }[] }) =>
      this.ui.setWeapon(m, () => this.host.serverNow()),
    );
    room.onMessage("rejected", (m: { reason: string }) => {
      if (m.reason === "locked" || m.reason === "cooldown") {
        this.ui.specialRefused(m.reason);
        this.lockUntil = 0;
      } else if (m.reason === "tired") {
        this.ui.tired();
        this.lockUntil = 0;
      } else if (m.reason === "busy" || m.reason === "stunned") this.lockUntil = 0;
    });
    scene.input.mouse?.disableContextMenu();
    // PC: hold the right mouse button to guard.
    scene.input.on("pointerdown", (p: Phaser.Input.Pointer) => {
      if (!p.wasTouch && p.rightButtonDown()) this.guard(true);
    });
    scene.input.on("pointerup", (p: Phaser.Input.Pointer) => {
      if (!p.wasTouch && !p.rightButtonDown() && this.guarding && p.button === 2) this.guard(false);
    });
  }

  // ------------------------------------------------------------------ intentions
  /** Attack toward a point (a tapped enemy), or auto-aim at the nearest target. */
  attack(at?: Vec2) {
    const me = this.host.myPosition();
    if (!me || this.isDownedMe()) return;
    const ranged = WEAPONS[this.myWeapon()].combo[0]!.kind === "projectile";
    const target = at ?? this.nearestTarget(me, ranged ? 170 : AUTO_AIM_RANGE)?.pos;
    const aim = target ? aimDirection({ x: target.x - me.x, y: target.y - me.y }, this.facing) : this.facing;
    this.facing = aim;
    this.host.room.send("attack", { aim: { x: round2(aim.x), y: round2(aim.y) } });
    this.lockUntil = performance.now() + 260;
  }

  /** A weapon's special move (1 or 2), aimed like an attack. */
  special(slot: 1 | 2) {
    const me = this.host.myPosition();
    if (!me || this.isDownedMe()) return;
    const ranged = WEAPONS[this.myWeapon()].specials[slot - 1]!.kind === "projectile";
    const target = this.nearestTarget(me, ranged ? 170 : AUTO_AIM_RANGE)?.pos;
    const aim = target ? aimDirection({ x: target.x - me.x, y: target.y - me.y }, this.facing) : this.facing;
    this.facing = aim;
    this.host.room.send("special", { slot, aim: { x: round2(aim.x), y: round2(aim.y) } });
    this.lockUntil = performance.now() + 300;
  }

  /** Roll: the way you're walking, else away from the nearest enemy, else backwards. */
  dodge() {
    const me = this.host.myPosition();
    if (!me || this.isDownedMe()) return;
    const move = this.host.moveDirection();
    let dir: Vec2;
    if (move.x !== 0 || move.y !== 0) dir = aimDirection(move);
    else {
      const t = this.nearestTarget(me);
      dir = t ? aimDirection({ x: me.x - t.pos.x, y: me.y - t.pos.y }) : { x: -this.facing.x, y: -this.facing.y };
    }
    this.host.room.send("dodge", { dir: { x: round2(dir.x), y: round2(dir.y) } });
    this.lockUntil = performance.now() + DODGE.durationMs;
  }

  guard(on: boolean) {
    if (on === this.guarding) return;
    this.guarding = on;
    this.host.room.send("guard", { on });
    this.ui.setGuarding(on);
  }

  revive() {
    if (!this.reviveTarget) return;
    this.host.room.send("revive", { pid: this.reviveTarget.pid });
    this.lockUntil = performance.now() + 300;
  }

  respawn() {
    this.host.room.send("respawn", {});
  }

  /** Tapped/clicked the world: if it's an enemy, attack it (true) instead of walking. */
  tapAttack(p: Vec2): boolean {
    const me = this.host.myPosition();
    if (!me) return false;
    for (const m of this.mobs.values()) {
      if (m.state.map !== this.host.mapName() || m.action === "down") continue;
      if (Math.abs(p.x - m.state.x) <= 9 && p.y >= m.state.y - 22 && p.y <= m.state.y + 5) {
        // Too far to reach: walk there first (the scene does that). Bows and staves shoot from afar.
        const ranged = WEAPONS[this.myWeapon()].combo[0]!.kind === "projectile";
        if (Math.hypot(m.state.x - me.x, m.state.y - me.y) > (ranged ? 170 : AUTO_AIM_RANGE)) return false;
        this.attack({ x: m.state.x, y: m.state.y - 4 });
        return true;
      }
    }
    return false;
  }

  /** While swinging, rolling, stunned, reviving or downed, you don't walk. */
  locked(): boolean {
    if (performance.now() < this.lockUntil) return true;
    const me = this.myState();
    if (!me) return false;
    return /^(attack|special|dodge|downed|stunned|reviving)/.test(me.action);
  }

  // ------------------------------------------------------------------ server updates
  /** Called on every server update. */
  sync(state: { players: { forEach(cb: (p: FighterView, id: string) => void): void }; mobs?: { forEach(cb: (m: MobView, id: string) => void): void } }) {
    const mapName = this.host.mapName();
    const seen = new Set<string>();
    state.mobs?.forEach((m, id) => {
      if (m.map !== mapName) return;
      seen.add(id);
      let a = this.mobs.get(id);
      if (!a) {
        a = this.createMob(id, m);
        this.mobs.set(id, a);
      }
      a.state = m;
      if (m.hp < a.hp) a.barAlpha = 1;
      a.hp = m.hp;
      a.maxHp = m.maxHp;
      if (m.actionSeq !== a.seq) {
        a.seq = m.actionSeq;
        this.mobAction(a, m.action);
      }
    });
    for (const [id, a] of this.mobs) {
      if (seen.has(id)) continue;
      a.root.destroy();
      a.tele.destroy();
      a.label.destroy();
      this.mobs.delete(id);
    }

    const alive = new Set<string>();
    state.players.forEach((p, id) => {
      alive.add(id);
      if (p.weapon) this.host.avatar(id)?.setWeapon(p.weapon);
      let fx = this.fx.get(id);
      if (!fx) {
        fx = { seq: p.actionSeq, action: "", stars: 0 };
        this.fx.set(id, fx);
        this.playerAction(id, fx, p.action, true);
      } else if (p.actionSeq !== fx.seq) {
        fx.seq = p.actionSeq;
        this.playerAction(id, fx, p.action, false);
      }
      if (id === this.host.room.sessionId) {
        this.ui.setVitals(p.hp, p.maxHp, p.stamina, p.statuses ? p.statuses.split(",").map((s) => STATUS_TEXT[s] ?? s) : []);
        this.ui.setDowned(p.downedUntil > 0 ? p.downedUntil : null, () => this.host.serverNow());
      }
    });
    for (const [id, fx] of this.fx) {
      if (alive.has(id)) continue;
      fx.shield?.destroy();
      this.fx.delete(id);
    }
    this.findReviveTarget(state.players);
  }

  /** Every frame: telegraphs, shields, health bars, stun stars. */
  update(deltaMs: number) {
    const me = this.host.myPosition();
    if (me) {
      const move = this.host.moveDirection();
      if (move.x !== 0 || move.y !== 0) this.facing = aimDirection(move);
      else if (this.lastPos && Math.hypot(me.x - this.lastPos.x, me.y - this.lastPos.y) > 0.3) {
        this.facing = aimDirection({ x: me.x - this.lastPos.x, y: me.y - this.lastPos.y }, this.facing);
      }
      this.lastPos = { ...me };
      this.updateDanger(me);
    }
    if (this.racksMap !== this.host.mapName()) this.drawRacks();
    for (const s of this.shots.values()) {
      s.trail -= deltaMs;
      if (s.trail <= 0 && s.look !== "arrow") {
        s.trail = 35;
        const ember = this.scene.add.circle(s.obj.x, s.obj.y, s.look === "fireball" ? 2 : 1.3, 0xff8a2a, 0.7).setDepth(DEPTH_FX - 3);
        this.scene.tweens.add({ targets: ember, alpha: 0, scale: 0.3, y: ember.y - 3, duration: 300, onComplete: () => ember.destroy() });
      }
    }
    const now = this.host.serverNow();
    for (const a of this.mobs.values()) {
      a.root.setPosition(snap(a.state.x), snap(a.state.y)).setDepth(a.state.y);
      a.label.setPosition(snap(a.state.x), snap(a.state.y - 30));
      this.drawTelegraph(a, now);
      // Health bar: shows when hurt, fades after a while.
      a.barAlpha = Math.max(a.hp < a.maxHp ? 0.35 : 0, a.barAlpha - deltaMs / 2500);
      this.drawHpBar(a);
      const near = me ? Math.hypot(a.state.x - me.x, a.state.y - me.y) < 90 : false;
      a.label.setAlpha(Phaser.Math.Linear(a.label.alpha, near ? 1 : 0, 0.15));
      if (a.action === "stunned" || a.state.statuses.includes("stun")) this.stunStars(a, a.root.x, a.root.y - 26, deltaMs);
    }
    for (const [id, fx] of this.fx) {
      const view = this.host.avatar(id);
      if (!view) continue;
      if (fx.shield) {
        const p = this.playerState(id);
        const face = p ? aimDirection({ x: p.faceX / 100, y: p.faceY / 100 }) : { x: 0, y: 1 };
        drawShield(fx.shield, view.feet.x, view.feet.y - 5, face);
        fx.shield.setDepth(view.root.depth + (face.y >= 0 ? 0.5 : -0.5));
      }
      if (fx.action === "stunned") this.stunStars(fx, view.feet.x, view.feet.y - 20, deltaMs);
    }
  }

  // ------------------------------------------------------------------ players
  private playerAction(id: string, fx: PlayerFx, action: string, first: boolean) {
    const prev = fx.action;
    fx.action = action;
    const view = this.host.avatar(id);
    const p = this.playerState(id);
    if (!view || !p) return;
    const face = aimDirection({ x: p.faceX / 100, y: p.faceY / 100 });
    // Guard: a shield in front while held.
    if (action === "guard" && !fx.shield) {
      fx.shield = this.scene.add.graphics();
      fx.shield.setScale(0.4).setAlpha(0);
      this.scene.tweens.add({ targets: fx.shield, scale: 1, alpha: 1, duration: 120, ease: "Back.easeOut" });
      if (!first) audio.play("cloth", { volume: 0.4 });
    } else if (action !== "guard" && fx.shield) {
      const s = fx.shield;
      fx.shield = undefined;
      this.scene.tweens.add({ targets: s, alpha: 0, scale: 0.6, duration: 120, onComplete: () => s.destroy() });
    }
    view.setLying(action === "downed");
    if (first) return;
    if (action.startsWith("attack") || action.startsWith("special")) {
      const move = moveFor(p.weapon, action);
      if (!move) return;
      view.face(face.x, move.windupMs + 300);
      const big = move.damage >= 14;
      if (move.kind === "melee") view.lunge(face.x * (big ? 5 : 3), face.y * (big ? 4 : 2), big ? 140 : 90);
      view.swingWeapon(WEAPON_STYLE[move.id] ?? "punch", Math.max(120, move.windupMs + 80));
      // Charging up a slow move: a glow gathers at the hand.
      if (move.windupMs >= 400) this.charge(view, move);
    } else if (action === "equip") {
      this.sparkles(view.feet.x, view.feet.y - 6, 0xfff3c4, 6);
      if (id === this.host.room.sessionId) audio.play("cloth", { volume: 0.5 });
    } else if (action === "dodge") {
      view.roll(face.x || (Math.random() < 0.5 ? -1 : 1), DODGE.durationMs);
      this.afterimages(view);
      audio.play("dodge" as SfxName, { volume: 0.55 });
    } else if (action === "reviving") {
      this.sparkles(view.feet.x, view.feet.y - 8, 0x9fe3c8, 8);
    } else if (action === "" && prev === "downed") {
      this.sparkles(view.feet.x, view.feet.y - 6, 0xfff3c4, 10);
    }
  }

  /** A move resolved (the moment it hits): draw its arc or ring, and whoosh if it hit nothing. */
  private onSwing(m: { id: string; step: number; move?: string; landed: boolean }) {
    const view = this.host.avatar(m.id);
    const p = this.playerState(m.id);
    if (!view || !p) return;
    const face = aimDirection({ x: p.faceX / 100, y: p.faceY / 100 });
    const move = m.move ? findMove(m.move) : undefined;
    if (move?.kind === "nova") this.novaRing(view.feet.x, view.feet.y, move);
    else if (move?.kind === "melee" || !move) this.swingArc(view.feet.x, view.feet.y - 5, face, move ?? null, m.step);
    if (move?.kind === "projectile") {
      audio.play(move.type === "fire" ? "swing" : "swing", { volume: 0.4, detune: move.type === "fire" ? -900 : 700 });
      return;
    }
    if (m.landed) return; // the hit sound plays instead
    audio.play("swing", { volume: m.step === 2 ? 0.6 : 0.45, detune: m.step === 2 ? -280 : m.step * 100 });
  }

  private onShot(m: { id: number; by: string; x: number; y: number; dx: number; dy: number; speed: number; range: number; look: string }) {
    const g = this.scene.add.graphics();
    if (m.look === "arrow") {
      g.lineStyle(1, 0x8a5a2c, 1).lineBetween(-5, 0, 2, 0);
      g.fillStyle(0xdfe6ee, 1).fillTriangle(2, -1.3, 2, 1.3, 4.5, 0);
      g.fillStyle(0xf3e6c8, 1).fillTriangle(-5, 0, -7, -1.5, -6, 0).fillTriangle(-5, 0, -7, 1.5, -6, 0);
    } else {
      const r = m.look === "fireball" ? 3.5 : 2.2;
      g.fillStyle(0xff7a1a, 0.35).fillCircle(0, 0, r * 2);
      g.fillStyle(0xffa63c, 1).fillCircle(0, 0, r);
      g.fillStyle(0xfff3c4, 1).fillCircle(0, 0, r * 0.45);
    }
    const obj = this.scene.add.container(m.x, m.y - 6, [g]).setDepth(DEPTH_FX - 2).setRotation(Math.atan2(m.dy, m.dx));
    if (m.look !== "arrow") this.scene.tweens.add({ targets: g, scale: 1.25, duration: 120, yoyo: true, repeat: -1 });
    const tween = this.scene.tweens.add({
      targets: obj,
      x: m.x + m.dx * m.range,
      y: m.y - 6 + m.dy * m.range,
      duration: (m.range / m.speed) * 1000,
      ease: "Linear",
    });
    this.shots.set(m.id, { obj, tween, look: m.look, trail: 0 });
  }

  private onShotEnd(m: { id: number; x: number; y: number; burst: number }) {
    const s = this.shots.get(m.id);
    if (!s) return;
    this.shots.delete(m.id);
    s.tween.stop();
    s.obj.destroy();
    const x = m.x;
    const y = m.y - 6;
    if (s.look === "arrow") {
      this.spark(x, y, 0xd9c7a0, 4);
      audio.play("thud", { volume: 0.3, detune: 500 });
      return;
    }
    // Fire bursts: a flash of light, embers, and for a fireball a ring the size of the blast.
    const flash = this.scene.add.circle(x, y, m.burst || 6, 0xffb85a, 0.5).setDepth(DEPTH_FX - 2).setBlendMode(Phaser.BlendModes.ADD);
    this.scene.tweens.add({ targets: flash, alpha: 0, scale: 1.4, duration: 260, onComplete: () => flash.destroy() });
    this.spark(x, y, 0xffa63c, m.burst ? 16 : 7);
    if (m.burst) {
      const ring = this.scene.add.circle(x, m.y, 4).setStrokeStyle(2, 0xff7a1a, 0.9).setDepth(DEPTH_TELE + 0.1);
      this.scene.tweens.add({ targets: ring, radius: m.burst, alpha: 0, duration: 320, ease: "Quad.easeOut", onComplete: () => ring.destroy() });
      this.scene.cameras.main.shake(120, 0.003);
      audio.play("thunderFar", { volume: 0.35, detune: 600 });
    } else audio.play("hitStraw", { volume: 0.3, detune: -400 });
  }

  private onLevelUp(m: { id: string; name: string; level: number }) {
    this.floatText(m.id, `${m.name} ${m.level}!`, "#ffe3a3", 11);
    const view = this.host.avatar(m.id);
    if (view) this.sparkles(view.feet.x, view.feet.y - 8, 0xffe3a3, 14);
    if (m.id === this.host.room.sessionId) audio.play("jingleQuest", { volume: 0.4 });
  }

  /** A slow move gathers power at the hand (bow drawn, fire gathering). */
  private charge(view: CharacterView, move: Move) {
    const colour = move.type === "fire" ? 0xffa63c : move.type === "frost" ? 0x9fd8ff : 0xfff3c4;
    const glow = this.scene.add.circle(view.feet.x, view.feet.y - 8, 1, colour, 0.8).setDepth(DEPTH_FX - 2).setBlendMode(Phaser.BlendModes.ADD);
    this.scene.tweens.add({ targets: glow, radius: 5, alpha: 0.2, duration: move.windupMs, ease: "Sine.easeIn", onComplete: () => glow.destroy() });
  }

  /** A ring all around you (whirlwind, leg sweep, frost nova). */
  private novaRing(x: number, y: number, move: Move) {
    const colour = move.type === "frost" ? 0x9fd8ff : 0xffffff;
    const ring = this.scene.add.circle(x, y - 2, 4).setStrokeStyle(2, colour, 0.9).setDepth(DEPTH_TELE + 0.1);
    this.scene.tweens.add({ targets: ring, radius: move.reach, alpha: 0, duration: 300, ease: "Quad.easeOut", onComplete: () => ring.destroy() });
    if (move.type === "frost") {
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const shard = this.scene.add.rectangle(x, y - 2, 1.5, 3, 0xdff2ff).setDepth(DEPTH_FX - 1).setRotation(a);
        this.scene.tweens.add({ targets: shard, x: x + Math.cos(a) * move.reach, y: y - 2 + Math.sin(a) * move.reach * 0.7, alpha: 0, duration: 380, onComplete: () => shard.destroy() });
      }
      audio.play("parry", { volume: 0.35, detune: 1200 });
    } else this.dustRing(x, y);
  }

  /** The weapon racks of this map (drawn in code: a frame holding a sword, shield, bow and staff). */
  private drawRacks() {
    for (const r of this.racks) r.destroy();
    this.racks = [];
    this.racksMap = this.host.mapName();
    for (const pt of this.host.map().points) {
      if (pt.type !== "weapon_rack") continue;
      const g = this.scene.add.graphics().setDepth(pt.y + 4);
      const x = pt.x;
      const y = pt.y + 4;
      g.fillStyle(0x000000, 0.25).fillEllipse(x, y + 1, 16, 4);
      g.fillStyle(0x5a3b22, 1).fillRect(x - 7, y - 14, 1.5, 14).fillRect(x + 5.5, y - 14, 1.5, 14); // posts
      g.fillStyle(0x7a5232, 1).fillRect(x - 7.5, y - 13, 15, 1.5).fillRect(x - 7.5, y - 5, 15, 1.5); // rails
      g.fillStyle(0xdfe6ee, 1).fillRect(x - 4, y - 18, 1, 13); // sword
      g.fillStyle(0xc9a24a, 1).fillRect(x - 5.5, y - 7, 4, 1);
      g.lineStyle(1, 0x8a5a2c, 1).beginPath().arc(x + 4, y - 9, 6, Math.PI * 0.6, Math.PI * 1.4, false).strokePath(); // bow
      g.fillStyle(0x6b4a2a, 1).fillRect(x + 0.5, y - 20, 1.2, 16); // staff
      g.fillStyle(0xffb85a, 1).fillCircle(x + 1.1, y - 20.5, 1.5);
      g.fillStyle(0x6e4a2c, 1).fillRoundedRect(x - 3, y - 4, 6, 5, 1.5); // shield leaning
      g.lineStyle(0.8, 0xc9a24a, 1).strokeRoundedRect(x - 3, y - 4, 6, 5, 1.5);
      this.racks.push(g);
    }
  }

  private myWeapon(): WeaponId {
    const w = this.myState()?.weapon;
    return w && w in WEAPONS ? (w as WeaponId) : "unarmed";
  }

  private onHit(m: { id: string; mob: boolean; amount: number; type: string; status: string | null; guarded: boolean; by?: string }) {
    const pos = this.positionOf(m.id, m.mob);
    if (!pos) return;
    const from = m.by ? this.positionOf(m.by, this.mobs.has(m.by)) : null;
    const colour = TYPE_COLOUR[m.type] ?? "#ffffff";
    const meHurt = m.id === this.host.room.sessionId;
    this.damageNumber(pos.x, pos.y - 20, m.amount, m.guarded ? "#c9d6e3" : meHurt ? "#ff8a7a" : colour, m.amount >= 12);
    if (m.mob) {
      const a = this.mobs.get(m.id);
      if (a) {
        this.scene.tweens.add({ targets: a.body, angle: (from && from.x > pos.x ? -1 : 1) * 14, duration: 70, yoyo: true, ease: "Quad.easeOut" });
        this.straw(pos.x, pos.y - 10, 7);
      }
      audio.play((m.amount >= 12 ? "hitHeavy" : "hitStraw") as SfxName, { volume: 0.6 });
    } else {
      const view = this.host.avatar(m.id);
      if (m.guarded) {
        this.spark(pos.x, pos.y - 8, 0xdfe8f0, 6);
        audio.play("block" as SfxName, { volume: 0.6 });
      } else {
        view?.hurt(from?.x, from?.y);
        audio.play((m.amount >= 12 ? "hitHeavy" : "hit") as SfxName, { volume: meHurt ? 0.75 : 0.5 });
        if (meHurt) {
          this.scene.cameras.main.shake(110, 0.004);
          this.ui.hurtFlash();
        }
      }
    }
    if (m.status) this.floatText(m.id, STATUS_TEXT[m.status] ?? m.status, "#d8c8ff", 10);
  }

  private onParry(m: { id: string; by?: string }) {
    const pos = this.positionOf(m.id, false);
    if (!pos) return;
    this.spark(pos.x, pos.y - 8, 0xfff3c4, 14);
    this.floatText(m.id, "Parry!", "#fff3c4", 12);
    audio.play("parry" as SfxName, { volume: 0.7 });
    if (m.id === this.host.room.sessionId) this.scene.cameras.main.flash(80, 255, 243, 196, false);
  }

  private onDowned(id: string) {
    const pos = this.positionOf(id, this.mobs.has(id));
    audio.play("downed" as SfxName, { volume: 0.7 });
    if (pos) this.dustRing(pos.x, pos.y);
    if (id === this.host.room.sessionId) {
      this.guard(false);
      this.scene.cameras.main.shake(200, 0.006);
    }
  }

  // ------------------------------------------------------------------ mobs
  private createMob(id: string, m: MobView): MobAvatar {
    const body = this.scene.add.container(0, 0, [m.kind === "scarecrow" ? drawScarecrow(this.scene) : drawDummy(this.scene)]);
    const shadow = this.scene.add.ellipse(0, 2, 14, 5, 0x000000, 0.3);
    const hpBar = this.scene.add.graphics();
    const root = this.scene.add.container(snap(m.x), snap(m.y), [shadow, body, hpBar]).setDepth(m.y);
    const label = this.scene.add
      .text(snap(m.x), snap(m.y - 30), m.name, { fontFamily: "system-ui, sans-serif", fontSize: "9px", color: "#e9d8b4", stroke: "#000000", strokeThickness: 3 })
      .setOrigin(0.5, 1)
      .setDepth(DEPTH_FX - 1)
      .setResolution(WORLD_ZOOM)
      .setAlpha(0);
    const tele = this.scene.add.graphics().setDepth(DEPTH_TELE);
    return { id, kind: m.kind, root, body, hpBar, label, tele, seq: m.actionSeq, action: m.action, hp: m.hp, maxHp: m.maxHp, barAlpha: 0, stars: 0, state: m };
  }

  private mobAction(a: MobAvatar, action: string) {
    const prev = a.action;
    a.action = action;
    const face = aimDirection({ x: a.state.faceX / 100, y: a.state.faceY / 100 });
    const tw = this.scene.tweens;
    tw.killTweensOf(a.body);
    if (action === "down") {
      // Topples over.
      tw.add({ targets: a.body, angle: face.x >= 0 ? -84 : 84, y: 0, duration: 420, ease: "Bounce.easeOut" });
      this.straw(a.root.x, a.root.y - 8, 12);
      audio.play("thud" as SfxName, { volume: 0.6 });
    } else if (action.startsWith("windup")) {
      // Gathers itself: leans back (cone) or crouches (spin).
      if (action === "windup_cone") tw.add({ targets: a.body, angle: face.x >= 0 ? -12 : 12, duration: 500, ease: "Sine.easeOut" });
      else tw.add({ targets: a.body, scaleY: 0.86, scaleX: 1.08, duration: 600, ease: "Sine.easeOut" });
      // A little tremble so you notice.
      tw.add({ targets: a.body, x: 0.8, duration: 50, yoyo: true, repeat: 7, delay: 200 });
    } else if (action.startsWith("swing")) {
      a.body.setScale(1).setAngle(0);
      if (action === "swing_cone") {
        tw.add({ targets: a.body, x: face.x * 7, y: face.y * 5, angle: face.x >= 0 ? 16 : -16, duration: 90, yoyo: true, hold: 60, ease: "Quad.easeOut" });
      } else {
        tw.add({ targets: a.body, scaleX: -1, duration: 90, yoyo: true, repeat: 1, ease: "Sine.easeInOut" });
        this.dustRing(a.root.x, a.root.y);
      }
      audio.play("swing" as SfxName, { volume: 0.5, detune: -500 });
    } else {
      // Back to rest (up again after being knocked down).
      tw.add({ targets: a.body, angle: 0, x: 0, y: 0, scaleX: 1, scaleY: 1, duration: prev === "down" ? 420 : 200, ease: "Back.easeOut" });
      if (prev === "down") this.sparkles(a.root.x, a.root.y - 10, 0xfff3c4, 6);
    }
  }

  private drawTelegraph(a: MobAvatar, now: number) {
    const g = a.tele;
    g.clear();
    const s = a.state;
    if (!s.telegraph || s.teleAt <= now - 50) return;
    const span = Math.max(1, s.teleAt - s.teleStart);
    const t = Phaser.Math.Clamp((now - s.teleStart) / span, 0, 1);
    const pulse = 0.5 + 0.5 * Math.sin(now / 70);
    const face = aimDirection({ x: s.faceX / 100, y: s.faceY / 100 });
    const angle = Math.atan2(face.y, face.x);
    const half = ((s.telegraph === "cone" ? s.teleArc : 360) / 2) * (Math.PI / 180);
    const x = s.x;
    const y = s.y;
    g.lineStyle(1, 0xff4a3a, 0.65 + 0.3 * pulse);
    g.fillStyle(0xff2a1a, 0.14);
    if (s.telegraph === "circle") {
      g.fillCircle(x, y, s.teleReach);
      g.strokeCircle(x, y, s.teleReach);
      g.fillStyle(0xff3a20, 0.32);
      g.fillCircle(x, y, s.teleReach * t);
    } else {
      g.slice(x, y, s.teleReach, angle - half, angle + half, false);
      g.fillPath();
      g.strokePath();
      g.fillStyle(0xff3a20, 0.32);
      g.slice(x, y, s.teleReach * t, angle - half, angle + half, false);
      g.fillPath();
    }
  }

  private drawHpBar(a: MobAvatar) {
    const g = a.hpBar;
    g.clear();
    if (a.barAlpha <= 0.01) return;
    const w = 18;
    const frac = Phaser.Math.Clamp(a.hp / Math.max(1, a.maxHp), 0, 1);
    g.fillStyle(0x000000, 0.6 * a.barAlpha).fillRect(-w / 2 - 1, -27, w + 2, 4);
    g.fillStyle(frac > 0.5 ? 0x7fc85a : frac > 0.25 ? 0xe0b440 : 0xd2503c, a.barAlpha).fillRect(-w / 2, -26, w * frac, 2);
  }

  // ------------------------------------------------------------------ helpers
  private myState(): FighterView | undefined {
    return this.playerState(this.host.room.sessionId);
  }

  private playerState(id: string): FighterView | undefined {
    const players = (this.host.room.state as { players?: { get(id: string): FighterView | undefined } } | undefined)?.players;
    return players?.get(id);
  }

  private isDownedMe(): boolean {
    return (this.myState()?.downedUntil ?? 0) > 0;
  }

  private positionOf(id: string, mob: boolean): Vec2 | null {
    if (mob) {
      const a = this.mobs.get(id);
      return a ? { x: a.root.x, y: a.root.y } : null;
    }
    const v = this.host.avatar(id);
    return v ? v.feet : null;
  }

  /** The nearest thing you could hurt: mobs, and players only where both of you are in lawless land. */
  private nearestTarget(me: Vec2, range = AUTO_AIM_RANGE): { pos: Vec2 } | null {
    let best: { pos: Vec2; d: number } | null = null;
    const mapName = this.host.mapName();
    for (const a of this.mobs.values()) {
      if (a.state.map !== mapName || a.action === "down") continue;
      const d = Math.hypot(a.state.x - me.x, a.state.y - me.y);
      if (d < range && (!best || d < best.d)) best = { pos: { x: a.state.x, y: a.state.y - 6 }, d };
    }
    const map = this.host.map();
    const myZone = dangerAt(map, me.x, me.y);
    if (myZone === "lawless") {
      const players = (this.host.room.state as { players?: { forEach(cb: (p: FighterView, id: string) => void): void } }).players;
      players?.forEach((p, id) => {
        if (id === this.host.room.sessionId || p.downedUntil > 0 || p.map !== mapName) return;
        if (!canHurtPlayer(myZone, dangerAt(map, p.x, p.y))) return;
        const d = Math.hypot(p.x - me.x, p.y - me.y);
        if (d < range && (!best || d < best.d)) best = { pos: { x: p.x, y: p.y - 6 }, d };
      });
    }
    return best;
  }

  private findReviveTarget(players: { forEach(cb: (p: FighterView, id: string) => void): void }) {
    const me = this.host.myPosition();
    let found: { sid: string; pid: string; name: string; d: number } | null = null;
    if (me && !this.isDownedMe()) {
      players.forEach((p, id) => {
        if (id === this.host.room.sessionId || p.downedUntil <= 0 || p.map !== this.host.mapName()) return;
        const d = Math.hypot(p.x - me.x, p.y - me.y);
        if (d <= REVIVE_RANGE - 2 && (!found || d < found.d)) found = { sid: id, pid: p.pid, name: p.name, d };
      });
    }
    const f = found as { sid: string; pid: string; name: string } | null;
    this.reviveTarget = f;
    this.ui.setRevive(f ? f.name : null, this.myState()?.action === "reviving");
  }

  private updateDanger(me: Vec2) {
    const level = dangerAt(this.host.map(), me.x, me.y);
    if (level === this.danger) return;
    const first = this.danger === null;
    this.danger = level;
    this.ui.setDanger(level, !first);
  }

  // ------------------------------------------------------------------ effects (all small, all tweened)
  private swingArc(x: number, y: number, face: Vec2, move: Move | null, step: number) {
    const g = this.scene.add.graphics().setDepth(DEPTH_FX - 2);
    const angle = Math.atan2(face.y, face.x);
    const reach = move ? Math.max(12, move.reach - 6) : 16;
    const arcDeg = move ? Math.min(170, move.arc) : 90;
    const half = (arcDeg / 2) * (Math.PI / 180);
    const dir = step % 2 === 1 ? -1 : 1;
    const thrust = move ? move.arc <= 60 : false;
    const colour = move?.type === "slash" || move?.type === "pierce" ? 0xeaf2ff : 0xffffff;
    const width = move && move.damage >= 14 ? 3 : 2;
    const state = { t: 0 };
    this.scene.tweens.add({
      targets: state,
      t: 1,
      duration: thrust ? 120 : move && move.damage >= 14 ? 220 : 150,
      ease: "Quad.easeOut",
      onUpdate: () => {
        g.clear();
        g.lineStyle(width, colour, 0.85 * (1 - state.t * 0.6));
        if (thrust) {
          g.lineBetween(x + face.x * 4, y + face.y * 4, x + face.x * reach * state.t, y + face.y * reach * state.t);
          return;
        }
        const a0 = angle - half * dir;
        const a1 = a0 + 2 * half * dir * state.t;
        g.beginPath();
        g.arc(x, y, reach * (0.7 + 0.3 * state.t), Math.min(a0, a1), Math.max(a0, a1), false);
        g.strokePath();
      },
      onComplete: () => this.scene.tweens.add({ targets: g, alpha: 0, duration: 90, onComplete: () => g.destroy() }),
    });
  }

  private afterimages(view: CharacterView) {
    for (let i = 0; i < 3; i++) {
      this.scene.time.delayedCall(i * 60, () => {
        const ghost = this.scene.add.ellipse(view.feet.x, view.feet.y - 6, 9, 12, 0xcfe0ff, 0.35).setDepth(view.root.depth - 0.4);
        this.scene.tweens.add({ targets: ghost, alpha: 0, scale: 0.6, duration: 260, onComplete: () => ghost.destroy() });
      });
    }
    this.dustRing(view.feet.x, view.feet.y);
  }

  private damageNumber(x: number, y: number, amount: number, colour: string, big: boolean) {
    const t = this.scene.add
      .text(snap(x + (Math.random() - 0.5) * 8), snap(y), String(amount), {
        fontFamily: "Georgia, serif",
        fontSize: big ? "13px" : "10px",
        fontStyle: "bold",
        color: colour,
        stroke: "#000000",
        strokeThickness: 3,
      })
      .setOrigin(0.5)
      .setDepth(DEPTH_FX)
      .setResolution(WORLD_ZOOM)
      .setScale(0.4);
    this.scene.tweens.add({ targets: t, scale: big ? 1.25 : 1, duration: 120, ease: "Back.easeOut" });
    this.scene.tweens.add({ targets: t, y: y - 16, alpha: 0, delay: 350, duration: 650, ease: "Sine.easeIn", onComplete: () => t.destroy() });
  }

  private floatText(id: string, text: string, colour: string, size = 10) {
    const pos = this.positionOf(id, this.mobs.has(id));
    if (!pos) return;
    const t = this.scene.add
      .text(snap(pos.x), snap(pos.y - 26), text, { fontFamily: "system-ui, sans-serif", fontSize: `${size}px`, fontStyle: "bold", color: colour, stroke: "#000000", strokeThickness: 3 })
      .setOrigin(0.5)
      .setDepth(DEPTH_FX)
      .setResolution(WORLD_ZOOM)
      .setAlpha(0);
    this.scene.tweens.add({ targets: t, alpha: 1, y: pos.y - 32, duration: 160, ease: "Quad.easeOut" });
    this.scene.tweens.add({ targets: t, alpha: 0, y: pos.y - 42, delay: 800, duration: 500, onComplete: () => t.destroy() });
  }

  private spark(x: number, y: number, colour: number, n: number) {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.4;
      const p = this.scene.add.rectangle(x, y, 1.5, 1.5, colour).setDepth(DEPTH_FX - 1);
      this.scene.tweens.add({ targets: p, x: x + Math.cos(a) * (8 + Math.random() * 6), y: y + Math.sin(a) * (8 + Math.random() * 6), alpha: 0, duration: 260 + Math.random() * 120, ease: "Quad.easeOut", onComplete: () => p.destroy() });
    }
  }

  private straw(x: number, y: number, n: number) {
    for (let i = 0; i < n; i++) {
      const p = this.scene.add.rectangle(x, y, 2.5, 1, Math.random() < 0.5 ? 0xe8c86a : 0xc9a24a).setDepth(DEPTH_FX - 1).setAngle(Math.random() * 180);
      this.scene.tweens.add({
        targets: p,
        x: x + (Math.random() - 0.5) * 22,
        y: y + 6 + Math.random() * 8,
        angle: p.angle + 180,
        alpha: 0,
        duration: 500 + Math.random() * 300,
        ease: "Quad.easeOut",
        onComplete: () => p.destroy(),
      });
    }
  }

  private sparkles(x: number, y: number, colour: number, n: number) {
    for (let i = 0; i < n; i++) {
      const p = this.scene.add.rectangle(x + (Math.random() - 0.5) * 14, y + (Math.random() - 0.5) * 8, 1.5, 1.5, colour).setDepth(DEPTH_FX - 1);
      this.scene.tweens.add({ targets: p, y: p.y - 10 - Math.random() * 8, alpha: 0, delay: i * 40, duration: 600, onComplete: () => p.destroy() });
    }
  }

  private dustRing(x: number, y: number) {
    const ring = this.scene.add.ellipse(x, y + 2, 8, 3).setStrokeStyle(1, 0xd9c7a0, 0.8).setDepth(DEPTH_TELE + 0.05);
    this.scene.tweens.add({ targets: ring, scaleX: 3, scaleY: 3, alpha: 0, duration: 380, ease: "Quad.easeOut", onComplete: () => ring.destroy() });
  }

  /** Little stars circling a stunned head. */
  private stunStars(holder: { stars: number }, x: number, y: number, deltaMs: number) {
    holder.stars -= deltaMs;
    if (holder.stars > 0) return;
    holder.stars = 260;
    const t = this.scene.add.text(x, y, "✦", { fontFamily: "serif", fontSize: "7px", color: "#fff36b", stroke: "#000000", strokeThickness: 2 }).setOrigin(0.5).setDepth(DEPTH_FX).setResolution(WORLD_ZOOM);
    const st = { a: Math.random() * Math.PI * 2 };
    this.scene.tweens.add({
      targets: st,
      a: st.a + Math.PI * 2,
      duration: 700,
      onUpdate: () => t.setPosition(x + Math.cos(st.a) * 6, y + Math.sin(st.a) * 2),
      onComplete: () => t.destroy(),
    });
  }

  destroy() {
    for (const r of this.racks) r.destroy();
    for (const sh of this.shots.values()) sh.obj.destroy();
    this.shots.clear();
    for (const a of this.mobs.values()) {
      a.root.destroy();
      a.tele.destroy();
      a.label.destroy();
    }
    this.mobs.clear();
    for (const fx of this.fx.values()) fx.shield?.destroy();
    this.fx.clear();
  }

  /** The map changed (a door): mobs of the old map go away until the server sends the new ones. */
  clearMobs() {
    for (const a of this.mobs.values()) {
      a.root.destroy();
      a.tele.destroy();
      a.label.destroy();
    }
    this.mobs.clear();
  }
}

function round2(v: number) {
  return Math.round(v * 100) / 100;
}

/** A round wooden shield held in front (drawn on the side you face). */
function drawShield(g: Phaser.GameObjects.Graphics, x: number, y: number, face: Vec2) {
  g.clear();
  const sx = x + face.x * 6;
  const sy = y + face.y * 4;
  g.fillStyle(0x6e4a2c, 1).fillEllipse(sx, sy, 7, 9);
  g.lineStyle(1, 0xc9b894, 1).strokeEllipse(sx, sy, 7, 9);
  g.fillStyle(0xd9c7a0, 1).fillCircle(sx, sy, 1.2);
}

/** A straw training dummy on a post (drawn in code; feet at 0,0). */
function drawDummy(scene: Phaser.Scene): Phaser.GameObjects.Graphics {
  const g = scene.add.graphics();
  g.fillStyle(0x5a3b22, 1).fillRect(-1, -8, 2, 9); // post
  g.fillStyle(0x4a2f1a, 1).fillRect(-4, 0, 8, 1.5); // base
  g.fillStyle(0xd8b45a, 1).fillRoundedRect(-4, -17, 8, 10, 2); // straw body
  g.fillStyle(0xb8923e, 1).fillRect(-4, -13, 8, 1).fillRect(-4, -10, 8, 1); // ropes
  g.fillStyle(0x6e4a2c, 1).fillRect(-7, -15, 14, 1.5); // arms
  g.fillStyle(0xe4cfa0, 1).fillCircle(0, -20, 3.2); // sack head
  g.fillStyle(0x8a2b1a, 1).fillCircle(0, -14, 1.6); // target mark
  g.lineStyle(0.6, 0xa07a40, 1).strokeCircle(0, -20, 3.2);
  return g;
}

/** A sparring scarecrow: hat, patched shirt, stick arms (drawn in code; feet at 0,0). */
function drawScarecrow(scene: Phaser.Scene): Phaser.GameObjects.Graphics {
  const g = scene.add.graphics();
  g.fillStyle(0x5a3b22, 1).fillRect(-1, -6, 2, 7); // pole
  g.fillStyle(0x7a5232, 1).fillRect(-8, -16, 16, 1.5); // arm stick
  g.fillStyle(0xe8c86a, 1).fillTriangle(-9, -16, -7, -13, -10, -13).fillTriangle(9, -16, 7, -13, 10, -13); // straw hands
  g.fillStyle(0x4f6e8c, 1).fillRoundedRect(-4.5, -18, 9, 12, 1.5); // shirt
  g.fillStyle(0x9a5a3a, 1).fillRect(-3, -12, 3, 3); // patch
  g.fillStyle(0xe8c86a, 1).fillRect(-4, -7, 1.5, 2).fillRect(2.5, -7, 1.5, 2); // straw tufts
  g.fillStyle(0xe4cfa0, 1).fillCircle(0, -21, 3.4); // head
  g.fillStyle(0x3b2a1a, 1).fillRect(-1.6, -22, 1, 1).fillRect(0.8, -22, 1, 1); // stitched eyes
  g.fillStyle(0x6b4a2a, 1).fillRect(-5.5, -24, 11, 1.5).fillRect(-3, -27.5, 6, 3.8); // hat
  return g;
}

/** How each move swings the weapon in hand. */
const WEAPON_STYLE: Record<string, Parameters<CharacterView["swingWeapon"]>[0]> = {
  jab: "punch", cross: "punch", haymaker: "punch", sweep: "spin", ironfist: "punch",
  slash1: "slash", slash2: "backslash", thrust: "thrust", bash: "bash", whirlwind: "spin",
  shot: "shoot", powershot: "shoot", volley: "shoot",
  firebolt: "cast", frostnova: "cast", fireball: "cast",
};

function findMove(id: string): Move | undefined {
  for (const w of Object.values(WEAPONS)) {
    const m = [...w.combo, ...w.specials].find((x) => x.id === id);
    if (m) return m;
  }
  return undefined;
}

/** The move behind a player's action ("attack2", "special1") with their weapon. */
function moveFor(weapon: string, action: string): Move | undefined {
  const w = WEAPONS[(weapon in WEAPONS ? weapon : "unarmed") as WeaponId];
  if (action.startsWith("special")) return w.specials[(Number(action.slice(7)) || 1) - 1];
  const step = (Number(action.slice(6)) || 1) - 1;
  return w.combo[step % w.combo.length];
}
