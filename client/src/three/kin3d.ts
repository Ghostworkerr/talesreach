import * as THREE from "three";
import { KIN, isKinSpecies, type KinShape } from "@talesreach/shared";

/**
 * Wildkin in 3D (docs/MOUNTS_AND_KIN.md): small blocky creatures built from boxes in the species'
 * colours, facing +Z like people do, standing on y = 0. Every part moves: legs in a gait (trot,
 * hop, scuttle, waddle, wiggle), heads nod and look about, tails sway, ears twitch, eyes blink;
 * flyers hover over a soft shadow and beat their wings; the wisp glows and pulses; the drake
 * puffs a tiny ember now and then.
 */

type Gait = "trot" | "hop" | "scuttle" | "waddle" | "seal" | "slither" | "fly" | "float";

export interface Kin3 {
  group: THREE.Group;
  species: string;
  shape: KinShape;
  /** Top of the model above the ground (world units), for name labels. */
  height: number;
  gait: Gait;
  /** Moves as a whole: hops, hover, waddle roll. */
  rig: THREE.Group;
  body: THREE.Group;
  bodyRest: number;
  head: THREE.Group;
  headRestZ: number;
  tail: THREE.Group | null;
  /** Tail segments after the first (lizard, drake, otter): each swings a little later. */
  tailSegs: THREE.Group[];
  /** Hind-left, hind-right, fore-left, fore-right (crab: three each side, left first). */
  legs: THREE.Group[];
  /** Claws (crab) or fore flippers (seal). */
  arms: THREE.Group[];
  ears: THREE.Group[];
  /** Left, right, left, right… */
  wings: THREE.Group[];
  eyes: THREE.Mesh[];
  /** Glow shells (wisp), ember (drake), throat (frog), tongue (lizard). */
  fx: THREE.Object3D[];
  /** Ground shadow under a flyer. */
  shadow: THREE.Mesh | null;
  /** Rest height of the rig (flyers hover). */
  hover: number;
  /** How far legs swing (radians). */
  legAmp: number;
  seed: number;
}

const matCache = new Map<number, THREE.MeshLambertMaterial>();
function mat(c: number) {
  let m = matCache.get(c);
  if (!m) matCache.set(c, (m = new THREE.MeshLambertMaterial({ color: c })));
  return m;
}
const glowCache = new Map<string, THREE.MeshBasicMaterial>();
function glow(c: number, opacity = 1) {
  const key = `${c}:${opacity}`;
  let m = glowCache.get(key);
  if (!m) glowCache.set(key, (m = new THREE.MeshBasicMaterial({ color: c, transparent: opacity < 1, opacity, depthWrite: opacity >= 1 })));
  return m;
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
function win(t: number, period: number, from: number, to: number): boolean {
  const m = ((t % period) + period) % period;
  return m >= from && m < to;
}

const EYE = 0x111111;
const GAIT: Record<KinShape, Gait> = {
  fox: "trot", wolf: "trot", lynx: "trot", bear: "trot", boar: "trot", goat: "trot", deer: "trot", strider: "trot", ram: "trot",
  otter: "trot", hedgehog: "trot", hare: "hop", frog: "hop", crab: "scuttle", tortoise: "waddle", seal: "seal", lizard: "slither",
  moth: "fly", owl: "fly", bat: "fly", finch: "fly", drake: "fly", wisp: "float",
};

let sh = false;
function box(parent: THREE.Object3D, w: number, h: number, d: number, x: number, y: number, z: number, c: number, cast = sh) {
  const m: THREE.Mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(c));
  m.position.set(x, y, z);
  m.castShadow = cast;
  parent.add(m);
  return m;
}
function glowBox(parent: THREE.Object3D, s: number, x: number, y: number, z: number, c: number, opacity = 1) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(s, s, s), glow(c, opacity));
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}
function sub(parent: THREE.Object3D, x: number, y: number, z: number) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  parent.add(g);
  return g;
}

interface Pal { c: number; c2: number; a: number; dk: number; lt: number }

/** A leg hanging from (x, top, z) in the rig, pivoting at the hip. */
function leg(k: Kin3, x: number, top: number, z: number, len: number, w: number, c: number, foot?: number) {
  const g = sub(k.rig, x, top, z);
  box(g, w, len, w, 0, -len / 2, 0, c);
  if (foot !== undefined) box(g, w * 1.1, Math.min(0.03, len / 3), w * 1.1, 0, -len + 0.015, 0, foot, false);
  k.legs.push(g);
  return g;
}

/** Body box of size W×H×L sitting on legs of legH, plus four legs. */
function quad(k: Kin3, p: Pal, L: number, H: number, W: number, legH: number, legW: number, legC = p.c, foot?: number) {
  k.body.position.y = legH + H / 2;
  k.bodyRest = k.body.position.y;
  box(k.body, W, H, L, 0, 0, 0, p.c);
  box(k.body, W * 0.9, H * 0.18, L * 0.85, 0, H / 2 - H * 0.05, 0, p.lt, false);
  box(k.body, W * 0.85, H * 0.15, L * 0.7, 0, -H / 2, 0, p.c2, false);
  const ix = W / 2 - legW / 2;
  const iz = L / 2 - legW * 0.9;
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
    leg(k, sx * ix, legH + 0.01, sz * iz, legH + 0.01, legW, sx < 0 ? shade(legC, 0.8) : legC, foot);
  }
}

function headAt(k: Kin3, y: number, z: number) {
  k.head.position.set(0, y, z);
  k.headRestZ = z;
  k.body.add(k.head);
}
function tailAt(k: Kin3, y: number, z: number) {
  const t = sub(k.body, 0, y, z);
  k.tail = t;
  return t;
}
function eyes(k: Kin3, parent: THREE.Object3D, spread: number, y: number, z: number, s: number, c = EYE) {
  for (const sx of [-1, 1]) {
    const e = box(parent, s, s, s * 0.6, sx * spread, y, z, c, false);
    if (c !== EYE) e.material = glow(c);
    k.eyes.push(e);
  }
}
function ears(k: Kin3, parent: THREE.Object3D, spread: number, y: number, z: number, w: number, h: number, d: number, c: number, tip?: number) {
  for (const sx of [-1, 1]) {
    const g = sub(parent, sx * spread, y, z);
    box(g, w, h, d, 0, h / 2, 0, c, false);
    if (tip !== undefined) box(g, w * 0.7, h * 0.3, d * 0.7, 0, h + h * 0.1, 0, tip, false);
    k.ears.push(g);
  }
}
function wings(k: Kin3, parent: THREE.Object3D, x: number, y: number, z: number, span: number, chord: number, c: number, edge?: number) {
  for (const side of [-1, 1]) {
    const g = sub(parent, side * x, y, z);
    box(g, span, 0.02, chord, side * span / 2, 0, 0, c, false);
    if (edge !== undefined) box(g, span, 0.03, 0.025, side * span / 2, 0.005, chord / 2, edge, false);
    k.wings.push(g);
  }
}
function flyerShadow(k: Kin3, r: number) {
  const m = new THREE.Mesh(new THREE.CircleGeometry(r, 12), glow(0x000000, 0.22));
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.01;
  k.group.add(m);
  k.shadow = m;
}

