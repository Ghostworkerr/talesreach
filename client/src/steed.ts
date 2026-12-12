import type Phaser from "phaser";
import { MOUNTS, isMountKind, type MountDef } from "@talesreach/shared";

/**
 * Mounts in 2D (owner rule: every action is animated). The steed is drawn in code, in whole art
 * pixels, side-on, facing right (the character's flipper turns it round). Legs move in a real gait
 * (diagonal pairs at a trot, a gather-and-reach at a canter), the head nods with each stride, the
 * mane and tail lift with speed, and standing still it shifts its weight, flicks its tail and
 * lowers its head now and then.
 */

/** Steed proportions in art pixels. Long enough that head and tail show past a front-facing rider (16 px). */
function dims(d: MountDef) {
  const big = d.size >= 1;
  return {
    legH: d.shape === "strider" ? 9 : big ? 6 : 5,
    bodyL: d.shape === "lynx" ? 18 : big ? 22 : 19,
    bodyH: d.shape === "ram" ? 7 : 6,
  };
}

/** How high the rider's seat is above the ground point (art pixels). */
export function seatHeight(kind: string): number {
  if (!isMountKind(kind)) return 0;
  const { legH, bodyH } = dims(MOUNTS[kind]);
  return legH + bodyH - 1;
}

function shade(c: number, k: number): number {
  const r = Math.min(255, Math.max(0, Math.round(((c >> 16) & 255) * k)));
  const g = Math.min(255, Math.max(0, Math.round(((c >> 8) & 255) * k)));
  const b = Math.min(255, Math.max(0, Math.round((c & 255) * k)));
  return (r << 16) | (g << 8) | b;
}

/**
 * Draw one frame.
 * @param phase stride position 0..1
 * @param moving 0 = standing, 1 = trot, 2 = canter
 * @param t seconds (idle fidgets)
 */
