import Phaser from "phaser";
import type { Room } from "@colyseus/sdk";
import { DISH_RANGE, ITEMS, TABLE_MENUS, type Vec2 } from "@talesreach/shared";
import { audio } from "./audio";
import type { CharacterView } from "./character";

/** A dish on a table, as the server shares it ("" def = an empty plate). */
export interface DishView {
  map: string;
  x: number;
  y: number;
  def: string;
  owner: string;
}

export interface DishHost {
  room: Room;
  mapName(): string;
  myPid(): string;
  myPosition(): Vec2 | undefined;
  avatar(sessionId: string): CharacterView | undefined;
  npcView(id: string): CharacterView | undefined;
  toast(text: string): void;
}

interface DishArt {
  root: Phaser.GameObjects.Container;
  food: Phaser.GameObjects.Graphics;
  def: string;
  state: DishView;
  steam: number;
}

const HOT = new Set(["cooked_meat", "mushroom_stew", "baked_potato", "cooked_fish", "bread"]);

/**
 * Food on the inn tables (owner request): little pixel-art dishes drawn in code in the 16x16 style
 * (plate, loaf, roast, stew, fish, potato, apple, a mug of ale), with steam off hot food. Tap your
 * own dish to eat it; the plate is left empty for a little while.
 */
export class DishesView {
  private readonly dishes = new Map<string, DishArt>();

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly host: DishHost,
  ) {
    host.room.onMessage("served", (m: { npc: string; dish: string; for: string }) => {
      const waiter = host.npcView(m.npc);
      waiter?.bob(1, 2, 260); // a little bow as the plate goes down
      const mine = m.for === host.myPid();
      if (mine) {
        audio.play("coins", { volume: 0.25, detune: 1200 });
        host.toast("🍽️ Your food is here! Tap the dish to eat.");
      }
      // The dish might arrive in state a moment after the message: pop it in when it does.
      this.scene.time.delayedCall(60, () => {
        const d = this.dishes.get(m.dish);
        if (d) this.scene.tweens.add({ targets: d.root, scale: { from: 0.2, to: 1 }, duration: 260, ease: "Back.easeOut" });
      });
    });
    host.room.onMessage("ordered", (m: { dish: string; waiter: string; ahead: number }) => {
      const name = ITEMS[m.dish]?.name ?? m.dish;
      host.toast(`🧾 ${m.waiter} is bringing your ${name.toLowerCase()}${m.ahead ? ` (after ${m.ahead} other order${m.ahead > 1 ? "s" : ""})` : ""}.`);
      audio.play("page", { volume: 0.4 });
    });
  }

  sync(state: { dishes?: { forEach(cb: (d: DishView, id: string) => void): void } }) {
    const map = this.host.mapName();
    const seen = new Set<string>();
    state.dishes?.forEach((d, id) => {
      if (d.map !== map) return;
      seen.add(id);
      let a = this.dishes.get(id);
      if (!a) {
        const root = this.scene.add.container(d.x, d.y).setDepth(d.y - 6);
        const plate = this.scene.add.graphics();
        const food = this.scene.add.graphics();
        root.add([plate, food]);
        a = { root, food, def: "\u0000", state: d, steam: Math.random() * 800 };
        this.dishes.set(id, a);
        if (d.def !== "ale") drawPlate(plate);
      }
      a.state = d;
      if (a.def !== d.def) {
        const wasFull = a.def !== "\u0000" && a.def !== "";
        a.def = d.def;
        a.food.clear();
        drawFood(a.food, d.def);
        if (wasFull && !d.def) this.crumbs(a.root.x, a.root.y);
      }
    });
    for (const [id, a] of this.dishes) {
      if (seen.has(id)) continue;
      const root = a.root;
      this.scene.tweens.add({ targets: root, alpha: 0, duration: 300, onComplete: () => root.destroy() });
      this.dishes.delete(id);
    }
  }

  /** Steam rising off hot food, foam settling on ale. */
  update(deltaMs: number) {
    for (const a of this.dishes.values()) {
      if (!HOT.has(a.def) && a.def !== "ale") continue;
      a.steam -= deltaMs;
      if (a.steam > 0) continue;
      a.steam = 700 + Math.random() * 600;
      const x = a.root.x + (Math.random() - 0.5) * 4;
      const y = a.root.y - 3;
      const puff = this.scene.add.circle(x, y, a.def === "ale" ? 0.8 : 1.2, 0xffffff, a.def === "ale" ? 0.8 : 0.45).setDepth(a.root.depth + 1);
      this.scene.tweens.add({ targets: puff, y: y - (a.def === "ale" ? 3 : 9), x: x + (Math.random() - 0.5) * 3, alpha: 0, duration: 1100, ease: "Sine.easeOut", onComplete: () => puff.destroy() });
    }
  }

  /** My own dish under a tap (within reach), if any. */
  tapAt(at: Vec2): string | null {
    const me = this.host.myPosition();
    for (const [id, a] of this.dishes) {
      if (!a.def || a.state.owner !== this.host.myPid()) continue;
      if (Math.abs(at.x - a.root.x) > 8 || Math.abs(at.y - a.root.y) > 8) continue;
      if (me && Math.hypot(me.x - a.root.x, me.y - a.root.y) > DISH_RANGE) {
        this.host.toast("Sit at your table to eat that.");
        return id;
      }
      this.host.room.send("eatDish", { id });
      return id;
    }
    return null;
  }

  /** Is this map one with table service? */
  static served(map: string): boolean {
    return !!TABLE_MENUS[map];
  }

  clear() {
    for (const a of this.dishes.values()) a.root.destroy();
    this.dishes.clear();
  }

  private crumbs(x: number, y: number) {
    for (let i = 0; i < 4; i++) {
      const c = this.scene.add.rectangle(x, y - 1, 1, 1, 0xc98b3f).setDepth(y);
      this.scene.tweens.add({ targets: c, x: x + (Math.random() - 0.5) * 10, y: y + 2 + Math.random() * 3, alpha: 0, duration: 400, onComplete: () => c.destroy() });
    }
  }
}