type Build = (k: Kin3, p: Pal) => void;

const BUILD: Record<KinShape, Build> = {
  fox(k, p) {
    quad(k, p, 0.42, 0.15, 0.14, 0.13, 0.05);
    headAt(k, 0.08, 0.21);
    box(k.head, 0.15, 0.13, 0.14, 0, 0.02, 0.04, p.c);
    box(k.head, 0.08, 0.06, 0.09, 0, -0.01, 0.14, p.c2);
    box(k.head, 0.03, 0.03, 0.02, 0, 0.01, 0.19, EYE, false);
    eyes(k, k.head, 0.045, 0.05, 0.11, 0.025);
    ears(k, k.head, 0.045, 0.08, 0.02, 0.045, 0.08, 0.03, p.c, p.dk);
    const t = tailAt(k, 0.03, -0.21);
    box(t, 0.09, 0.09, 0.22, 0, 0, -0.1, p.c);
    box(t, 0.07, 0.07, 0.07, 0, 0, -0.24, p.a);
    t.rotation.x = 0.4;
  },
  wolf(k, p) {
    quad(k, p, 0.5, 0.19, 0.17, 0.16, 0.06);
    box(k.body, 0.14, 0.02, 0.3, 0, 0.1, -0.02, p.dk, false);
    headAt(k, 0.1, 0.25);
    box(k.head, 0.18, 0.16, 0.17, 0, 0.02, 0.05, p.c);
    box(k.head, 0.1, 0.08, 0.11, 0, -0.02, 0.18, p.c2);
    box(k.head, 0.04, 0.035, 0.02, 0, 0.01, 0.24, EYE, false);
    eyes(k, k.head, 0.055, 0.06, 0.14, 0.03, p.a);
    ears(k, k.head, 0.055, 0.1, 0.02, 0.05, 0.08, 0.03, p.c, p.dk);
    const t = tailAt(k, 0.05, -0.25);
    box(t, 0.07, 0.07, 0.2, 0, 0, -0.1, p.c);
    box(t, 0.06, 0.06, 0.05, 0, 0, -0.22, p.c2);
    t.rotation.x = -0.5;
  },
  lynx(k, p) {
    quad(k, p, 0.46, 0.17, 0.16, 0.15, 0.06);
    for (const [x, z] of [[-0.06, 0.05], [0.07, -0.08], [0, -0.02]] as const) box(k.body, 0.04, 0.02, 0.04, x, 0.09, z, p.dk, false);
    headAt(k, 0.09, 0.23);
    box(k.head, 0.17, 0.15, 0.15, 0, 0.02, 0.04, p.c);
    box(k.head, 0.21, 0.08, 0.06, 0, -0.03, 0.02, p.c2, false); // cheek ruff
    box(k.head, 0.08, 0.06, 0.05, 0, -0.01, 0.13, p.c2, false);
    eyes(k, k.head, 0.045, 0.05, 0.12, 0.03, p.a);
    ears(k, k.head, 0.055, 0.09, 0.01, 0.04, 0.07, 0.03, p.c, 0x222222);
    const t = tailAt(k, 0.04, -0.23);
    box(t, 0.06, 0.06, 0.08, 0, 0, -0.04, p.c);
    box(t, 0.05, 0.05, 0.03, 0, 0, -0.09, 0x222222);
    t.rotation.x = -0.3;
  },
  bear(k, p) {
    quad(k, p, 0.48, 0.26, 0.26, 0.12, 0.09, p.c);
    box(k.body, 0.22, 0.06, 0.18, 0, 0.14, 0.08, p.lt, false); // shoulder hump
    headAt(k, 0.08, 0.27);
    box(k.head, 0.21, 0.19, 0.17, 0, 0.02, 0.04, p.c);
    box(k.head, 0.1, 0.08, 0.08, 0, -0.03, 0.15, p.c2);
    box(k.head, 0.04, 0.03, 0.02, 0, 0, 0.2, EYE, false);
    eyes(k, k.head, 0.06, 0.06, 0.13, 0.03);
    ears(k, k.head, 0.08, 0.1, 0, 0.06, 0.06, 0.04, p.c);
    const t = tailAt(k, 0.05, -0.24);
    box(t, 0.06, 0.06, 0.05, 0, 0, -0.02, p.c2);
  },
  boar(k, p) {
    quad(k, p, 0.42, 0.19, 0.18, 0.08, 0.06, p.c, 0x2a2018);
    for (const z of [-0.12, -0.04, 0.04, 0.12]) box(k.body, 0.04, 0.05, 0.05, 0, 0.11, z, p.dk, false); // bristles
    for (const sx of [-1, 1]) box(k.body, 0.01, 0.04, 0.34, sx * 0.091, 0.02, 0, p.c2, false); // boarlet stripes
    headAt(k, 0.0, 0.22);
    box(k.head, 0.15, 0.14, 0.13, 0, 0, 0.04, p.c);
    box(k.head, 0.09, 0.07, 0.05, 0, -0.02, 0.12, p.c2);
    for (const sx of [-1, 1]) box(k.head, 0.02, 0.05, 0.02, sx * 0.04, -0.06, 0.12, p.a, false); // tusks
    eyes(k, k.head, 0.05, 0.03, 0.1, 0.025);
    ears(k, k.head, 0.05, 0.06, 0, 0.04, 0.05, 0.02, p.dk);
    const t = tailAt(k, 0.04, -0.21);
    box(t, 0.025, 0.06, 0.025, 0, 0.02, -0.01, p.c);
  },
  goat(k, p) {
    quad(k, p, 0.38, 0.15, 0.13, 0.2, 0.04, p.c, p.a);
    headAt(k, 0.08, 0.19);
    box(k.head, 0.07, 0.14, 0.08, 0, 0.05, 0, p.c); // neck
    const h = sub(k.head, 0, 0.13, 0.05);
    box(h, 0.11, 0.1, 0.14, 0, 0, 0.03, p.c);
    box(h, 0.07, 0.06, 0.05, 0, -0.02, 0.11, p.c2);
    box(h, 0.03, 0.06, 0.03, 0, -0.07, 0.07, p.c2, false); // beard
    for (const sx of [-1, 1]) box(h, 0.025, 0.07, 0.025, sx * 0.03, 0.08, -0.02, p.a, false).rotation.x = -0.4;
    eyes(k, h, 0.04, 0.02, 0.07, 0.025);
    ears(k, h, 0.065, 0.01, -0.01, 0.06, 0.025, 0.03, p.c2);
    const t = tailAt(k, 0.06, -0.19);
    box(t, 0.03, 0.07, 0.03, 0, 0.03, 0, p.c);
  },
  deer(k, p) {
    quad(k, p, 0.44, 0.17, 0.14, 0.32, 0.04, p.c, p.dk);
    for (const [x, z] of [[-0.05, 0.08], [0.05, 0.02], [-0.05, -0.05], [0.05, -0.1], [0, 0.12]] as const) box(k.body, 0.03, 0.02, 0.03, x, 0.09, z, p.c2, false);
    box(k.body, 0.08, 0.025, 0.14, 0, 0.095, -0.01, p.a, false); // moss
    headAt(k, 0.07, 0.2);
    box(k.head, 0.07, 0.2, 0.08, 0, 0.08, 0, p.c); // neck
    const h = sub(k.head, 0, 0.2, 0.04);
    box(h, 0.11, 0.1, 0.15, 0, 0, 0.03, p.c);
    box(h, 0.07, 0.06, 0.06, 0, -0.02, 0.12, p.c2);
    box(h, 0.03, 0.025, 0.02, 0, 0, 0.15, EYE, false);
    eyes(k, h, 0.045, 0.02, 0.07, 0.025);
    ears(k, h, 0.06, 0.04, -0.03, 0.06, 0.08, 0.025, p.c);
    k.ears.forEach((e, i) => (e.rotation.z = i === 0 ? 0.6 : -0.6));
    const t = tailAt(k, 0.06, -0.22);
    box(t, 0.04, 0.06, 0.03, 0, 0.02, 0, p.c2);
  },
  strider(k, p) {
    quad(k, p, 0.34, 0.15, 0.13, 0.46, 0.035, p.c, p.a);
    headAt(k, 0.06, 0.15);
    box(k.head, 0.06, 0.3, 0.07, 0, 0.13, 0.02, p.c); // long neck
    box(k.head, 0.02, 0.28, 0.04, 0, 0.13, -0.02, p.a, false); // mane
    const h = sub(k.head, 0, 0.3, 0.05);
    box(h, 0.09, 0.08, 0.14, 0, 0, 0.03, p.c);
    box(h, 0.07, 0.06, 0.06, 0, -0.01, 0.12, p.c2);
    eyes(k, h, 0.04, 0.02, 0.06, 0.022);
    ears(k, h, 0.03, 0.04, -0.02, 0.025, 0.07, 0.025, p.c);
    const t = tailAt(k, 0.04, -0.17);
    box(t, 0.03, 0.12, 0.03, 0, -0.05, -0.01, p.a);
    t.rotation.x = -0.4;
  },
  ram(k, p) {
    const face = shade(p.c2, 0.55);
    quad(k, p, 0.42, 0.22, 0.2, 0.17, 0.05, face);
    for (const [x, z] of [[-0.05, 0.12], [0.05, 0.02], [-0.05, -0.08], [0.06, -0.14], [0, 0.17]] as const) box(k.body, 0.09, 0.05, 0.09, x, 0.12, z, p.lt, false); // fleece lumps
    headAt(k, 0.06, 0.22);
    box(k.head, 0.13, 0.13, 0.14, 0, 0.02, 0.04, face);
    box(k.head, 0.12, 0.05, 0.1, 0, 0.1, 0.01, p.c, false); // wool cap
    for (const sx of [-1, 1]) box(k.head, 0.05, 0.08, 0.08, sx * 0.085, 0.04, 0.0, p.c2, false); // curled horns
    eyes(k, k.head, 0.05, 0.04, 0.11, 0.025, 0xf0e0a0);
    ears(k, k.head, 0.09, -0.01, 0.02, 0.06, 0.025, 0.03, face);
    const t = tailAt(k, 0.06, -0.21);
    box(t, 0.05, 0.08, 0.04, 0, -0.02, 0, p.lt);
    // Crackle sparks over the fleece.
    for (const [x, z] of [[-0.06, 0.05], [0.07, -0.06]] as const) {
      const s = glowBox(k.body, 0.03, x, 0.17, z, p.a);
      s.visible = false;
      k.fx.push(s);
    }
  },
  otter(k, p) {
    quad(k, p, 0.48, 0.11, 0.12, 0.06, 0.05, p.dk);
    headAt(k, 0.03, 0.24);
    box(k.head, 0.12, 0.1, 0.11, 0, 0.02, 0.04, p.c);
    box(k.head, 0.08, 0.05, 0.05, 0, -0.01, 0.11, p.c2);
    box(k.head, 0.03, 0.025, 0.02, 0, 0.01, 0.14, EYE, false);
    eyes(k, k.head, 0.04, 0.04, 0.09, 0.022);
    ears(k, k.head, 0.05, 0.06, 0, 0.025, 0.02, 0.02, p.dk);
    const t = tailAt(k, 0, -0.24);
    box(t, 0.08, 0.06, 0.12, 0, 0, -0.06, p.c);
    const t2 = sub(t, 0, 0, -0.12);
    box(t2, 0.05, 0.04, 0.12, 0, 0, -0.06, p.dk);
    k.tailSegs.push(t2);
  },
  hedgehog(k, p) {
    quad(k, p, 0.22, 0.12, 0.17, 0.03, 0.04, p.c2);
    box(k.body, 0.19, 0.08, 0.2, 0, 0.07, -0.01, p.c);
    for (const [x, z] of [[-0.06, -0.06], [0.06, -0.06], [0, 0], [-0.06, 0.05], [0.06, 0.05], [0, -0.1], [-0.08, 0], [0.08, 0]] as const) {
      box(k.body, 0.035, 0.05, 0.035, x, 0.12, z, p.dk, false); // spines
    }
    headAt(k, -0.01, 0.11);
    box(k.head, 0.1, 0.08, 0.08, 0, 0, 0.03, p.c2);
    box(k.head, 0.04, 0.035, 0.05, 0, -0.01, 0.09, p.c2);
    box(k.head, 0.025, 0.025, 0.015, 0, -0.005, 0.12, EYE, false);
    eyes(k, k.head, 0.035, 0.02, 0.07, 0.02);
    ears(k, k.head, 0.04, 0.035, 0, 0.025, 0.02, 0.02, p.c);
  },
  hare(k, p) {
    k.body.position.y = 0.11;
    k.bodyRest = 0.11;
    box(k.body, 0.12, 0.13, 0.18, 0, 0, -0.01, p.c);
    box(k.body, 0.1, 0.03, 0.12, 0, -0.06, 0.02, p.c2, false);
    for (const sx of [-1, 1]) box(k.body, 0.03, 0.09, 0.1, sx * 0.065, -0.02, -0.05, p.lt, false); // haunches
    leg(k, -0.045, 0.06, -0.06, 0.06, 0.04, p.dk);
    leg(k, 0.045, 0.06, -0.06, 0.06, 0.04, p.c);
    leg(k, -0.03, 0.07, 0.06, 0.07, 0.03, p.c);
    leg(k, 0.03, 0.07, 0.06, 0.07, 0.03, p.c);
    for (const l of k.legs.slice(0, 2)) box(l, 0.045, 0.02, 0.1, 0, -0.05, 0.02, p.dk, false); // long hind feet
    headAt(k, 0.08, 0.08);
    box(k.head, 0.1, 0.09, 0.1, 0, 0, 0.02, p.c);
    box(k.head, 0.03, 0.025, 0.02, 0, -0.01, 0.08, 0xe0a0a0, false);
    eyes(k, k.head, 0.045, 0.015, 0.04, 0.022);
    ears(k, k.head, 0.025, 0.04, -0.02, 0.03, 0.15, 0.04, p.c);
    for (const e of k.ears) box(e, 0.012, 0.11, 0.025, 0, 0.08, 0.016, p.c2, false);
    const t = tailAt(k, 0.03, -0.1);
    box(t, 0.05, 0.05, 0.04, 0, 0, 0, p.c2);
  },
  frog(k, p) {
    k.body.position.y = 0.06;
    k.bodyRest = 0.06;
    box(k.body, 0.16, 0.07, 0.15, 0, 0, 0, p.c);
    box(k.body, 0.13, 0.02, 0.11, 0, -0.035, 0.02, p.c2, false);
    box(k.body, 0.12, 0.015, 0.1, 0, 0.038, -0.01, p.lt, false);
    for (const sx of [-1, 1]) {
      const l = leg(k, sx * 0.07, 0.05, -0.04, 0.05, 0.04, sx < 0 ? p.dk : p.c);
      box(l, 0.04, 0.015, 0.09, 0, -0.045, 0.03, p.c, false);
    }
    for (const sx of [-1, 1]) leg(k, sx * 0.05, 0.04, 0.06, 0.04, 0.025, p.c);
    headAt(k, 0.02, 0.07);
    for (const sx of [-1, 1]) box(k.head, 0.045, 0.045, 0.045, sx * 0.045, 0.03, 0, p.c, false); // eye bumps
    eyes(k, k.head, 0.045, 0.035, 0.022, 0.03, p.a === 0x1a1a1a ? EYE : p.a);
    const throat = box(k.head, 0.08, 0.04, 0.04, 0, -0.03, 0.02, p.c2, false);
    k.fx.push(throat);
  },
  tortoise(k, p) {
    quad(k, p, 0.3, 0.1, 0.24, 0.07, 0.07, p.c2);
    box(k.body, 0.26, 0.03, 0.32, 0, -0.04, 0, p.dk, false); // shell rim
    box(k.body, 0.2, 0.06, 0.24, 0, 0.07, 0, p.c);
    box(k.body, 0.12, 0.04, 0.14, 0, 0.11, 0, p.c);
    for (const [x, z] of [[-0.05, 0.05], [0.05, -0.04], [0, 0]] as const) box(k.body, 0.05, 0.02, 0.05, x, 0.13, z, p.a, false); // moss
    const sprout = sub(k.body, 0.02, 0.14, 0.02);
    box(sprout, 0.015, 0.05, 0.015, 0, 0.025, 0, p.a, false);
    k.fx.push(sprout);
    headAt(k, -0.01, 0.17);
    box(k.head, 0.06, 0.05, 0.08, 0, 0, 0, p.c2); // neck
    box(k.head, 0.08, 0.07, 0.08, 0, 0.02, 0.06, p.c2);
    eyes(k, k.head, 0.035, 0.035, 0.08, 0.02);
    const t = tailAt(k, -0.02, -0.16);
    box(t, 0.03, 0.03, 0.04, 0, 0, -0.01, p.c2);
  },
  lizard(k, p) {
    quad(k, p, 0.24, 0.05, 0.09, 0.04, 0.03, p.dk);
    for (const l of k.legs) l.rotation.z = l.position.x < 0 ? -0.5 : 0.5;
    for (const z of [-0.07, 0, 0.07]) box(k.body, 0.04, 0.015, 0.03, 0, 0.03, z, p.a, false);
    headAt(k, 0.01, 0.12);
    box(k.head, 0.08, 0.05, 0.09, 0, 0, 0.04, p.c);
    eyes(k, k.head, 0.04, 0.015, 0.05, 0.018);
    const tongue = box(k.head, 0.015, 0.008, 0.05, 0, -0.01, 0.1, 0xf06060, false);
    tongue.visible = false;
    k.fx.push(tongue);
    let t = tailAt(k, 0, -0.12);
    let w = 0.07;
    for (let i = 0; i < 3; i++) {
      box(t, w, 0.04 - i * 0.008, 0.08, 0, 0, -0.04, i === 2 ? p.c2 : p.c);
      if (i < 2) {
        t = sub(t, 0, 0, -0.08);
        k.tailSegs.push(t);
        w *= 0.7;
      }
    }
    for (const [x, z] of [[-0.02, -0.02], [0.03, 0.04]] as const) {
      const s = glowBox(k.body, 0.02, x, 0.05, z, p.a);
      s.visible = false;
      k.fx.push(s);
    }
  },
  crab(k, p) {
    k.body.position.y = 0.08;
    k.bodyRest = 0.08;
    box(k.body, 0.26, 0.07, 0.17, 0, 0, 0, p.c);
    box(k.body, 0.2, 0.02, 0.13, 0, 0.04, 0, p.c2, false);
    box(k.body, 0.08, 0.05, 0.07, 0, 0.065, -0.01, 0xa09a8e); // its pebble shield
    for (const side of [-1, 1]) {
      for (const z of [-0.05, 0, 0.05]) {
        const l = sub(k.rig, side * 0.12, 0.08, z);
        box(l, 0.09, 0.02, 0.02, side * 0.045, -0.01, 0, side < 0 ? p.dk : p.c);
        box(l, 0.02, 0.07, 0.02, side * 0.09, -0.045, 0, side < 0 ? p.dk : p.c, false);
        k.legs.push(l);
      }
    }
    headAt(k, 0.03, 0.07);
    for (const sx of [-1, 1]) {
      box(k.head, 0.015, 0.05, 0.015, sx * 0.04, 0.03, 0, p.c, false);
    }
    eyes(k, k.head, 0.04, 0.065, 0, 0.025);
    for (const side of [-1, 1]) {
      const arm = sub(k.body, side * 0.11, 0.01, 0.07);
      box(arm, 0.03, 0.03, 0.07, 0, 0, 0.03, p.c);
      box(arm, 0.07, 0.06, 0.07, 0, 0.02, 0.08, p.c);
      const pincer = sub(arm, 0, 0.05, 0.08);
      box(pincer, 0.04, 0.025, 0.06, 0, 0.01, 0.01, p.c2, false);
      k.arms.push(arm, pincer);
    }
  },
  seal(k, p) {
    k.body.position.y = 0.1;
    k.bodyRest = 0.1;
    box(k.body, 0.2, 0.17, 0.26, 0, 0, 0.04, p.c);
    box(k.body, 0.16, 0.13, 0.16, 0, -0.02, -0.15, p.c);
    box(k.body, 0.17, 0.03, 0.36, 0, -0.085, 0, p.c2, false);
    box(k.body, 0.14, 0.02, 0.2, 0, 0.09, 0, p.lt, false);
    headAt(k, 0.1, 0.16);
    box(k.head, 0.14, 0.13, 0.13, 0, 0.03, 0.02, p.c);
    box(k.head, 0.08, 0.06, 0.06, 0, 0, 0.1, p.c2);
    box(k.head, 0.03, 0.025, 0.02, 0, 0.02, 0.135, EYE, false);
    eyes(k, k.head, 0.045, 0.06, 0.08, 0.028);
    for (const side of [-1, 1]) {
      const f = sub(k.body, side * 0.1, -0.05, 0.08);
      box(f, 0.08, 0.02, 0.06, side * 0.04, -0.02, 0, p.dk);
      k.arms.push(f);
    }
    const t = tailAt(k, -0.04, -0.23);
    for (const sx of [-1, 1]) box(t, 0.06, 0.02, 0.07, sx * 0.035, 0, -0.03, p.dk, false);
  },
  moth(k, p) {
    k.hover = 0.55;
    k.body.position.y = 0;
    box(k.body, 0.06, 0.06, 0.14, 0, 0, 0, p.c2);
    headAt(k, 0.01, 0.08);
    box(k.head, 0.05, 0.05, 0.04, 0, 0, 0, p.c2);
    eyes(k, k.head, 0.022, 0.005, 0.015, 0.02);
    ears(k, k.head, 0.02, 0.02, 0.01, 0.01, 0.07, 0.01, p.c); // feathery antennae
    for (const e of k.ears) e.rotation.x = 0.5;
    wings(k, k.body, 0.03, 0.02, 0.02, 0.16, 0.1, p.c);
    wings(k, k.body, 0.03, 0.01, -0.05, 0.11, 0.07, p.dk);
    for (const w of k.wings.slice(0, 2)) {
      const side = w.position.x < 0 ? -1 : 1;
      k.fx.push(glowBox(w, 0.035, side * 0.09, 0.012, 0, p.a));
    }
    flyerShadow(k, 0.1);
  },
  owl(k, p) {
    k.hover = 0.45;
    k.body.position.y = 0.13;
    box(k.body, 0.18, 0.22, 0.16, 0, 0, 0, p.c);
    box(k.body, 0.1, 0.12, 0.02, 0, -0.03, 0.08, p.c2, false);
    headAt(k, 0.12, 0);
    box(k.head, 0.18, 0.13, 0.16, 0, 0.06, 0, p.c);
    box(k.head, 0.15, 0.1, 0.02, 0, 0.06, 0.08, p.c2, false); // face disc
    box(k.head, 0.025, 0.04, 0.03, 0, 0.04, 0.095, 0x6a5a3a, false);
    eyes(k, k.head, 0.04, 0.075, 0.09, 0.04, p.a);
    ears(k, k.head, 0.065, 0.12, 0, 0.035, 0.05, 0.03, p.c);
    wings(k, k.body, 0.09, 0.06, 0, 0.18, 0.13, p.dk);
    const t = tailAt(k, -0.1, -0.08);
    box(t, 0.1, 0.03, 0.08, 0, 0, -0.03, p.dk);
    for (const sx of [-1, 1]) {
      const l = sub(k.rig, sx * 0.04, 0.03, 0.02);
      box(l, 0.03, 0.04, 0.04, 0, -0.02, 0, 0xd0a040, false);
      k.legs.push(l);
    }
    flyerShadow(k, 0.12);
  },
  bat(k, p) {
    k.hover = 0.6;
    k.body.position.y = 0;
    box(k.body, 0.07, 0.1, 0.07, 0, 0, 0, p.c);
    headAt(k, 0.07, 0.01);
    box(k.head, 0.07, 0.06, 0.06, 0, 0, 0, p.c);
    box(k.head, 0.015, 0.015, 0.01, 0.015, -0.03, 0.03, 0xf0f0f0, false);
    eyes(k, k.head, 0.02, 0.01, 0.032, 0.018, p.a);
    ears(k, k.head, 0.022, 0.03, -0.005, 0.025, 0.045, 0.015, p.c);
    wings(k, k.body, 0.035, 0.03, 0, 0.2, 0.12, p.c2, p.c);
    for (const sx of [-1, 1]) {
      const l = sub(k.rig, sx * 0.02, -0.05, 0);
      box(l, 0.015, 0.03, 0.015, 0, -0.015, 0, p.dk, false);
      k.legs.push(l);
    }
    flyerShadow(k, 0.08);
  },
  finch(k, p) {
    k.hover = 0.42;
    k.body.position.y = 0;
    box(k.body, 0.09, 0.08, 0.13, 0, 0, 0, p.c);
    box(k.body, 0.07, 0.02, 0.09, 0, -0.04, 0.01, shade(p.c, 1.15), false);
    headAt(k, 0.05, 0.06);
    box(k.head, 0.07, 0.07, 0.07, 0, 0, 0, p.c);
    const beak = sub(k.head, 0, -0.005, 0.04);
    box(beak, 0.025, 0.012, 0.04, 0, 0.007, 0.015, p.a, false);
    const lower = box(beak, 0.022, 0.01, 0.035, 0, -0.006, 0.013, p.a, false);
    k.fx.push(lower);
    eyes(k, k.head, 0.033, 0.01, 0.015, 0.015);
    wings(k, k.body, 0.045, 0.02, 0, 0.11, 0.08, p.c2);
    const t = tailAt(k, 0.01, -0.06);
    box(t, 0.05, 0.015, 0.08, 0, 0, -0.04, p.c2);
    for (const sx of [-1, 1]) {
      const l = sub(k.rig, sx * 0.02, -0.04, 0);
      box(l, 0.012, 0.03, 0.012, 0, -0.015, 0, p.a, false);
      k.legs.push(l);
    }
    flyerShadow(k, 0.06);
  },
  wisp(k, p) {
    k.hover = 0.5;
    k.body.position.y = 0;
    const outer = glowBox(k.body, 0.26, 0, 0, 0, p.c, 0.22);
    const shell = glowBox(k.body, 0.17, 0, 0, 0, p.c2, 0.55);
    const core = glowBox(k.body, 0.09, 0, 0, 0, p.a);
    k.fx.push(core, shell, outer);
    headAt(k, 0, 0.05);
    eyes(k, k.head, 0.025, 0.01, 0.04, 0.02, 0x2a4a6a);
    for (const e of k.eyes) e.material = mat(0x2a4a6a);
    const t = tailAt(k, -0.06, -0.04);
    glowBox(t, 0.06, 0, -0.04, -0.03, p.c, 0.6);
    const t2 = sub(t, 0, -0.06, -0.05);
    glowBox(t2, 0.04, 0, -0.02, -0.02, p.c2, 0.5);
    k.tailSegs.push(t2);
    flyerShadow(k, 0.09);
  },
  drake(k, p) {
    k.hover = 0.42;
    k.body.position.y = 0.1;
    box(k.body, 0.16, 0.15, 0.3, 0, 0, 0, p.c);
    box(k.body, 0.12, 0.03, 0.24, 0, -0.075, 0.01, p.c2, false);
    for (const z of [-0.1, 0, 0.1]) box(k.body, 0.03, 0.04, 0.03, 0, 0.09, z, p.a, false); // back spines
    headAt(k, 0.08, 0.15);
    box(k.head, 0.08, 0.12, 0.08, 0, 0.05, 0.02, p.c); // neck
    const h = sub(k.head, 0, 0.13, 0.06);
    box(h, 0.12, 0.1, 0.13, 0, 0, 0.02, p.c);
    box(h, 0.08, 0.06, 0.08, 0, -0.02, 0.11, p.c);
    box(h, 0.07, 0.02, 0.1, 0, -0.045, 0.07, p.c2, false);
    eyes(k, h, 0.05, 0.02, 0.06, 0.025, p.a);
    ears(k, h, 0.04, 0.04, -0.03, 0.025, 0.08, 0.025, p.a); // horns
    k.ears.forEach((e) => (e.rotation.x = -0.6));
    wings(k, k.body, 0.07, 0.06, 0.02, 0.26, 0.16, p.c2, p.c);
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
      const l = sub(k.rig, sx * 0.06, 0.04, sz * 0.09);
      box(l, 0.04, 0.07, 0.04, 0, -0.035, 0, sx < 0 ? p.dk : p.c, false);
      k.legs.push(l);
    }
    let t = tailAt(k, 0, -0.15);
    for (let i = 0; i < 3; i++) {
      box(t, 0.07 - i * 0.015, 0.06 - i * 0.012, 0.1, 0, 0, -0.05, p.c);
      t = sub(t, 0, 0, -0.1);
      k.tailSegs.push(t);
    }
    box(t, 0.06, 0.02, 0.05, 0, 0, -0.02, p.a); // spade tip
    // The ember puff: a spark, a flame, a curl of smoke.
    for (const [c, o] of [[0xffd060, 1], [0xff8a2a, 1], [0x6a5a5a, 0.6]] as const) {
      const e = glowBox(h, 0.035, 0, -0.01, 0.17, c, o);
      e.visible = false;
      k.fx.push(e);
    }
    flyerShadow(k, 0.16);
  },
};

