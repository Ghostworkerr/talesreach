import Phaser from "phaser";
import { WORLD_ZOOM } from "./display";
import { drawSteed, seatHeight } from "./steed";

/**
 * A character drawn as paper-doll pieces cut from one 16x16 image, so it can be
 * animated in code (the Kenney pack has no walk frames). Every offset is a whole
 * art pixel, so the pixel art stays crisp.
 *
 * Piece layout inside the 16x16 image (x, y, width, height):
 */
/** Just above the map's "Above" layer (WorldScene DEPTH.above = 100 000), where bed pillows are. */
const IN_BED_DEPTH = 100_000.5;

export const PIECES = {
  body: [3, 0, 10, 14],
  armL: [0, 6, 3, 8],
  armR: [13, 6, 3, 8],
  // Feet overlap the body's last row and are drawn in front, so steps are clearly visible.
  footL: [0, 13, 8, 3],
  footR: [8, 13, 8, 3],
} as const;
export type PieceName = keyof typeof PIECES;
/** Draw order, back to front. */
export const DRAW_ORDER: readonly PieceName[] = ["body", "armL", "armR", "footL", "footR"];
/** How far (art pixels) the swinging foot reaches forward/back when walking sideways. */
const REACH = 2;

/** Distance walked per full stride (two steps), in world pixels. */
const STRIDE = 32;
/** After this long without moving, the character settles into idle. */
const STOP_AFTER_MS = 90;
/** Idle breathing: one gentle dip every this many ms. */
export const BREATH_EVERY_MS = 2400;
const BREATH_DIP_MS = 450;
/** Sprite centre sits 4px above the character's ground point. */
const BODY_Y = -4;

const DUST_COLOUR = 0xd9caa9;
const SPLASH_COLOUR = 0xbfe0f5;

export type Pose = Record<PieceName, readonly [number, number]>;

/**
 * Walk pose for a point in the stride (phase 0..1, two steps per stride).
 * One foot swings (lifts up to 2px and, walking sideways, moves back to front)
 * while the other stays planted and slides back; the opposite arm swings up and
 * the body rises at mid-step. Shared by the world and the creator preview.
 */
export function walkPose(phase: number, sideways: boolean): Pose {
  const half = phase < 0.5 ? 0 : 1;
  const t = (phase * 2) % 1;
  const reach = sideways ? REACH : 0;
  const swingX = Math.round(-reach + 2 * reach * t);
  const plantX = -Math.round(swingX / 2);
  const swingY = t < 0.15 || t > 0.85 ? 0 : t < 0.3 || t > 0.7 ? -1 : -2;
  const bob = t > 0.3 && t < 0.7 ? -1 : 0;
  const armLift = t > 0.15 && t < 0.85 ? -1 : 0;
  const swing = half === 0 ? "footL" : "footR";
  const armUp = half === 0 ? "armR" : "armL";
  const pose: Record<PieceName, [number, number]> = {
    body: [0, bob],
    armL: [0, bob],
    armR: [0, bob],
    footL: [0, 0],
    footR: [0, 0],
  };
  pose[swing] = [swingX, swingY];
  pose[swing === "footL" ? "footR" : "footL"] = [plantX, 0];
  pose[armUp] = [0, bob + armLift];
  return pose;
}

/** Standing pose; `breath` dips the upper body one pixel. */
export function idlePose(breath: boolean): Pose {
  const b = breath ? 1 : 0;
  return { body: [0, b], armL: [0, b], armR: [0, b], footL: [0, 0], footR: [0, 0] };
}

/** Snap to whole screen pixels so the character and the world never shimmer against each other. */
export function snap(v: number): number {
  return Math.round(v * WORLD_ZOOM) / WORLD_ZOOM;
}

export class CharacterView {
  readonly root: Phaser.GameObjects.Container;
  private readonly flipper: Phaser.GameObjects.Container;
  private readonly pieces = {} as Record<PieceName, Phaser.GameObjects.Image>;
  private readonly shadow: Phaser.GameObjects.Ellipse;

