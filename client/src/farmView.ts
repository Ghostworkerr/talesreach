import Phaser from "phaser";
import type { Room } from "@colyseus/sdk";
import { CROPS, ITEMS, PLOT_H, PLOT_REACH, PLOT_TILES, PLOT_W, RIPE, parseTiles, type CropId, type TileView, type Vec2 } from "@talesreach/shared";
import { audio } from "./audio";
import { prefs } from "./prefs";
import type { CharacterView } from "./character";

/** A farm plot as the server shares it. */
export interface PlotView {
  map: string;
  x: number;
  y: number;
  owner: string;
  until: number;
  crops: string;
  resting: boolean;
}

export interface FarmHost {
  room: Room;
  mapName(): string;
  myName(): string;
  avatar(sessionId: string): CharacterView | undefined;
  toast(text: string): void;
}

interface PlotArt {
  state: PlotView;
  soil: Phaser.GameObjects.Graphics;
  crops: Phaser.GameObjects.Graphics[];
  sign: Phaser.GameObjects.Text;
  key: string;
}

/** Friendly words for farm refusals. */
const REFUSALS: Record<string, string> = {
  "not your plot": "That's not your plot.",
  "one plot only": "You can only rent one plot at a time.",
  taken: "Someone else rents that plot.",
  "paid up": "You've already paid a week ahead.",
  "already planted": "Something's already growing there.",
  "out of season": "That won't grow this season.",
  "no seeds": "You don't have those seeds — Bram sells them.",
  "no can": "You need a watering can (Bram sells them).",
  "nothing to water": "Everything's watered already.",
  "nothing ripe": "Nothing's ripe yet.",
};

const RES = 4;

/** Draw one square's crop at its stage (seed mound, sprout, leafy, ripe with its fruit showing). */
export function drawCrop(g: Phaser.GameObjects.Graphics, crop: CropId | null, stage: number) {
  g.clear();
  if (!crop) return;
  const c = CROPS[crop];
  if (stage <= 0) {
    g.fillStyle(0x4a3520, 1).fillEllipse(0, 0, 7, 3);
    g.fillStyle(0x6e8a3a, 1).fillRect(-0.5, -2, 1, 2);
    return;
  }
  if (crop === "hops") {
    // A climbing vine up a pole, with pale green cones when ripe.
    const h = 4 + stage * 3;
    g.fillStyle(0x8a6a42, 1).fillRect(-0.5, -h - 2, 1, h + 2);
    g.fillStyle(c.leaf, 1);
    for (let y = 1; y < h; y += 3) g.fillTriangle(0, -y, y % 2 ? -3 : 3, -y - 1.5, 0, -y - 2.5);
    if (stage >= RIPE) {
      g.fillStyle(c.fruit, 1);
      for (let y = 3; y < h; y += 4) g.fillEllipse(y % 2 ? 2 : -2, -y, 2, 3);
    }
    return;
  }
  if (crop === "flax") {
    const h = 3 + stage * 2.5;
    for (const dx of [-3, -1, 1, 3]) {
      g.fillStyle(c.leaf, 1).fillRect(dx, -h, 0.7, h);
      if (stage >= RIPE) g.fillStyle(c.fruit, 1).fillCircle(dx + 0.3, -h, 1.2);
    }
    return;
  }
  if (crop === "wheat" || crop === "barley") {
    const h = 3 + stage * 3;
    for (const dx of [-4, -1.5, 1, 3.5]) {
      g.fillStyle(c.leaf, 1).fillRect(dx, -h, 1, h);
      if (stage >= RIPE) g.fillStyle(c.fruit, 1).fillEllipse(dx + 0.5, -h, 2, 4);
    }
    return;
  }
  const size = 2 + stage * 2;
  if (stage >= RIPE && crop === "cabbage") {
    g.fillStyle(c.leaf, 1).fillCircle(0, -3, 5);
    g.fillStyle(c.fruit, 1).fillCircle(0, -3.5, 3.2);
    return;
  }
  // Leaves in a little fan.
  g.fillStyle(c.leaf, 1);
  for (const a of [-0.9, -0.3, 0.3, 0.9]) g.fillTriangle(0, 0, Math.sin(a) * size - 1, -size, Math.sin(a) * size + 1, -size);
  if (stage >= RIPE) g.fillStyle(c.fruit, 1).fillEllipse(0, 0.5, crop === "potato" ? 5 : 3, 2.5);
}

/**
 * Farm plots on screen (task 2.11): tilled earth (darker when watered), crops that grow through
 * four stages and sway, a sign with the renter's name, and planting / watering / harvesting
 * animations. Also finds the plot you're standing at for the action button.
 */
