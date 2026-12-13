import Phaser from "phaser";
import type { Room } from "@colyseus/sdk";
import {
  DODGE,
  JUMP,
  ATTACK_MOVE_FACTOR,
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
import { DOOR_SIGNS } from "./three/sites";
import { drawAnvil, drawCampfire, drawGrave, drawMonster, drawMarketSign, drawQuestBoard, drawTent, drawTotem, drawWell, monsterLook, type MonsterLook, drawWorkbench, drawLoom, drawAlchemy, drawBrewery, drawJail, drawMillWheel, drawAltarGlow, drawDoorSign, BOSS_KINDS } from "./monsterArt";

/** Combat state the server sends for a player (loose: the server owns it). */
interface HitMessage {
  id: string;
  mob: boolean;
  amount: number;
  type: string;
  status: string | null;
  guarded: boolean;
  by?: string;
  /** The striker's skill tier (0–4), a special move, and whether this blow finished them. */
  tier?: number;
  heavy?: boolean;
  kill?: boolean;
}
interface ShotMessage {
  id: number;
  by: string;
  x: number;
  y: number;
  dx: number;
  dy: number;
  speed: number;
  range: number;
  look: string;
  tier?: number;
}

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
  /** Real monsters: their look, the drawing (flipped to face), smoothed position and walk cycle. */
  monster: MonsterLook | null;
  art: Phaser.GameObjects.Graphics | null;
  disp: Vec2;
  walk: number;
  leaving: boolean;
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
  /** The telegraph as last drawn (for the 3D view), in world pixels. */
  tele3d?: Telegraph3d | null;
}

/** A warning shape on the ground, for the 3D view. */
export interface Telegraph3d {
  kind: string;
  x: number;
  y: number;
  angle: number;
  half: number;
  reach: number;
  width: number;
  t: number;
}
/** A floating number or word, for the 3D view (world pixels). */
export interface FloatFx3d {
  text: string;
  colour: string;
  x: number;
  y: number;
  big: boolean;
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
/** Skill tiers (owner request: levels you can see): Apprentice green, Journeyman blue, Expert violet, Master gold. */
const TIER_COLOUR = [0xffffff, 0x9fe39a, 0x6fb8ff, 0xc77dff, 0xffd34d];
const TIER_NAME = ["", "Apprentice", "Journeyman", "Expert", "Master"];
const DEPTH_TELE = 2.4;

/**
 * Everything combat looks and sounds like on screen: mobs, red danger markers before
 * enemy attacks, swings, rolls, shields, hit flashes, damage numbers and the
 * downed pose. It sends only intentions ("attack toward here", "dodge", "guard");
 * the server decides what actually happens.
 */
/** What the sign over each door says (by where the door leads). */

/** Effect colours by damage type, shared with the 3D view: steel and fists are cream with a
 *  brown rim, then fire, frost and lightning. */
function fxPalette(type: string | undefined): { core: number; edge: number } {
  if (type === "fire") return { core: 0xffd27a, edge: 0xe0561e };
  if (type === "frost") return { core: 0xbfefff, edge: 0x3f8ec8 };
  if (type === "lightning") return { core: 0xfff36b, edge: 0x8a5a00 };
  return { core: 0xf3e6c8, edge: 0x5a4128 };
}

export class CombatView {
  private readonly mobs = new Map<string, MobAvatar>();
  private readonly fx = new Map<string, PlayerFx>();
  /** Last direction you walked or aimed (used to aim when nothing is near). */
  private facing: Vec2 = { x: 0, y: 1 };

  /** Which way I'm facing (the mini-map arrow). */
  facingDirection(): Vec2 {
    return this.facing;
  }
  private lockUntil = 0;
  /** Lock-on (owner request): where the character you locked onto is, if you can hurt them. */
  lockedAim: (() => Vec2 | null) | null = null;
  /** Just swung: walk slower until the server's state catches up. */
  private slowUntil = 0;
  private guarding = false;
  private danger: DangerLevel | null = null;
  private reviveTarget: { sid: string; pid: string; name: string } | null = null;
  private lastPos: Vec2 | null = null;
  /** Arrows and spells in flight (the server decides what they hit; we fly them). */
  private readonly shots = new Map<number, { obj: Phaser.GameObjects.Container; tween: Phaser.Tweens.Tween; look: string; trail: number; tier: number; glint: number }>();
  /** A hit-stop is running (impact frames don't stack). */
  private stopping = false;
  /** Weapon racks drawn for the current map. */
  private racks: { destroy(): void }[] = [];
  private racksMap = "";

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly host: CombatHost,
    private readonly ui: CombatUi,
  ) {
    const room = host.room;
    room.onMessage("swing", (m: { id: string; step: number; landed: boolean; tier?: number }) => this.onSwing(m));
    room.onMessage("hit", (m: HitMessage) => this.onHit(m));
    room.onMessage("dodged", (m: { id: string }) => this.floatText(m.id, "Dodged!", "#cfe0ff"));
    room.onMessage("parry", (m: { id: string; by?: string }) => this.onParry(m));
    room.onMessage("downed", (m: { id: string }) => this.onDowned(m.id));
    room.onMessage("revived", (m: { id: string; by: string }) => {
      this.floatText(m.id, "Back up!", "#9fe3c8");
      if (m.id === room.sessionId || m.by === room.sessionId) audio.play("confirm", { volume: 0.6 });
    });
    room.onMessage("shot", (m: ShotMessage) => this.onShot(m));
    room.onMessage("shotEnd", (m: { id: number; x: number; y: number; burst: number }) => this.onShotEnd(m));
    room.onMessage("levelUp", (m: { id: string; name: string; level: number }) => this.onLevelUp(m));
    // Monsters (task 2.6).
    room.onMessage("ambush", (m: { id: string }) => {
      this.floatText(m.id, "!", "#ff6a5a", 16);
      audio.play("hitHeavy", { volume: 0.4, detune: -700 });
    });
    room.onMessage("aggro", (m: { id: string }) => {
      const a = this.mobs.get(m.id);
      const me = this.host.myPosition();
      if (a && me && Math.hypot(a.state.x - me.x, a.state.y - me.y) < 160) this.floatText(m.id, "!", "#ffd84a", 13);
    });
    room.onMessage("healed", (m: { id: string; amount: number }) => {
      const a = this.mobs.get(m.id);
      if (!a) return;
      this.damageNumber(a.root.x, a.root.y - (a.monster?.height ?? 16) - 4, m.amount, "#8fe38a", false);
      this.sparkles(a.root.x, a.root.y - 8, 0x8fe38a, 10);
    });
    room.onMessage("evade", (m: { id: string }) => this.floatText(m.id, "Evade", "#c9d6e3", 9));
    room.onMessage("interrupted", (m: { id: string }) => {
      this.floatText(m.id, "Interrupted!", "#fff3c4", 11);
      audio.play("parry", { volume: 0.5, detune: -300 });
    });
    room.onMessage("phase", (m: { id: string; text: string }) => {
      const a = this.mobs.get(m.id);
      this.ui.announce(m.text);
      this.scene.cameras.main.flash(300, 200, 230, 255, false);
      this.scene.cameras.main.shake(300, 0.006);
      audio.play("thunderFar", { volume: 0.6 });
      if (a) this.sparkles(a.root.x, a.root.y - 20, 0xbfefff, 30);
    });
    room.onMessage("mobGone", (m: { id: string }) => {
      const a = this.mobs.get(m.id);
      if (a) a.leaving = true;
    });
    room.onMessage("loot", (m: { id: string; name: string; coins: number }) => {
      if (m.coins > 0) {
        const me = this.host.myPosition();
        if (me) this.coinBurst(me.x, me.y - 10, m.coins);
        audio.play("coins", { volume: 0.6 });
        this.ui.toast(`${m.name}: +${m.coins} coins`);
      }
    });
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
      } else if (m.reason === "busy" || m.reason === "stunned") {
        this.lockUntil = 0;
        this.slowUntil = 0;
      }
      else if (m.reason === "hands full") this.ui.toast("Put your own weapon in your bag first (🎒) to borrow one.");
      else if (m.reason === "no anvil") this.ui.toast("Mending needs an anvil — there's one by the inn.");
      else if (m.reason === "wrong slot") this.ui.toast("That doesn't go there.");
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
  private reachHintAt = 0;

