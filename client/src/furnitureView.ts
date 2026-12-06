import Phaser from "phaser";
import { ITEMS, TILE_SIZE, pieceOf, type CollisionGrid, type FurniturePiece, type MapPoint } from "@talesreach/shared";
import { audio } from "./audio";

/** A placed piece, as the server shares it with everyone in that house. */
export interface FurnitureState {
  map: string;
  inst: number;
  x: number;
  y: number;
  def: string;
}

interface Art {
  root: Phaser.GameObjects.Container;
  state: FurnitureState;
  piece: FurniturePiece;
  def: string;
}

const T = TILE_SIZE;

/**
 * Furniture in homes (task 3.6c): drawn from the same Kenney indoor tiles as the rest of the
 * cottage, trophies on little wooden plaques on the wall. Solid pieces are added to the local
 * collision grid so walking (and tap-to-walk paths) go round them, as the server does.
 */
export class FurnitureView {
  private readonly art = new Map<string, Art>();
  private readonly baseGrids = new WeakMap<CollisionGrid, Uint8Array>();
  private gridKey = "";

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly host: { mapName(): string; grid(): CollisionGrid | undefined },
  ) {}

  sync(state: { furniture?: { forEach(cb: (f: FurnitureState, key: string) => void): void } }) {
    const map = this.host.mapName();
    const seen = new Set<string>();
    state.furniture?.forEach((f, key) => {
      if (f.map !== map) return;
      seen.add(key);
      let a = this.art.get(key);
      if (a && (a.def !== f.def || a.root.x !== f.x || a.root.y !== f.y)) {
        a.root.destroy();
        this.art.delete(key);
        a = undefined;
      }
      if (!a) {
        const piece = pieceOf(f.def);
        if (!piece) return;
        a = { root: this.draw(f, piece), state: f, piece, def: f.def };
        this.art.set(key, a);
      }
    });
    for (const [key, a] of this.art) {
      if (seen.has(key)) continue;
      a.root.destroy();
      this.art.delete(key);
    }
    this.updateGrid();
  }

  /** Solid pieces block walking (rebuilt from the bare map whenever they change). */
  private updateGrid() {
    const grid = this.host.grid();
    if (!grid) return;
    if (!this.baseGrids.has(grid)) this.baseGrids.set(grid, new Uint8Array(grid.blocked));
    const solid = [...this.art.values()].filter((a) => a.piece.solid);
    const key = solid.map((a) => `${a.state.x},${a.state.y},${a.def}`).sort().join("|");
    if (key === this.gridKey) return;
    this.gridKey = key;
    grid.blocked.set(this.baseGrids.get(grid)!);
    for (const a of solid) {
      const tx = Math.floor(a.state.x / T);
      const ty = Math.floor(a.state.y / T);
      for (let y = ty; y < ty + a.piece.h; y++) for (let x = tx; x < tx + a.piece.w; x++) grid.blocked[y * grid.width + x] = 1;
    }
  }

  private draw(f: FurnitureState, piece: FurniturePiece): Phaser.GameObjects.Container {
    const root = this.scene.add.container(f.x, f.y);
    if (piece.layer === "wall") {
      // A trophy on a little wooden plaque.
      const g = this.scene.add.graphics();
      g.fillStyle(0x3a2410, 1).fillRect(2, 3, 12, 11);
      g.fillStyle(0x7a4e26, 1).fillRect(3, 4, 10, 9);
      g.fillStyle(0xc9a26a, 1).fillRect(7, 1, 2, 2);
      const icon = this.scene.add.text(8, 8.5, ITEMS[f.def]?.icon ?? "★", { fontSize: "9px", resolution: 4 }).setOrigin(0.5);
      root.add([g, icon]);
      root.setDepth(3.2);
    } else {
      piece.frames.forEach((frame, i) => {
        if (frame < 0) return;
        root.add(this.scene.add.image((i % piece.w) * T, Math.floor(i / piece.w) * T, "rpg", frame).setOrigin(0));
      });
      // Rugs under everything; seats and beds under whoever's on them; the rest stand up (y-sorted).
      const low = piece.layer === "floor" ? 2.5 : piece.use === "seat" || piece.use === "bed" || !piece.solid ? 3.1 : f.y + piece.h * T - 4;
      root.setDepth(low);
      if (f.def === "candle_stand") {
        const glow = this.scene.add.circle(8, 4, 6, 0xffc46b, 0.25).setBlendMode(Phaser.BlendModes.ADD);
        this.scene.tweens.add({ targets: glow, alpha: { from: 0.15, to: 0.35 }, scale: { from: 0.9, to: 1.15 }, duration: 700, yoyo: true, repeat: -1 });
        root.add(glow);
      }
    }
    return root;
  }

  /** Something was just put down: it drops in with a puff of dust. */
  placed(key: string) {
    this.scene.time.delayedCall(80, () => {
      const a = this.art.get(key);
      if (!a) return;
      const r = a.root;
      const y = r.y;
      r.setY(y - 10).setAlpha(0);
      this.scene.tweens.add({ targets: r, y, alpha: 1, duration: 260, ease: "Bounce.easeOut" });
      audio.play("thud", { volume: 0.4 });
      const w = a.piece.w * T;
      const h = a.piece.h * T;
      for (let i = 0; i < 6; i++) {
        const d = this.scene.add.circle(r.x + Math.random() * w, r.y + h - 1, 1.5, 0xd8c8a8, 0.8).setDepth(r.depth + 1);
        this.scene.tweens.add({ targets: d, x: d.x + (Math.random() - 0.5) * 10, y: d.y - 3 - Math.random() * 4, alpha: 0, delay: 200, duration: 450, onComplete: () => d.destroy() });
      }
    });
  }

  /** Picked up: it lifts and fades (drawn as a ghost since the real one is already gone). */
  pickedUp(at: { x: number; y: number; def: string } | undefined) {
    const piece = at && pieceOf(at.def);
    if (!at || !piece || piece.layer === "wall") return;
    const ghost = this.scene.add.container(at.x, at.y).setDepth(at.y + 40);
    piece.frames.forEach((frame, i) => {
      if (frame >= 0) ghost.add(this.scene.add.image((i % piece.w) * T, Math.floor(i / piece.w) * T, "rpg", frame).setOrigin(0));
    });
    this.scene.tweens.add({ targets: ghost, y: at.y - 12, alpha: 0, duration: 380, ease: "Quad.easeOut", onComplete: () => ghost.destroy() });
    audio.play("cloth", { volume: 0.4 });
  }

  /** Where a piece is (for the pick-up ghost), by its key. */
  where(key: string): { x: number; y: number; def: string } | undefined {
    const a = this.art.get(key);
    return a && { x: a.root.x, y: a.root.y, def: a.def };
  }

  /** The placed piece under a tap (the top-most layer first). */
  at(p: { x: number; y: number }): { key: string; def: string; piece: FurniturePiece; x: number; y: number } | null {
    const order = { wall: 0, thing: 1, floor: 2 } as const;
    let best: { key: string; def: string; piece: FurniturePiece; x: number; y: number } | null = null;
    for (const [key, a] of this.art) {
      const x0 = a.state.x;
      const y0 = a.state.y;
      if (p.x < x0 || p.y < y0 || p.x >= x0 + a.piece.w * T || p.y >= y0 + a.piece.h * T) continue;
      if (!best || order[a.piece.layer] < order[best.piece.layer]) best = { key, def: a.def, piece: a.piece, x: x0, y: y0 };
    }
    return best;
  }

  /** Placed chairs and beds, as seat points for tap-to-sit. */
  seats(): MapPoint[] {
    const out: MapPoint[] = [];
    for (const [key, a] of this.art) {
      if (a.piece.use === "seat") out.push({ name: key, type: "seat_s", x: a.state.x + 8, y: a.state.y + 8 });
      if (a.piece.use === "bed") out.push({ name: key, type: "bed", x: a.state.x + 8, y: a.state.y + 8 });
    }
    return out;
  }

  /** All the pieces (for the client-side "does it fit here" preview). */
  pieces(): { x: number; y: number; piece: FurniturePiece }[] {
    return [...this.art.values()].map((a) => ({ x: Math.floor(a.state.x / T), y: Math.floor(a.state.y / T), piece: a.piece }));
  }

  /** Is this tile blocked on the bare map (before any furniture)? */
  baseBlocked(tx: number, ty: number): boolean {
    const grid = this.host.grid();
    if (!grid || tx < 0 || ty < 0 || tx >= grid.width || ty >= grid.height) return true;
    const base = this.baseGrids.get(grid) ?? grid.blocked;
    return base[ty * grid.width + tx] === 1;
  }

  /** Is there a storage barrel here? */
  chestAt(p: { x: number; y: number }): { x: number; y: number } | null {
    const hit = this.at(p);
    return hit?.piece.use === "chest" ? { x: hit.x + 8, y: hit.y + 8 } : null;
  }

  clear() {
    for (const a of this.art.values()) a.root.destroy();
    this.art.clear();
    this.gridKey = "";
  }
}
