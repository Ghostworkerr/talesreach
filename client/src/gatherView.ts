import Phaser from "phaser";
import type { Room } from "@colyseus/sdk";
import { ITEMS, NODE_INFO, type NodeKind, type Vec2, itemLabel } from "@talesreach/shared";
import { audio, type SfxName } from "./audio";
import type { CharacterView } from "./character";

/** A gathering spot as the server shares it. */
export interface NodeView {
  kind: string;
  map: string;
  x: number;
  y: number;
  left: number;
  max: number;
}

export interface GatherHost {
  room: Room;
  mapName(): string;
  avatar(sessionId: string): CharacterView | undefined;
  toast(text: string): void;
}

interface NodeArt {
  kind: NodeKind;
  root: Phaser.GameObjects.Container;
  art: Phaser.GameObjects.Graphics;
  left: number;
  state: NodeView;
}

/** Friendly words for refusals from gathering, crafting and shops. */
const REFUSALS: Record<string, string> = {
  "picked clean": "Nothing left here for now — it grows back after a while.",
  "nothing there": "There's nothing to gather there.",
  "skill too low": "You're not skilled enough for that yet — practise simpler things first.",
  missing: "You don't have everything you need.",
  "no workbench": "Stand at the workbench (🪚) to make that.",
  "no loom": "Stand at the loom (🧵) to weave that.",
  "no alchemy": "Stand at the alchemy table (⚗️) to mix potions.",
  "no brewery": "Stand at the brewing barrel (🍺) to brew.",
  interrupted: "You were interrupted.",
  "not enough coins": "You don't have enough coins.",
  "not sold here": "They don't sell that here.",
  "won't serve you": "They won't serve you here — mend your standing first (see 🏅 Standing in Skills).",
  "won't deal with you": "They won't deal with you — they've heard too much bad about you. Make amends: bring them a gift, help with their quests (or their family's and friends'), and in time they'll come round.",
  "vendor cap": "Bram can't buy any more from you today — come back tomorrow.",
  worthless: "Nobody would pay for that.",
  "too many": "You don't have that many.",
};

/**
 * Gathering spots on screen (task 2.9): herb patches, berry bushes, mushrooms, fallen logs and
 * iron rocks drawn in code; they look picked-over when used up, shake when someone gathers, and
 * fill back in as they regrow. Also the gathering, fishing and smithing animations.
 */