  /** Attack toward a point (a tapped enemy), or auto-aim at the nearest target. */
  attack(at?: Vec2) {
    const me = this.host.myPosition();
    if (!me || this.isDownedMe()) return;
    const ranged = WEAPONS[this.myWeapon()].combo[0]!.kind === "projectile";
    const target = at ?? this.lockedAim?.() ?? this.nearestTarget(me, ranged ? 170 : AUTO_AIM_RANGE)?.pos;
    const aim = target ? aimDirection({ x: target.x - me.x, y: target.y - me.y }, this.facing) : this.facing;
    this.facing = aim;
    this.host.room.send("attack", { aim: { x: round2(aim.x), y: round2(aim.y) } });
    // Play-test: swings and firebolts that fell short gave no clue why. Say so.
    const move = WEAPONS[this.myWeapon()].combo[0]!;
    const reach = move.kind === "projectile" ? (move.projectile?.range ?? 140) : move.reach + 8;
    if (target && Math.hypot(target.x - me.x, target.y - me.y) > reach && performance.now() > this.reachHintAt) {
      this.reachHintAt = performance.now() + 2500;
      this.ui.toast(move.kind === "projectile" ? "Too far — your shot fades before it gets there. Step closer." : "Too far to hit — step right up to it.");
    }
    this.slowUntil = performance.now() + 260;
  }

