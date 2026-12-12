import * as THREE from "three";
import { MOUNTS, isMountKind } from "@talesreach/shared";

/**
 * Mounts in 3D (docs/MOUNTS_AND_KIN.md): a chunky block steed built from boxes in the mount's
 * colours, facing +Z like people do. Every part moves: legs in a trot or canter, head nodding,
 * tail swinging, the body rocking; standing, it grazes and flicks its tail.
 */
export interface Steed3 {
  group: THREE.Group;
  body: THREE.Group;
  legs: THREE.Group[];
  neck: THREE.Group;
  tail: THREE.Group;
  /** Height of the saddle (where the rider sits). */
  seat: number;
  /** Where the body rests when standing still. */
  bodyRest: number;
  kind: string;
}

const matCache = new Map<number, THREE.MeshLambertMaterial>();
function mat(c: number) {
  let m = matCache.get(c);
  if (!m) matCache.set(c, (m = new THREE.MeshLambertMaterial({ color: c })));
  return m;
}
function shade(c: number, k: number): number {
  const ch = (s: number) => Math.min(255, Math.max(0, Math.round(((c >> s) & 255) * k)));
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}
function box(parent: THREE.Object3D, w: number, h: number, d: number, x: number, y: number, z: number, c: number, shadows: boolean) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(c));
  m.position.set(x, y, z);
  m.castShadow = shadows;
  parent.add(m);
  return m;
}

export function buildSteed3(kind: string, shadows: boolean): Steed3 | null {
  if (!isMountKind(kind)) return null;
  const d = MOUNTS[kind];
  const s = d.size;
  const coat = d.coat;
  const dark = shade(coat, 0.72);
  const light = shade(coat, 1.15);
  const legH = (d.shape === "strider" ? 0.85 : 0.6) * s;
  const bodyH = (d.shape === "ram" ? 0.5 : 0.42) * s;
  const bodyL = (d.shape === "lynx" ? 1.1 : 1.25) * s;
  const bodyW = 0.42 * s;
  const group = new THREE.Group();
  const body = new THREE.Group();
  body.position.y = legH + bodyH / 2;
  group.add(body);
  box(body, bodyW, bodyH, bodyL, 0, 0, 0, coat, shadows);
  box(body, bodyW * 0.92, 0.06 * s, bodyL * 0.9, 0, bodyH / 2, 0, light, false);
  box(body, bodyW * 0.9, 0.06 * s, bodyL * 0.8, 0, -bodyH / 2, 0, dark, false);
  if (d.shape === "ram") box(body, bodyW * 1.08, bodyH * 0.85, bodyL * 0.85, 0, 0.03, 0, light, shadows);
  if (d.price > 0) {
    // Saddle, blanket edge and stirrups.
    box(body, bodyW * 1.06, 0.08 * s, 0.42 * s, 0, bodyH / 2 + 0.04, -0.02, 0x5a3420, false);
    box(body, bodyW * 1.12, 0.14 * s, 0.36 * s, 0, bodyH / 2 - 0.05, -0.02, 0x8a2f2a, false);
    for (const sx of [-1, 1]) box(body, 0.04, 0.22 * s, 0.05, sx * (bodyW / 2 + 0.03), bodyH / 2 - 0.2, 0, 0x3a2414, false);
  }
  const legs: THREE.Group[] = [];
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
    const leg = new THREE.Group();
    leg.position.set(sx * (bodyW / 2 - 0.08 * s), legH, sz * (bodyL / 2 - 0.12 * s));
    box(leg, 0.13 * s, legH, 0.13 * s, 0, -legH / 2, 0, sx < 0 ? dark : coat, shadows);
    box(leg, 0.15 * s, 0.08, 0.15 * s, 0, -legH + 0.04, 0, 0x2a2018, false);
    group.add(leg);
    legs.push(leg);
  }
  const neck = new THREE.Group();
  neck.position.set(0, legH + bodyH * 0.7, bodyL / 2 - 0.08 * s);
  group.add(neck);
  const neckLen = (d.shape === "lynx" ? 0.25 : 0.5) * s;
  const neckMesh = box(neck, 0.22 * s, neckLen, 0.24 * s, 0, neckLen / 2, 0.06, coat, shadows);
  neckMesh.rotation.x = d.shape === "lynx" ? 0.2 : 0.45;
  const head = new THREE.Group();
  head.position.set(0, neckLen * 0.95, 0.22 * s);
  neck.add(head);
  box(head, 0.24 * s, 0.24 * s, 0.4 * s, 0, 0, 0.08 * s, coat, shadows);
  box(head, 0.2 * s, 0.16 * s, 0.14 * s, 0, -0.04 * s, 0.3 * s, dark, false);
  for (const sx of [-1, 1]) {
    box(head, 0.05, 0.05, 0.05, sx * 0.12 * s, 0.04 * s, 0.14 * s, 0x111111, false);
    box(head, 0.06 * s, 0.12 * s, 0.05 * s, sx * 0.08 * s, 0.17 * s, -0.04 * s, dark, false);
  }
  if (d.shape === "horse" || d.shape === "strider") {
    box(neck, 0.08 * s, neckLen * 1.05, 0.12 * s, 0, neckLen / 2 + 0.04, -0.06, d.mane, false).rotation.x = 0.45;
  }
  if (d.shape === "stag") {
    for (const sx of [-1, 1]) {
      box(head, 0.05, 0.4 * s, 0.05, sx * 0.1 * s, 0.32 * s, 0, 0xd8c8a8, false).rotation.z = sx * 0.4;
      box(head, 0.05, 0.18 * s, 0.05, sx * 0.2 * s, 0.42 * s, 0.06, 0xd8c8a8, false);
      box(head, 0.09, 0.06, 0.09, sx * 0.17 * s, 0.36 * s, 0, d.mane, false);
    }
  } else if (d.shape === "ram") {
    for (const sx of [-1, 1]) box(head, 0.1 * s, 0.18 * s, 0.18 * s, sx * 0.16 * s, 0.06 * s, -0.02, d.mane, false);
  } else if (d.shape === "lynx") {
    for (const sx of [-1, 1]) box(head, 0.04, 0.08, 0.04, sx * 0.09 * s, 0.24 * s, -0.04 * s, 0x222222, false);
  }
  const tail = new THREE.Group();
  tail.position.set(0, legH + bodyH * 0.8, -bodyL / 2);
  group.add(tail);
  const tailC = d.shape === "horse" || d.shape === "strider" ? d.mane : d.shape === "lynx" ? dark : light;
  const tailLen = (d.shape === "lynx" || d.shape === "stag" || d.shape === "ram" ? 0.18 : 0.5) * s;
  box(tail, 0.1 * s, tailLen, 0.1 * s, 0, -tailLen / 2, -0.04, tailC, false);
  tail.rotation.x = -0.3;
  return { group, body, legs, neck, tail, seat: legH + bodyH + 0.06 * s, bodyRest: legH + bodyH / 2, kind };
}