export function drawSteed(g: Phaser.GameObjects.Graphics, kind: string, phase: number, moving: number, t: number) {
  g.clear();
  if (!isMountKind(kind)) return;
  const d: MountDef = MOUNTS[kind];
  const coat = d.coat;
  const dark = shade(coat, 0.72);
  const light = shade(coat, 1.18);
  const hoof = 0x2a2018;
  const { legH, bodyL, bodyH } = dims(d);
  const x0 = -Math.floor(bodyL / 2) - 1;
  const bodyTop = -legH - bodyH;
  const px = (x: number, y: number, w: number, h: number, c: number) => {
    g.fillStyle(c, 1);
    g.fillRect(x, y, w, h);
  };
  const tau = Math.PI * 2;
  // Body bob: one dip per footfall at a trot, a rocking lift at a canter.
  const bob = moving === 0 ? 0 : moving === 1 ? (Math.sin(phase * tau * 2) > 0.3 ? -1 : 0) : Math.round(Math.sin(phase * tau) * 1);
  // Idle: a weight shift every few seconds, a head dip to graze, a tail flick.
  const idleDip = moving === 0 && t % 7 > 5.6 ? 2 : 0;
  const flick = moving === 0 && t % 4.3 < 0.35 ? 1 : 0;

  // Legs: four, each its own phase. Trot: diagonal pairs together. Canter: three-beat roll.
  const legs: [number, number][] = [
    [x0 + 2, 0], // hind far
    [x0 + 4, 0.5], // hind near
    [x0 + bodyL - 5, 0.5], // fore far
    [x0 + bodyL - 3, 0], // fore near
  ];
  const canterOff = [0, 0.15, 0.4, 0.55];
  legs.forEach(([lx, off], i) => {
    const p = (phase + (moving === 2 ? canterOff[i]! : off)) % 1;
    const swing = moving === 0 ? 0 : Math.round(Math.sin(p * tau) * (moving === 2 ? 2 : 1.5));
    const lift = moving === 0 ? 0 : Math.sin(p * tau) > 0.2 ? 1 : 0;
    const far = i === 0 || i === 2;
    const c = far ? dark : coat;
    const shift = i === 0 && moving === 0 && t % 9 > 7 ? 1 : 0; // resting a hind hoof
    px(lx + swing, -legH + bob, 2, legH - lift - shift, c);
    px(lx + swing, -1 - lift - shift, 2, 1, hoof);
  });

  // Tail: lifts and streams with speed, sways at a walk, flicks when standing.
  const tailY = bodyTop + 1 + bob;
  const tailLift = moving === 2 ? -1 : 0;
  const sway = moving ? Math.round(Math.sin(phase * tau * 2)) : flick;
  if (d.shape === "lynx") {
    px(x0 - 2, tailY + 1 + sway, 2, 1, dark);
  } else if (d.shape === "ram" || d.shape === "stag") {
    px(x0 - 1, tailY + sway, 1, 2, light);
  } else {
    px(x0 - 1, tailY + tailLift, 2, 2, d.mane);
    px(x0 - 2, tailY + 1 + tailLift + sway, 2, 5 + (moving === 2 ? -2 : 0), d.mane);
    if (moving === 2) px(x0 - 4, tailY + 1 + sway, 2, 2, d.mane);
  }

  // Body: back, belly shade, a highlight along the top.
  px(x0, bodyTop + bob, bodyL, bodyH, coat);
  px(x0 + 1, bodyTop + bodyH - 1 + bob, bodyL - 2, 1, dark);
  px(x0 + 1, bodyTop + bob, bodyL - 3, 1, light);
  if (d.shape === "ram") px(x0 + 1, bodyTop - 1 + bob, bodyL - 2, 1, light); // fleece

  // Neck and head: nods with the stride, dips to graze when idle.
  const nod = moving === 0 ? idleDip : moving === 1 ? (Math.sin(phase * tau * 2) > 0 ? 1 : 0) : Math.round(Math.sin(phase * tau + 1));
  const nx = x0 + bodyL - 3;
  const neckH = d.shape === "lynx" ? 3 : 6;
  px(nx, bodyTop - neckH + 1 + bob + Math.min(nod, 1), 4, neckH, coat);
  const hx = nx + 2;
  const hy = bodyTop - neckH - 1 + bob + nod;
  if (d.shape === "lynx") {
    px(hx - 1, hy + 1, 5, 4, coat);
    px(hx + 3, hy + 3, 1, 1, dark);
    px(hx, hy, 1, 1, dark); // tufted ears
    px(hx + 2, hy, 1, 1, dark);
    px(hx + 2, hy + 2, 1, 1, 0x1a1a1a);
  } else {
    px(hx, hy, 4, 4, coat);
    px(hx + 3, hy + 2, 2, 3, dark); // muzzle
    px(hx + 4, hy + 4, 1, 1, 0x1a1a1a); // nostril
    px(hx + 1, hy + 1, 1, 1, 0x1a1a1a); // eye
    px(hx, hy - 2, 1, 2, dark); // ears
    px(hx + 1, hy - 1, 1, 1, dark);
  }
  // Mane along the neck (horses and striders), streaming at a canter.
  if (d.shape === "horse" || d.shape === "strider") {
    px(nx, bodyTop - neckH + bob + Math.min(nod, 1), 2, neckH + 1, d.mane);
    if (moving === 2) px(nx - 1, bodyTop - neckH + 1 + bob, 1, 2, d.mane);
  }
  // Headgear: antlers with moss, curled horns.
  if (d.shape === "stag") {
    px(hx, hy - 3, 1, 3, 0xd8c8a8);
    px(hx - 1, hy - 4, 1, 1, 0xd8c8a8);
    px(hx + 1, hy - 4, 1, 1, 0xd8c8a8);
    px(hx - 1, hy - 3, 1, 1, d.mane);
  } else if (d.shape === "ram") {
    px(hx - 1, hy - 1, 2, 2, d.mane);
    px(hx - 1, hy + 1, 1, 1, d.mane);
  }
  // Saddle and reins (bought mounts are tacked up).
  if (d.price > 0) {
    px(x0 + Math.floor(bodyL / 2) - 4, bodyTop - 1 + bob, 8, 2, 0x5a3420);
    px(x0 + Math.floor(bodyL / 2) - 3, bodyTop + 1 + bob, 6, 2, 0x8a2f2a);
    px(x0 + Math.floor(bodyL / 2), bodyTop + 3 + bob, 1, 3, 0x3a2414);
    px(hx + 1, hy + 3, 1, 1, 0x3a2414);
  }
}