export class GatherView {
  private readonly nodes = new Map<string, NodeArt>();
  /** Fishing lines in the water, per player. */
  private readonly lines = new Map<string, { g: Phaser.GameObjects.Graphics; bob: Phaser.GameObjects.Arc; to: Vec2; t: number }>();

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly host: GatherHost,
  ) {
    const room = host.room;
    room.onMessage("gathering", (m: { id: string; node: string; kind: NodeKind }) => this.onGathering(m.id, m.node, m.kind));
    room.onMessage("gathered", (m: { id: string; node: string; kind: NodeKind }) => this.onGathered(m.node, m.kind));
    room.onMessage("fishing", (m: { id: string; x: number; y: number }) => this.castLine(m.id, { x: m.x, y: m.y }));
    room.onMessage("fished", (m: { id: string; caught: boolean }) => this.reelIn(m.id, m.caught));
    room.onMessage("craftDone", (m: { id: string; def: string }) => this.craftDone(m.id, m.def));
    room.onMessage("crafted", (m: { ok: boolean; def: string; ruined?: string; quality?: number }) => {
      const d = ITEMS[m.def];
      if (m.ok) {
        audio.play(m.quality === 3 ? "jingleWelcome" : "confirm", { volume: 0.6 });
        const name = m.quality === undefined ? d?.name ?? m.def : itemLabel({ def: m.def, quality: m.quality });
        host.toast(`${d?.icon ?? "✨"} You made ${m.quality === 3 ? "a " : ""}${name}!${m.quality === 3 ? " Your name is on it." : m.quality === 0 ? " A bit rough — practise to do better." : ""}`);
      } else {
        audio.play("error", { volume: 0.4 });
        host.toast(`It went wrong — ${ITEMS[m.ruined ?? ""]?.name.toLowerCase() ?? "some of it"} was ruined. Practice makes perfect!`);
      }
    });
    room.onMessage("rejected", (m: { reason: string }) => {
      const text = REFUSALS[m.reason];
      if (text) host.toast(text);
      if (m.reason === "interrupted") this.reelIn(room.sessionId, false, true);
    });
  }

  /** Every server update: spots in view (and how picked-over they are). */
  sync(state: { nodes?: { forEach(cb: (n: NodeView, id: string) => void): void } }) {
    const mapName = this.host.mapName();
    const seen = new Set<string>();
    state.nodes?.forEach((n, id) => {
      if (n.map !== mapName) return;
      seen.add(id);
      let a = this.nodes.get(id);
      if (!a) {
        a = this.create(n);
        this.nodes.set(id, a);
      }
      a.state = n;
      if (n.left !== a.left) {
        const grew = n.left > a.left;
        a.left = n.left;
        drawNode(a.art, a.kind, n.left / Math.max(1, n.max));
        if (grew) this.scene.tweens.add({ targets: a.root, scale: { from: 0.85, to: 1 }, duration: 400, ease: "Back.easeOut" });
      }
    });
    for (const [id, a] of this.nodes) {
      if (seen.has(id)) continue;
      a.root.destroy();
      this.nodes.delete(id);
    }
  }

  /** A new map: its spots come with the next update. */
  clear() {
    for (const a of this.nodes.values()) a.root.destroy();
    this.nodes.clear();
    for (const l of this.lines.values()) {
      l.g.destroy();
      l.bob.destroy();
    }
    this.lines.clear();
  }

  /** The nearest spot within `range` of you that still has something on it. */
  nearest(me: Vec2, range: number): { id: string; label: string; d: number; empty: boolean } | null {
    let best: { id: string; label: string; d: number; empty: boolean } | null = null;
    for (const [id, a] of this.nodes) {
      const d = Math.hypot(a.state.x - me.x, a.state.y - me.y);
      if (d > range || (best && d >= best.d)) continue;
      best = { id, label: a.state.left > 0 ? NODE_INFO[a.kind].verb : `${NODE_INFO[a.kind].name} (picked clean)`, d, empty: a.state.left <= 0 };
    }
    return best;
  }

  update(deltaMs: number) {
    for (const [id, l] of this.lines) {
      const view = this.host.avatar(id);
      if (!view) continue;
      l.t += deltaMs;
      // The bobber bobs; the line sags from the rod tip to it.
      l.bob.setPosition(l.to.x, l.to.y + Math.sin(l.t / 180) * 0.8);
      const tip = { x: view.feet.x + (l.to.x >= view.feet.x ? 9 : -9), y: view.feet.y - 16 };
      l.g.clear().lineStyle(0.5, 0xe8e0d0, 0.9);
      const mid = { x: (tip.x + l.bob.x) / 2, y: Math.max(tip.y, l.bob.y) + 4 };
      const curve = new Phaser.Curves.QuadraticBezier(new Phaser.Math.Vector2(tip.x, tip.y), new Phaser.Math.Vector2(mid.x, mid.y), new Phaser.Math.Vector2(l.bob.x, l.bob.y));
      curve.draw(l.g, 12);
    }
  }

  // ------------------------------------------------------------------ animations
  private create(n: NodeView): NodeArt {
    const kind = n.kind as NodeKind;
    const art = this.scene.add.graphics();
    drawNode(art, kind, n.left / Math.max(1, n.max));
    const root = this.scene.add.container(n.x, n.y + 6, [art]).setDepth(n.y + 6);
    return { kind, root, art, left: n.left, state: n };
  }

  private shake(node: string) {
    const a = this.nodes.get(node);
    if (!a) return;
    this.scene.tweens.add({ targets: a.root, x: a.root.x + 1, duration: 50, yoyo: true, repeat: 3 });
  }

  private onGathering(id: string, node: string, kind: NodeKind) {
    const view = this.host.avatar(id);
    const a = this.nodes.get(node);
    if (!view) return;
    const mine = id === this.host.room.sessionId;
    if (a) view.face(a.state.x - view.feet.x, 1700);
    if (kind === "log" || kind === "ore") {
      // Swing at it: chop chop / clang clang, with chips flying.
      const hits = 3;
      for (let i = 0; i < hits; i++) {
        this.scene.time.delayedCall(250 + i * 450, () => {
          view.swingWeapon("slash", 200);
          view.lunge((a ? Math.sign(a.state.x - view.feet.x) : 1) * 1.5, 0, 80);
          this.shake(node);
          if (a) this.chips(a.state.x, a.state.y, kind === "ore" ? 0x9a9aa2 : 0xc8a070, kind === "ore");
          if (mine) audio.play(kind === "ore" ? "block" : "thud", { volume: 0.35, detune: kind === "ore" ? 400 : 0 });
        });
      }
    } else {
      view.crouch(1500);
      for (let i = 0; i < 3; i++) {
        this.scene.time.delayedCall(300 + i * 400, () => {
          this.shake(node);
          if (a) this.leaves(a.state.x, a.state.y - 4, kind === "berry" ? 0x5a7ad8 : kind === "mushroom" ? 0xb07a4a : 0x6aae4a);
          if (mine) audio.play("cloth", { volume: 0.25, detune: 600 + i * 150 });
        });
      }
    }
  }

  private onGathered(node: string, kind: NodeKind) {
    const a = this.nodes.get(node);
    if (!a) return;
    this.scene.tweens.add({ targets: a.root, scaleY: { from: 0.8, to: 1 }, duration: 250, ease: "Back.easeOut" });
    const icon = kind === "herb" ? "🌿" : kind === "berry" ? "🫐" : kind === "mushroom" ? "🍄" : kind === "log" ? "🪵" : "⛏️";
    const t = this.scene.add.text(a.state.x, a.state.y - 8, icon, { fontSize: "10px", resolution: 4 }).setOrigin(0.5).setDepth(200_001);
    this.scene.tweens.add({ targets: t, y: t.y - 14, alpha: 0, duration: 800, ease: "Quad.easeOut", onComplete: () => t.destroy() });
  }

  /** Fishing lines in the water now: who is fishing and where the bobber is (for the 3D view). */
  fishingLines(): { id: string; x: number; y: number }[] {
    return [...this.lines].map(([id, l]) => ({ id, x: l.bob.x, y: l.bob.y }));
  }

  private castLine(id: string, to: Vec2) {
    const view = this.host.avatar(id);
    if (!view) return;
    this.reelIn(id, false, true);
    view.face(to.x - view.feet.x, 3400);
    view.swingWeapon("cast", 260);
    const g = this.scene.add.graphics().setDepth(view.root.depth + 1);
    const bob = this.scene.add.circle(view.feet.x, view.feet.y - 16, 1.2, 0xff4a3a).setDepth(view.root.depth + 1);
    const line = { g, bob, to: { ...to }, t: 0 };
    this.lines.set(id, line);
    // The bobber flies out in an arc and plops in.
    this.scene.tweens.add({
      targets: bob,
      x: to.x,
      y: to.y,
      duration: 380,
      ease: "Quad.easeOut",
      onComplete: () => this.ripple(to.x, to.y),
    });
    if (id === this.host.room.sessionId) audio.play("swing", { volume: 0.35, detune: 900 });
  }

  private reelIn(id: string, caught: boolean, quiet = false) {
    const l = this.lines.get(id);
    if (!l) return;
    this.lines.delete(id);
    const view = this.host.avatar(id);
    if (!quiet) {
      this.ripple(l.to.x, l.to.y);
      if (caught && view) {
        // A fish leaps out of the water and arcs into your hands.
        const fish = this.scene.add.text(l.to.x, l.to.y, "🐟", { fontSize: "9px", resolution: 4 }).setOrigin(0.5).setDepth(200_001);
        this.scene.tweens.add({ targets: fish, x: view.feet.x, duration: 500, ease: "Linear" });
        this.scene.tweens.add({ targets: fish, y: view.feet.y - 26, duration: 250, ease: "Quad.easeOut", yoyo: true, onComplete: () => fish.destroy() });
        if (id === this.host.room.sessionId) audio.play("confirm", { volume: 0.5 });
      } else if (id === this.host.room.sessionId) this.host.toast("It got away…");
    }
    this.scene.tweens.add({ targets: [l.g, l.bob], alpha: 0, duration: 200, onComplete: () => (l.g.destroy(), l.bob.destroy()) });
  }

  private craftDone(id: string, def: string) {
    const view = this.host.avatar(id);
    if (!view) return;
    const t = this.scene.add.text(view.feet.x, view.feet.y - 24, ITEMS[def]?.icon ?? "✨", { fontSize: "11px", resolution: 4 }).setOrigin(0.5).setDepth(200_001).setScale(0.3);
    this.scene.tweens.add({ targets: t, scale: 1.2, y: t.y - 10, duration: 300, ease: "Back.easeOut" });
    this.scene.tweens.add({ targets: t, alpha: 0, delay: 900, duration: 400, onComplete: () => t.destroy() });
  }

  /** Smithing: hammer blows with sparks at the anvil. Called when a player's action turns to "smithing". */
  smith(id: string, anvil: Vec2 | null) {
    const view = this.host.avatar(id);
    if (!view) return;
    const mine = id === this.host.room.sessionId;
    if (anvil) view.face(anvil.x - view.feet.x, 4000);
    for (let i = 0; i < 5; i++) {
      this.scene.time.delayedCall(200 + i * 520, () => {
        view.swingWeapon("slash", 180);
        if (anvil) this.sparks(anvil.x, anvil.y - 8);
        if (mine) audio.play("block", { volume: 0.3, detune: 500 + (i % 2) * 200 });
      });
    }
  }

  private chips(x: number, y: number, colour: number, sparks: boolean) {
    for (let i = 0; i < 4; i++) {
      const c = this.scene.add.rectangle(x, y - 4, 1.2, 1.2, colour).setDepth(200_000);
      const dx = (Math.random() - 0.5) * 16;
      this.scene.tweens.add({ targets: c, x: x + dx, y: y - 10 - Math.random() * 6, duration: 180, ease: "Quad.easeOut", yoyo: true, onComplete: () => c.destroy() });
    }
    if (sparks) this.sparks(x, y - 4);
  }

  private sparks(x: number, y: number) {
    for (let i = 0; i < 5; i++) {
      const s = this.scene.add.circle(x, y, 0.7, 0xffd84a).setDepth(200_000).setBlendMode(Phaser.BlendModes.ADD);
      this.scene.tweens.add({ targets: s, x: x + (Math.random() - 0.5) * 18, y: y - Math.random() * 10, alpha: 0, duration: 260 + Math.random() * 200, onComplete: () => s.destroy() });
    }
  }

  private leaves(x: number, y: number, colour: number) {
    for (let i = 0; i < 3; i++) {
      const l = this.scene.add.ellipse(x + (Math.random() - 0.5) * 8, y, 2, 1.2, colour).setDepth(200_000);
      this.scene.tweens.add({ targets: l, y: y + 8, x: l.x + (Math.random() - 0.5) * 8, angle: 180, alpha: 0, duration: 600, onComplete: () => l.destroy() });
    }
  }

  private ripple(x: number, y: number) {
    const r = this.scene.add.ellipse(x, y, 4, 2).setStrokeStyle(0.6, 0xdff2ff, 0.9).setDepth(y + 1);
    this.scene.tweens.add({ targets: r, scaleX: 3, scaleY: 3, alpha: 0, duration: 600, onComplete: () => r.destroy() });
    if (Math.random() < 0.5) audio.play("dodge" as SfxName, { volume: 0.2, detune: -900 });
  }
}