  /** Wet ground (rain): footsteps splash instead of kicking up dust. */
  wet = false;
  /**
   * The last body gesture (a swing, a crouch, a nibble, a flinch) and which way they last turned
   * on purpose, so the 3D view plays the same moves as this 2D figure.
   */
  gesture: { kind: "swing" | "cast" | "crouch" | "bob" | "hurt"; at: number; ms: number } | null = null;
  faced: { dx: number; until: number } | null = null;
  private phase = 0;
  private stillFor = 0;
  private idleClock = Math.random() * BREATH_EVERY_MS;
  private lastX: number;
  private lastY: number;
  private lastHalf = 0;
  /** True when moving mostly left/right (feet scissor); false when moving up/down (feet lift in place). */
  private sideways = true;
  /** Extra offset from actions (lunges, knockback); tweened back to zero. */
  private readonly actionOffset = { x: 0, y: 0 };
  /** Lying on the ground (downed) or in bed. */
  private lying = false;
  /** Sitting on a chair or by a fire. */
  private sitting = false;
  /** The look as seen from behind (for chairs that face away from you), and whether it's showing. */
  private frontTexture: { key: string; frame?: number | string };
  private backTexture: { key: string; frame?: number | string } | null = null;
  private showingBack = false;
  private chairBack: Phaser.GameObjects.Image | null = null;
  /** Lying how: "" (up), "down" (knocked over) or "bed" (tucked in). */
  private lyingMode = "";
  private blanket: Phaser.GameObjects.Graphics | null = null;
  /** A roll or lunge sets the facing for a moment, whatever the movement says. */
  private faceLockUntil = 0;
  /** What's in hand (drawn in code at the right hand; a shield on the left arm). */
  private weapon = "unarmed";
  private readonly weaponArt: Phaser.GameObjects.Graphics;
  private readonly shieldArt: Phaser.GameObjects.Graphics;
  /** Riding (docs/MOUNTS_AND_KIN.md): the steed drawn under you, its kind and its gait. */
  private steed: Phaser.GameObjects.Graphics | null = null;
  private steedKind = "";
  private steedPhase = 0;
  private steedFrame = "";
  private steedSpeed = 0;

  /**
   * @param texture a 16x16 character image (see doll.ts), or a sheet key + frame.
   */
  constructor(
    private readonly scene: Phaser.Scene,
    texture: { key: string; frame?: number | string },
    x: number,
    y: number,
    isMe: boolean,
    /** Called on each footfall (used for footstep sounds). */
    private readonly onStep?: () => void,
  ) {
    this.lastX = x;
    this.lastY = y;
    this.frontTexture = texture;
    // A soft shadow; yours gets a light ring so you can find yourself.
    this.shadow = scene.add.ellipse(0, 3, 12, 5, isMe ? 0xfff3c4 : 0x000000, isMe ? 0.55 : 0.3);
    this.flipper = scene.add.container(0, 0);
    for (const name of DRAW_ORDER) {
      const [cx, cy, cw, ch] = PIECES[name];
      const img = scene.add.image(0, BODY_Y, texture.key, texture.frame).setCrop(cx, cy, cw, ch);
      this.pieces[name] = img;
      this.flipper.add(img);
    }
    // Hand items sit at the right hand; the shield over the left arm.
    this.shieldArt = scene.add.graphics().setPosition(-6, BODY_Y + 1);
    this.weaponArt = scene.add.graphics().setPosition(6, BODY_Y + 3);
    this.flipper.add([this.shieldArt, this.weaponArt]);
    this.root = scene.add.container(snap(x), snap(y), [this.shadow, this.flipper]);
    this.root.setDepth(y);
  }

  /** Swap the character image (e.g. a player changed their look). */
  setTexture(texture: { key: string; frame?: number | string }, back?: { key: string; frame?: number | string }) {
    this.frontTexture = texture;
    if (back) this.backTexture = back;
    if (this.showingBack && this.backTexture) texture = this.backTexture;
    for (const name of DRAW_ORDER) {
      const [cx, cy, cw, ch] = PIECES[name];
      this.pieces[name].setTexture(texture.key, texture.frame).setCrop(cx, cy, cw, ch);
    }
  }