/** Top of each kind above the ground (world units). */
function topOf(k: Kin3): number {
  k.group.updateMatrixWorld(true);
  const b = new THREE.Box3();
  k.rig.traverse((o) => {
    if (o instanceof THREE.Mesh && o.visible) b.expandByObject(o);
  });
  return b.isEmpty() ? 0.3 : Math.max(0.05, b.max.y);
}

/** Build one Wildkin, facing +Z, standing on y = 0. Null for an unknown species. */
export function buildKin3(species: string, shadows: boolean): Kin3 | null {
  if (!isKinSpecies(species)) return null;
  const d = KIN[species];
  const p: Pal = { c: d.colour, c2: d.colour2, a: d.accent, dk: shade(d.colour, 0.72), lt: shade(d.colour, 1.15) };
  const group = new THREE.Group();
  const rig = sub(group, 0, 0, 0);
  const body = sub(rig, 0, 0, 0);
  const k: Kin3 = {
    group, species, shape: d.shape, height: 0, gait: GAIT[d.shape], rig, body, bodyRest: 0,
    head: new THREE.Group(), headRestZ: 0, tail: null, tailSegs: [], legs: [], arms: [], ears: [], wings: [], eyes: [], fx: [],
    shadow: null, hover: 0, legAmp: 0.6, seed: seedOf(species),
  };
  sh = shadows;
  BUILD[d.shape](k, p);
  sh = false;
  if (d.shape === "deer" || d.shape === "strider" || d.shape === "goat") k.legAmp = 0.5;
  if (d.shape === "tortoise" || d.shape === "hedgehog") k.legAmp = 0.45;
  if (d.shape === "otter" || d.shape === "boar") k.legAmp = 0.8;
  rig.position.y = k.hover;
  k.height = topOf(k);
  return k;
}

