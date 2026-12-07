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

/** One leader-line layer per scene: thin ticks from a moved name back to its owner. */
const leaders = new WeakMap<Phaser.Scene, Phaser.GameObjects.Graphics>();

export function declutterLabels(labels: Phaser.GameObjects.Text[], bodies: Body[] = [], mine?: Phaser.GameObjects.Text) {
  for (const l of labels) {
    if (l.getData("crowded")) l.setVisible(true).setData("crowded", false);
    // Put back a name moved sideways last frame (unless its view has already re-placed it).
    const to = l.getData("shiftedTo") as number | undefined;
    if (to !== undefined && l.x === to) l.setX(l.getData("homeX") as number);
    l.setData("shiftedTo", undefined);
  }
  const shown = labels.filter((l) => l.visible && l.alpha > 0.05);
  const scene = labels[0]?.scene;
  let lines = scene ? leaders.get(scene) : undefined;
  if (scene && (!lines || !lines.active)) {
    lines = scene.add.graphics();
    leaders.set(scene, lines);
  }
  lines?.clear();
  if (lines && labels[0]) lines.setDepth(labels[0].depth - 0.5);
  // Your own name first, then outwards from you (or from the bottom of the screen up).
  const cx = mine?.x ?? 0;
  const cy = mine?.y ?? 1e9;
  const dist = (l: Phaser.GameObjects.Text) => (l.x - cx) ** 2 + (l.y - cy) ** 2;
  shown.sort((a, b) => (a === mine ? -1 : b === mine ? 1 : dist(a) - dist(b)));
  const placed: Phaser.Geom.Rectangle[] = [];
  const bodyBoxes = bodies.map((b) => new Phaser.Geom.Rectangle(b.x - 6, b.y - b.h, 12, b.h));
  const isOwn = (r: Phaser.Geom.Rectangle, l: Phaser.GameObjects.Text) => Math.abs(r.centerX - l.x) < 2 && r.y >= l.y - 10 && r.y <= l.y + 16;
  // Your own body is never covered by anyone else's name.
  const myBody = mine ? bodyBoxes.find((r) => isOwn(r, mine)) : undefined;
  for (const label of shown) {
    const w = label.width * label.scaleX;
    const h = label.height * label.scaleY;
    if (label === mine) {
      placed.push(new Phaser.Geom.Rectangle(label.x - w / 2, label.y - h, w, h));
      continue;
    }
    // Everyone's body is in the way except the label's own (the one just under it).
    const others = bodyBoxes.filter((r) => r === myBody || !isOwn(r, label));
    const side = w / 2 + 4;
    const beside = w / 2 + 8;
    const spots: [number, number][] = [
      [0, 0],
      [0, -(h + 1)],
      [-side, -h / 2],
      [side, -h / 2],
      [-side, -(h + 1)],
      [side, -(h + 1)],
      // Level with the owner's chest, just to one side of the body.
      [beside, 12],
      [-beside, 12],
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
    const ax = label.x;
    const ay = label.y;
    if (dx !== 0) {
      label.setData("homeX", label.x).setX(snap(label.x + dx));
      label.setData("shiftedTo", label.x);
    }
    if (dy !== 0) label.setY(snap(label.y + dy));
    placed.push(new Phaser.Geom.Rectangle(label.x - w / 2, label.y - h, w, h));
    // A name that moved away from its owner gets a thin tick pointing back to them.
    // (Names set beside the body need none; they sit right next to it.)
    if (lines && dx === 0 && Math.abs(dy) > h + 2) {
      const y0 = dy > 0 ? label.y - h : label.y;
      const y1 = dy > 0 ? ay + 24 : ay;
      lines.lineStyle(3, 0x000000, 0.45).lineBetween(ax, y0, ax, y1);
      lines.lineStyle(1, 0xf3e6c8, 0.8).lineBetween(ax, y0, ax, y1);
    }
  }
}
