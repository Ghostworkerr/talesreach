import Phaser from "phaser";
import type { Room } from "@colyseus/sdk";
import { BEFRIEND_RANGE, KIN, isKinSpecies } from "@talesreach/shared";
import { drawKin, kinHeight } from "./kinArt";
import { snap } from "./character";

interface Host {
  mapName(): string;
  /** Where a player's figure is drawn (feet), and which way they face (-1 left, 1 right). */
  avatar(id: string): { x: number; y: number; face: number } | undefined;
  floatText(text: string, x: number, y: number, colour?: string): void;
}

interface Drawn {
  g: Phaser.GameObjects.Graphics;
  species: string;
  x: number;
  y: number;
  phase: number;
  face: number;
  moving: boolean;
  label?: Phaser.GameObjects.Text;
  frame: string;
}

type WildRow = { species: string; map: string; x: number; y: number; action: string; faceX: number };
type PlayerRow = { map: string; x: number; y: number; companion?: string; companionName?: string; companionLevel?: number };

/**
 * Wildkin in the 2D world (docs/MOUNTS_AND_KIN.md): wild ones roaming (from the server), and each
 * player's companion trotting along behind them (follows on screen, so every client sees the same
 * pet without the server sending its every step). All drawn in code by kinArt.ts, every part moving.
 */
