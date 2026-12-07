import Phaser from "phaser";
import { prefs } from "./prefs";

/**
 * Day/night lighting (GAME_SPEC §3 "Drawing"): a tinted darkness layer over the
 * world with soft pools of light cut out of it — torches, candles and the hearth
 * flicker; your own character carries a small glow at night. Drawn at world
 * resolution into a render texture that follows the camera.
 */
export interface LightSource {
  x: number;
  y: number;
  /** Radius in world pixels. */
  radius: number;
  /** 0..1 strength. */
  strength: number;
  /** Flicker amount (0 = steady). */
  flicker: number;
  seed: number;
  /** Which map chunk it came from (lights leave when the chunk unloads). */
  chunk?: string;
  /** A window pane (x, y = the tile's top-left): glows warm at night instead of casting a pool. */
  window?: "top" | "bottom";
}

const GRADIENT_KEY = "light:gradient";
const GRADIENT_SIZE = 128;

/** Colour of the night, from dusk purple to deep blue. */
function nightColour(darkness: number): number {
  const dusk = Phaser.Display.Color.ValueToColor(0x3b2450);
  const night = Phaser.Display.Color.ValueToColor(0x070d26);
  const c = Phaser.Display.Color.Interpolate.ColorWithColor(dusk, night, 100, Math.round(darkness * 100));
  return Phaser.Display.Color.GetColor(c.r, c.g, c.b);
}

export class Lighting {
  private readonly rt: Phaser.GameObjects.RenderTexture;
  private readonly stamp: Phaser.GameObjects.Image;
  /** Warm firelight added over the lit places (pools alone just showed daytime colours). */
  private readonly glow: Phaser.GameObjects.RenderTexture;
  private readonly pane: Phaser.GameObjects.Graphics;
  private time = 0;