/**
 * One frame of movement.
 * @param walk the figure's stride clock (radians)
 * @param speed world pixels per second
 */
export function animateSteed3(st: Steed3, walk: number, speed: number, clock: number) {
  const moving = speed > 8;
  const canter = speed > 120;
  const p = walk * (canter ? 0.75 : 1);
  // Trot: diagonal pairs swing together. Canter: a rolling three-beat.
  const phases = canter ? [0, 0.6, 1.2, 1.9] : [0, Math.PI, Math.PI, 0];
  st.legs.forEach((leg, i) => {
    leg.rotation.x = moving ? Math.sin(p + phases[i]!) * (canter ? 0.75 : 0.5) : 0;
  });
  const bob = moving ? (canter ? Math.sin(p) * 0.06 : Math.abs(Math.sin(p)) * 0.04) : 0;
  st.body.position.y = st.bodyRest + bob;
  st.body.rotation.x = canter ? Math.sin(p) * 0.06 : 0;
  // Head: nods with the stride; standing, now and then it lowers to graze.
  const graze = !moving && clock % 8 > 6 ? Math.sin(((clock % 8) - 6) * Math.PI / 2) * 0.8 : 0;
  st.neck.rotation.x = moving ? Math.sin(p * 2) * 0.08 + (canter ? 0.15 : 0) : graze;
  // Tail: streams back at speed, swings at a trot, flicks when still.
  st.tail.rotation.x = canter ? -1.1 : moving ? -0.5 : -0.3;
  st.tail.rotation.z = moving ? Math.sin(p) * 0.25 : clock % 4.3 < 0.35 ? Math.sin(clock * 30) * 0.4 : 0;
}

/** Height of the rider's seat for this steed (0 if not a mount). */
export function steedSeat(st: Steed3 | null | undefined): number {
  return st?.seat ?? 0;
}
