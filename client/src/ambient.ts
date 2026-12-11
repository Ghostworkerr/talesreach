import Phaser from "phaser";
import { TILE_SIZE, isBlockedTile, type GameMap } from "@talesreach/shared";

/**
 * Small life everywhere outdoors (owner request: "the world is somewhat empty"): sparrows that peck
 * about and scatter when you walk up, chickens by the farms that scuttle out of your way, and
 * fireflies after dark. Only for looks, so it lives on this screen alone (nothing from the server).
 * Everything is drawn in whole pixels and moves in whole-pixel steps, like the rest of the art.
 */

interface Critter {
  kind: "bird" | "chicken";
  img: Phaser.GameObjects.Image;
  home: { x: number; y: number };
  x: number;
  y: number;
  /** When it does its next little hop/peck/step. */
  next: number;
  /** Flying off (birds) or running (chickens) until this time. */
  fleeing: number;
  frame: number;
  hidden: boolean;
  /** Height in the air (pixels) while flying off, for the 3D view. */
  air: number;
  /** Little dip (pecking) right now, for the 3D view. */
  dip: number;
}

/** What the 3D view draws: the same critters, in world pixels. */
export interface AmbientCritter3d {
  kind: "bird" | "chicken" | "firefly";
  x: number;
  y: number;
  air: number;
  flip: boolean;
  /** Birds: wings up/down while flying; hens: pecking. */
  pose: number;
  alpha: number;
}

interface Firefly {
  dot: Phaser.GameObjects.Arc;
  glow: Phaser.GameObjects.Arc;
  home: { x: number; y: number };
  phase: number;
  speed: number;
}

const BIRD_SCARE = 44;
const CHICKEN_SCARE = 24;
const LAYER_DEPTH_FIREFLY = 150_001; // above the night darkness

/** Draw a tiny pixel sprite once and keep it as a texture. */
function pixelTexture(scene: Phaser.Scene, key: string, rows: string[], palette: Record<string, number>) {
  if (scene.textures.exists(key)) return;
  const g = scene.make.graphics({ x: 0, y: 0 }, false);
  rows.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      const c = palette[ch];
      if (c === undefined) return;
      g.fillStyle(c, 1);
      g.fillRect(x, y, 1, 1);
    }),
  );
  g.generateTexture(key, rows[0]!.length, rows.length);
  g.destroy();
}

function makeTextures(scene: Phaser.Scene) {
  const bird = { b: 0x6b4a2e, l: 0xa07850, d: 0x2e241c, k: 0xe8b440 };
  pixelTexture(scene, "amb_bird0", [".bb..", "bllbk", ".bbd.", "..d.."], bird); // sitting
  pixelTexture(scene, "amb_bird1", ["b...b", ".bdb.", "..k..", "....."], bird); // wings up
  pixelTexture(scene, "amb_bird2", [".....", ".bdb.", "b.k.b", "....."], bird); // wings down
  const hen = { w: 0xf4efe4, s: 0xcfc6b4, r: 0xd8402e, k: 0xe8b440, d: 0x2e241c };
  pixelTexture(scene, "amb_hen0", ["..r...", ".wwd..", ".wwwk.", "wwwww.", "swwws.", ".k.k.."], hen);
  pixelTexture(scene, "amb_hen1", ["......", "..r...", ".wwd..", "wwwwwk", "swwws.", "k...k."], hen); // pecking
}

export class Ambient {
  private critters: Critter[] = [];
  private flies: Firefly[] = [];
  private seed = 1;

  constructor(private readonly scene: Phaser.Scene) {}

  private rand() {
    // Same critters in the same places on every visit (a small seeded random).
    this.seed = (this.seed * 1103515245 + 12345) & 0x7fffffff;
    return this.seed / 0x7fffffff;
  }

  clear() {
    for (const c of this.critters) c.img.destroy();
    for (const f of this.flies) {
      f.dot.destroy();
      f.glow.destroy();
    }
    this.critters = [];
    this.flies = [];
  }