  /** Move to the latest position and animate according to how far we moved. */
  update(x: number, y: number, dtMs: number) {
    const dx = x - this.lastX;
    const dy = y - this.lastY;
    const dist = Math.hypot(dx, dy);
    this.lastX = x;
    this.lastY = y;

    if (Math.abs(dx) > 0.01 && performance.now() > this.faceLockUntil && !this.lying) this.flipper.setScale(dx < 0 ? -1 : 1, 1);

    if (dist > 0.01) {
      this.stillFor = 0;
      this.sideways = Math.abs(dx) >= Math.abs(dy) * 0.5;
      this.phase = (this.phase + dist / STRIDE) % 1;
    } else {
      this.stillFor += dtMs;
    }

    if (this.steed) {
      this.ride(dist, dtMs, dx);
    } else if (this.lying) {
      this.applyPose(idlePose(false));
    } else if (this.stillFor < STOP_AFTER_MS) {
      const half = this.phase < 0.5 ? 0 : 1;
      // A foot just came down: kick up a little dust under it.
      if (half !== this.lastHalf) {
        this.dust(half === 0 ? 3 : -3);
        this.onStep?.();
        this.lastHalf = half;
      }
      this.applyPose(walkPose(this.phase, this.sideways));
      this.idleClock = 0;
    } else {
      this.phase = 0;
      this.lastHalf = 0;
      this.idleClock = (this.idleClock + dtMs) % BREATH_EVERY_MS;
      this.applyPose(idlePose(this.idleClock < BREATH_DIP_MS));
    }

    // In bed you're drawn over the whole bed, pillow included (the pillow is on the map's
    // "in front of people" layer at depth 100 000, which would hide your head).
    this.root.setPosition(snap(x + this.actionOffset.x), snap(y + this.actionOffset.y)).setDepth(this.lyingMode === "bed" ? IN_BED_DEPTH : y);
  }

  /** Get on (kind) or off ("") a mount: a hop, a puff of dust, and the steed appears under you. */
  setMount(kind: string) {
    if (kind === this.steedKind) return;
    const was = this.steedKind;
    this.steedKind = kind;
    if (!kind) {
      this.steed?.destroy();
      this.steed = null;
      this.flipper.y = 0;
      for (const n of ["footL", "footR"] as const) this.pieces[n].setVisible(true);
      this.shadow.setSize(12, 5);
      if (was) {
        this.hop(5, 260);
        this.dust(3);
        this.dust(-3);
      }
      return;
    }
    if (!this.steed) {
      this.steed = this.scene.add.graphics();
      this.root.addAt(this.steed, 1);
    }
    this.steedFrame = "";
    this.flipper.y = -seatHeight(kind) + 4;
    // Legs astride the saddle are hidden behind the steed's flank.
    for (const n of ["footL", "footR"] as const) this.pieces[n].setVisible(false);
    this.shadow.setSize(20, 6);
    this.hop(6, 300);
    this.dust(5);
    this.dust(-5);
    this.drawSteedFrame(0, 0);
  }

  get mount(): string {
    return this.steedKind;
  }

  /** Which way the figure faces: -1 left, 1 right. */
  get facing(): number {
    return this.flipper.scaleX < 0 ? -1 : 1;
  }

  private drawSteedFrame(moving: number, t: number) {
    if (!this.steed) return;
    const frame = `${this.steedKind}|${moving}|${Math.floor(this.steedPhase * 16)}|${moving ? 0 : Math.floor(t * 4)}`;
    if (frame === this.steedFrame) return;
    this.steedFrame = frame;
    drawSteed(this.steed, this.steedKind, this.steedPhase, moving, t);
  }