/** Draw a gathering spot; `full` 0..1 is how much is left on it. Feet at (0, 0). */
export function drawNode(g: Phaser.GameObjects.Graphics, kind: NodeKind, full: number) {
  g.clear();
  g.fillStyle(0x000000, 0.2).fillEllipse(0, 1, 12, 3);
  switch (kind) {
    case "herb": {
      // A leafy clump with little white flowers; picked bare it's just stubble.
      const n = full > 0 ? 3 + Math.round(full * 3) : 0;
      g.fillStyle(0x3e7a32, 1);
      for (let i = 0; i < n; i++) g.fillEllipse(-4 + (i * 8) / Math.max(1, n - 1), -3 - (i % 2) * 2, 3, 6);
      g.fillStyle(0x5aa04a, 1);
      for (let i = 0; i < n; i += 2) g.fillEllipse(-3 + i * 1.6, -5, 2, 4);
      if (full > 0) g.fillStyle(0xf4f0e0, 1).fillCircle(-2, -7, 0.8).fillCircle(2.5, -6, 0.8);
      else g.fillStyle(0x6a5a3a, 1).fillRect(-3, -1.5, 1, 1.5).fillRect(0, -2, 1, 2).fillRect(3, -1.5, 1, 1.5);
      break;
    }
    case "berry": {
      g.fillStyle(0x2e6a2a, 1).fillCircle(0, -5, 6);
      g.fillStyle(0x3e8a36, 1).fillCircle(-2, -7, 3.5).fillCircle(3, -5, 3);
      const dots = Math.round(full * 7);
      g.fillStyle(0x3a4ad8, 1);
      const spots = [[-3, -4], [2, -8], [4, -3], [-1, -9], [0, -2], [-4, -7], [3, -6]];
      for (let i = 0; i < dots; i++) g.fillCircle(spots[i]![0]!, spots[i]![1]!, 0.9);
      break;
    }
    case "mushroom": {
      const n = Math.round(full * 3);
      const caps = [[-3, 0, 3], [2, 1, 2.5], [0, -1, 2]];
      for (let i = 0; i < n; i++) {
        const [x, y, r] = caps[i]!;
        g.fillStyle(0xe8dcc4, 1).fillRect(x! - 0.6, y! - 3, 1.2, 3);
        g.fillStyle(0x8a5a32, 1).fillEllipse(x!, y! - 3.5, r! * 2, r! * 1.2);
        g.fillStyle(0xf0e0c8, 1).fillCircle(x! - 0.6, y! - 4, 0.5);
      }
      if (n === 0) g.fillStyle(0x5a4a32, 0.6).fillEllipse(0, 0, 6, 2);
      break;
    }
    case "log": {
      // A fallen log; chopped down it gets shorter, then only chips remain.
      const len = 4 + full * 10;
      if (full > 0) {
        g.fillStyle(0x6a4428, 1).fillRoundedRect(-len / 2, -5, len, 5, 2);
        g.fillStyle(0x82583a, 1).fillRect(-len / 2 + 1, -4.5, len - 2, 1);
        g.fillStyle(0xc8a070, 1).fillEllipse(len / 2, -2.5, 3, 5);
        g.lineStyle(0.5, 0x8a6a42, 1).strokeEllipse(len / 2, -2.5, 1.6, 2.8);
      } else g.fillStyle(0xc8a070, 0.8).fillRect(-3, -1, 1.5, 1).fillRect(1, -1.5, 1.5, 1).fillRect(3, -0.5, 1, 1);
      break;
    }
    case "ore": {
      const s = 0.7 + full * 0.3;
      g.fillStyle(0x6e6a68, 1).fillTriangle(-7 * s, 0, 7 * s, 0, 0, -10 * s).fillCircle(-3 * s, -3 * s, 4 * s).fillCircle(3 * s, -3 * s, 4 * s);
      g.fillStyle(0x8a8684, 1).fillCircle(-2 * s, -6 * s, 2 * s);
      const veins = Math.round(full * 4);
      g.fillStyle(0xb0502a, 1);
      const spots = [[-3, -3], [2, -5], [3, -2], [-1, -7]];
      for (let i = 0; i < veins; i++) g.fillRect(spots[i]![0]! * s, spots[i]![1]! * s, 1.6, 1.2);
      break;
    }
  }
}