  /** A new map: place its critters (outdoors only). */
  setMap(map: GameMap, name: string, outdoors: boolean, quality: "low" | "medium" | "high") {
    this.clear();
    if (!outdoors || quality === "low") return;
    makeTextures(this.scene);
    this.seed = [...name].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) & 0x7fffff, 7) || 1;
    const now = this.scene.time.now;
    const open = (x: number, y: number) =>
      x >= 0 && y >= 0 && x < map.pixelWidth && y < map.pixelHeight && !isBlockedTile(map.grid, Math.floor(x / TILE_SIZE), Math.floor(y / TILE_SIZE));
    const near = (p: { x: number; y: number }, r: number) => {
      for (let i = 0; i < 8; i++) {
        const x = Math.round(p.x + (this.rand() - 0.5) * r * 2);
        const y = Math.round(p.y + (this.rand() - 0.5) * r * 2);
        if (open(x, y)) return { x, y };
      }
      return null;
    };
    const add = (kind: Critter["kind"], at: { x: number; y: number }) => {
      const img = this.scene.add.image(at.x, at.y, kind === "bird" ? "amb_bird0" : "amb_hen0").setOrigin(0.5, 1);
      img.setDepth(at.y);
      this.critters.push({ kind, img, home: { ...at }, x: at.x, y: at.y, next: now + this.rand() * 3000, fleeing: 0, frame: 0, hidden: false, air: 0, dip: 0 });
    };
    const many = quality === "high" ? 1 : 0.6;
    // Sparrows: little flocks around trees, bushes and gathering spots.
    // (…and pigeons where people gather: wells, markets, the quest board.)
    const perches = map.points.filter((p) => p.type === "node_log" || p.type === "node_berry" || p.type === "node_herb" || p.type === "well" || p.type === "market" || p.type === "quest_board");
    for (const p of perches) {
      if (this.rand() > 0.45 * many) continue;
      const flock = 1 + Math.floor(this.rand() * 3);
      for (let i = 0; i < flock; i++) {
        const at = near(p, 22);
        if (at) add("bird", at);
      }
    }
    // Hens by the farm plots and the mill.
    const yards = map.points.filter((p) => p.type === "farm_plot" || p.name === "farm_gate" || p.name === "miller_fields");
    for (const p of yards) {
      if (this.rand() > 0.5 * many) continue;
      const at = near(p, 18);
      if (at) add("chicken", at);
    }
    // Fireflies by the water and the grass (shown only after dark).
    const glades = map.points.filter((p) => p.type === "water" || p.type === "node_herb");
    for (const p of glades) {
      if (this.rand() > 0.08 * many) continue;
      for (let i = 0; i < 3; i++) {
        const home = { x: p.x + (this.rand() - 0.5) * 60, y: p.y + (this.rand() - 0.5) * 40 };
        const glow = this.scene.add.circle(home.x, home.y, 3, 0xd8ff6a, 0.18).setDepth(LAYER_DEPTH_FIREFLY).setBlendMode(Phaser.BlendModes.ADD);
        const dot = this.scene.add.circle(home.x, home.y, 0.8, 0xf4ffb0, 1).setDepth(LAYER_DEPTH_FIREFLY + 0.1).setBlendMode(Phaser.BlendModes.ADD);
        this.flies.push({ dot, glow, home, phase: this.rand() * Math.PI * 2, speed: 0.5 + this.rand() * 0.7 });
      }
    }
  }

  update(now: number, me: { x: number; y: number } | null, darkness: number) {
    const view = this.scene.cameras.main.worldView;
    const pad = 64;
    // (Near you counts too: in the 3D view the 2D camera may be elsewhere.)
    const inView = (x: number, y: number) =>
      (x > view.x - pad && x < view.right + pad && y > view.y - pad && y < view.bottom + pad) || (!!me && Math.hypot(x - me.x, y - me.y) < 360);
    for (const c of this.critters) {
      const visible = inView(c.x, c.y);
      c.img.setVisible(visible && !c.hidden);
      if (!visible && !c.fleeing) continue;
      if (c.kind === "bird") this.bird(c, now, me);
      else this.hen(c, now, me);
    }
    // Fireflies glow after dark (and fade in with it).
    const night = Math.max(0, Math.min(1, (darkness - 0.45) / 0.3));
    for (const f of this.flies) {
      const on = night > 0 && inView(f.home.x, f.home.y);
      f.dot.setVisible(on);
      f.glow.setVisible(on);
      if (!on) continue;
      const t = (now / 1000) * f.speed + f.phase;
      const x = Math.round(f.home.x + Math.sin(t) * 14 + Math.sin(t * 2.3) * 5);
      const y = Math.round(f.home.y + Math.cos(t * 0.8) * 9);
      const blink = night * (0.35 + 0.65 * Math.max(0, Math.sin(t * 3.1)));
      f.dot.setPosition(x, y).setAlpha(blink);
      f.glow.setPosition(x, y).setAlpha(blink * 0.25);
    }
  }

  /** The critters near you, for the 3D view (which draws them as tiny voxel models). */
  snapshot3d(now: number, me: { x: number; y: number } | null, darkness: number): AmbientCritter3d[] {
    const out: AmbientCritter3d[] = [];
    const near = (x: number, y: number) => !me || Math.hypot(x - me.x, y - me.y) < 420;
    for (const c of this.critters) {
      if (c.hidden || !near(c.x, c.y)) continue;
      const flying = c.fleeing > now;
      const k = flying ? 1 - (c.fleeing - now) / 1400 : 0;
      const dir = c.home.x % 2 ? 1 : -1;
      out.push({
        kind: c.kind,
        x: c.kind === "bird" && flying ? c.x + dir * k * 110 : c.x,
        y: c.y,
        air: c.kind === "bird" && flying ? c.air : 0,
        flip: c.img.flipX,
        pose: c.kind === "bird" ? (flying ? 1 + (Math.floor(now / 90) % 2) : now < c.dip ? 3 : 0) : c.img.texture.key === "amb_hen1" ? 1 : 0,
        alpha: flying ? 1 - Math.max(0, k - 0.75) * 4 : 1,
      });
    }
    const night = Math.max(0, Math.min(1, (darkness - 0.45) / 0.3));
    if (night > 0)
      for (const f of this.flies) {
        if (!near(f.home.x, f.home.y)) continue;
        const t = (now / 1000) * f.speed + f.phase;
        out.push({
          kind: "firefly",
          x: f.home.x + Math.sin(t) * 14 + Math.sin(t * 2.3) * 5,
          y: f.home.y,
          air: 10 + Math.cos(t * 0.8) * 7,
          flip: false,
          pose: 0,
          alpha: night * (0.35 + 0.65 * Math.max(0, Math.sin(t * 3.1))),
        });
      }
    return out;
  }

  private bird(c: Critter, now: number, me: { x: number; y: number } | null) {
    if (c.fleeing) {
      if (now < c.fleeing) {
        // Flap away, up and to one side.
        const k = 1 - (c.fleeing - now) / 1400;
        const dir = c.home.x % 2 ? 1 : -1;
        c.img.setTexture(Math.floor(now / 90) % 2 ? "amb_bird1" : "amb_bird2");
        c.img.setPosition(Math.round(c.x + dir * k * 110), Math.round(c.y - k * 140 - Math.sin(k * 6) * 3));
        c.air = k * 140 + Math.sin(k * 6) * 3;
        c.img.setDepth(200_000 - 2).setAlpha(1 - Math.max(0, k - 0.75) * 4);
        return;
      }
      // Gone for a while, then a new bird lands back at home.
      if (!c.hidden) {
        c.hidden = true;
        c.img.setVisible(false);
        c.next = now + 20_000 + Math.random() * 20_000;
      }
      if (now < c.next || (me && Math.hypot(me.x - c.home.x, me.y - c.home.y) < BIRD_SCARE * 2)) return;
      c.fleeing = 0;
      c.hidden = false;
      c.x = c.home.x;
      c.y = c.home.y;
      c.air = 0;
      c.img.setTexture("amb_bird0").setAlpha(1).setPosition(c.x, c.y).setDepth(c.y);
      return;
    }
    if (me && Math.hypot(me.x - c.x, me.y - c.y) < BIRD_SCARE) {
      c.fleeing = now + 1400;
      return;
    }
    if (now < c.next) return;
    // Hop a pixel or three, or peck (a one-pixel dip).
    if (Math.random() < 0.5) {
      c.x = Math.round(Phaser.Math.Clamp(c.x + (Math.random() < 0.5 ? -1 : 1) * (1 + Math.floor(Math.random() * 3)), c.home.x - 12, c.home.x + 12));
      c.img.setFlipX(Math.random() < 0.5);
      c.img.setPosition(c.x, c.y - 1);
      this.scene.time.delayedCall(90, () => c.img.setPosition(c.x, c.y));
    } else {
      c.img.setPosition(c.x, c.y + 1);
      c.dip = now + 140;
      this.scene.time.delayedCall(140, () => c.img.setPosition(c.x, c.y));
    }
    c.next = now + 500 + Math.random() * 1800;
  }

  private hen(c: Critter, now: number, me: { x: number; y: number } | null) {
    const scared = me && Math.hypot(me.x - c.x, me.y - c.y) < CHICKEN_SCARE;
    if (scared && me) {
      // Scuttle away from you, flapping.
      const a = Math.atan2(c.y - me.y, c.x - me.x);
      c.x = Math.round(Phaser.Math.Clamp(c.x + Math.cos(a) * 2, c.home.x - 40, c.home.x + 40));
      c.y = Math.round(Phaser.Math.Clamp(c.y + Math.sin(a) * 2, c.home.y - 30, c.home.y + 30));
      c.img.setFlipX(Math.cos(a) < 0).setTexture(Math.floor(now / 80) % 2 ? "amb_hen0" : "amb_hen1");
      c.img.setPosition(c.x, c.y).setDepth(c.y);
      c.next = now + 400;
      return;
    }
    if (now < c.next) return;
    c.frame = c.frame ? 0 : 1;
    if (c.frame === 0 && Math.random() < 0.6) {
      // A few steps about the yard (drifting home).
      const tx = c.home.x + (Math.random() - 0.5) * 30;
      const ty = c.home.y + (Math.random() - 0.5) * 20;
      c.img.setFlipX(tx < c.x);
      c.x = Math.round(c.x + Math.sign(tx - c.x) * Math.min(4, Math.abs(tx - c.x)));
      c.y = Math.round(c.y + Math.sign(ty - c.y) * Math.min(3, Math.abs(ty - c.y)));
    }
    c.img.setTexture(c.frame ? "amb_hen1" : "amb_hen0").setPosition(c.x, c.y).setDepth(c.y);
    c.next = now + (c.frame ? 350 : 700 + Math.random() * 1600);
  }
}