  /** Riding: the steed's gait follows how fast you're going; the rider sits, bobbing with it. */
  private ride(dist: number, dtMs: number, dx: number) {
    const v = dtMs > 0 ? (dist / dtMs) * 1000 : 0;
    this.steedSpeed += (v - this.steedSpeed) * Math.min(1, dtMs / 120);
    const moving = this.stillFor < STOP_AFTER_MS * 2 && this.steedSpeed > 6 ? (this.steedSpeed > 120 ? 2 : 1) : 0;
    if (moving) this.steedPhase = (this.steedPhase + dist / (moving === 2 ? 44 : 30)) % 1;
    if (this.steed) this.steed.scaleX = this.flipper.scaleX;
    const t = performance.now() / 1000;
    this.drawSteedFrame(moving, t);
    // Hooves on the ground: dust and a clop, twice a stride.
    const half = this.steedPhase < 0.5 ? 0 : 1;
    if (moving && half !== this.lastHalf) {
      this.dust(half === 0 ? 5 : -5);
      this.onStep?.();
      this.lastHalf = half;
    }
    const bob = moving === 0 ? 0 : moving === 1 ? (Math.sin(this.steedPhase * Math.PI * 4) > 0.3 ? -1 : 0) : Math.round(Math.sin(this.steedPhase * Math.PI * 2));
    const reins = moving ? 0 : 0;
    this.applyPose({ body: [0, bob], armL: [1, bob + reins], armR: [1, bob + reins], footL: [0, 0], footR: [0, 0] });
    void dx;
  }

  /** Turn to face left or right for a moment (attacks face the target, not the walking direction). */
  face(dx: number, holdMs = 350) {
    if (Math.abs(dx) < 0.05 || this.lying) return;
    this.flipper.setScale(dx < 0 ? -1 : 1, 1);
    this.faceLockUntil = performance.now() + holdMs;
    this.faced = { dx: Math.sign(dx), until: this.faceLockUntil };
  }

  /** A quick step into a swing (or a shove back from a hit), then back. */
  lunge(dx: number, dy: number, ms = 90) {
    this.scene.tweens.killTweensOf(this.actionOffset);
    this.scene.tweens.add({ targets: this.actionOffset, x: dx, y: dy, duration: ms, ease: "Quad.easeOut", yoyo: true, hold: 30 });
  }

  /** Little up-down bobs (eating: nibble, nibble). */
  bob(times: number, dy: number, ms: number) {
    this.gesture = { kind: "bob", at: performance.now(), ms: ms * times };
    this.scene.tweens.killTweensOf(this.actionOffset);
    this.actionOffset.y = 0;
    this.scene.tweens.add({ targets: this.actionOffset, y: dy, duration: ms / 2, ease: "Sine.easeInOut", yoyo: true, repeat: times - 1 });
  }

  /** Kneel down for a while (drinking, cooking, pitching a tent), then stand up. */
  crouch(ms: number) {
    this.gesture = { kind: "crouch", at: performance.now(), ms };
    this.scene.tweens.killTweensOf(this.flipper);
    this.scene.tweens.add({ targets: this.flipper, scaleY: 0.86, y: 2, duration: 160, ease: "Quad.easeOut", yoyo: true, hold: Math.max(0, ms - 320) });
  }

  /** A jump: up and down again, squashing a little on take-off and landing; the shadow stays put and shrinks. */
  hop(height: number, ms: number) {
    this.scene.tweens.killTweensOf(this.actionOffset);
    this.actionOffset.y = 0;
    this.scene.tweens.add({ targets: this.actionOffset, y: -height, duration: ms / 2, ease: "Quad.easeOut", yoyo: true });
    this.scene.tweens.add({ targets: this.shadow, scaleX: 0.7, scaleY: 0.7, duration: ms / 2, ease: "Quad.easeOut", yoyo: true });
  }