/**
 * One frame of movement.
 * @param walk stride clock (radians)
 * @param speed world pixels per second (moving when > 8)
 * @param clock seconds
 */
export function animateKin3(k: Kin3, walk: number, speed: number, clock: number): void {
  const mv = speed > 8;
  const t = clock + k.seed;
  const blink = win(t, 3.7, 0, 0.13);
  for (const e of k.eyes) e.scale.y = blink ? 0.15 : 1;
  // Ears flick now and then, and lie back a little at a run.
  const twitch = win(t, 2.9, 0, 0.18) ? Math.sin(t * 50) * 0.35 : 0;
  k.ears.forEach((e, i) => {
    const side = i % 2 === 0 ? -1 : 1;
    e.rotation.z = (k.shape === "deer" ? -side * 0.6 : 0) + (i === 1 ? twitch : 0) * side;
    if (k.shape !== "moth" && k.shape !== "drake") e.rotation.x = mv ? -0.35 : 0;
  });
  // Breathing.
  k.body.scale.y = 1 + Math.sin(t * 2.2) * 0.02;
  k.rig.position.set(0, k.hover, 0);
  k.rig.rotation.set(0, 0, 0);
  k.body.position.y = k.bodyRest;
  k.body.rotation.set(0, 0, 0);
  k.head.rotation.set(0, 0, 0);
  k.head.position.z = k.headRestZ;
  for (const s of k.tailSegs) s.rotation.set(0, 0, 0);
  switch (k.gait) {
    case "trot": trot(k, walk, mv, t); break;
    case "hop": hop(k, walk, mv, t); break;
    case "scuttle": scuttle(k, walk, mv, t); break;
    case "waddle": waddle(k, walk, mv, t); break;
    case "seal": seal(k, walk, mv, t); break;
    case "slither": slither(k, walk, mv, t); break;
    case "fly": fly(k, walk, mv, t); break;
    case "float": float(k, mv, t); break;
  }
}

