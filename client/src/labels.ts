import Phaser from "phaser";
import { snap } from "./character";

/**
 * When people stand close, move name labels so they don't cover each other or anyone's body
 * (2D view). Your own name never moves. Names nearest to you are placed first, so the people
 * beside you always keep theirs; each name tries a few spots (its own, a step up, to either
 * side, two steps up, under the feet) and is hidden only when every spot is taken — a real crowd.
 */
/** A character's body on screen (feet at x, y; h tall), which names must not cover. */
export interface Body {
  x: number;
  y: number;
  h: number;
}

export function declutterLabels(labels: Phaser.GameObjects.Text[], bodies: Body[] = [], mine?: Phaser.GameObjects.Text) {
  for (const l of labels) {
    if (l.getData("crowded")) l.setVisible(true).setData("crowded", false);
    // Put back a name moved sideways last frame (unless its view has already re-placed it).
    const to = l.getData("shiftedTo") as number | undefined;
    if (to !== undefined && l.x === to) l.setX(l.getData("homeX") as number);
    l.setData("shiftedTo", undefined);
  }
  const shown = labels.filter((l) => l.visible && l.alpha > 0.05);
  // Your own name first, then outwards from you (or from the bottom of the screen up).
  const cx = mine?.x ?? 0;
  const cy = mine?.y ?? 1e9;
  const dist = (l: Phaser.GameObjects.Text) => (l.x - cx) ** 2 + (l.y - cy) ** 2;
  shown.sort((a, b) => (a === mine ? -1 : b === mine ? 1 : dist(a) - dist(b)));
  const placed: Phaser.Geom.Rectangle[] = [];
  const bodyBoxes = bodies.map((b) => new Phaser.Geom.Rectangle(b.x - 6, b.y - b.h, 12, b.h));
  for (const label of shown) {
    const w = label.width * label.scaleX;
    const h = label.height * label.scaleY;
    if (label === mine) {
      placed.push(new Phaser.Geom.Rectangle(label.x - w / 2, label.y - h, w, h));
      continue;
    }
    // Everyone's body is in the way except the label's own (the one just under it).
    const others = bodyBoxes.filter((r) => !(Math.abs(r.centerX - label.x) < 2 && r.y >= label.y - 10 && r.y <= label.y + 16));
    const side = w / 2 + 4;
    const spots: [number, number][] = [
      [0, 0],
      [0, -(h + 1)],
      [-side, -h / 2],
      [side, -h / 2],
      [-side, -(h + 1)],
      [side, -(h + 1)],
      [0, -2 * (h + 1)],
      // Under the feet (the name sits just below its owner).
      [0, h + 30],
    ];
    let found: [number, number] | undefined;
    for (const [dx, dy] of spots) {
      const box = new Phaser.Geom.Rectangle(label.x + dx - w / 2 - 1, label.y + dy - h - 1, w + 2, h + 2);
      const hit = placed.some((r) => Phaser.Geom.Intersects.RectangleToRectangle(r, box)) || others.some((r) => Phaser.Geom.Intersects.RectangleToRectangle(r, box));
      if (!hit) {
        found = [dx, dy];
        break;
      }
    }
    if (!found) {
      // A real crowd: this name is hidden for now (tap someone to see who they are).
      label.setVisible(false).setData("crowded", true);
      continue;
    }
    const [dx, dy] = found;
    if (dx !== 0) {
      label.setData("homeX", label.x).setX(snap(label.x + dx));
      label.setData("shiftedTo", label.x);
    }
    if (dy !== 0) label.setY(snap(label.y + dy));
    placed.push(new Phaser.Geom.Rectangle(label.x - w / 2, label.y - h, w, h));
  }
}
