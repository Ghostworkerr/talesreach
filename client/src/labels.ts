import Phaser from "phaser";
import { snap } from "./character";

/**
 * When people stand close, lift name labels so they don't cover each other (2D view).
 * The lowest label on screen keeps its place; the others step up out of the way.
 */
export function declutterLabels(labels: Phaser.GameObjects.Text[]) {
  const shown = labels.filter((l) => l.visible && l.alpha > 0.05);
  shown.sort((a, b) => b.y - a.y);
  const placed: Phaser.Geom.Rectangle[] = [];
  for (const label of shown) {
    const w = label.width * label.scaleX;
    const h = label.height * label.scaleY;
    let y = label.y;
    for (let tries = 0; tries < 6; tries++) {
      const box = new Phaser.Geom.Rectangle(label.x - w / 2, y - h, w, h);
      const hit = placed.find((r) => Phaser.Geom.Intersects.RectangleToRectangle(r, box));
      if (!hit) break;
      y = hit.y - 0.5;
    }
    if (y !== label.y) label.setY(snap(y));
    placed.push(new Phaser.Geom.Rectangle(label.x - w / 2, label.y - h, w, h));
  }
}