function drawPlate(g: Phaser.GameObjects.Graphics) {
  g.fillStyle(0x8f7e63, 1).fillEllipse(0, 0.6, 11, 5.5);
  g.fillStyle(0xf2ead8, 1).fillEllipse(0, 0, 10, 5);
  g.fillStyle(0xdcd2bc, 1).fillEllipse(0, 0.3, 6, 2.6);
}

/** Each dish in a few flat pixel shapes (16x16 style, no outlines blurred). */
function drawFood(g: Phaser.GameObjects.Graphics, def: string) {
  switch (def) {
    case "bread":
      g.fillStyle(0x9a5f22, 1).fillEllipse(0, -0.5, 7, 4);
      g.fillStyle(0xd49a4a, 1).fillEllipse(0, -1.2, 6, 2.6);
      g.fillStyle(0xf0c27a, 1).fillRect(-2, -2, 1, 1).fillRect(0, -2, 1, 1).fillRect(2, -2, 1, 1);
      break;
    case "cooked_meat":
      g.fillStyle(0x6e2a12, 1).fillEllipse(-0.5, -0.6, 6, 4);
      g.fillStyle(0xa4471f, 1).fillEllipse(-1, -1.2, 4.4, 2.4);
      g.fillStyle(0xf4ecd8, 1).fillRect(2, -1.5, 3, 1).fillRect(4, -2, 1, 2);
      break;
    case "cooked_fish":
      g.fillStyle(0x8c96a0, 1).fillEllipse(-0.5, -0.4, 7, 2.6);
      g.fillStyle(0xc9a26a, 1).fillEllipse(-1, -0.8, 5, 1.4);
      g.fillStyle(0x8c96a0, 1).fillTriangle(3, -0.4, 5, -2, 5, 1.2);
      g.fillStyle(0x222222, 1).fillRect(-3.5, -1, 0.8, 0.8);
      break;
    case "baked_potato":
      g.fillStyle(0x7b5228, 1).fillEllipse(0, -0.6, 5.5, 3.8);
      g.fillStyle(0xf0dca0, 1).fillEllipse(0, -1.2, 3, 1.6);
      g.fillStyle(0xffe27a, 1).fillRect(-0.5, -2, 1.5, 1);
      break;
    case "mushroom_stew":
      g.fillStyle(0x5a3a22, 1).fillEllipse(0, -0.5, 7.5, 4.5);
      g.fillStyle(0x8a5a2e, 1).fillEllipse(0, -1, 6, 2.6);
      g.fillStyle(0xe8dcc8, 1).fillRect(-1.5, -1.5, 1, 1).fillRect(1, -1, 1, 1);
      break;
    case "apple":
      g.fillStyle(0xb02a20, 1).fillCircle(0, -1, 2);
      g.fillStyle(0xe2574a, 1).fillRect(-1, -2, 1, 1);
      g.fillStyle(0x5a3a1a, 1).fillRect(0, -3.5, 0.8, 1.2);
      g.fillStyle(0x5fa040, 1).fillRect(0.8, -3.6, 1.2, 0.8);
      break;
    case "ale":
      // A wooden tankard with a head of foam and a handle.
      g.fillStyle(0x6b4423, 1).fillRect(-2, -5, 4, 6);
      g.fillStyle(0xd9a441, 1).fillRect(-1.5, -4, 3, 4);
      g.fillStyle(0xfff6e0, 1).fillRect(-2.2, -6, 4.4, 1.6);
      g.fillStyle(0x6b4423, 1).fillRect(2, -4, 1.4, 0.8).fillRect(2.8, -4, 0.8, 3).fillRect(2, -1.6, 1.4, 0.8);
      break;
    case "":
      break; // eaten: just crumbs on the plate
    default: {
      g.fillStyle(0xc98b3f, 1).fillEllipse(0, -0.5, 5, 3);
    }
  }
  if (def === "") g.fillStyle(0xc9a26a, 0.8).fillRect(-1, -0.5, 1, 0.6).fillRect(1.5, 0, 0.8, 0.6);
}