const TROT = [0, Math.PI, Math.PI, 0];

function legsTrot(k: Kin3, walk: number, mv: boolean, amp = k.legAmp) {
  k.legs.forEach((l, i) => (l.rotation.x = mv ? Math.sin(walk + (TROT[i] ?? 0)) * amp : 0));
}

function trot(k: Kin3, walk: number, mv: boolean, t: number) {
  legsTrot(k, walk, mv);
  if (mv) {
    k.body.position.y = k.bodyRest + Math.abs(Math.sin(walk)) * 0.02;
    k.head.rotation.x = Math.sin(walk * 2) * 0.08;
    if (k.shape === "otter") k.body.rotation.x = Math.sin(walk) * 0.12; // bounding
  } else {
    // Each kind fidgets its own way.
    switch (k.shape) {
      case "deer": case "goat": case "ram": case "strider":
        if (win(t, 8, 5, 7)) k.head.rotation.x = 0.9 + Math.sin(t * 9) * 0.05; // grazing, chewing
        else k.head.rotation.y = Math.sin(t * 0.6) * 0.3;
        break;
      case "boar": case "hedgehog":
        if (win(t, 4.7, 0, 1.4)) k.head.rotation.x = 0.3 + Math.sin(t * 14) * 0.1; // rooting, sniffing
        break;
      case "lynx":
        if (win(t, 6.5, 0, 1.6)) {
          k.head.rotation.x = 0.4; // grooming a paw
          k.head.rotation.y = 0.3;
          const paw = k.legs[3];
          if (paw) paw.rotation.x = -0.9 + Math.sin(t * 12) * 0.15;
        }
        break;
      case "bear":
        if (win(t, 6, 0, 1.8)) k.head.rotation.x = -0.35 + Math.sin(t * 16) * 0.05; // nose up, sniffing
        else k.head.rotation.y = Math.sin(t * 0.5) * 0.25;
        break;
      case "otter":
        if (win(t, 6, 0, 1.5)) {
          k.head.rotation.x = 0.35 + Math.sin(t * 12) * 0.1;
          for (const l of k.legs.slice(2)) l.rotation.x = -1.1;
        }
        break;
      case "wolf":
        if (win(t, 7, 0, 1.2)) k.head.rotation.x = -0.5; // a little howl at nothing
        else k.head.rotation.y = Math.sin(t * 0.7) * 0.35;
        break;
      default:
        if (win(t, 5.3, 0, 1.1)) k.head.rotation.x = 0.25 + Math.sin(t * 16) * 0.06; // sniffing
        else k.head.rotation.y = Math.sin(t * 0.6) * 0.35;
    }
    if (k.shape === "ram") k.fx.forEach((s, i) => (s.visible = win(t + i * 0.4, 2.3, 0, 0.25)));
    if (k.shape === "hedgehog" && win(t, 12, 9, 11)) {
      // Curled into a prickly ball.
      k.body.rotation.x = 0.6;
      k.head.position.z = k.headRestZ - 0.06;
      k.head.rotation.x = 1;
      for (const l of k.legs) l.rotation.x = 1.2;
    }
  }
  if (k.tail) {
    const wagger = k.shape === "wolf" || k.shape === "fox";
    k.tail.rotation.y = mv ? Math.sin(walk) * 0.3 : wagger && (k.shape === "wolf" || win(t, 3.1, 0, 0.6)) ? Math.sin(t * 12) * 0.5 : Math.sin(t * 0.8) * 0.1;
    for (const [i, s] of k.tailSegs.entries()) s.rotation.y = mv ? Math.sin(walk - (i + 1)) * 0.3 : Math.sin(t * 0.8 - i) * 0.15;
  }
}