  /** A forward roll (dodge): one full turn of the body, in quarter-turn steps (a sprite turned
   *  by a whole right angle keeps its pixels crisp; anything in between smears them). */
  roll(dx: number, ms: number) {
    this.face(dx, ms);
    const dir = dx < 0 ? -1 : 1;
    this.scene.tweens.killTweensOf(this.flipper);
    this.flipper.setAngle(0);
    const turn = { t: 0 };
    this.scene.tweens.add({
      targets: turn,
      t: 1,
      duration: ms,
      onUpdate: () => this.flipper.setAngle(Math.min(3, Math.floor(turn.t * 4)) * 90 * dir),
      onComplete: () => this.flipper.setAngle(0),
    });
  }

  /** Spin on the spot (whirlwind, leg sweep): face down, side, away, other side — whole frames,
   *  no rotation, so the art stays crisp. */
  private spinFrames(ms: number) {
    const turn = { t: 0 };
    const startFlip = this.flipper.scaleX;
    const back = !!this.backTexture;
    const show = (away: boolean) => {
      if (!back || away === this.showingBack) return;
      this.showingBack = away;
      const t = away ? this.backTexture! : this.frontTexture;
      for (const name of DRAW_ORDER) {
        const [cx, cy, cw, ch] = PIECES[name];
        this.pieces[name].setTexture(t.key, t.frame).setCrop(cx, cy, cw, ch);
      }
    };
    this.scene.tweens.add({
      targets: turn,
      t: 1,
      duration: ms,
      onUpdate: () => {
        const step = Math.floor(turn.t * 8) % 4; // two quick turns
        show(step === 2);
        this.flipper.setScale(step === 3 ? -startFlip : startFlip, 1);
      },
      onComplete: () => {
        show(false);
        this.flipper.setScale(startFlip, 1);
      },
    });
  }

  /** Sit down (on a chair, by a fire) or stand up: knees bend, the body settles a little lower. */
  setSitting(on: boolean, fromBehind = false) {
    // Sitting with your back to the viewer (chairs below a table): show the back of the character.
    const back = on && fromBehind && !!this.backTexture;
    if (back !== this.showingBack) {
      this.showingBack = back;
      const t = back ? this.backTexture! : this.frontTexture;
      for (const name of DRAW_ORDER) {
        const [cx, cy, cw, ch] = PIECES[name];
        this.pieces[name].setTexture(t.key, t.frame).setCrop(cx, cy, cw, ch);
      }
      this.weaponArt.setVisible(!back);
      this.shieldArt.setVisible(!back);
      // The chair's back stays in front of their legs, so they really sit *in* it.
      this.chairBack?.destroy();
      this.chairBack = back ? this.scene.add.image(0, -1, "rpg", 191).setCrop(0, 6, 16, 10) : null;
      if (this.chairBack) this.root.add(this.chairBack);
    }
    if (on === this.sitting) return;
    this.sitting = on;
    this.scene.tweens.killTweensOf(this.flipper);
    this.scene.tweens.add({ targets: this.flipper, scaleY: on ? 0.8 : 1, y: on ? 3 : 0, duration: on ? 260 : 200, ease: on ? "Back.easeOut" : "Quad.easeOut" });
    this.shadow.setScale(on ? 1.2 : 1, 1);
  }

  /** Face left or right and stay that way (sitting turns you toward the table or fire). */
  faceFor(dx: number) {
    if (Math.abs(dx) >= 0.05) this.flipper.setScale(dx < 0 ? -1 : 1, this.flipper.scaleY);
  }

