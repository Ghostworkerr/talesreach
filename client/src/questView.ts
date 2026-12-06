import Phaser from "phaser";
import type { Room } from "@colyseus/sdk";
import type { CharacterView } from "./character";

export interface QuestViewHost {
  room: Room;
  /** Where an NPC is drawn (if on screen). */
  npc(id: string): { x: number; y: number } | undefined;
  avatar(sessionId: string): CharacterView | undefined;
  /** NPCs with a new quest for you, and with one to hand in. */
  markers(): { offers: string[]; ready: string[] };
}

const WORLD_RES = 4;

/**
 * Quests in the world (task 2.10): a bobbing gold "!" over people with a quest for you, a "?"
 * over people waiting for one you've finished, and a burst of stars when anyone nearby finishes
 * a quest.
 */
export class QuestView {
  private readonly marks = new Map<string, Phaser.GameObjects.Text>();
  private t = 0;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly host: QuestViewHost,
  ) {
    host.room.onMessage("questCheer", (m: { id: string }) => this.cheer(m.id));
  }

  update(deltaMs: number) {
    this.t += deltaMs;
    const { offers, ready } = this.host.markers();
    const want = new Map<string, string>();
    for (const id of offers) want.set(id, "!");
    for (const id of ready) want.set(id, "?"); // handing in comes first
    for (const [id, mark] of this.marks) {
      if (want.get(id) !== mark.text || !this.host.npc(id)) {
        mark.destroy();
        this.marks.delete(id);
      }
    }
    for (const [id, sym] of want) {
      const at = this.host.npc(id);
      if (!at) continue;
      let mark = this.marks.get(id);
      if (!mark) {
        mark = this.scene.add
          .text(at.x, at.y, sym, { fontFamily: "Georgia, serif", fontSize: "14px", fontStyle: "bold", color: sym === "?" ? "#9fe870" : "#ffd84a", stroke: "#3a2410", strokeThickness: 3 })
          .setOrigin(0.5, 1)
          .setResolution(WORLD_RES)
          .setScale(0);
        this.scene.tweens.add({ targets: mark, scale: 1, duration: 260, ease: "Back.easeOut" });
        this.marks.set(id, mark);
      }
      const bob = Math.sin(this.t / 260 + at.x) * 1.5;
      mark.setPosition(Math.round(at.x), Math.round(at.y - 30 + bob)).setDepth(at.y + 10_000);
    }
  }

  /** Someone finished a quest: they hop and gold stars burst around them. */
  private cheer(sessionId: string) {
    const view = this.host.avatar(sessionId);
    if (!view) return;
    const { x, y } = view.root;
    this.scene.tweens.add({ targets: view.root, y: y - 6, duration: 140, yoyo: true, ease: "Quad.easeOut" });
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      const s = this.scene.add
        .text(x, y - 12, i % 2 ? "✦" : "★", { fontSize: "8px", color: i % 3 ? "#ffe14a" : "#fff6c8" })
        .setOrigin(0.5)
        .setResolution(WORLD_RES)
        .setDepth(y + 10_000);
      this.scene.tweens.add({
        targets: s,
        x: x + Math.cos(a) * (18 + Math.random() * 10),
        y: y - 12 + Math.sin(a) * (14 + Math.random() * 8) - 6,
        alpha: 0,
        scale: 1.4,
        duration: 700 + Math.random() * 300,
        ease: "Quad.easeOut",
        onComplete: () => s.destroy(),
      });
    }
  }

  clear() {
    for (const m of this.marks.values()) m.destroy();
    this.marks.clear();
  }
}