function hop(k: Kin3, walk: number, mv: boolean, t: number) {
  const s = Math.sin(walk);
  const air = mv ? Math.max(0, s) : 0;
  k.rig.position.y = air * (k.shape === "frog" ? 0.12 : 0.1);
  k.body.rotation.x = mv ? -Math.cos(walk) * 0.25 : 0;
  k.legs.forEach((l, i) => {
    const hind = i < 2;
    l.rotation.x = mv ? (hind ? -air * 1.1 : air * 0.6) : 0;
  });
  if (!mv) {
    if (k.shape === "hare") {
      if (win(t, 8, 5.5, 7)) {
        k.body.rotation.x = -0.4; // sits up to look around
        k.head.rotation.x = 0.3;
        k.head.rotation.y = Math.sin(t * 2) * 0.4;
      }
      k.head.position.z = k.headRestZ + (Math.floor(t * 9) % 3 === 0 ? 0.004 : 0); // nose twitch
    } else {
      const throat = k.fx[0];
      if (throat) throat.scale.set(1, 1, 1).multiplyScalar(win(t, 3.4, 0, 0.9) ? 1.4 + Math.sin(t * 12) * 0.3 : 1);
      k.head.rotation.y = Math.sin(t * 0.4) * 0.2;
    }
  }
  if (k.tail) k.tail.rotation.x = mv ? -air * 0.5 : win(t, 2.9, 0, 0.25) ? -0.5 : 0;
}