export class WildkinView {
  private readonly wild = new Map<string, Drawn>();
  private readonly pets = new Map<string, Drawn>();

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly room: Room,
    private readonly host: Host,
  ) {
    room.onMessage("kinJoined", (m: { wild: string }) => {
      const d = this.wild.get(m.wild);
      if (d) this.hearts(d.x, d.y - 8);
    });
    room.onMessage("kinAssist", (m: { id: string }) => {
      const d = this.pets.get(m.id);
      if (d) this.host.floatText("✦", d.x, d.y - 10, "#ffd060");
    });
    room.onMessage("kinGuard", (m: { id: string }) => {
      const d = this.pets.get(m.id);
      if (d) this.host.floatText("🛡️", d.x, d.y - 12);
    });
    room.onMessage("kinLevel", (m: { id: string }) => {
      const d = this.pets.get(m.id);
      if (d) this.host.floatText("⬆", d.x, d.y - 14, "#9fe3ff");
    });
    room.onMessage("kinCalled", (m: { id: string }) => {
      const d = this.pets.get(m.id);
      if (d) this.hearts(d.x, d.y - 6);
    });
  }

  private make(species: string, x: number, y: number, name?: string): Drawn {
    const g = this.scene.add.graphics();
    const d: Drawn = { g, species, x, y, phase: Math.random(), face: 1, moving: false, frame: "" };
    if (name) {
      d.label = this.scene.add
        .text(x, y, name, { fontFamily: "system-ui, sans-serif", fontSize: "7px", color: "#ffe9b0", stroke: "#000000", strokeThickness: 2 })
        .setOrigin(0.5, 1)
        .setResolution(4);
    }
    return d;
  }

  private drop(d: Drawn) {
    d.g.destroy();
    d.label?.destroy();
  }

  private draw(d: Drawn, t: number) {
    const frame = `${d.moving ? 1 : 0}|${Math.floor(d.phase * 12)}|${d.moving ? 0 : Math.floor(t * 4)}`;
    if (frame !== d.frame) {
      d.frame = frame;
      drawKin(d.g, d.species, d.phase, d.moving, t);
    }
    d.g.setPosition(snap(d.x), snap(d.y)).setScale(d.face < 0 ? -1 : 1, 1).setDepth(d.y);
    if (d.label) d.label.setPosition(snap(d.x), snap(d.y - kinHeight(d.species) - 2)).setDepth(d.y + 0.1);
  }

  update(dtMs: number) {
    const state = this.room.state as unknown as { wildkin?: Map<string, WildRow>; players?: Map<string, PlayerRow> };
    const map = this.host.mapName();
    const t = performance.now() / 1000;
    const dt = Math.min(0.1, dtMs / 1000);
    // Wild ones: ease toward where the server says they are.
    const alive = new Set<string>();
    state.wildkin?.forEach((k, id) => {
      if (k.map !== map || !isKinSpecies(k.species)) return;
      alive.add(id);
      let d = this.wild.get(id);
      if (!d) {
        d = this.make(k.species, k.x, k.y);
        this.wild.set(id, d);
      }
      const dx = k.x - d.x;
      const dy = k.y - d.y;
      const dist = Math.hypot(dx, dy);
      const k2 = Math.min(1, dt * 8);
      d.x += dx * k2;
      d.y += dy * k2;
      d.moving = dist > 0.6 || k.action === "walk" || k.action === "flee";
      if (d.moving) d.phase = (d.phase + (dist * k2) / 14 + dt * (k.action === "flee" ? 3 : 1.2)) % 1;
      d.face = k.faceX < 0 ? -1 : 1;
      this.draw(d, t);
    });
    for (const [id, d] of this.wild) if (!alive.has(id)) {
      this.drop(d);
      this.wild.delete(id);
    }
    // Companions: trot along behind their owner, catching up when left behind.
    const pets = new Set<string>();
    state.players?.forEach((p, id) => {
      if (!p.companion || p.map !== map || !isKinSpecies(p.companion)) return;
      const owner = this.host.avatar(id);
      if (!owner) return;
      pets.add(id);
      let d = this.pets.get(id);
      if (!d || d.species !== p.companion) {
        if (d) this.drop(d);
        d = this.make(p.companion, owner.x - owner.face * 20, owner.y + 9, p.companionName || KIN[p.companion].name);
        this.pets.set(id, d);
      }
      // Play-test: right on your feet, its name hid under yours. A step behind and below.
      const tx = owner.x - owner.face * 20;
      const ty = owner.y + 9;
      const dx = tx - d.x;
      const dy = ty - d.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 160) {
        d.x = tx;
        d.y = ty;
      } else if (dist > 3) {
        const speed = Math.min(dist * 4, 260) * dt;
        d.x += (dx / dist) * speed;
        d.y += (dy / dist) * speed;
        d.phase = (d.phase + speed / 14) % 1;
        if (Math.abs(dx) > 1) d.face = dx < 0 ? -1 : 1;
      }
      d.moving = dist > 3;
      if (!d.moving) d.face = owner.face;
      if (d.label && p.companionName && d.label.text !== p.companionName) d.label.setText(p.companionName);
      this.draw(d, t);
    });
    for (const [id, d] of this.pets) if (!pets.has(id)) {
      this.drop(d);
      this.pets.delete(id);
    }
  }

  /** The wild one nearest to you within befriending range. */
  nearest(me: { x: number; y: number }): { id: string; species: string; d: number } | null {
    let best: { id: string; species: string; d: number } | null = null;
    for (const [id, w] of this.wild) {
      const d = Math.hypot(w.x - me.x, w.y - me.y);
      if (d <= BEFRIEND_RANGE - 4 && (!best || d < best.d)) best = { id, species: w.species, d };
    }
    return best;
  }

  /** For the 3D view: every wild one and companion, where it's drawn. */
  snapshot(): { id: string; species: string; x: number; y: number; face: number; name?: string }[] {
    const out: { id: string; species: string; x: number; y: number; face: number; name?: string }[] = [];
    for (const [id, d] of this.wild) out.push({ id: `wild:${id}`, species: d.species, x: d.x, y: d.y, face: d.face });
    for (const [id, d] of this.pets) out.push({ id: `pet:${id}`, species: d.species, x: d.x, y: d.y, face: d.face, name: d.label?.text });
    return out;
  }

  /** Hide the 2D art (the 3D view draws them itself). */
  setVisible(on: boolean) {
    for (const d of [...this.wild.values(), ...this.pets.values()]) {
      d.g.setVisible(on);
      d.label?.setVisible(on);
    }
  }

  private hearts(x: number, y: number) {
    for (let i = 0; i < 3; i++) this.scene.time.delayedCall(i * 120, () => this.host.floatText("💛", x + (i - 1) * 5, y));
  }

  destroy() {
    for (const d of [...this.wild.values(), ...this.pets.values()]) this.drop(d);
    this.wild.clear();
    this.pets.clear();
  }
}