export class FarmView {
  private readonly plots = new Map<string, PlotArt>();
  private t = 0;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly host: FarmHost,
  ) {
    const room = host.room;
    room.onMessage("farmed", (m: { id: string; plot: string; kind: "plant" | "water" | "harvest"; tile?: number; items?: string[] }) => this.onFarmed(m));
    room.onMessage("plotRented", (m: { extended: boolean; until: number }) => {
      audio.play("confirm", { volume: 0.5 });
      host.toast(m.extended ? "Paid another week. Your crops are safe." : "The plot is yours for a week! A watering can's in your bag. Buy seeds from Bram.");
    });
    room.onMessage("plotLost", () => host.toast("Your farm plot's rent ran out — it's free for others now."));
    room.onMessage("harvested", (m: { items: { def: string; qty: number }[] }) => {
      audio.play("confirm", { volume: 0.55 });
      host.toast(`Harvested ${m.items.map((i) => `${ITEMS[i.def]?.icon ?? ""} ${ITEMS[i.def]?.name ?? i.def} ×${i.qty}`).join(", ")}!`);
    });
    room.onMessage("rejected", (m: { reason: string }) => {
      const text = REFUSALS[m.reason];
      if (text) host.toast(text);
    });
  }

  /** Every server update: the plots in view. */
  sync(state: { plots?: { forEach(cb: (p: PlotView, id: string) => void): void } }) {
    const mapName = this.host.mapName();
    const seen = new Set<string>();
    state.plots?.forEach((p, id) => {
      if (p.map !== mapName) return;
      seen.add(id);
      let a = this.plots.get(id);
      if (!a) {
        a = this.create(p);
        this.plots.set(id, a);
      }
      a.state = p;
      const key = `${p.crops}/${p.owner}/${p.resting}`;
      if (key !== a.key) {
        this.redraw(a, a.key !== "");
        a.key = key;
      }
    });
    for (const [id, a] of this.plots) {
      if (seen.has(id)) continue;
      this.destroy(a);
      this.plots.delete(id);
    }
  }

  private create(p: PlotView): PlotArt {
    const soil = this.scene.add.graphics().setDepth(2.2);
    const crops = Array.from({ length: PLOT_TILES }, (_, i) => {
      const at = this.tileAt(p, i);
      return this.scene.add.graphics().setPosition(at.x, at.y + 5).setDepth(at.y + 5);
    });
    const sign = this.scene.add
      .text(p.x - 14, p.y - 4, "", { fontFamily: "system-ui, sans-serif", fontSize: "7px", color: "#fff4d6", stroke: "#3a2410", strokeThickness: 2.5, align: "center" })
      .setOrigin(0.5, 1)
      .setResolution(RES)
      // Above roofs and awnings, like the other signs in the world.
      .setDepth(199_990);
    return { state: p, soil, crops, sign, key: "" };
  }

  private destroy(a: PlotArt) {
    a.soil.destroy();
    for (const c of a.crops) c.destroy();
    a.sign.destroy();
  }

  private tileAt(p: { x: number; y: number }, i: number): Vec2 {
    return { x: p.x + (i % PLOT_W) * 16, y: p.y + Math.floor(i / PLOT_W) * 16 };
  }

  private redraw(a: PlotArt, animate: boolean) {
    const p = a.state;
    const tiles = parseTiles(p.crops);
    const rented = p.owner !== "";
    const g = a.soil.clear();
    tiles.forEach((t, i) => {
      const at = this.tileAt(p, i);
      // Tilled earth: furrows; darker and glossy when wet.
      g.fillStyle(rented ? (t.wet ? 0x4a3322 : 0x6b4a2e) : 0x7a5a3a, 1).fillRect(at.x - 7.5, at.y - 7.5, 15, 15);
      g.fillStyle(t.wet ? 0x3a271a : 0x5a3d25, 1);
      for (let r = -5; r <= 5; r += 4) g.fillRect(at.x - 6.5, at.y + r, 13, 1.2);
      if (t.wet) g.fillStyle(0x9fc4e8, 0.25).fillRect(at.x - 6, at.y - 6, 3, 1).fillRect(at.x + 2, at.y + 1, 3, 1);
    });
    tiles.forEach((t: TileView, i) => {
      const art = a.crops[i]!;
      const before = art.getData("k") as string | undefined;
      const k = `${t.crop}:${t.stage}`;
      drawCrop(art, t.crop, t.stage);
      art.setAlpha(p.resting && t.crop && t.stage < RIPE ? 0.75 : 1);
      if (animate && before !== undefined && before !== k && t.crop) {
        // A new stage: it pops up a little.
        this.scene.tweens.add({ targets: art, scaleY: { from: 0.6, to: 1 }, scaleX: { from: 1.2, to: 1 }, duration: 380, ease: "Back.easeOut" });
        if (t.stage >= RIPE) this.sparkle(art.x, art.y - 6);
      }
      art.setData("k", k);
    });
    const mine = rented && p.owner === this.host.myName();
    a.sign.setText(rented ? (mine ? "🌱 Your plot" : `${p.owner}'s plot`) : "For rent").setColor(mine ? "#b9f08c" : rented ? "#fff4d6" : "#ffd84a");
  }

  update(deltaMs: number) {
    this.t += deltaMs;
    // Crops sway in the breeze (not on Low quality).
    if (prefs.get().quality === "low") return;
    for (const a of this.plots.values()) a.crops.forEach((c, i) => c.setRotation(Math.sin(this.t / 700 + i * 0.9 + a.state.x) * 0.06));
  }

  /** The plot you're standing at (for the action button). */
  nearest(me: Vec2): { id: string; label: string; d: number } | null {
    let best: { id: string; label: string; d: number } | null = null;
    for (const [id, a] of this.plots) {
      const mid = { x: a.state.x + ((PLOT_W - 1) * 16) / 2, y: a.state.y + ((PLOT_H - 1) * 16) / 2 };
      const d = Math.hypot(mid.x - me.x, mid.y - me.y);
      if (d > PLOT_REACH - 4 || (best && d >= best.d)) continue;
      const mine = a.state.owner && a.state.owner === this.host.myName();
      best = { id, label: !a.state.owner ? "🌱 Farm plot (for rent)" : mine ? "🌱 Tend your plot" : `${a.state.owner}'s plot`, d };
    }
    return best;
  }

  plot(id: string): PlotView | undefined {
    return this.plots.get(id)?.state;
  }

  clear() {
    for (const a of this.plots.values()) this.destroy(a);
    this.plots.clear();
  }

  // ---------- animations ----------
  private onFarmed(m: { id: string; plot: string; kind: "plant" | "water" | "harvest"; tile?: number; items?: string[] }) {
    const view = this.host.avatar(m.id);
    const a = this.plots.get(m.plot);
    if (!view || !a) return;
    if (m.kind === "plant") {
      view.crouch(800);
      const at = this.tileAt(a.state, m.tile ?? 0);
      audio.play("cloth", { volume: 0.4, detune: -600 });
      for (let i = 0; i < 6; i++) this.puff(at.x + (Math.random() - 0.5) * 8, at.y + 3, 0x6b4a2e);
    } else if (m.kind === "water") {
      this.waterAnim(view, a);
    } else {
      view.crouch(1000);
      view.bob(2, -2, 400);
      audio.play("cloth", { volume: 0.5, detune: 300 });
      (m.items ?? []).forEach((def, i) => {
        const from = this.tileAt(a.state, i % PLOT_TILES);
        const t = this.scene.add.text(from.x, from.y, ITEMS[def]?.icon ?? "🌱", { fontSize: "10px", resolution: RES }).setOrigin(0.5).setDepth(200_001);
        this.scene.tweens.add({ targets: t, y: from.y - 14, duration: 280, delay: i * 120, ease: "Quad.easeOut", yoyo: false });
        this.scene.tweens.add({
          targets: t, x: view.root.x, y: view.root.y - 10, scale: 0.5, alpha: 0.2, duration: 420, delay: 300 + i * 120, ease: "Quad.easeIn",
          onComplete: () => t.destroy(),
        });
      });
    }
  }

  /** A tilted can over the plot and drops falling on every square. */
  private waterAnim(view: CharacterView, a: PlotArt) {
    const can = this.scene.add.graphics().setDepth(view.root.depth + 1);
    can.fillStyle(0x8a99a8, 1).fillRect(-3, -3, 6, 5);
    can.fillStyle(0x6c7a88, 1).fillRect(3, -2, 5, 1.2).fillRect(-3, -4, 6, 1);
    can.setPosition(view.root.x + 7, view.root.y - 8).setRotation(0.5);
    this.scene.tweens.add({ targets: can, rotation: 0.9, duration: 300, yoyo: true, repeat: 1 });
    audio.play("dodge", { volume: 0.35, detune: -1200 });
    const tiles = parseTiles(a.state.crops);
    let n = 0;
    const timer = this.scene.time.addEvent({
      delay: 70,
      repeat: 18,
      callback: () => {
        n += 1;
        const i = Math.floor(Math.random() * PLOT_TILES);
        if (!tiles[i]?.crop && n % 2) return;
        const at = this.tileAt(a.state, i);
        const drop = this.scene.add.rectangle(at.x + (Math.random() - 0.5) * 10, at.y - 12, 1, 2.5, 0x9fd0ff, 0.9).setDepth(at.y + 6);
        this.scene.tweens.add({ targets: drop, y: at.y + 2, alpha: 0.3, duration: 260, ease: "Quad.easeIn", onComplete: () => drop.destroy() });
      },
    });
    this.scene.time.delayedCall(1500, () => {
      timer.remove();
      can.destroy();
    });
  }

  private puff(x: number, y: number, colour: number) {
    const c = this.scene.add.circle(x, y, 1.5, colour, 0.9).setDepth(y + 6);
    this.scene.tweens.add({ targets: c, y: y - 4 - Math.random() * 3, x: x + (Math.random() - 0.5) * 6, alpha: 0, scale: 1.8, duration: 420, onComplete: () => c.destroy() });
  }

  private sparkle(x: number, y: number) {
    for (let i = 0; i < 5; i++) {
      const s = this.scene.add.text(x, y, "✦", { fontSize: "6px", color: "#fff3a0", resolution: RES }).setOrigin(0.5).setDepth(y + 20);
      this.scene.tweens.add({ targets: s, x: x + (Math.random() - 0.5) * 16, y: y - 6 - Math.random() * 8, alpha: 0, duration: 700, onComplete: () => s.destroy() });
    }
  }
}