function scuttle(k: Kin3, walk: number, mv: boolean, t: number) {
  k.legs.forEach((l, i) => {
    const side = i < 3 ? -1 : 1;
    l.rotation.z = side * (mv ? Math.sin(walk * 2 + i * Math.PI) * 0.4 : Math.sin(t * 1.5 + i) * 0.05);
  });
  k.body.position.y = k.bodyRest + (mv ? Math.abs(Math.sin(walk * 2)) * 0.012 : 0);
  k.rig.rotation.z = mv ? Math.sin(walk * 2) * 0.05 : 0;
  // Claws: raised while scuttling; waving and snapping while it waits.
  for (let i = 0; i < k.arms.length; i += 2) {
    const arm = k.arms[i]!;
    const pincer = k.arms[i + 1];
    arm.rotation.x = mv ? -0.5 : win(t, 4, 0, 1.2) && i === 0 ? -0.6 + Math.sin(t * 10) * 0.4 : 0;
    if (pincer) pincer.rotation.x = win(t, 3, 2, 2.6) ? -Math.abs(Math.sin(t * 16)) * 0.6 : -0.1;
  }
  k.head.position.y = win(t, 3.7, 0, 0.13) ? 0.01 : 0.03; // a blink pulls the eye stalks down
}

function waddle(k: Kin3, walk: number, mv: boolean, t: number) {
  legsTrot(k, walk, mv);
  k.rig.rotation.z = mv ? Math.sin(walk) * 0.07 : 0;
  k.body.position.y = k.bodyRest + (mv ? Math.abs(Math.sin(walk)) * 0.01 : 0);
  if (mv) k.head.rotation.x = Math.sin(walk * 2) * 0.1;
  else if (win(t, 9, 5, 7)) k.head.position.z = k.headRestZ - 0.07; // pulls its head into the shell
  else k.head.rotation.y = Math.sin(t * 0.5) * 0.4;
  const sprout = k.fx[0];
  if (sprout) sprout.rotation.z = Math.sin(t * 1.6) * 0.3;
  if (k.tail) k.tail.rotation.y = mv ? Math.sin(walk) * 0.3 : 0;
}