  constructor(
    private readonly scene: Phaser.Scene,
    private lights: LightSource[],
    depth: number,
  ) {
    if (!scene.textures.exists(GRADIENT_KEY)) {
      const canvas = scene.textures.createCanvas(GRADIENT_KEY, GRADIENT_SIZE, GRADIENT_SIZE)!;
      const ctx = canvas.getContext();
      const g = ctx.createRadialGradient(GRADIENT_SIZE / 2, GRADIENT_SIZE / 2, 0, GRADIENT_SIZE / 2, GRADIENT_SIZE / 2, GRADIENT_SIZE / 2);
      g.addColorStop(0, "rgba(255,255,255,1)");
      g.addColorStop(0.45, "rgba(255,255,255,0.75)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, GRADIENT_SIZE, GRADIENT_SIZE);
      canvas.refresh();
    }
    // Used only as a brush for erasing light out of the darkness; never shown itself.
    this.stamp = new Phaser.GameObjects.Image(scene, 0, 0, GRADIENT_KEY);
    const cam = scene.cameras.main;
    this.rt = scene.add.renderTexture(0, 0, Math.ceil(cam.worldView.width) + 4, Math.ceil(cam.worldView.height) + 4).setOrigin(0, 0).setDepth(depth);
    this.glow = scene.add
      .renderTexture(0, 0, Math.ceil(cam.worldView.width) + 4, Math.ceil(cam.worldView.height) + 4)
      .setOrigin(0, 0)
      .setDepth(depth + 1)
      .setBlendMode(Phaser.BlendModes.ADD);
    this.pane = new Phaser.GameObjects.Graphics(scene);
  }

  /**
   * @param darkness 0 (day) .. 1 (deep night)
   * @param player your position, for your own small glow
   * @param indoors inside buildings the dark is softer (lamps everywhere)
   */
  update(dtMs: number, darkness: number, player: { x: number; y: number } | null, indoors: boolean) {
    this.time += dtMs / 1000;
    const cam = this.scene.cameras.main;
    const view = cam.worldView;
    const w = Math.ceil(view.width) + 4;
    const h = Math.ceil(view.height) + 4;
    if (this.rt.width !== w || this.rt.height !== h) {
      this.rt.resize(w, h, false);
      this.glow.resize(w, h, false);
    }
    const ox = Math.floor(view.x) - 2;
    const oy = Math.floor(view.y) - 2;
    this.rt.setPosition(ox, oy);
    this.glow.setPosition(ox, oy);
    const alpha = darkness * (indoors ? 0.5 : 0.72);
    this.rt.setVisible(alpha > 0.01);
    this.glow.setVisible(alpha > 0.01);
    if (alpha <= 0.01) return;

    this.rt.clear();
    this.glow.clear();
    const panes = this.pane.clear();
    // Warm firelight: many faint orange discs stacked into a smooth falloff (few big steps showed
    // as rings). Kept on the red side of amber so it adds warm, not lime, on green grass.
    const RINGS = 12;
    const warm = (x: number, y: number, radius: number, strength: number) => {
      if (x + radius < ox || y + radius < oy || x - radius > ox + w || y - radius > oy + h) return;
      const k = Math.min(1, strength);
      for (let i = 0; i < RINGS; i++) {
        const t = i / (RINGS - 1);
        const g = Math.round(0x44 + t * 0x2c);
        panes.fillStyle(0xff0000 | (g << 8) | 0x18, (1 / RINGS) * k).fillCircle(x - ox, y - oy, radius * (1 - t * 0.85));
      }
    };
    this.rt.fill(nightColour(darkness), alpha);
    const draw = (x: number, y: number, radius: number, strength: number) => {
      if (x + radius < ox || y + radius < oy || x - radius > ox + w || y - radius > oy + h) return;
      this.stamp.setScale((radius * 2) / GRADIENT_SIZE);
      this.stamp.setAlpha(Math.min(1, strength));
      this.rt.erase(this.stamp, x - ox, y - oy);
    };
    // Low quality: no camp-fire extras and no flicker (fewer draws per frame).
    const low = prefs.get().quality === "low";
    for (const l of low ? this.lights : [...this.lights, ...this.extra]) {
      if (l.window) {
        // Lamplit glass, and a faint spill on the wall and ground around it.
        if (l.x + 16 < ox || l.y + 16 < oy || l.x > ox + w || l.y > oy + h) continue;
        const k = darkness * (indoors ? 0.3 : 0.9);
        panes.fillStyle(0xffb54a, k);
        if (l.window === "top") panes.fillRect(l.x + 4 - ox, l.y + 6 - oy, 8, 10);
        else panes.fillRect(l.x + 4 - ox, l.y - oy, 8, 12);
        draw(l.x + 8, l.y + (l.window === "top" ? 14 : 6), 14, 0.35 * darkness);
        continue;
      }
      const f = l.flicker && !low ? 1 + l.flicker * (Math.sin(this.time * 9 + l.seed) * 0.6 + Math.sin(this.time * 23 + l.seed * 3) * 0.4) : 1;
      // Firelight: let some of the dark stay, and add amber (a bare hole showed cold daytime colours).
      draw(l.x, l.y, l.radius * f, l.strength * (low ? 1 : 0.8));
      if (!low) warm(l.x, l.y, l.radius * f * 0.85, 0.42 * l.strength * darkness);
    }
    if (player) {
      // Your own lantern: warm, not a white or green wash over the ground.
      draw(player.x, player.y - 4, 32, 0.38 * darkness);
      if (!low) warm(player.x, player.y - 4, 26, 0.24 * darkness);
    }
    this.glow.draw(panes, 0, 0);
    this.rt.render();
    this.glow.render();
  }

  /** Lights that come and go on this map (camp fires). */
  private extra: LightSource[] = [];
  setExtra(lights: LightSource[]) {
    this.extra = lights;
  }

  /** A new map: its own list of lights (kept up to date as chunks stream in). */
  setLights(lights: LightSource[]) {
    this.lights = lights;
  }

  destroy() {
    this.rt.destroy();
    this.glow.destroy();
    this.pane.destroy();
    this.stamp.destroy();
  }
}