  /**
   * Fall over (downed), get into bed, or get back up. Beds run up and down the screen, so in bed
   * you lie straight with your head on the pillow and a blanket over you (not tipped on your side).
   */
  setLying(on: boolean, inBed = false) {
    const mode = on ? (inBed ? "bed" : "down") : "";
    if (mode === this.lyingMode) return;
    this.lyingMode = mode;
    this.lying = on;
    this.scene.tweens.killTweensOf(this.flipper);
    this.blanket?.destroy();
    this.blanket = null;
    if (mode === "bed") {
      this.flipper.setAngle(0);
      // Head on the pillow (the bed's top tile); the body runs down the bed.
      // (The figure is 16 px tall; its head is the top 6 px.)
      this.scene.tweens.add({ targets: this.flipper, y: 1, duration: 260, ease: "Quad.easeOut" });
      // A blanket pulled up to the shoulders: drawn over the body, below the head.
      const g = this.scene.add.graphics();
      g.fillStyle(0x3f5f86, 1).fillRoundedRect(-7, -1, 14, 13, 2);
      g.fillStyle(0x5a7cab, 1).fillRect(-6, 1, 12, 3);
      g.fillStyle(0xeae2cf, 1).fillRect(-7, -2, 14, 2);
      g.lineStyle(1, 0x22344d, 0.8).strokeRoundedRect(-7, -2, 14, 14, 2);
      this.blanket = g;
      this.root.add(g);
      this.shadow.setVisible(false);
      return;
    }
    this.shadow.setVisible(true);
    this.scene.tweens.add({
      targets: this.flipper,
      angle: on ? 90 * this.flipper.scaleX : 0,
      y: on ? 4 : 0,
      duration: on ? 380 : 300,
      ease: on ? "Bounce.easeOut" : "Back.easeOut",
    });
    this.shadow.setScale(on ? 1.5 : 1, 1);
  }

  /** Flash red and shake when hurt; `fromX/fromY` knocks you back a little. */
  hurt(fromX?: number, fromY?: number) {
    this.gesture = { kind: "hurt", at: performance.now(), ms: 260 };
    for (const p of Object.values(this.pieces)) p.setTint(0xff7a6a);
    this.scene.time.delayedCall(120, () => {
      for (const p of Object.values(this.pieces)) p.clearTint();
    });
    if (fromX !== undefined && fromY !== undefined) {
      const d = Math.hypot(this.lastX - fromX, this.lastY - fromY) || 1;
      this.lunge(((this.lastX - fromX) / d) * 3, ((this.lastY - fromY) / d) * 3, 70);
    }
  }

  /** Show the weapon in hand: "unarmed", "sword" (with a shield), "bow" or "staff". */
  setWeapon(kind: string) {
    if (kind === this.weapon) return;
    this.weapon = kind;
    drawWeapon(this.weaponArt, this.shieldArt, kind);
    // Pops into the hand.
    this.weaponArt.setScale(0.3);
    this.scene.tweens.add({ targets: this.weaponArt, scale: 1, duration: 200, ease: "Back.easeOut" });
  }

  /** Animate the weapon for a move. */
  swingWeapon(style: "slash" | "backslash" | "thrust" | "spin" | "bash" | "shoot" | "cast" | "punch", ms: number) {
    this.gesture = { kind: style === "cast" ? "cast" : "swing", at: performance.now(), ms: Math.max(ms, 220) };
    const w = this.weaponArt;
    const tw = this.scene.tweens;
    tw.killTweensOf(w);
    tw.killTweensOf(this.shieldArt);
    w.setAngle(0).setPosition(6, BODY_Y + 3).setScale(1);
    this.shieldArt.setPosition(-6, BODY_Y + 1);
    switch (style) {
      case "slash":
      case "backslash": {
        const from = style === "slash" ? -110 : 70;
        const to = style === "slash" ? 70 : -110;
        w.setAngle(from);
        tw.add({ targets: w, angle: to, duration: ms, ease: "Cubic.easeOut", onComplete: () => tw.add({ targets: w, angle: 0, duration: 160 }) });
        break;
      }
      case "thrust":
        w.setAngle(90);
        tw.add({ targets: w, x: 11, duration: ms * 0.5, yoyo: true, hold: 60, ease: "Quad.easeOut", onComplete: () => w.setAngle(0) });
        break;
      case "spin":
        this.spinFrames(Math.max(ms, 320));
        w.setAngle(90);
        tw.add({ targets: w, angle: 90, duration: ms, onComplete: () => w.setAngle(0) });
        break;
      case "bash":
        tw.add({ targets: this.shieldArt, x: 4, duration: ms * 0.4, yoyo: true, hold: 60, ease: "Quad.easeOut" });
        break;
      case "shoot":
        // Draw the string back, then release.
        tw.add({ targets: w, x: 4, duration: ms * 0.8, ease: "Sine.easeIn", onComplete: () => tw.add({ targets: w, x: 6, duration: 80, ease: "Back.easeOut" }) });
        break;
      case "cast":
        tw.add({ targets: w, angle: -35, y: BODY_Y, duration: ms * 0.7, ease: "Sine.easeOut", yoyo: true, hold: 60 });
        break;
      case "punch":
        break;
    }
  }

