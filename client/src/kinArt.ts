import type Phaser from "phaser";
import { KIN, isKinSpecies, type KinShape } from "@talesreach/shared";

/**
 * Wildkin in 2D (docs/MOUNTS_AND_KIN.md; owner rule: every action is animated). Each creature is
 * drawn in code, in whole art pixels, side-on and facing right (the caller flips it to face left).
 * The origin is the creature's ground point: feet stand on the row y = -1, and y grows negative
 * upwards. Walkers move their legs in a gait (hop for hares and frogs, scuttle for crabs, waddle
 * for tortoises and seals, a wiggle for lizards); flyers hover above a shadow row and flap their
 * wings in whole-pixel frames. Standing still, every kind has its own fidget: sniffing, grooming,
 * grazing, looking around, and they all blink.
 */

const TAU = Math.PI * 2;
const EYE = 0x1a1a1a;

type Px = (x: number, y: number, w: number, h: number, c: number, a?: number) => void;

interface K {
  px: Px;
  c: number;
  c2: number;
  a: number;
  dk: number;
  lt: number;
  /** Stride 0..1. */
  ph: number;
  mv: boolean;
  /** Seconds, offset per species so a crowd doesn't fidget in step. */
  t: number;
  /** Body bob for walkers (0 or -1). */
  bob: number;
  blink: boolean;
}

