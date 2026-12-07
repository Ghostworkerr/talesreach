import Phaser from "phaser";
import { snap } from "./character";

/**
 * When people stand close, lift name labels so they don't cover each other (2D view).
 * The lowest label on screen keeps its place; the others step up out of the way.
 */
/** A character's body on screen (feet at x, y; h tall), which names must not cover. */
export interface Body {
  x: number;
  y: number;
  h: number;
}

export function declutterLabels(labels: Phaser.GameObjects.Text[], bodies: Body[] = [], mine?: Phaser.GameObjects.Text) {
  for (const l of labels) if (l.getData("crowded")) l.setVisible(true).setData("crowded", false);
  const shown = labels.filter((l) => l.visible && l.alpha > 0.05);
  // Your own name first (it is never moved or hidden), then from the bottom of the screen up.
  shown.sort((a, b) => (a === mine ? -1 : b === mine ? 1 : b.y - a.y));
  const placed: Phaser.Geom.Rectangle[] = [];
  const bodyBoxes = bodies.map((b) => new Phaser.Geom.Rectangle(b.x - 6, b.y - b.h, 12, b.h));
  for (const label of shown) {
    if (label === mine) {
      const w = label.width * label.scaleX;
      const h = label.height * label.scaleY;
      placed.push(new Phaser.Geom.Rectangle(label.x - w / 2, label.y - h, w, h));
      continue;
    }
    // Everyone's body is in the way except the label's own (the one just under it).
    const others = bodyBoxes.filter((r) => !(Math.abs(r.centerX - label.x) < 2 && r.y >= label.y - 10 && r.y <= label.y + 16));
    const w = label.width * label.scaleX;
    const h = label.height * label.scaleY;
    let y = label.y;
    let clear = false;
    for (let tries = 0; tries < 2; tries++) {
      // (A pixel of air round every name.)
      const box = new Phaser.Geom.Rectangle(label.x - w / 2 - 1, y - h - 1, w + 2, h + 2);
      const hit = placed.find((r) => Phaser.Geom.Intersects.RectangleToRectangle(r, box)) ?? others.find((r) => Phaser.Geom.Intersects.RectangleToRectangle(r, box));
      if (!hit) {
        clear = true;
        break;
      }
      y = hit.y - 0.5;
    }
    // In a crowd, a name that would climb far from its owner is hidden (tap someone to see who).
    if (!clear) {
      label.setVisible(false).setData("crowded", true);
      continue;
    }
    if (y !== label.y) label.setY(snap(y));
    placed.push(new Phaser.Geom.Rectangle(label.x - w / 2, label.y - h, w, h));
  }
}