  /** Where the character is drawn (feet), for effects. */
  get feet(): { x: number; y: number } {
    return { x: this.root.x, y: this.root.y };
  }

  private applyPose(pose: Pose) {
    for (const name of DRAW_ORDER) {
      const [ox, oy] = pose[name];
      this.pieces[name].setPosition(ox, BODY_Y + oy);
    }
  }

  /** A small puff of dust at the foot that just landed (offset in art pixels from centre). */
  private dust(footOffsetX: number) {
    const facing = this.flipper.scaleX;
    const x = this.root.x + footOffsetX * facing;
    if (this.wet) {
      // A little splash: a ring spreading on the wet ground.
      const ring = this.scene.add.ellipse(x, this.root.y + 4, 3, 1.5).setStrokeStyle(0.75, SPLASH_COLOUR, 0.9).setDepth(this.root.depth - 0.5);
      this.scene.tweens.add({ targets: ring, scaleX: 2.6, scaleY: 2.2, alpha: 0, duration: 380, ease: "Quad.easeOut", onComplete: () => ring.destroy() });
      return;
    }
    const puff = this.scene.add.circle(x, this.root.y + 4, 1.5, DUST_COLOUR, 0.7).setDepth(this.root.depth - 0.5);
    this.scene.tweens.add({
      targets: puff,
      y: puff.y - 2,
      scale: 2,
      alpha: 0,
      duration: 350,
      onComplete: () => puff.destroy(),
    });
  }

  destroy() {
    this.root.destroy();
  }
}

/** Weapons drawn in code, a few art pixels big (origin at the hand). */
function drawWeapon(g: Phaser.GameObjects.Graphics, shield: Phaser.GameObjects.Graphics, kind: string) {
  g.clear();
  shield.clear();
  if (kind === "sword") {
    g.fillStyle(0xdfe6ee, 1).fillRect(-0.5, -9, 1.5, 8); // blade
    g.fillStyle(0xffffff, 1).fillRect(-0.5, -9, 0.6, 7);
    g.fillStyle(0xc9a24a, 1).fillRect(-2, -1.5, 5, 1.2); // cross-guard
    g.fillStyle(0x5a3b22, 1).fillRect(-0.3, -0.5, 1.2, 2.5); // grip
    shield.fillStyle(0x6e4a2c, 1).fillRoundedRect(-2.5, -3, 5, 6.5, 1.5);
    shield.lineStyle(0.8, 0xc9a24a, 1).strokeRoundedRect(-2.5, -3, 5, 6.5, 1.5);
    shield.fillStyle(0xc9a24a, 1).fillCircle(0, 0.2, 0.8);
  } else if (kind === "bow") {
    g.lineStyle(1.2, 0x8a5a2c, 1);
    g.beginPath();
    g.arc(-3, 0, 7, -1.1, 1.1, false);
    g.strokePath();
    g.lineStyle(0.5, 0xf3e6c8, 0.9).lineBetween(0.2, -6.2, 0.2, 6.2);
  } else if (kind === "staff") {
    g.fillStyle(0x6b4a2a, 1).fillRect(-0.6, -11, 1.4, 15); // shaft
    g.fillStyle(0xff9a3c, 0.35).fillCircle(0, -12, 3.2); // glow
    g.fillStyle(0xffb85a, 1).fillCircle(0, -12, 1.7); // ember orb
    g.fillStyle(0xfff3c4, 1).fillCircle(-0.4, -12.5, 0.6);
  }
}