function shade(c: number, k: number): number {
  const ch = (s: number) => Math.min(255, Math.max(0, Math.round(((c >> s) & 255) * k)));
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

function seedOf(s: string): number {
  let h = 7;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 9973;
  return (h % 1000) / 100;
}

/** True while (t mod period) is in [from, to). */
function win(t: number, period: number, from: number, to: number): boolean {
  const m = ((t % period) + period) % period;
  return m >= from && m < to;
}

function eye(k: K, x: number, y: number, col = EYE) {
  k.px(x, y, 1, 1, k.blink ? k.dk : col);
}

/** Four legs, far ones darker; trot pairs (hind far + fore near together). */
function legs4(k: K, xs: [number, number, number, number], top: number, w = 1, amp = 1, col?: number, foot?: number) {
  const offs = [0, 0.5, 0.5, 0];
  xs.forEach((lx, i) => {
    const s = Math.sin(((k.ph + offs[i]!) % 1) * TAU);
    const swing = k.mv ? Math.round(s * amp) : 0;
    const lift = k.mv && s > 0.3 ? 1 : 0;
    const far = i === 0 || i === 2;
    const c = col ?? k.c;
    const y = top + k.bob;
    k.px(lx + swing, y, w, -y - lift, far ? shade(c, 0.72) : c);
    if (foot !== undefined) k.px(lx + swing, -1 - lift, w, 1, foot);
  });
}

/** Ground shadow for flyers (the row under them). */
function shadow(k: K, x: number, w: number) {
  k.px(x, -1, w, 1, 0x000000, 0.22);
}

/** Hover height: a slow whole-pixel bob, and a lift on the down-stroke. */
function hover(k: K, base: number, f: number): number {
  return -(base + (Math.sin(k.t * 2.3) > 0 ? 1 : 0) + (f === 2 ? 1 : 0));
}

/** Wing frame from a flap rate (beats per second): 0 up, 1 level, 2 down. */
function flap(k: K, rate: number): number {
  return [0, 1, 2, 1][Math.floor((((k.t * rate) % 1) + 1) % 1 * 4)] ?? 1;
}

/** A tapered wing whose shoulder is at (x, y), reaching back and up/level/down. */
function wing(k: K, x: number, y: number, f: number, w: number, h: number, col: number, edge?: number) {
  if (f === 1) {
    k.px(x - w + 1, y, w, 1, col);
    k.px(x - w + 2, y + 1, Math.max(1, w - 3), 1, col);
    if (edge !== undefined) k.px(x - w + 1, y, w, 1, edge);
    return;
  }
  const dir = f === 0 ? -1 : 1;
  for (let r = 0; r < h; r++) {
    const rw = Math.max(1, w - r);
    k.px(x - rw + 1, y + dir * (r + 1), rw, 1, col);
  }
  if (edge !== undefined) k.px(x, f === 0 ? y - h : y + 1, 1, h, edge);
}

type Draw = (k: K) => void;

const DRAW: Record<KinShape, Draw> = {
  fox(k) {
    const b = k.bob;
    legs4(k, [-4, -3, 2, 3], -3);
    const ts = k.mv ? Math.round(Math.sin(k.ph * TAU * 2)) : win(k.t, 3.1, 0, 0.6) ? Math.round(Math.sin(k.t * 18)) : 0;
    k.px(-6, -6 + b, 2, 2, k.c);
    k.px(-8, -7 + b + ts, 3, 2, k.c);
    k.px(-9, -7 + b + ts, 1, 2, k.a); // glowing / frosty tip
    k.px(-4, -6 + b, 8, 3, k.c);
    k.px(-4, -6 + b, 7, 1, k.lt);
    k.px(-3, -4 + b, 6, 1, k.c2);
    const sniff = !k.mv && win(k.t, 5.3, 0, 1.1);
    const n = k.mv ? (Math.sin(k.ph * TAU * 2) > 0 ? 1 : 0) : sniff ? 1 : 0;
    const wig = sniff && Math.floor(k.t * 10) % 2 === 0 ? 1 : 0;
    const hx = 3;
    const hy = -9 + b + n;
    k.px(hx, hy, 3, 3, k.c);
    k.px(hx + 3, hy + 1 - wig, 2, 2, k.c);
    k.px(hx + 2, hy + 2, 3, 1, k.c2);
    k.px(hx + 4, hy + 1 - wig, 1, 1, EYE);
    const tw = win(k.t, 2.7, 0, 0.2);
    k.px(hx, hy - 2, 1, 2, k.dk);
    k.px(hx + 2, hy - 2 + (tw ? 1 : 0), 1, tw ? 1 : 2, k.c);
    eye(k, hx + 2, hy + 1);
  },

  wolf(k) {
    const b = k.bob;
    legs4(k, [-5, -4, 2, 3], -4);
    // A pup wags when it stands about; the tail trails at a trot.
    const wag = k.mv ? Math.round(Math.sin(k.ph * TAU * 2)) : Math.round(Math.sin(k.t * 9));
    k.px(-7, -8 + b, 2, 1, k.c);
    k.px(-8, -7 + b + wag, 1, 3, k.c);
    k.px(-8, -5 + b + wag, 1, 1, k.c2);
    k.px(-5, -8 + b, 9, 4, k.c);
    k.px(-4, -8 + b, 6, 1, k.dk);
    k.px(-4, -5 + b, 7, 1, k.c2);
    const howl = !k.mv && win(k.t, 7, 0, 1.2);
    const n = k.mv ? (Math.sin(k.ph * TAU * 2) > 0 ? 1 : 0) : howl ? -1 : 0;
    const hx = 3;
    const hy = -11 + b + n;
    k.px(hx, hy, 4, 3, k.c);
    k.px(hx + 4, hy + 1 - (howl ? 1 : 0), 2, 2, k.c2);
    k.px(hx + 5, hy + 1 - (howl ? 1 : 0), 1, 1, EYE);
    const tw = !howl && win(k.t, 3.3, 0, 0.2);
    k.px(hx, hy - 2, 1, 2, k.dk);
    k.px(hx + 2, hy - 2 + (tw ? 1 : 0), 1, tw ? 1 : 2, k.c);
    eye(k, hx + 2, hy + 1, k.a);
  },

  lynx(k) {
    const b = k.bob;
    const groom = !k.mv && win(k.t, 6.5, 0, 1.6);
    legs4(k, [-4, -3, 2, 3], -3, 1, 1, undefined, undefined);
    const f = k.mv ? 0 : win(k.t, 2.2, 0, 0.3) ? -1 : 0;
    k.px(-5, -6 + b + f, 1, 1, k.c);
    k.px(-6, -6 + b + f, 1, 1, EYE);
    k.px(-4, -6 + b, 8, 3, k.c);
    k.px(-3, -4 + b, 6, 1, k.c2);
    k.px(-3, -6 + b, 1, 1, k.dk);
    k.px(-1, -5 + b, 1, 1, k.dk);
    k.px(1, -6 + b, 1, 1, k.dk);
    const n = k.mv ? (Math.sin(k.ph * TAU * 2) > 0 ? 1 : 0) : groom ? 1 : 0;
    const hx = 3;
    const hy = -9 + b + n;
    k.px(hx, hy, 4, 3, k.c);
    k.px(hx - 1, hy + 1, 1, 2, k.c2); // cheek ruff
    k.px(hx + 3, hy + 1, 1, 2, k.c2);
    k.px(hx + 4, hy + 1, 1, 1, 0x8a4a4a);
    const tw = win(k.t, 3.9, 0, 0.2);
    k.px(hx, hy - 1, 1, 1, k.dk);
    k.px(hx, hy - 2, 1, 1, EYE);
    k.px(hx + 2, hy - 1, 1, 1, k.c);
    k.px(hx + 2 - (tw ? 1 : 0), hy - 2, 1, 1, EYE);
    eye(k, hx + 2, hy + 1, k.a);
    if (groom) {
      // A paw up to the face, licked in quick dabs.
      const lick = Math.floor(k.t * 6) % 2;
      k.px(hx + 2, hy + 3 - lick, 1, 2, k.c2);
      if (lick) k.px(hx + 3, hy + 2, 1, 1, 0xd87878);
    }
  },

  bear(k) {
    const b = k.bob;
    legs4(k, [-5, -3, 1, 3], -3, 2, 1);
    k.px(-6, -7 + b, 1, 1, k.c2);
    k.px(-4, -9 + b, 8, 1, k.c);
    k.px(-5, -8 + b, 10, 4, k.c);
    k.px(-3, -9 + b, 4, 1, shade(k.c, 1.15)); // shoulder hump
    k.px(-3, -5 + b, 6, 1, k.c2);
    const sniff = !k.mv && win(k.t, 6, 0, 1.8);
    const n = k.mv ? (Math.sin(k.ph * TAU * 2) > 0 ? 1 : 0) : sniff ? -1 : 0;
    const wig = sniff && Math.floor(k.t * 8) % 2 === 0 ? 1 : 0;
    const hx = 4;
    const hy = -10 + b + n;
    k.px(hx, hy, 4, 4, k.c);
    k.px(hx + 3, hy + 2 - wig, 2, 2, k.c2);
    k.px(hx + 4, hy + 2 - wig, 1, 1, EYE);
    const tw = win(k.t, 4.1, 0, 0.2);
    k.px(hx, hy - 1, 1, 1, k.dk);
    k.px(hx + 2, hy - 1 + (tw ? 1 : 0), 1, 1, tw ? k.dk : k.c);
    eye(k, hx + 2, hy + 1);
  },

  boar(k) {
    const b = k.bob;
    legs4(k, [-4, -3, 1, 2], -2, 1, 1, undefined, 0x2a2018);
    const f = k.mv ? Math.round(Math.sin(k.ph * TAU * 3)) : win(k.t, 2.5, 0, 0.3) ? -1 : 0;
    k.px(-5, -6 + b, 1, 1, k.c);
    k.px(-6, -7 + b + f, 1, 1, k.c);
    k.px(-4, -6 + b, 8, 4, k.c);
    k.px(-3, -5 + b, 6, 1, k.c2); // boarlet stripe
    k.px(-3, -3 + b, 6, 1, shade(k.c, 0.8));
    const bristle = k.mv ? Math.floor(k.ph * 4) % 2 : 0;
    for (let x = -3; x <= 3; x += 2) k.px(x + bristle, -7 + b, 1, 1, k.dk);
    const root = !k.mv && win(k.t, 4.7, 0, 1.4);
    const n = k.mv ? (Math.sin(k.ph * TAU * 2) > 0 ? 1 : 0) : root ? 1 + (Math.floor(k.t * 7) % 2) : 0;
    const hx = 4;
    const hy = -6 + b + n;
    k.px(hx, hy, 3, 3, k.c);
    k.px(hx + 3, hy + 1, 1, 2, k.c2);
    k.px(hx + 3, hy + 2, 1, 1, shade(k.c2, 0.6));
    k.px(hx + 2, hy + 3, 1, 1, k.a); // tusk
    k.px(hx, hy - 1, 1, 1, k.dk);
    if (win(k.t, 3.6, 0, 0.2)) k.px(hx + 1, hy - 1, 1, 1, k.dk); // ear flop
    eye(k, hx + 1, hy + 1);
  },

  goat(k) {
    const b = k.bob;
    legs4(k, [-3, -2, 2, 3], -4, 1, 1, undefined, k.a);
    const f = k.mv ? 1 : win(k.t, 2.1, 0, 0.25) ? 1 : 0;
    k.px(-4, -9 + b - f, 1, 2, k.c);
    k.px(-3, -7 + b, 7, 3, k.c);
    k.px(-3, -7 + b, 6, 1, shade(k.c, 1.06));
    k.px(-2, -5 + b, 5, 1, k.c2);
    const toss = !k.mv && win(k.t, 8, 0, 0.5);
    const chew = !k.mv && win(k.t, 4, 1, 3) && Math.floor(k.t * 6) % 2 === 0;
    const n = k.mv ? (Math.sin(k.ph * TAU * 2) > 0 ? 1 : 0) : toss ? -1 : 0;
    k.px(3, -9 + b + n, 2, 3, k.c);
    const hx = 4;
    const hy = -11 + b + n;
    k.px(hx, hy, 3, 3, k.c);
    k.px(hx + 3, hy + 1, 1, 2, k.c2);
    k.px(hx + 2, hy + 3, 1, chew ? 2 : 1, k.c2); // beard wags as it chews
    k.px(hx, hy - 1, 1, 1, k.a);
    k.px(hx - 1, hy - 2, 1, 1, k.a);
    const tw = win(k.t, 3.1, 0, 0.2);
    k.px(hx - 1, hy + 1 - (tw ? 1 : 0), 1, 1, k.c2);
    eye(k, hx + 1, hy + 1);
  },

  deer(k) {
    const b = k.bob;
    legs4(k, [-4, -3, 2, 3], -6, 1, 1, undefined, k.dk);
    const f = k.mv ? 1 : win(k.t, 1.9, 0, 0.25) ? 1 : 0;
    k.px(-5, -10 + b - f, 1, 2, k.c2);
    k.px(-4, -10 + b, 8, 4, k.c);
    k.px(-3, -7 + b, 6, 1, k.c2);
    k.px(-1, -11 + b, 3, 1, k.a); // moss on its back
    for (const [sx, sy] of [[-3, -9], [-1, -9], [1, -9], [-2, -8], [0, -8]] as const) k.px(sx, sy + b, 1, 1, k.c2);
    const graze = !k.mv && win(k.t, 9, 5, 7.5);
    if (graze) {
      k.px(4, -10 + b, 2, 2, k.c);
      k.px(5, -8 + b, 2, 2, k.c);
      const chew = Math.floor(k.t * 5) % 2;
      const hx = 6;
      const hy = -6 + b + chew;
      k.px(hx, hy, 3, 3, k.c);
      k.px(hx + 2, hy + 3, 2, 1, k.c);
      k.px(hx, hy - 2, 1, 2, k.c);
      eye(k, hx + 1, hy + 1);
      return;
    }
    const alert = !k.mv && win(k.t, 9, 2, 3.2);
    const n = k.mv ? (Math.sin(k.ph * TAU * 2) > 0 ? 1 : 0) : alert ? -1 : 0;
    k.px(3, -13 + b + n, 2, 4, k.c);
    const hx = 4;
    const hy = -15 + b + n;
    k.px(hx, hy, 3, 3, k.c);
    k.px(hx + 3, hy + 1, 2, 2, k.c);
    k.px(hx + 4, hy + 1, 1, 1, EYE);
    const tw = win(k.t, 2.4, 0, 0.18) || alert;
    k.px(hx - 1, hy - 1, 1, 1, k.dk);
    k.px(hx, hy - 2 - (tw ? 1 : 0), 1, 2, k.c);
    k.px(hx, hy - 1, 1, 1, k.c2);
    eye(k, hx + 2, hy + 1);
  },

  strider(k) {
    const b = k.bob;
    legs4(k, [-3, -2, 1, 2], -7, 1, 1, undefined, k.a);
    const s = k.mv ? Math.round(Math.sin(k.ph * TAU * 2)) : win(k.t, 3.3, 0, 0.3) ? 1 : 0;
    k.px(-4, -10 + b + s, 1, 3, k.a);
    k.px(-3, -10 + b, 6, 3, k.c);
    k.px(-2, -8 + b, 4, 1, k.c2);
    // Standing, the long neck sways as it looks about.
    const n = k.mv ? (Math.sin(k.ph * TAU * 2) > 0 ? 1 : 0) : Math.round(Math.sin(k.t * 0.9));
    k.px(2, -15 + b + n, 2, 5 - n, k.c);
    k.px(2, -15 + b + n, 1, 4, k.a);
    const hx = 3;
    const hy = -17 + b + n;
    k.px(hx, hy, 3, 2, k.c);
    k.px(hx + 3, hy + 1, 2, 2, k.c2);
    k.px(hx + 4, hy + 1, 1, 1, EYE);
    const tw = win(k.t, 2.8, 0, 0.2);
    k.px(hx, hy - 2 + (tw ? 1 : 0), 1, tw ? 1 : 2, k.c);
    eye(k, hx + 1, hy);
  },

  ram(k) {
    const b = k.bob;
    const face = shade(k.c2, 0.55);
    legs4(k, [-4, -3, 2, 3], -4, 1, 1, face);
    const f = !k.mv && win(k.t, 2.6, 0, 0.3) ? 1 : 0;
    k.px(-5, -8 + b + f, 1, 2, k.lt);
    k.px(-4, -9 + b, 9, 5, k.c);
    const fluff = k.mv ? Math.floor(k.ph * 4) % 2 : 0;
    for (let x = -4; x <= 4; x += 2) k.px(x + fluff, -10 + b, 1, 1, x % 4 === 0 ? k.lt : k.c);
    k.px(-3, -5 + b, 7, 1, k.c2);
    // Its wool crackles now and then.
    if (win(k.t, 2.3, 0, 0.25)) {
      const sx = -3 + (Math.floor(k.t * 7) % 6);
      k.px(sx, -11 + b - (Math.floor(k.t * 9) % 2), 1, 1, k.a);
      k.px(sx + 2, -10 + b, 1, 1, k.a);
    }
    const graze = !k.mv && win(k.t, 7.5, 4.5, 6.5);
    const n = k.mv ? (Math.sin(k.ph * TAU * 2) > 0 ? 1 : 0) : graze ? 2 + (Math.floor(k.t * 5) % 2) : 0;
    const hx = 4;
    const hy = -11 + b + n;
    k.px(hx, hy, 3, 3, face);
    k.px(hx, hy - 1, 2, 1, k.c);
    k.px(hx + 3, hy + 1, 1, 2, face);
    k.px(hx - 1, hy, 1, 2, k.c2); // little curled horn
    k.px(hx, hy + 2, 1, 1, k.c2);
    const tw = win(k.t, 3.7, 0, 0.2);
    k.px(hx - 1, hy + 2 - (tw ? 1 : 0), 1, 1, face);
    eye(k, hx + 1, hy + 1, 0xf0e0a0);
  },

  otter(k) {
    const b = k.bob;
    legs4(k, [-4, -3, 2, 3], -2, 1, 1, k.dk);
    // Bounding: the back arches up between strides.
    const hump = k.mv && Math.abs(Math.sin(k.ph * TAU)) > 0.6 ? 1 : 0;
    const ts = k.mv ? Math.round(Math.sin(k.ph * TAU * 2 + 1)) : win(k.t, 3.4, 0, 0.5) ? -1 : 0;
    k.px(-6, -4 + b, 2, 1, k.c);
    k.px(-8, -3 + b + ts, 2, 1, k.c);
    k.px(-9, -2 + b + ts, 1, 1, k.dk);
    k.px(-4, -5 + b, 8, 3, k.c);
    if (hump) k.px(-2, -6 + b, 4, 1, k.c);
    k.px(-3, -3 + b, 6, 1, k.c2);
    const groom = !k.mv && win(k.t, 6, 0, 1.5);
    const n = k.mv ? (Math.sin(k.ph * TAU * 2) > 0 ? 1 : 0) : groom ? Math.floor(k.t * 6) % 2 : 0;
    const hx = 4;
    const hy = -6 + b + n;
    k.px(hx, hy, 3, 3, k.c);
    k.px(hx + 2, hy + 1, 2, 2, k.c2);
    k.px(hx + 3, hy + 1, 1, 1, EYE);
    k.px(hx + 4, hy + 2, 1, 1, k.c2); // whiskers
    k.px(hx, hy, 1, 1, win(k.t, 3.1, 0, 0.2) ? k.c : k.dk);
    eye(k, hx + 1, hy + 1);
    if (groom) k.px(hx + 2, hy + 3, 1, 1, k.dk); // a paw rubbing its face
  },

  hedgehog(k) {
    const curled = !k.mv && win(k.t, 12, 9, 11);
    if (curled) {
      // Rolled into a prickly ball; it breathes (the ball swells a pixel).
      const br = Math.floor(k.t * 2) % 2;
      k.px(-2, -6 - br, 4, 1, k.dk);
      k.px(-3, -5 - br, 6, 4 + br, k.c);
      k.px(-2, -1, 4, 1, k.c);
      for (let x = -3; x <= 2; x++) for (let y = -5 - br; y <= -2; y++) if ((x + y) % 2 === 0) k.px(x, y, 1, 1, k.dk);
      return;
    }
    const b = k.bob;
    legs4(k, [-3, -2, 1, 2], -1, 1, 1, k.c2);
    k.px(-3, -5 + b, 6, 4, k.c);
    k.px(-2, -6 + b, 4, 1, k.c);
    const fr = k.mv ? Math.floor(k.ph * 4) % 2 : 0;
    for (let x = -3; x <= 2; x++) for (let y = -6; y <= -3; y++) if ((x + y + fr) % 2 === 0 && !(y === -6 && (x < -2 || x > 1))) k.px(x, y + b, 1, 1, k.dk);
    const sniff = !k.mv && win(k.t, 4.2, 0, 1.3);
    const sn = sniff && Math.floor(k.t * 10) % 2 === 0 ? -1 : 0;
    k.px(2, -4 + b, 2, 3, k.c2);
    k.px(4, -3 + b + sn, 1, 1, k.c2);
    k.px(5, -3 + b + sn, 1, 1, EYE);
    k.px(2, -5 + b, 1, 1, win(k.t, 3.3, 0, 0.2) ? k.c2 : k.c);
    eye(k, 3, -4 + b);
  },

  hare(k) {
    const hop = k.mv ? Math.round(Math.abs(Math.sin(k.ph * Math.PI)) * 3) : 0;
    const air = hop >= 2;
    const y = -hop;
    const sitUp = !k.mv && win(k.t, 8, 5.5, 7);
    const up = sitUp ? 1 : 0;
    if (air) {
      k.px(-7, -2 + y, 3, 1, k.dk);
      k.px(2, -2 + y, 2, 1, k.c);
      k.px(-5, -5 + y, 7, 3, k.c);
      k.px(-2, -3 + y, 3, 1, k.c2);
    } else {
      k.px(-4, -1 + y, 3, 1, k.dk);
      k.px(1, -1 + y - up * 2, 1, 1 + up, k.c);
      k.px(-4, -5 + y - up, 5, 4 + up, k.c);
      k.px(-3, -4 + y, 2, 3, shade(k.c, 1.12)); // haunch
      k.px(-1, -2 + y, 2, 1, k.c2);
    }
    const tf = !k.mv && win(k.t, 2.9, 0, 0.25) ? -1 : 0;
    k.px(air ? -6 : -5, -5 + y + tf, 1, 2, k.c2);
    const hx = air ? 2 : 1;
    const hy = -8 + y - up + (air ? 2 : 0);
    k.px(hx, hy, 3, 3, k.c);
    const wig = !k.mv && Math.floor(k.t * 9) % 3 === 0 ? 1 : 0; // nose never stops
    k.px(hx + 3, hy + 1 + wig, 1, 1, 0xe0a0a0);
    eye(k, hx + 1, hy + 1);
    if (air) {
      // Ears laid back mid-leap.
      k.px(hx - 3, hy, 3, 1, k.c);
      k.px(hx - 3, hy - 1, 3, 1, k.dk);
    } else {
      const tw = win(k.t, 2.3, 0, 0.25);
      k.px(hx, hy - 4, 1, 4, k.dk);
      k.px(hx + 1, hy - 4 + (tw ? 1 : 0), 1, tw ? 3 : 4, k.c);
      k.px(hx + 1, hy - 3 + (tw ? 1 : 0), 1, 2, k.c2);
      if (tw) k.px(hx + 2, hy - 3, 1, 1, k.c);
    }
  },

  frog(k) {
    const hop = k.mv ? Math.round(Math.sin(k.ph * Math.PI) * 4) : 0;
    const air = hop >= 1;
    const y = -hop;
    if (air) {
      k.px(-6, -2 + y, 3, 1, k.dk);
      k.px(-7, -1 + y, 2, 1, k.c);
      k.px(3, -1 + y, 1, 1, k.c);
    } else {
      k.px(-4, -3, 2, 2, k.dk);
      k.px(-4, -1, 3, 1, k.c);
      k.px(2, -1, 1, 1, k.c);
    }
    k.px(-3, -4 + y, 6, 3, k.c);
    k.px(-2, -4 + y, 4, 1, k.lt);
    k.px(-2, -2 + y, 5, 1, k.c2);
    const puff = !k.mv && win(k.t, 3.4, 0, 0.9) && Math.floor(k.t * 4) % 2 === 0;
    if (puff) k.px(2, -3 + y, 3, 2, k.c2);
    k.px(3, -3 + y, 1, 1, k.dk); // mouth line
    k.px(0, -5 + y, 2, 1, k.c);
    k.px(1, -6 + y, 2, 1, k.c);
    eye(k, 2, -6 + y);
    if (!k.mv && win(k.t, 7.7, 0, 0.25)) k.px(4, -3, 2, 1, 0xe06070); // tongue flick
  },

  tortoise(k) {
    const b = k.bob;
    const retract = !k.mv && win(k.t, 9, 5, 7);
    legs4(k, [-4, -3, 1, 2], -2, 2, 1, k.c2);
    k.px(-6, -3 + b, 1, 1, k.c2);
    const n = k.mv ? (Math.sin(k.ph * TAU * 2) > 0 ? 1 : 0) : retract ? 1 : Math.round(Math.sin(k.t * 0.7) * 0.6);
    const hx = retract ? 3 : 5;
    k.px(4, -3 + b, 2, 1, k.c2);
    k.px(hx, -4 + b + n, 3, 2, k.c2);
    if (!retract) eye(k, hx + 1, -4 + b + n);
    k.px(-5, -3 + b, 10, 1, k.dk);
    k.px(-4, -5 + b, 8, 2, k.c);
    k.px(-3, -6 + b, 6, 1, k.c);
    k.px(-2, -7 + b, 4, 1, k.c);
    k.px(0, -6 + b, 1, 2, k.dk);
    k.px(-3, -5 + b, 1, 1, k.dk);
    k.px(-1, -7 + b, 2, 1, k.a); // moss
    k.px(2, -5 + b, 1, 1, k.a);
    if (win(k.t, 4, 0, 2)) k.px(-2, -8 + b, 1, 1, k.a); // a sprout nodding on the moss
  },

  lizard(k) {
    const b = k.bob;
    const wig = (i: number) => (k.mv ? Math.round(Math.sin(k.ph * TAU * 2 - i * 0.9)) : Math.round(Math.sin(k.t * 1.5 - i * 0.9) * 0.6));
    legs4(k, [-3, -2, 2, 3], -2, 1, 1, k.dk);
    for (let j = 0; j < 6; j++) k.px(-5 - j, -4 + b + (j > 2 ? 1 : 0) + wig(j + 1), 1, j < 2 ? 2 : 1, j === 5 ? k.c2 : k.c);
    k.px(-4, -4 + b + wig(0), 7, 2, k.c);
    k.px(-3, -3 + b + wig(0), 5, 1, k.c2);
    for (const sx of [-3, -1, 1]) k.px(sx, -4 + b + wig(0), 1, 1, k.a);
    const raise = !k.mv && win(k.t, 6, 2, 3.5);
    const n = k.mv ? 0 : raise ? -1 : 0;
    k.px(3, -5 + b + n, 3, 2, k.c);
    k.px(6, -4 + b + n, 1, 1, k.c);
    eye(k, 4, -5 + b + n);
    if (!k.mv && win(k.t, 2.9, 0, 0.15)) k.px(7, -4 + b + n, 1, 1, 0xf06060);
    // Sparks drift up off its back now and then.
    if (win(k.t, 5.2, 0, 0.6)) {
      const s = (((k.t % 5.2) + 5.2) % 5.2) / 0.6;
      k.px(-1, -6 - Math.floor(s * 3), 1, 1, k.a);
      if (s > 0.3) k.px(1, -5 - Math.floor(s * 4), 1, 1, k.c2);
    }
  },

  crab(k) {
    const sc = k.mv ? Math.floor(k.ph * 8) % 2 : 0;
    const jit = k.mv && sc ? -1 : 0;
    const legX = [-5, -4, -3, 2, 3, 4];
    legX.forEach((x, i) => {
      const lift = k.mv && (i + sc) % 2 === 0 ? 1 : 0;
      const top = -2 + jit;
      k.px(x, top, 1, -top - lift, i < 3 ? k.dk : k.c);
    });
    k.px(-4, -5 + jit, 8, 3, k.c);
    k.px(-3, -5 + jit, 6, 1, k.c2);
    k.px(-1, -7 + jit, 2, 2, 0xa09a8e); // its pebble shield
    k.px(-1, -7 + jit, 1, 1, 0xc0baae);
    // Eyes on stalks; a blink pulls them down.
    const ey = k.blink ? -6 : -7;
    k.px(-3, -6 + jit, 1, 1, k.c);
    k.px(2, -6 + jit, 1, 1, k.c);
    k.px(-3, ey + jit, 1, 1, k.a);
    k.px(2, ey + jit, 1, 1, k.a);
    const wave = !k.mv && win(k.t, 4, 0, 1.2) ? Math.floor(k.t * 6) % 2 : 0;
    const snap = !k.mv && win(k.t, 3, 2, 2.6) ? Math.floor(k.t * 8) % 2 : 0;
    const raise = k.mv ? 1 + (Math.sin(k.ph * TAU) > 0 ? 1 : 0) : 0; // claws pump as it scuttles
    k.px(-5, -4 + jit, 1, 1, k.c);
    k.px(-7, -6 + jit - wave - raise, 2, 2, k.c);
    k.px(-7, -7 + jit - wave - raise - snap, 1, 1, k.c2);
    k.px(4, -4 + jit, 1, 1, k.c);
    k.px(5, -6 + jit - raise, 2, 2, k.c);
    k.px(6, -7 + jit - raise - snap, 1, 1, k.c2);
  },

  seal(k) {
    const fo = k.mv ? Math.round(Math.max(0, Math.sin(k.ph * TAU))) : 0;
    const bo = k.mv ? Math.round(Math.max(0, -Math.sin(k.ph * TAU))) : 0;
    const up = !k.mv && win(k.t, 7, 4, 6);
    const wag = k.mv ? 0 : Math.round(Math.sin(k.t * 3));
    k.px(-7, -2 - bo, 2, 1, k.dk);
    k.px(-8, -1 - bo + Math.min(0, wag), 2, 1, k.dk);
    k.px(-5, -3 - bo, 4, 3, k.c);
    k.px(-1, -4 - fo, 5, 4, k.c);
    k.px(-3, -4 - Math.max(fo, bo), 3, 1, k.c);
    k.px(-4, -3 - bo, 2, 1, k.lt);
    k.px(-4, -1 - bo, 4, 1, k.c2);
    k.px(0, -1 - fo, 4, 1, k.c2);
    k.px(3, -5 - fo, 2, 2, k.c);
    const hx = 3;
    const hy = -7 - fo - (up ? 1 : 0);
    k.px(hx, hy, 3, 3, k.c);
    k.px(hx + 3, hy + 1, 1, 2, k.c2);
    k.px(hx + 3, hy + 1, 1, 1, EYE);
    k.px(hx + 2, hy + 2, 1, 1, k.c2);
    eye(k, hx + 1, hy + 1);
    // Fore flipper: plants as the rear lifts, claps when it's happy.
    const clap = up && Math.floor(k.t * 6) % 2 === 0;
    if (clap) k.px(3, -3, 1, 2, k.dk);
    else k.px(1 + fo, -1 - fo, 2, 1, k.dk);
  },

  moth(k) {
    const f = flap(k, k.mv ? 12 : 7);
    const y0 = hover(k, 8, f);
    shadow(k, -2, 4);
    wing(k, 0, y0 - 1, f, 3, 3, k.dk);
    wing(k, 1, y0, f, 4, 4, k.c);
    const glow = Math.floor(k.t * 3) % 2 === 0 ? k.a : k.c2;
    if (f === 0) k.px(-1, y0 - 3, 1, 1, glow);
    else if (f === 2) k.px(-1, y0 + 3, 1, 1, glow);
    else k.px(-2, y0, 1, 1, glow);
    k.px(-2, y0, 4, 2, k.c2);
    k.px(-3, y0 + 1, 1, 1, k.c2);
    k.px(2, y0 - 1, 1, 2, k.c2);
    eye(k, 2, y0);
    const tw = win(k.t, 2.1, 0, 0.3) ? 1 : 0;
    k.px(3, y0 - 2, 1, 1, k.c);
    k.px(4 - tw, y0 - 3, 1, 1, k.c2);
  },

  owl(k) {
    const f = flap(k, k.mv ? 4.5 : 2.5);
    const y0 = hover(k, 5, f);
    shadow(k, -3, 6);
    const look = !k.mv && win(k.t, 8, 3, 5.5);
    k.px(-1, y0, 1, 1, 0xd0a040);
    k.px(1, y0, 1, 1, 0xd0a040);
    wing(k, 0, y0 - 6, f, 4, 3, k.dk);
    k.px(-4, y0 - 2, 1, 2, k.dk);
    k.px(-3, y0 - 6, 6, 6, k.c);
    k.px(-2, y0 - 7, 4, 1, k.c);
    k.px(0, y0 - 4, 2, 3, k.c2);
    k.px(0, y0 - 3, 1, 1, k.dk);
    const fx = look ? -3 : 0;
    k.px(fx, y0 - 7, 3, 3, k.c2);
    eye(k, fx, y0 - 6, k.a);
    eye(k, fx + 2, y0 - 6, k.a);
    k.px(fx + 1, y0 - 5, 1, 1, 0x6a5a3a);
    const tw = win(k.t, 4.4, 0, 0.25) ? 1 : 0;
    k.px(-3, y0 - 8 + tw, 1, 1, k.c);
    k.px(2, y0 - 8, 1, 1, k.c);
    if (f === 1) k.px(-3, y0 - 5, 3, 4, k.dk);
    else wing(k, -1, y0 - 5, f, 4, 3, shade(k.c, 0.85));
  },

  bat(k) {
    const f = flap(k, k.mv ? 9 : 6);
    const jit = k.mv && Math.floor(k.t * 7) % 2 === 0 ? 1 : 0;
    const y0 = hover(k, 7, f) + jit;
    shadow(k, -2, 4);
    wing(k, 1, y0 - 2, f, 5, 3, k.dk);
    k.px(-1, y0 - 3, 3, 3, k.c);
    const tw = win(k.t, 2.7, 0, 0.2) ? 1 : 0;
    k.px(-1, y0 - 4 + tw, 1, 1, k.c);
    k.px(1, y0 - 4, 1, 1, k.c);
    eye(k, 1, y0 - 2, k.a);
    k.px(2, y0 - 1, 1, 1, 0xf0f0f0); // tiny fang
    k.px(-1, y0, 1, 1, k.dk);
    wing(k, 0, y0 - 2, f, 6, 4, k.c2, k.c);
  },

  finch(k) {
    const f = flap(k, k.mv ? 11 : 7);
    const y0 = hover(k, 6, f);
    shadow(k, -2, 4);
    const chirp = !k.mv && win(k.t, 3.3, 0, 0.5) && Math.floor(k.t * 8) % 2 === 0;
    const cock = !k.mv && win(k.t, 5, 2, 3) ? 1 : 0;
    const tf = !k.mv && win(k.t, 1.7, 0, 0.2) ? -1 : 0;
    k.px(-4, y0 - 2 + tf, 2, 1, k.c2);
    k.px(-5, y0 - 1 + tf, 1, 1, k.c2);
    if (!k.mv) {
      k.px(-1, y0, 1, 1, k.a);
      k.px(1, y0, 1, 1, k.a);
    }
    k.px(-2, y0 - 3, 4, 3, k.c);
    k.px(-1, y0 - 1, 3, 1, shade(k.c, 1.15));
    const hy = y0 - 5 + cock;
    k.px(1, hy, 2, 2, k.c);
    eye(k, 2, hy);
    if (chirp) {
      k.px(3, hy, 1, 1, k.a);
      k.px(3, hy + 2, 1, 1, k.a);
    } else k.px(3, hy + 1, 1, 1, k.a);
    wing(k, 0, y0 - 3, f, 3, 3, k.c2);
  },

  wisp(k) {
    const y0 = -(6 + Math.round(Math.sin(k.t * 1.8) * 1.2));
    const p = Math.floor(k.t * 4) % 2;
    k.px(-2, -1, 4, 1, 0x000000, p ? 0.12 : 0.2);
    k.px(-3, y0 - 6, 6, 6, k.c, p ? 0.18 : 0.3); // halo breathes
    // A trail of light behind it, streaming back when it drifts along.
    const back = k.mv ? 2 : 0;
    const flick = Math.floor(k.t * 6) % 2;
    k.px(-2 - back, y0 - 1, 1, 1, k.c);
    k.px(-3 - back * 2 + flick, y0, 1, 1, k.c2, 0.7);
    k.px(-1, y0 - 6, 2, 1, k.c);
    k.px(-2, y0 - 5, 4, 3, k.c);
    k.px(-1, y0 - 2, 2, 1, k.c);
    for (let x = -2; x <= 1; x++) for (let y = -5; y <= -3; y++) if ((x + y + p) % 2 === 0) k.px(x, y0 + y, 1, 1, k.c2);
    k.px(-1, y0 - 4, 2, 2, k.a);
    eye(k, 0, y0 - 4, 0x2a4a6a);
  },

  drake(k) {
    const f = flap(k, k.mv ? 7 : 4.5);
    const y0 = hover(k, 6, f);
    shadow(k, -4, 9);
    const pt = ((k.t % 4.8) + 4.8) % 4.8;
    const puff = pt < 0.7;
    const n = puff ? -1 : k.mv ? 0 : Math.round(Math.sin(k.t * 1.1) * 0.6);
    wing(k, 0, y0 - 6, f, 5, 4, k.dk);
    const s1 = k.mv ? Math.round(Math.sin(k.t * 6)) : Math.round(Math.sin(k.t * 2));
    const s2 = k.mv ? Math.round(Math.sin(k.t * 6 - 1)) : Math.round(Math.sin(k.t * 2 - 1));
    k.px(-5, y0 - 5, 2, 2, k.c);
    k.px(-7, y0 - 4 + s1, 2, 1, k.c);
    k.px(-9, y0 - 3 + s2, 2, 1, k.c);
    k.px(-10, y0 - 4 + s2, 1, 2, k.a);
    const paddle = k.mv ? Math.floor(k.t * 6) % 2 : 0;
    k.px(-3, y0 - 2, 1, 2 - paddle, k.dk);
    k.px(1, y0 - 2, 1, 1 + paddle, k.c);
    k.px(-4, y0 - 6, 7, 4, k.c);
    k.px(-3, y0 - 3, 5, 1, k.c2);
    for (const sx of [-3, -1, 1]) k.px(sx, y0 - 7, 1, 1, k.a);
    k.px(2, y0 - 8 + n, 2, 3, k.c);
    k.px(3, y0 - 10 + n, 3, 3, k.c);
    k.px(6, y0 - 9 + n, 2, 2, k.c);
    k.px(4, y0 - 8 + n, 4, 1, k.c2);
    k.px(7, y0 - 9 + n, 1, 1, k.dk);
    k.px(3, y0 - 11 + n, 1, 1, k.a);
    k.px(2, y0 - 12 + n, 1, 1, k.a);
    eye(k, 4, y0 - 9 + n, k.a);
    wing(k, 1, y0 - 6, f, 6, 5, k.c2, k.c);
    if (puff) {
      // A tiny ember puff: a spark, a flame, then smoke drifting up.
      const s = pt / 0.7;
      const ex = 8 + Math.floor(s * 4);
      const ey = y0 - 9 + n - Math.floor(s * 2);
      k.px(ex, ey, 1, 1, s < 0.6 ? 0xffd060 : 0xff8a2a);
      if (s > 0.3) k.px(ex + 1, ey - 1, 1, 1, 0xff8a2a);
      if (s > 0.6) k.px(ex + 2, ey - 2, 1, 1, 0x6a5a5a, 0.6);
    }
  },
};

/** Rough top of each kind's art above the ground point, in art pixels. */
const HEIGHT: Record<KinShape, number> = {
  fox: 11, wolf: 13, lynx: 11, bear: 12, boar: 8, goat: 13, deer: 17, strider: 19, ram: 12, otter: 8,
  hedgehog: 7, hare: 12, frog: 7, tortoise: 8, lizard: 7, crab: 8, seal: 8,
  moth: 13, owl: 15, bat: 13, finch: 13, wisp: 14, drake: 20,
};

/** Rough top of the art in pixels (for name labels). 0 for an unknown species. */
export function kinHeight(species: string): number {
  return isKinSpecies(species) ? HEIGHT[KIN[species].shape] : 0;
}

/**
 * Clear g and draw one frame of a Wildkin.
 * @param phase stride position 0..1
 * @param moving walking / flying along
 * @param t seconds (idle fidgets, blinks, flaps)
 */
export function drawKin(g: Phaser.GameObjects.Graphics, species: string, phase: number, moving: boolean, t: number): void {
  g.clear();
  if (!isKinSpecies(species)) return;
  const d = KIN[species];
  const ph = ((phase % 1) + 1) % 1;
  const tt = t + seedOf(species);
  const k: K = {
    px: (x, y, w, h, c, a = 1) => {
      if (w <= 0 || h <= 0) return;
      g.fillStyle(c, a);
      g.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
    },
    c: d.colour,
    c2: d.colour2,
    a: d.accent,
    dk: shade(d.colour, 0.72),
    lt: shade(d.colour, 1.18),
    ph,
    mv: moving,
    t: tt,
    bob: moving ? (Math.sin(ph * TAU * 2) > 0.3 ? -1 : 0) : 0,
    blink: win(tt, 3.7, 0, 0.13),
  };
  DRAW[d.shape](k);
}