  /** A weapon's special move (1 or 2), aimed like an attack. */
  special(slot: 1 | 2 | 3) {
    const me = this.host.myPosition();
    if (!me || this.isDownedMe()) return;
    const ranged = WEAPONS[this.myWeapon()].specials[slot - 1]!.kind === "projectile";
    const target = this.lockedAim?.() ?? this.nearestTarget(me, ranged ? 170 : AUTO_AIM_RANGE)?.pos;
    const aim = target ? aimDirection({ x: target.x - me.x, y: target.y - me.y }, this.facing) : this.facing;
    this.facing = aim;
    this.host.room.send("special", { slot, aim: { x: round2(aim.x), y: round2(aim.y) } });
    this.slowUntil = performance.now() + 300;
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

  /** Jump: just a hop (the server says if you can). */
  jump() {
    if (!this.host.myPosition() || this.isDownedMe()) return;
    this.host.room.send("jump", {});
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

  /** Floating numbers and words waiting for the 3D view (kept short; the 3D view takes them each frame). */
  private readonly fx3d: FloatFx3d[] = [];
  private push3d(f: FloatFx3d) {
    this.fx3d.push(f);
    if (this.fx3d.length > 30) this.fx3d.shift();
  }

  /** Where each monster is drawn right now, its health and what it's doing (for the 3D view). */
  /** Where each monster's body is on screen (so names don't get drawn over them). */
  bodies(): { x: number; y: number; h: number }[] {
    return [...this.mobs.values()].map((a) => ({ x: a.root.x, y: a.root.y, h: a.monster ? a.monster.height : 28 }));
  }

  /** Monster name labels (so the world can keep them from covering other labels). */
  labels(): Phaser.GameObjects.Text[] {
    return [...this.mobs.values()].map((a) => a.label);
  }

  mobSnapshot(): { id: string; kind: string; name: string; x: number; y: number; hp: number; bar: number; action: string; height: number }[] {
    return [...this.mobs.values()]
      .filter((m) => !m.leaving)
      .map((m) => ({ id: m.id, kind: m.kind, name: m.label.text, x: m.root.x, y: m.root.y, hp: Math.max(0, Math.min(1, m.hp / Math.max(1, m.maxHp))), bar: m.barAlpha, action: m.action, height: m.monster?.height ?? 16 }));
  }

  /** Everything else the 3D view draws from combat: warnings, flying shots, numbers, what each player is doing. */
  snapshot3d(): { telegraphs: Telegraph3d[]; shots: { x: number; y: number; look: string }[]; fx: FloatFx3d[]; actions: Map<string, string> } {
    const telegraphs: Telegraph3d[] = [];
    for (const m of this.mobs.values()) if (m.tele3d && !m.leaving) telegraphs.push(m.tele3d);
    const shots = [...this.shots.values()].map((s) => ({ x: s.obj.x, y: s.obj.y, look: s.look }));
    const fx = this.fx3d.splice(0);
    const actions = new Map<string, string>();
    for (const [id, f] of this.fx) actions.set(id, f.action);
    return { telegraphs, shots, fx, actions };
  }

  /** The monster under a tapped point, if any. */

  mobAt(p: Vec2): string | null {
    for (const m of this.mobs.values()) {
      if (m.state.map !== this.host.mapName() || m.action === "down") continue;
      if (Math.abs(p.x - m.state.x) <= 9 && p.y >= m.state.y - 22 && p.y <= m.state.y + 5) return m.id;
    }
    return null;
  }

  /** A monster's name, health and where it's drawn (for the lock-on card); null once it's gone. */
  mobInfo(id: string): { name: string; hp: number; maxHp: number; down: boolean; pos: Vec2; map: string } | null {
    const m = this.mobs.get(id);
    if (!m || m.leaving) return null;
    return { name: m.state.name || m.kind, hp: m.hp, maxHp: m.maxHp, down: m.action === "down", pos: { x: m.root.x, y: m.root.y }, map: m.state.map };
  }

  /** Monsters on this map within range, nearest first (Tab cycles through these). */
  enemiesNear(me: Vec2, range: number): string[] {
    const mapName = this.host.mapName();
    return [...this.mobs.values()]
      .filter((m) => m.state.map === mapName && m.action !== "down" && !m.leaving && Math.hypot(m.state.x - me.x, m.state.y - me.y) <= range)
      .sort((a, b) => Math.hypot(a.state.x - me.x, a.state.y - me.y) - Math.hypot(b.state.x - me.x, b.state.y - me.y))
      .map((m) => m.id);
  }

  /** Could I hurt that player right now (both of us in lawless land)? */
  canHurt(p: Vec2): boolean {
    const me = this.host.myPosition();
    if (!me) return false;
    const map = this.host.map();
    const mine = dangerAt(map, me.x, me.y);
    return mine === "lawless" && canHurtPlayer(mine, dangerAt(map, p.x, p.y));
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

  /** While rolling, stunned, reviving or downed, you don't walk. (Swinging only slows you.) */
  locked(): boolean {
    if (performance.now() < this.lockUntil) return true;
    const me = this.myState();
    if (!me) return false;
    return /^(dodge|downed|stunned|reviving)/.test(me.action);
  }

  /** Walking speed share: slower mid-swing (the server does the same). */
  moveFactor(): number {
    if (performance.now() < this.slowUntil) return ATTACK_MOVE_FACTOR;
    return /^(attack|special)/.test(this.myState()?.action ?? "") ? ATTACK_MOVE_FACTOR : 1;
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
      this.mobs.delete(id);
      a.tele.destroy();
      a.label.destroy();
      if (a.monster && (a.leaving || a.action === "die")) {
        // Slinks off at dawn / its body fades away.
        if (a.leaving) this.sparkles(a.root.x, a.root.y - 6, a.monster.fade, 8);
        this.scene.tweens.add({ targets: a.root, alpha: 0, duration: 400, onComplete: () => a.root.destroy() });
      } else a.root.destroy();
    }

    const alive = new Set<string>();
    state.players.forEach((p, id) => {
      alive.add(id);
      if (p.weapon) this.host.avatar(id)?.setWeapon(p.weapon);
      this.host.avatar(id)?.setMount((p as { mount?: string }).mount ?? "");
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
      if (s.trail <= 0 && s.look !== "arrow" && s.look !== "spear" && s.look !== "dagger") {
        s.trail = 35;
        const ember = this.scene.add.circle(s.obj.x, s.obj.y, s.look === "fireball" ? 2 : 1.3, s.look === "wisp" ? 0xbfefff : 0xff8a2a, 0.7).setDepth(DEPTH_FX - 3);
        this.scene.tweens.add({ targets: ember, alpha: 0, scale: 0.3, y: ember.y - 3, duration: 300, onComplete: () => ember.destroy() });
      }
      // Skilled shots leave a sparkling trail in their tier's colour.
      if (s.tier > 0) {
        s.glint -= deltaMs;
        if (s.glint <= 0) {
          s.glint = 70 - s.tier * 10;
          const g = this.scene.add.rectangle(s.obj.x + (Math.random() - 0.5) * 3, s.obj.y + (Math.random() - 0.5) * 3, 1.5, 1.5, TIER_COLOUR[s.tier]!).setDepth(DEPTH_FX - 3);
          this.scene.tweens.add({ targets: g, alpha: 0, y: g.y + 2, duration: 260 + s.tier * 60, onComplete: () => g.destroy() });
        }
      }
    }
    const now = this.host.serverNow();
    // Only the nearest monster shows its name (a swarm would bury you in labels).
    let nearest: MobAvatar | null = null;
    if (me) {
      let best = 90;
      for (const a of this.mobs.values()) {
        const d = Math.hypot(a.state.x - me.x, a.state.y - me.y);
        if (d < best && a.action !== "die") {
          best = d;
          nearest = a;
        }
      }
    }
    for (const a of this.mobs.values()) {
      if (a.monster) this.moveMonster(a, deltaMs);
      else a.root.setPosition(snap(a.state.x), snap(a.state.y)).setDepth(a.state.y);
      a.label.setPosition(snap(a.root.x), snap(a.root.y - (a.monster ? a.monster.height + 10 : 34)));
      this.drawTelegraph(a, now);
      // Health bar: shows when hurt, fades after a while.
      a.barAlpha = Math.max(a.hp < a.maxHp ? 0.8 : 0, a.barAlpha - deltaMs / 2500);
      this.drawHpBar(a);
      const near = a === nearest;
      a.label.setAlpha(Phaser.Math.Linear(a.label.alpha, near ? 1 : 0, 0.15));
      if (a.action === "stunned" || a.state.statuses.includes("stun")) this.stunStars(a, a.root.x, a.root.y - (a.monster ? a.monster.height + 4 : 26), deltaMs);
    }
    this.updateBoss(me);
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
    // Knocked down: fallen over on the ground. In bed: tucked in, head on the pillow.
    view.setLying(action === "downed" || action === "lying", action === "lying");
    // Chairs, pews and campfires (owner request): sit down, turned toward the fire.
    view.setSitting(action === "sitting" || action === "sittingFire", action === "sitting" && p.faceY < 0);
    if (action === "sittingFire") view.faceFor(p.faceX / 100);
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
    } else if (action === "jump") {
      view.hop(JUMP.height, JUMP.durationMs);
      if (id === this.host.room.sessionId) audio.play("cloth", { volume: 0.45, detune: 300 });
    } else if (action === "reviving") {
      this.sparkles(view.feet.x, view.feet.y - 8, 0x9fe3c8, 8);
    } else if (action === "" && prev === "downed") {
      this.sparkles(view.feet.x, view.feet.y - 6, 0xfff3c4, 10);
    }
  }

  /** A move resolved (the moment it hits): draw its arc or ring, and whoosh if it hit nothing. */
  private onSwing(m: { id: string; step: number; move?: string; landed: boolean; tier?: number }) {
    const view = this.host.avatar(m.id);
    const p = this.playerState(m.id);
    if (!view || !p) return;
    const face = aimDirection({ x: p.faceX / 100, y: p.faceY / 100 });
    const move = m.move ? findMove(m.move) : undefined;
    if (m.tier) this.tierAura(view.feet.x, view.feet.y, m.tier, !!move?.cooldownMs);
    if (move?.kind === "nova") this.novaRing(view.feet.x, view.feet.y, move);
    else if (move?.kind === "melee" || !move) this.swingArc(view.feet.x, view.feet.y - 5, face, move ?? null, m.step);
    if (move?.kind === "projectile") {
      audio.play(move.type === "fire" ? "swing" : "swing", { volume: 0.4, detune: move.type === "fire" ? -900 : 700 });
      return;
    }
    if (m.landed) return; // the hit sound plays instead
    audio.play("swing", { volume: m.step === 2 ? 0.6 : 0.45, detune: m.step === 2 ? -280 : m.step * 100 });
  }

  private onShot(m: ShotMessage) {
    const g = this.scene.add.graphics();
    if (m.look === "spear") {
      g.lineStyle(1, 0x8a6a42, 1).lineBetween(-9, 0, 4, 0);
      g.fillStyle(0xbfc6cc, 1).fillTriangle(4, -1.5, 4, 1.5, 7.5, 0);
    } else if (m.look === "dagger") {
      g.fillStyle(0xdfe6ee, 1).fillTriangle(-1, -1, -1, 1, 4, 0);
      g.fillStyle(0x6e4a2c, 1).fillRect(-3, -0.8, 2, 1.6);
    } else if (m.look === "wisp") {
      g.fillStyle(0x9fd8ff, 0.35).fillCircle(0, 0, 4.5);
      g.fillStyle(0xdff2ff, 1).fillCircle(0, 0, 2);
    } else if (m.look === "arrow") {
      g.lineStyle(1, 0x8a5a2c, 1).lineBetween(-5, 0, 2, 0);
      g.fillStyle(0xdfe6ee, 1).fillTriangle(2, -1.3, 2, 1.3, 4.5, 0);
      g.fillStyle(0xf3e6c8, 1).fillTriangle(-5, 0, -7, -1.5, -6, 0).fillTriangle(-5, 0, -7, 1.5, -6, 0);
    } else {
      const r = m.look === "fireball" ? 3.5 : 2.2;
      g.fillStyle(0xff7a1a, 0.35).fillCircle(0, 0, r * 2);
      g.fillStyle(0xffa63c, 1).fillCircle(0, 0, r);
      g.fillStyle(0xfff3c4, 1).fillCircle(0, 0, r * 0.45);
    }
    const tier = m.tier ?? 0;
    // Higher skill: bigger, brighter shots with a coloured halo.
    if (tier > 0) g.fillStyle(TIER_COLOUR[tier]!, 0.22 + tier * 0.05).fillCircle(0, 0, 3 + tier * 1.2);
    const obj = this.scene.add.container(m.x, m.y - 6, [g]).setDepth(DEPTH_FX - 2).setRotation(Math.atan2(m.dy, m.dx)).setScale(1 + tier * 0.15);
    if (m.look === "dagger") this.scene.tweens.add({ targets: g, angle: 360, duration: 220, repeat: -1 });
    else if (m.look !== "arrow" && m.look !== "spear") this.scene.tweens.add({ targets: g, scale: 1.25, duration: 120, yoyo: true, repeat: -1 });
    if (this.mobs.has(m.by)) audio.play("swing", { volume: 0.35, detune: 400 });
    const tween = this.scene.tweens.add({
      targets: obj,
      x: m.x + m.dx * m.range,
      y: m.y - 6 + m.dy * m.range,
      duration: (m.range / m.speed) * 1000,
      ease: "Linear",
    });
    this.shots.set(m.id, { obj, tween, look: m.look, trail: 0, tier, glint: 0 });
  }

  private onShotEnd(m: { id: number; x: number; y: number; burst: number }) {
    const s = this.shots.get(m.id);
    if (!s) return;
    this.shots.delete(m.id);
    s.tween.stop();
    s.obj.destroy();
    const x = m.x;
    const y = m.y - 6;
    if (s.look === "wisp") {
      this.sparkles(x, y, 0xbfefff, 6);
      audio.play("parry", { volume: 0.25, detune: 1400 });
      return;
    }
    if (s.look === "arrow" || s.look === "spear" || s.look === "dagger") {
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
    // Pixel motes circling the hands while a slow move winds up.
    const pal = fxPalette(move.type);
    const g = this.scene.add.graphics().setDepth(DEPTH_FX - 2);
    const state = { t: 0 };
    this.scene.tweens.add({
      targets: state,
      t: 1,
      duration: move.windupMs,
      onUpdate: () => {
        g.clear();
        const cx = view.feet.x;
        const cy = view.feet.y - 9;
        const r = 7 - 4 * state.t;
        for (let i = 0; i < 4; i++) {
          const a = state.t * 9 + (i / 4) * Math.PI * 2;
          const mx = Math.round(cx + Math.cos(a) * r);
          const my = Math.round(cy + Math.sin(a) * r * 0.7);
          g.fillStyle(pal.edge, 1).fillRect(mx - 2, my - 2, 4, 4);
          g.fillStyle(i === 0 ? 0xffffff : pal.core, 1).fillRect(mx - 1, my - 1, 2, 2);
        }
        const c = Math.round(1 + 2 * state.t);
        g.fillStyle(pal.core, 0.9).fillRect(Math.round(cx) - c, Math.round(cy) - c, c * 2, c * 2);
      },
      onComplete: () => g.destroy(),
    });
  }

  /** A ring all around you (whirlwind, leg sweep, frost nova): pixel squares rolling outward. */
  private novaRing(x: number, y: number, move: Move) {
    const pal = fxPalette(move.type);
    const g = this.scene.add.graphics().setDepth(DEPTH_TELE + 0.1);
    const state = { t: 0 };
    const n = 28;
    const draw = () => {
      g.clear();
      const r = 4 + (move.reach - 4) * (1 - (1 - state.t) * (1 - state.t));
      const alpha = state.t < 0.6 ? 1 : (1 - state.t) / 0.4;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + state.t * 0.8;
        const cx = Math.round(x + Math.cos(a) * r);
        const cy = Math.round(y - 2 + Math.sin(a) * r * 0.7);
        g.fillStyle(pal.edge, alpha).fillRect(cx - 2, cy - 2, 4, 4);
        g.fillStyle(i % 7 === 0 ? 0xffffff : pal.core, alpha).fillRect(cx - 1, cy - 1, 2, 2);
      }
    };
    draw();
    this.scene.tweens.add({ targets: state, t: 1, duration: 420, onUpdate: draw, onComplete: () => g.destroy() });
    if (move.type === "frost") {
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + 0.2;
        const shard = this.scene.add.rectangle(x, y - 2, 2, 5, i % 2 ? pal.core : 0xffffff).setStrokeStyle(1, pal.edge).setDepth(DEPTH_FX - 1);
        this.scene.tweens.add({ targets: shard, x: Math.round(x + Math.cos(a) * move.reach), y: Math.round(y - 4 + Math.sin(a) * move.reach * 0.7), alpha: 0, duration: 520, ease: "Quad.easeOut", onComplete: () => shard.destroy() });
      }
      audio.play("parry", { volume: 0.35, detune: 1200 });
    } else this.dustRing(x, y);
  }

  /** The weapon racks of this map (drawn in code: a frame holding a sword, shield, bow and staff). */
  private drawRacks() {
    for (const r of this.racks) r.destroy();
    this.racks = [];
    this.racksMap = this.host.mapName();
    let graves = 0;
    // Signs over doors into buildings (task 3.6a).
    for (const z of this.host.map().zones) {
      const sign = z.type === "door" ? DOOR_SIGNS[String(z.props.to)] : undefined;
      if (sign) this.racks.push(drawDoorSign(this.scene, z.x + z.width / 2, z.y - 30, sign));
    }
    for (const pt of this.host.map().points) {
      // Monster places (task 2.6).
      if (pt.type === "grave") this.racks.push(drawGrave(this.scene, pt.x, pt.y + 6, graves++));
      else if (pt.type === "tent_goblin" || pt.type === "tent_bandit") this.racks.push(drawTent(this.scene, pt.x, pt.y + 7, pt.type === "tent_goblin"));
      else if (pt.type === "campfire") this.racks.push(drawCampfire(this.scene, pt.x, pt.y + 4));
      else if (pt.type === "totem") this.racks.push(drawTotem(this.scene, pt.x, pt.y + 6));
      if (pt.type === "anvil") this.racks.push(drawAnvil(this.scene, pt.x, pt.y + 5));
      // Workshops (task 3.2).
      if (pt.type === "workbench") this.racks.push(drawWorkbench(this.scene, pt.x, pt.y + 6));
      if (pt.type === "jail") this.racks.push(drawJail(this.scene, pt.x, pt.y + 6));
      if (pt.type === "loom") this.racks.push(drawLoom(this.scene, pt.x, pt.y + 6));
      if (pt.type === "alchemy") this.racks.push(drawAlchemy(this.scene, pt.x, pt.y + 6));
      if (pt.type === "brewery") this.racks.push(drawBrewery(this.scene, pt.x, pt.y + 6));
      if (pt.type === "well") this.racks.push(drawWell(this.scene, pt.x, pt.y + 6));
      if (pt.type === "quest_board") this.racks.push(drawQuestBoard(this.scene, pt.x, pt.y + 6));
      // Task 3.6a: Millbrook's water wheel and the chapel altar's glow.
      if (pt.type === "mill_wheel") this.racks.push(drawMillWheel(this.scene, pt.x, pt.y));
      if (pt.type === "altar") this.racks.push(drawAltarGlow(this.scene, pt.x, pt.y));
      if (pt.type === "market") {
        const sign = drawMarketSign(this.scene, pt.x - 14, pt.y + 10);
        // The board sways a little in the breeze.
        this.scene.tweens.add({ targets: sign, angle: { from: -1.5, to: 1.5 }, duration: 1800, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
        this.racks.push(sign);
      }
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

  private onHit(m: HitMessage) {
    const pos = this.positionOf(m.id, m.mob);
    if (!pos) return;
    this.impact(m, pos);
    const from = m.by ? this.positionOf(m.by, this.mobs.has(m.by)) : null;
    const colour = TYPE_COLOUR[m.type] ?? "#ffffff";
    const meHurt = m.id === this.host.room.sessionId;
    this.damageNumber(pos.x, pos.y - 20, m.amount, m.guarded ? "#c9d6e3" : meHurt ? "#ff8a7a" : colour, m.amount >= 12);
    if (m.mob) {
      const a = this.mobs.get(m.id);
      if (a?.monster) {
        // Flinch away from the blow, flash white, and bits fly.
        const away = from && from.x > pos.x ? -1 : 1;
        if (a.art) {
          this.scene.tweens.add({ targets: a.art, x: away * (a.monster.heavy ? 1.5 : 3), duration: 60, yoyo: true, ease: "Quad.easeOut" });
          a.art.setAlpha(0.55);
          this.scene.time.delayedCall(70, () => a.art?.setAlpha(1));
        }
        this.spark(pos.x, pos.y - a.monster.height / 2, a.monster.bits, 6);
        audio.play((m.amount >= 12 ? "hitHeavy" : "hit") as SfxName, { volume: 0.55, detune: a.monster.heavy ? -400 : 0 });
      } else {
        if (a) {
          this.scene.tweens.add({ targets: a.body, angle: (from && from.x > pos.x ? -1 : 1) * 14, duration: 70, yoyo: true, ease: "Quad.easeOut" });
          this.straw(pos.x, pos.y - 10, 7);
        }
        audio.play((m.amount >= 12 ? "hitHeavy" : "hitStraw") as SfxName, { volume: 0.6 });
      }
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
    const training = m.kind === "scarecrow" || m.kind === "dummy";
    const look = training ? null : monsterLook(m.kind);
    const art = look ? drawMonster(this.scene, m.kind) : null;
    const body = this.scene.add.container(0, 0, [art ?? (m.kind === "scarecrow" ? drawScarecrow(this.scene) : drawDummy(this.scene))]);
    const shadow = this.scene.add.ellipse(0, look ? 0.5 : 2, look?.shadow ?? 14, look ? Math.max(4, look.shadow / 3) : 5, 0x000000, 0.3);
    const hpBar = this.scene.add.graphics();
    const root = this.scene.add.container(snap(m.x), snap(m.y), [shadow, body, hpBar]).setDepth(m.y);
    const label = this.scene.add
      .text(snap(m.x), snap(m.y - 30), m.name, { fontFamily: "system-ui, sans-serif", fontSize: "9px", color: "#e9d8b4", stroke: "#000000", strokeThickness: 3 })
      .setOrigin(0.5, 1)
      .setDepth(DEPTH_FX - 1)
      .setResolution(WORLD_ZOOM)
      .setAlpha(0);
    const tele = this.scene.add.graphics().setDepth(DEPTH_TELE);
    const a: MobAvatar = {
      id, kind: m.kind, root, body, hpBar, label, tele, seq: m.actionSeq, action: m.action, hp: m.hp, maxHp: m.maxHp, barAlpha: 0, stars: 0, state: m,
      monster: look, art, disp: { x: m.x, y: m.y }, walk: 0, leaving: false,
    };
    if (look?.spirit) {
      // The Hollow Stag glows and leaves drifting motes of light.
      const glow = this.scene.add.circle(0, -18, 22, 0x9fd8ff, 0.12).setBlendMode(Phaser.BlendModes.ADD);
      root.addAt(glow, 0);
      this.scene.tweens.add({ targets: glow, alpha: 0.3, scale: 1.15, duration: 1400, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
    }
    if (look && m.action === "emerge") this.monsterAction(a, "emerge", "");
    else if (look) {
      // Appearing (spawned, or came into view): fade in.
      root.setAlpha(0);
      this.scene.tweens.add({ targets: root, alpha: 1, duration: 300 });
      if (m.action === "die") this.monsterAction(a, "die", "");
    }
    return a;
  }

  /** Smooth movement between server updates, facing, and a walk/trot cycle. */
  private moveMonster(a: MobAvatar, deltaMs: number) {
    const s = a.state;
    const dx = s.x - a.disp.x;
    const dy = s.y - a.disp.y;
    const far = Math.hypot(dx, dy);
    if (far > 64) a.disp = { x: s.x, y: s.y };
    else {
      const k = 1 - Math.exp(-deltaMs / 55);
      a.disp.x += dx * k;
      a.disp.y += dy * k;
    }
    a.root.setPosition(snap(a.disp.x), snap(a.disp.y)).setDepth(a.disp.y);
    const moving = far > 0.6 && a.action !== "die";
    const look = a.monster!;
    if (a.art) {
      // Face the way it's looking (drawn facing right).
      const fx = s.faceX / 100;
      if (Math.abs(fx) > 0.15) a.art.scaleX = Math.abs(a.art.scaleX) * (fx < 0 ? -1 : 1);
      if (moving) {
        a.walk += deltaMs * (look.heavy ? 0.009 : look.beast ? 0.022 : 0.016);
        a.art.y = -Math.abs(Math.sin(a.walk)) * (look.heavy ? 1.2 : 1.6);
        a.art.angle = Math.sin(a.walk) * (look.beast ? 2 : 4);
        // Winged things beat their wings and lift a little as they go (task 5.1).
        if (look.wings) {
          a.art.y -= 1.5 + Math.abs(Math.sin(a.walk * 1.7)) * 2.5;
          a.art.scaleY = 1 + Math.sin(a.walk * 3.4) * 0.06;
        }
      } else if (look.wings && a.action === "") {
        // Hovering in place: a slow wingbeat.
        a.walk += deltaMs * 0.006;
        a.art.y = -1.5 - Math.abs(Math.sin(a.walk)) * 2;
        a.art.angle = Phaser.Math.Linear(a.art.angle, 0, 0.2);
        a.art.scaleY = 1 + Math.sin(a.walk * 2) * 0.05;
      } else if (a.action === "") {
        // Breathing while standing.
        a.walk += deltaMs * 0.003;
        a.art.y = Phaser.Math.Linear(a.art.y, 0, 0.2);
        a.art.angle = Phaser.Math.Linear(a.art.angle, 0, 0.2);
        a.art.scaleY = 1 + Math.sin(a.walk) * 0.025;
      }
    }
    // Ashmaw smoulders: embers drift up off its back.
    if (a.kind === "elder_wyrm" && a.action !== "die" && Math.random() < deltaMs / 160) {
      const e = this.scene.add.circle(a.root.x + (Math.random() - 0.5) * 30, a.root.y - 14 - Math.random() * 14, 0.9, Math.random() < 0.5 ? 0xffa63c : 0xff5a1a, 0.9).setDepth(a.root.depth + 1).setBlendMode(Phaser.BlendModes.ADD);
      this.scene.tweens.add({ targets: e, y: e.y - 18 - Math.random() * 10, x: e.x + (Math.random() - 0.5) * 8, alpha: 0, duration: 900 + Math.random() * 600, onComplete: () => e.destroy() });
    }
    // A charge kicks up dust behind it.
    if (a.action === "dash" && Math.random() < deltaMs / 40) {
      const d = this.scene.add.circle(a.root.x, a.root.y, 2, 0xd9c7a0, 0.6).setDepth(a.root.depth - 1);
      this.scene.tweens.add({ targets: d, alpha: 0, scale: 2.2, duration: 380, onComplete: () => d.destroy() });
    }
  }

  /** Monster animations for each thing the server says it's doing. */
  private monsterAction(a: MobAvatar, action: string, prev: string) {
    const look = a.monster!;
    const art = a.art!;
    const tw = this.scene.tweens;
    tw.killTweensOf(art);
    tw.killTweensOf(a.body);
    const face = aimDirection({ x: a.state.faceX / 100, y: a.state.faceY / 100 });
    const x = a.root.x;
    const y = a.root.y;
    const heavyVol = look.heavy ? 0.7 : 0.45;
    if (action.startsWith("windup")) {
      const shape = action.slice(7);
      if (shape === "heal") {
        // Hands raised, a green glow gathering: hit it to interrupt!
        const glow = this.scene.add.circle(x, y - look.height, 2, 0x8fe38a, 0.8).setDepth(DEPTH_FX - 2).setBlendMode(Phaser.BlendModes.ADD);
        tw.add({ targets: glow, radius: 8, alpha: 0.25, duration: 1500, ease: "Sine.easeIn", onComplete: () => glow.destroy() });
        tw.add({ targets: art, scaleY: 1.1, duration: 400, yoyo: true, repeat: 1 });
        audio.play("page", { volume: 0.4, detune: 600 });
      } else if (shape === "circle") {
        // Rears up / crouches to slam.
        tw.add({ targets: art, scaleY: 0.82, scaleX: art.scaleX * 1.12, duration: 600, ease: "Sine.easeOut" });
      } else if (shape === "bolt") {
        // Draws back to throw / gathers a spell.
        tw.add({ targets: art, angle: art.scaleX > 0 ? -14 : 14, duration: 500, ease: "Sine.easeOut" });
        const casterGlow: Record<string, number> = { goblin_shaman: 0xffa63c, hollow_stag: 0x9fd8ff, cultist: 0xff7a2a, necromancer: 0x9affc8, elder_wyrm: 0xff5a1a, frost_giant: 0xbfe8ff, sea_serpent: 0x9fe8d8 };
        if (casterGlow[a.kind] !== undefined) {
          const glow = this.scene.add.circle(x + face.x * 6, y - look.height * 0.7, 1, casterGlow[a.kind], 0.9).setDepth(DEPTH_FX - 2).setBlendMode(Phaser.BlendModes.ADD);
          tw.add({ targets: glow, radius: 5, alpha: 0.3, duration: 700, onComplete: () => glow.destroy() });
        }
      } else {
        // Cone / charge: leans back, pawing the ground.
        tw.add({ targets: art, x: -face.x * 2.5, angle: art.scaleX > 0 ? -10 : 10, duration: 450, ease: "Sine.easeOut" });
        if (shape === "line") {
          for (let i = 0; i < 3; i++) this.scene.time.delayedCall(i * 220, () => this.dustRing(a.root.x - face.x * 4, a.root.y));
          audio.play("dodge", { volume: 0.35, detune: -800 });
        }
      }
      tw.add({ targets: a.body, x: 0.8, duration: 50, yoyo: true, repeat: 6, delay: 200 });
      if (look.heavy) audio.play("thud", { volume: 0.35, detune: -900 });
    } else if (action === "dash") {
      art.setAngle(0);
      tw.add({ targets: art, scaleX: art.scaleX * 1.18, scaleY: 0.9, duration: 90 });
      audio.play("dodge", { volume: heavyVol, detune: -500 });
    } else if (action.startsWith("swing")) {
      const shape = action.slice(6);
      art.setAngle(0).setScale(art.scaleX < 0 ? -1 : 1, 1).setPosition(0, 0);
      if (shape === "circle") {
        tw.add({ targets: art, y: -4, duration: 90, yoyo: true, ease: "Quad.easeOut" });
        this.dustRing(x, y);
        this.scene.time.delayedCall(60, () => this.dustRing(x, y));
        if (look.heavy) {
          const me = this.host.myPosition();
          if (me && Math.hypot(me.x - x, me.y - y) < 150) this.scene.cameras.main.shake(180, 0.006);
        }
        audio.play("thud", { volume: heavyVol + 0.1, detune: look.heavy ? -600 : 0 });
      } else if (shape === "heal") {
        tw.add({ targets: art, scaleY: 1.15, duration: 120, yoyo: true });
        audio.play("confirm", { volume: 0.35, detune: -300 });
      } else if (shape === "bolt") {
        tw.add({ targets: art, x: face.x * 3, angle: art.scaleX > 0 ? 10 : -10, duration: 90, yoyo: true, ease: "Quad.easeOut" });
        audio.play("swing", { volume: 0.4, detune: 300 });
      } else {
        // Bite / claw / slash: a quick lunge.
        tw.add({ targets: art, x: face.x * 6, y: face.y * 3, duration: 80, yoyo: true, hold: 50, ease: "Quad.easeOut" });
        audio.play("swing", { volume: heavyVol, detune: look.heavy ? -700 : -200 });
      }
    } else if (action === "die") {
      a.label.setAlpha(0);
      if (look.spirit) {
        // The stag dissolves into light.
        this.sparkles(x, y - 16, 0xbfefff, 40);
        tw.add({ targets: a.root, alpha: 0, duration: 1400, ease: "Sine.easeIn" });
        tw.add({ targets: art, y: -10, duration: 1400 });
        audio.play("jingleWelcome", { volume: 0.5 });
      } else if (a.kind === "ghoul") {
        // Crumbles to dust.
        tw.add({ targets: art, scaleY: 0.1, alpha: 0, duration: 700, ease: "Quad.easeIn" });
        this.spark(x, y - 6, look.fade, 14);
      } else {
        // Topples over.
        tw.add({ targets: art, angle: art.scaleX > 0 ? (look.beast ? 180 : -90) : look.beast ? -180 : 90, y: look.beast ? -look.height * 0.4 : -2, duration: 380, ease: "Bounce.easeOut" });
        tw.add({ targets: a.root, alpha: 0.6, delay: 600, duration: 700 });
        this.spark(x, y - 6, look.bits, 8);
        this.dustRing(x, y);
      }
      audio.play(look.heavy ? "hitHeavy" : "thud", { volume: 0.6, detune: look.heavy ? -800 : -200 });
    } else if (action === "emerge") {
      // Bursts out of hiding: from the mud, or out of the bushes.
      art.setScale(art.scaleX < 0 ? -1 : 1, 0.1);
      tw.add({ targets: art, scaleY: 1, duration: 260, ease: "Back.easeOut" });
      const muddy = a.kind === "bog_lurker";
      for (let i = 0; i < 10; i++) {
        const ang = (i / 10) * Math.PI * 2;
        const p = this.scene.add.circle(x, y - 2, 1.4, muddy ? 0x4a5a2a : 0x5a8a3a).setDepth(DEPTH_FX - 1);
        tw.add({ targets: p, x: x + Math.cos(ang) * 14, y: y - 6 + Math.sin(ang) * 6, alpha: 0, duration: 420, ease: "Quad.easeOut", onComplete: () => p.destroy() });
      }
      audio.play(muddy ? "hitStraw" : "cloth", { volume: 0.6, detune: -600 });
    } else if (action === "hide") {
      tw.add({ targets: a.root, alpha: 0, duration: 400 });
    } else if (action === "roar") {
      tw.add({ targets: art, scaleY: 1.2, duration: 180, yoyo: true, repeat: 2 });
      const ring = this.scene.add.circle(x, y - 10, 6).setStrokeStyle(2, 0xbfefff, 0.9).setDepth(DEPTH_TELE + 0.1);
      tw.add({ targets: ring, radius: 70, alpha: 0, duration: 700, ease: "Quad.easeOut", onComplete: () => ring.destroy() });
    } else if (action === "interrupted") {
      tw.add({ targets: art, angle: art.scaleX > 0 ? 12 : -12, duration: 80, yoyo: true, repeat: 1 });
    } else if (action === "flee") {
      this.floatText(a.id, "…!", "#e9d8b4", 9);
    } else {
      // Back to normal.
      tw.add({ targets: art, x: 0, y: 0, angle: 0, scaleY: 1, duration: prev === "dash" ? 160 : 200, ease: "Back.easeOut" });
      art.scaleX = art.scaleX < 0 ? -1 : 1;
      if (prev === "hide" || a.root.alpha < 1) tw.add({ targets: a.root, alpha: 1, duration: 250 });
    }
  }

  /** The Hollow Stag's health across the top of the screen while you're near it. */
  private updateBoss(me: Vec2 | null) {
    let boss: MobAvatar | null = null;
    if (me) {
      for (const a of this.mobs.values()) {
        const range = BOSS_KINDS[a.kind];
        if (!range || a.action === "die") continue;
        if (Math.hypot(a.state.x - me.x, a.state.y - me.y) < range) boss = a;
      }
    }
    this.ui.setBoss(boss ? { name: boss.state.name, hp: boss.hp, maxHp: boss.maxHp } : null);
  }

  /** Coins pop out and fly into your purse. */
  private coinBurst(x: number, y: number, coins: number) {
    const n = Math.min(10, 2 + Math.floor(coins / 4));
    for (let i = 0; i < n; i++) {
      const c = this.scene.add.circle(x, y, 1.6, 0xffd84a).setStrokeStyle(0.6, 0xa07a20).setDepth(DEPTH_FX);
      const ang = -Math.PI / 2 + (Math.random() - 0.5) * 2;
      this.scene.tweens.add({
        targets: c,
        x: x + Math.cos(ang) * (8 + Math.random() * 8),
        y: y + Math.sin(ang) * (8 + Math.random() * 6),
        duration: 220,
        delay: i * 30,
        ease: "Quad.easeOut",
        onComplete: () => this.scene.tweens.add({ targets: c, y: c.y + 10, alpha: 0, duration: 380, ease: "Quad.easeIn", onComplete: () => c.destroy() }),
      });
    }
    this.floatTextAt(x, y - 8, `+${coins}`, "#ffd84a", 11);
  }

  private floatTextAt(x: number, y: number, text: string, colour: string, size = 10) {
    this.push3d({ text, colour, x, y: y + 8, big: size >= 12 });
    const t = this.scene.add
      .text(snap(x), snap(y), text, { fontFamily: "system-ui, sans-serif", fontSize: `${size}px`, fontStyle: "bold", color: colour, stroke: "#000000", strokeThickness: 3 })
      .setOrigin(0.5)
      .setDepth(DEPTH_FX)
      .setResolution(WORLD_ZOOM);
    this.scene.tweens.add({ targets: t, y: y - 14, alpha: 0, delay: 600, duration: 600, onComplete: () => t.destroy() });
  }

  private mobAction(a: MobAvatar, action: string) {
    const prev = a.action;
    a.action = action;
    if (a.monster) return this.monsterAction(a, action, prev);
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
    a.tele3d = null;
    const s = a.state;
    if (!s.telegraph || s.teleAt <= now - 50) return;
    const span = Math.max(1, s.teleAt - s.teleStart);
    const t = Phaser.Math.Clamp((now - s.teleStart) / span, 0, 1);
    const pulse = 0.5 + 0.5 * Math.sin(now / 70);
    const face = aimDirection({ x: s.faceX / 100, y: s.faceY / 100 });
    const angle = Math.atan2(face.y, face.x);
    const half = ((s.telegraph === "cone" ? s.teleArc : 360) / 2) * (Math.PI / 180);
    const x = a.monster ? a.root.x : s.x;
    const y = a.monster ? a.root.y : s.y;
    a.tele3d = { kind: s.telegraph, x, y, angle, half, reach: s.teleReach, width: s.telegraph === "bolt" ? 6 : Math.max(8, s.teleArc), t };
    if (s.telegraph === "heal") {
      // A heal winding up: a green ring around the caster (hit it to interrupt).
      g.lineStyle(1, 0x8fe38a, 0.6 + 0.3 * pulse);
      g.strokeCircle(x, y, s.teleReach * (0.3 + 0.7 * t));
      return;
    }
    g.lineStyle(1, 0xff4a3a, 0.65 + 0.3 * pulse);
    g.fillStyle(0xff2a1a, 0.14);
    if (s.telegraph === "line" || s.telegraph === "bolt") {
      // A strip along the charge / throw: fills up as it's about to come.
      const w = s.telegraph === "bolt" ? 6 : Math.max(8, s.teleArc);
      const corners = (len: number) => {
        const nx = -face.y * (w / 2);
        const ny = face.x * (w / 2);
        return [
          new Phaser.Math.Vector2(x + nx, y + ny),
          new Phaser.Math.Vector2(x + face.x * len + nx, y + face.y * len + ny),
          new Phaser.Math.Vector2(x + face.x * len - nx, y + face.y * len - ny),
          new Phaser.Math.Vector2(x - nx, y - ny),
        ];
      };
      g.fillPoints(corners(s.teleReach), true);
      g.strokePoints(corners(s.teleReach), true);
      g.fillStyle(0xff3a20, 0.32);
      g.fillPoints(corners(s.teleReach * t), true);
      // Arrowhead at the far end.
      const tip = { x: x + face.x * s.teleReach, y: y + face.y * s.teleReach };
      g.fillStyle(0xff4a3a, 0.5 + 0.4 * pulse);
      g.fillTriangle(tip.x + face.x * 4, tip.y + face.y * 4, tip.x - face.y * 3, tip.y + face.x * 3, tip.x + face.y * 3, tip.y - face.x * 3);
      return;
    }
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
    // Just above the creature's head (never across its body), dark track, bright fill.
    const top = -(a.monster ? a.monster.height + 5 : 31);
    g.fillStyle(0x000000, 0.7 * a.barAlpha).fillRect(-w / 2 - 1, top, w + 2, 4);
    g.fillStyle(0x3a1a14, a.barAlpha).fillRect(-w / 2, top + 1, w, 2);
    g.fillStyle(frac > 0.5 ? 0x7fc85a : frac > 0.25 ? 0xe0b440 : 0xd2503c, a.barAlpha).fillRect(-w / 2, top + 1, Math.max(1, Math.round(w * frac)), 2);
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
  /** A move resolved (the moment it hits): its swing trail, drawn as chunky pixel squares
   *  (bright core, darker rim, white leading tip) in the damage type's colours — the same
   *  palette as the 3D view (art review 2026-12-11). */
  private swingArc(x: number, y: number, face: Vec2, move: Move | null, step: number) {
    const g = this.scene.add.graphics().setDepth(DEPTH_FX - 2);
    const angle = Math.atan2(face.y, face.x);
    const reach = move ? Math.max(12, move.reach - 6) : 16;
    const arcDeg = move ? Math.min(170, Math.max(100, move.arc)) : 110;
    const half = (arcDeg / 2) * (Math.PI / 180);
    const dir = step % 2 === 1 ? -1 : 1;
    const thrust = move ? move.arc <= 60 : false;
    const pal = fxPalette(move?.type);
    const big = !!move && move.damage >= 14;
    const px = big ? 3 : 2;
    const state = { t: 0 };
    const draw = () => {
      g.clear();
      const sweep = Math.min(1, state.t * 2.2); // sweep in quickly, then hold
      const alpha = state.t < 0.7 ? 1 : (1 - state.t) / 0.3;
      if (thrust) {
        // A tapered wedge from the hand: 3 px thick there, 1 px at the point, with a white tip.
        const len = Math.min(26, reach) * sweep;
        const steps = Math.max(2, Math.round(len));
        const nx = -face.y;
        const ny = face.x;
        for (let i = 0; i <= steps; i++) {
          const d = 4 + i;
          const w = Math.max(1, Math.round(3 - (2 * i) / steps));
          const cx = x + face.x * d;
          const cy = y + face.y * d;
          for (let j = -w; j <= w; j++) {
            const edge = Math.abs(j) === w;
            g.fillStyle(edge ? pal.edge : pal.core, alpha).fillRect(Math.round(cx + nx * j * 0.5), Math.round(cy + ny * j * 0.5), 1, 1);
          }
        }
        const tx = Math.round(x + face.x * (5 + steps));
        const ty = Math.round(y + face.y * (5 + steps));
        if (sweep >= 1)
          for (const [ox, oy] of [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2]] as const) g.fillStyle(0xffffff, alpha).fillRect(tx + ox, ty + oy, ox || oy ? 1 : 2, ox || oy ? 1 : 2);
        return;
      }
      const a0 = angle - half * dir;
      const n = Math.round(10 + reach / 3);
      const shown = Math.max(1, Math.round(n * sweep));
      const r = reach * (0.8 + 0.2 * sweep);
      for (let i = 0; i < shown; i++) {
        const a = a0 + 2 * half * dir * (i / (n - 1));
        const tip = i >= shown - 2;
        // (The ground is seen at a slant, so the arc is a little flatter than a circle.)
        const ox = Math.round(x + Math.cos(a) * r);
        const oy = Math.round(y + Math.sin(a) * r * 0.8);
        const ex = Math.round(x + Math.cos(a) * (r + px));
        const ey = Math.round(y + Math.sin(a) * (r + px) * 0.8);
        g.fillStyle(pal.edge, alpha).fillRect(ex - px / 2, ey - px / 2, px, px);
        const sz = px + (tip ? 1 : 0);
        g.fillStyle(tip ? 0xffffff : pal.core, alpha).fillRect(ox - sz / 2, oy - sz / 2, sz, sz);
      }
    };
    draw();
    this.scene.tweens.add({
      targets: state,
      t: 1,
      duration: thrust ? 260 : big ? 380 : 320,
      onUpdate: draw,
      onComplete: () => g.destroy(),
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
    this.push3d({ text: String(amount), colour, x, y: y + 20, big });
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
    this.push3d({ text, colour, x: pos.x, y: pos.y, big: size >= 12 });
    const t = this.scene.add
      .text(snap(pos.x), snap(pos.y - 26), text, { fontFamily: "system-ui, sans-serif", fontSize: `${size}px`, fontStyle: "bold", color: colour, stroke: "#000000", strokeThickness: 3 })
      .setOrigin(0.5)
      .setDepth(DEPTH_FX)
      .setResolution(WORLD_ZOOM)
      .setAlpha(0);
    this.scene.tweens.add({ targets: t, alpha: 1, y: pos.y - 32, duration: 160, ease: "Quad.easeOut" });
    this.scene.tweens.add({ targets: t, alpha: 0, y: pos.y - 42, delay: 800, duration: 500, onComplete: () => t.destroy() });
  }

  /**
   * Impact frames (owner request): big hits, specials and finishing blows freeze the action for a
   * blink, flash a star where they land and throw sparks in the striker's tier colour. Only the
   * striker and the one struck get the freeze and the shake; everyone nearby sees the flash.
   */
  private impact(m: HitMessage, pos: Vec2) {
    const me = this.host.room.sessionId;
    const mine = m.by === me;
    const involved = mine || m.id === me;
    const tier = m.tier ?? 0;
    const big = !!m.heavy || !!m.kill || m.amount >= 18;
    const y = pos.y - 10;
    if (big || tier >= 2) this.impactStar(pos.x, y, tier, big ? 1 : 0.7);
    if (tier > 0) this.spark(pos.x, y, TIER_COLOUR[tier]!, 2 + tier * 2);
    if (involved && (big || tier >= 3)) {
      this.hitStop(m.kill ? 120 + tier * 15 : m.heavy ? 70 + tier * 10 : 45);
      if (mine) this.scene.cameras.main.shake(m.kill ? 180 : 110, 0.0025 + tier * 0.001 + (m.kill ? 0.003 : 0));
    }
    if (m.kill && !m.guarded) this.finisher(pos, m.type, tier, mine);
  }

  /** Slow every animation to a crawl for a moment (the "weight" of a heavy blow). */
  private hitStop(ms: number) {
    if (this.stopping) return;
    this.stopping = true;
    const tw = this.scene.tweens;
    tw.timeScale = 0.08;
    window.setTimeout(() => {
      tw.timeScale = 1;
      this.stopping = false;
    }, ms);
  }

  /** A sharp white star where the blow lands, edged in the tier colour. */
  private impactStar(x: number, y: number, tier: number, size: number) {
    const g = this.scene.add.graphics().setPosition(x, y).setDepth(DEPTH_FX + 1);
    const r = (6 + tier * 2) * size;
    const edge = TIER_COLOUR[tier]!;
    for (const [len, col, w] of [[r, edge, 3], [r * 0.8, 0xffffff, 1.5]] as const) {
      g.lineStyle(w, col, 1);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI + Math.PI / 8;
        g.lineBetween(-Math.cos(a) * len, -Math.sin(a) * len * 0.8, Math.cos(a) * len, Math.sin(a) * len * 0.8);
      }
    }
    g.fillStyle(0xffffff, 1).fillCircle(0, 0, 2 + tier * 0.5);
    g.setScale(0.3);
    this.scene.tweens.add({ targets: g, scale: 1, alpha: { from: 1, to: 0 }, angle: 20, duration: 220, ease: "Quad.easeOut", onComplete: () => g.destroy() });
  }

  /** A swing or cast by someone skilled: a ring of light in their tier colour (specials glow bigger). */
  private tierAura(x: number, y: number, tier: number, special: boolean) {
    const col = TIER_COLOUR[tier]!;
    const ring = this.scene.add.ellipse(x, y, 10, 5).setStrokeStyle(1 + (tier >= 3 ? 1 : 0), col, 0.9).setDepth(y - 1);
    this.scene.tweens.add({ targets: ring, scaleX: special ? 3 + tier * 0.5 : 2 + tier * 0.3, scaleY: special ? 3 + tier * 0.5 : 2 + tier * 0.3, alpha: 0, duration: 320, ease: "Quad.easeOut", onComplete: () => ring.destroy() });
    const n = tier * (special ? 3 : 1);
    for (let i = 0; i < n; i++) {
      const p = this.scene.add.rectangle(x + (Math.random() - 0.5) * 12, y - Math.random() * 6, 1.5, 1.5, col).setDepth(DEPTH_FX - 1);
      this.scene.tweens.add({ targets: p, y: p.y - 8 - Math.random() * 10, alpha: 0, duration: 420 + Math.random() * 200, ease: "Sine.easeOut", onComplete: () => p.destroy() });
    }
  }

  /**
   * Finishing blows (owner request): each kind of attack ends a fight its own way: fire flares up,
   * frost shatters, lightning strikes from above, blades cross, fists send out a shockwave.
   * Expert and Master finishers add a golden second ring; Master flashes the whole screen for the striker.
   */
  private finisher(pos: Vec2, type: string, tier: number, mine: boolean) {
    const sc = this.scene;
    const x = pos.x;
    const y = pos.y - 8;
    const extra = 1 + tier * 0.35;
    const ring = (col: number, r: number, delay = 0) => {
      const c = sc.add.circle(x, pos.y, 3).setStrokeStyle(2, col, 1).setDepth(DEPTH_FX).setScale(1, 0.5);
      sc.tweens.add({ targets: c, radius: r, alpha: 0, duration: 420, delay, ease: "Quad.easeOut", onComplete: () => c.destroy() });
    };
    const flyBits = (col: number, n: number, dist: number, shape: "dot" | "shard" | "ember") => {
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        const d = dist * (0.5 + Math.random() * 0.7);
        const o = shape === "shard"
          ? sc.add.triangle(x, y, 0, 0, 2.5, 0, 1.2, 4, col).setAngle(Math.random() * 360)
          : sc.add.rectangle(x, y, shape === "ember" ? 1.6 : 2, shape === "ember" ? 1.6 : 2, col);
        o.setDepth(DEPTH_FX);
        sc.tweens.add({
          targets: o,
          x: x + Math.cos(a) * d,
          y: shape === "ember" ? y - d * 0.9 - Math.random() * 8 : y + Math.sin(a) * d * 0.7,
          angle: shape === "shard" ? `+=${180 + Math.random() * 180}` : 0,
          alpha: 0,
          duration: 450 + Math.random() * 250,
          ease: "Quad.easeOut",
          onComplete: () => o.destroy(),
        });
      }
    };
    switch (type) {
      case "fire": {
        const pillar = sc.add.ellipse(x, pos.y - 10, 10, 26, 0xff7a1a, 0.75).setDepth(DEPTH_FX);
        sc.tweens.add({ targets: pillar, scaleY: 1.6 * extra, scaleX: 0.4, alpha: 0, y: pos.y - 22, duration: 480, ease: "Quad.easeOut", onComplete: () => pillar.destroy() });
        flyBits(0xffa63c, Math.round(10 * extra), 18, "ember");
        flyBits(0xfff3c4, Math.round(4 * extra), 14, "ember");
        ring(0xff7a1a, 18 * extra);
        break;
      }
      case "frost": {
        const burst = sc.add.star(x, y, 6, 3, 10 * extra, 0xdff2ff, 0.9).setDepth(DEPTH_FX);
        sc.tweens.add({ targets: burst, scale: 1.5, alpha: 0, angle: 30, duration: 380, onComplete: () => burst.destroy() });
        flyBits(0x9fd8ff, Math.round(9 * extra), 22, "shard");
        ring(0xbfefff, 16 * extra);
        break;
      }
      case "lightning": {
        const bolt = sc.add.graphics().setDepth(DEPTH_FX + 1);
        let bx = x;
        let by = y - 90;
        bolt.lineStyle(3, 0xfff36b, 1).beginPath().moveTo(bx, by);
        while (by < y) {
          by = Math.min(y, by + 10 + Math.random() * 8);
          bx = x + (Math.random() - 0.5) * 10;
          bolt.lineTo(bx, by);
        }
        bolt.strokePath();
        sc.tweens.add({ targets: bolt, alpha: 0, duration: 260, delay: 60, onComplete: () => bolt.destroy() });
        flyBits(0xfff36b, Math.round(8 * extra), 20, "dot");
        ring(0xffffff, 20 * extra);
        if (mine) sc.cameras.main.flash(90, 255, 250, 200);
        break;
      }
      case "slash":
      case "pierce": {
        for (const ang of [-35, 35]) {
          const cut = sc.add.rectangle(x, y, 2, 2, 0xffffff).setDepth(DEPTH_FX + 1).setAngle(ang);
          sc.tweens.add({ targets: cut, width: 30 * extra, duration: 110, ease: "Quad.easeOut" });
          sc.tweens.add({ targets: cut, alpha: 0, delay: 140, duration: 220, onComplete: () => cut.destroy() });
        }
        flyBits(0xd23c2c, Math.round(6 * extra), 16, "dot");
        ring(0xffffff, 14 * extra);
        break;
      }
      default: {
        // Fists and clubs: a shockwave and a cloud of dust.
        ring(0xffe3a3, 22 * extra);
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2;
          const puff = sc.add.circle(x + Math.cos(a) * 4, pos.y + Math.sin(a) * 2, 3, 0xcdb894, 0.7).setDepth(pos.y + 1);
          sc.tweens.add({ targets: puff, x: x + Math.cos(a) * 16 * extra, y: pos.y + Math.sin(a) * 6, scale: 2, alpha: 0, duration: 520, ease: "Quad.easeOut", onComplete: () => puff.destroy() });
        }
        flyBits(0xffe3a3, Math.round(5 * extra), 14, "dot");
      }
    }
    if (tier >= 3) ring(0xffd34d, 30 * extra, 90);
    if (tier >= 3 && mine) this.floatTextAt(x, y - 14, `✦ ${TIER_NAME[tier]} finish ✦`, "#ffd34d", 11);
    if (tier >= 4 && mine && type !== "lightning") sc.cameras.main.flash(120, 255, 236, 170);
    audio.play("hitHeavy" as SfxName, { volume: 0.7, detune: -500 - tier * 100 });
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