function seal(k: Kin3, walk: number, mv: boolean, t: number) {
  // Humping along: front then back, the flippers planting in turn.
  k.body.rotation.x = mv ? Math.sin(walk) * 0.15 : 0;
  k.rig.position.y = mv ? Math.max(0, Math.sin(walk)) * 0.03 : 0;
  const happy = !mv && win(t, 7, 4, 6);
  k.arms.forEach((f, i) => {
    const side = i === 0 ? -1 : 1;
    f.rotation.z = happy ? side * (0.6 + Math.sin(t * 14) * 0.5) : mv ? side * Math.sin(walk) * 0.3 : 0;
  });
  k.head.rotation.x = happy ? -0.5 : mv ? -Math.sin(walk) * 0.1 : Math.sin(t * 0.7) * 0.1;
  if (k.tail) k.tail.rotation.x = mv ? Math.sin(walk + 1) * 0.3 : Math.sin(t * 3) * 0.25;
}

function slither(k: Kin3, walk: number, mv: boolean, t: number) {
  legsTrot(k, walk, mv, 0.7);
  k.body.rotation.y = mv ? Math.sin(walk) * 0.18 : 0;
  k.head.rotation.y = mv ? -Math.sin(walk) * 0.2 : Math.sin(t * 0.6) * 0.3;
  if (!mv && win(t, 6, 2, 3.5)) k.head.rotation.x = -0.3;
  if (k.tail) k.tail.rotation.y = mv ? Math.sin(walk - 0.9) * 0.35 : Math.sin(t * 1.5) * 0.15;
  k.tailSegs.forEach((s, i) => (s.rotation.y = mv ? Math.sin(walk - (i + 2) * 0.9) * 0.4 : Math.sin(t * 1.5 - (i + 1)) * 0.2));
  const [tongue, ...sparks] = k.fx;
  if (tongue) tongue.visible = !mv && win(t, 2.9, 0, 0.15);
  const sp = (((t % 5.2) + 5.2) % 5.2) / 0.6;
  sparks.forEach((s, i) => {
    s.visible = sp < 1;
    s.position.y = 0.05 + sp * (0.08 + i * 0.03);
  });
}

/** Wing beats (radians per second) moving / hovering. */
const FLAP: Partial<Record<KinShape, [number, number]>> = { moth: [14, 9], owl: [7, 4], bat: [20, 13], finch: [22, 14], drake: [10, 6] };

function fly(k: Kin3, walk: number, mv: boolean, t: number) {
  const [fast, slow] = FLAP[k.shape] ?? [12, 8];
  const r = mv ? fast : slow;
  const beat = Math.sin(t * r);
  k.rig.position.y = k.hover + Math.sin(t * 2.3) * 0.03 + (k.shape === "bat" && mv ? Math.sin(t * 7) * 0.02 : 0) - beat * 0.01;
  k.rig.rotation.x = mv ? 0.2 : 0;
  const amp = k.shape === "owl" && !mv ? 0.5 : 0.9;
  k.wings.forEach((w, i) => {
    const side = i % 2 === 0 ? -1 : 1;
    const lag = i >= 2 ? 0.4 : 0;
    w.rotation.z = side * (Math.sin(t * r - lag) * amp + 0.1);
  });
  for (const l of k.legs) l.rotation.x = mv ? 0.6 : 0.15 + Math.sin(t * 1.3) * 0.1;
  if (k.shadow) {
    k.shadow.scale.setScalar(1 - (k.rig.position.y - k.hover) * 2);
  }
  // Heads: the owl swivels right round, the finch cocks and chirps, others look about.
  if (k.shape === "owl" && !mv && win(t, 8, 3, 5.5)) k.head.rotation.y = Math.PI * 0.85;
  else k.head.rotation.y = mv ? 0 : Math.sin(t * 0.7) * 0.4;
  if (k.shape === "finch") {
    if (!mv && win(t, 5, 2, 3)) k.head.rotation.z = 0.35;
    const lower = k.fx[0];
    if (lower) lower.rotation.x = !mv && win(t, 3.3, 0, 0.5) ? Math.abs(Math.sin(t * 25)) * 0.5 : 0;
  }
  if (k.shape === "moth") {
    const pulse = 0.8 + (Math.floor(t * 3) % 2) * 0.4;
    for (const g of k.fx) g.scale.setScalar(pulse);
    k.ears.forEach((e, i) => (e.rotation.x = 0.5 + (i === 0 && win(t, 2.1, 0, 0.3) ? 0.3 : 0)));
  }
  if (k.tail) k.tail.rotation.x = mv ? 0.15 : Math.sin(t * 1.1) * 0.1;
  for (const [i, s] of k.tailSegs.entries()) s.rotation.y = Math.sin(t * (mv ? 6 : 2) - (i + 1)) * 0.25;
  if (k.shape === "drake") {
    // The tiny ember puff every few seconds: head tips up, spark → flame → smoke.
    const pt = ((t % 4.8) + 4.8) % 4.8;
    const puff = pt < 0.7;
    if (puff) k.head.rotation.x = -0.25;
    const s = pt / 0.7;
    k.fx.forEach((e, i) => {
      e.visible = puff && s > i * 0.3;
      e.position.z = 0.17 + s * 0.12 + i * 0.03;
      e.position.y = -0.01 + s * 0.04 + i * 0.02;
    });
  }
}

function float(k: Kin3, mv: boolean, t: number) {
  k.rig.position.y = k.hover + Math.sin(t * 1.8) * 0.06;
  // It stays facing you; only the inner light turns.
  const [core, shell, outer] = k.fx;
  const p = Math.floor(t * 4) % 2; // a pulse in whole steps, like the 2D pixels
  if (core) core.scale.setScalar(1 + p * 0.25);
  if (shell) {
    shell.scale.setScalar(1.15 - p * 0.15);
    shell.rotation.y = t * 0.8;
  }
  if (outer) outer.scale.setScalar(1 + Math.sin(t * 3) * 0.12);
  if (k.tail) k.tail.rotation.x = mv ? -0.9 : Math.sin(t * 2.5) * 0.3;
  for (const s of k.tailSegs) s.rotation.x = Math.sin(t * 5) * 0.4;
  if (k.shadow) k.shadow.scale.setScalar(0.8 + p * 0.15);
}
