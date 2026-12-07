import * as THREE from "three";
import { NO_COLOUR, kindAt, parseTerrain, rgb24, type Terrain } from "@talesreach/shared";
import { ASSET_BASE } from "../portal";
import type { Quality } from "../prefs";

/**
 * 3D upgrade, step 2: the 3D beta view. It draws the same live world the 2D view does — same
 * server, same positions, same map — in chunky voxels built from each map's terrain layer.
 * The 2D scene keeps running underneath (input, panels, everything else); this only draws.
 * Loaded on demand, so players who stay in 2D never download it.
 */

import { BETA_MAPS, WALL_BLOCKS } from "./voxels";
export { BETA_MAPS };

export interface SnapEntity {
  id: string;
  kind: "player" | "npc" | "mob";
  name: string;
  me: boolean;
  /** World pixels (16 per tile), feet position. */
  x: number;
  y: number;
  /** 0xRRGGBB colours for a person's skin, clothes, legs and hair; a monster's body. */
  skin: number;
  outfit: number;
  legs: number;
  hair: number;
}
export interface Snapshot {
  map: string;
  entities: SnapEntity[];
}

const TILE_PX = 16;
const BG = 0x1b1611;

interface Figure {
  root: THREE.Group;
  legL: THREE.Mesh;
  legR: THREE.Mesh;
  armL: THREE.Mesh;
  armR: THREE.Mesh;
  body: THREE.Group;
  label: THREE.Sprite;
  last: THREE.Vector2;
  walk: number;
  speed: number;
  heading: number;
  key: string;
}

/** A tiny deterministic wobble per tile, so voxels don't look flat-shaded copies. */
function shade(hex: number, tx: number, ty: number, layer: number): THREE.Color {
  const h = Math.sin(tx * 12.9898 + ty * 78.233 + layer * 37.719) * 43758.5453;
  const k = 0.93 + (h - Math.floor(h)) * 0.12;
  const c = new THREE.Color(hex);
  return c.multiplyScalar(k);
}

export class View3D {
  readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(42, 1, 0.1, 200);
  private readonly world = new THREE.Group();
  private readonly figures = new Map<string, Figure>();
  private terrain: Terrain | null = null;
  private mapName = "";
  private walls: { mesh: THREE.InstancedMesh; tiles: { tx: number; ty: number; level: number }[] } | null = null;
  private cutRow = -1;
  private running = false;
  private lastT = 0;
  private readonly camTarget = new THREE.Vector3();
  private readonly lantern: THREE.PointLight;
  private readonly sun: THREE.DirectionalLight;
  private readonly raycaster = new THREE.Raycaster();
  private readonly floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  constructor(
    private readonly container: HTMLElement,
    private readonly snapshot: () => Snapshot | null,
    private quality: Quality,
  ) {
    this.canvas = document.createElement("canvas");
    this.canvas.className = "view3d";
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: quality !== "low", powerPreference: "high-performance" });
    this.renderer.setClearColor(BG);
    this.renderer.shadowMap.enabled = quality !== "low";
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene.background = new THREE.Color(BG);
    this.scene.fog = new THREE.Fog(BG, 22, 48);
    this.scene.add(this.world);

    this.scene.add(new THREE.HemisphereLight(0xf4f0ff, 0x4a3a2a, 1.6));
    this.sun = new THREE.DirectionalLight(0xfff0d8, 1.5);
    this.sun.position.set(-8, 18, 6);
    this.sun.castShadow = quality !== "low";
    this.sun.shadow.mapSize.set(quality === "high" ? 2048 : 1024, quality === "high" ? 2048 : 1024);
    const s = this.sun.shadow.camera;
    s.left = -20;
    s.right = 20;
    s.top = 20;
    s.bottom = -20;
    this.scene.add(this.sun, this.sun.target);
    // A warm glow that follows you, like lamplight.
    this.lantern = new THREE.PointLight(0xffc890, 5, 8, 1.6);
    this.scene.add(this.lantern);

    container.append(this.canvas);
    window.addEventListener("resize", this.resize);
    this.resize();
  }

  setQuality(q: Quality) {
    this.quality = q;
    this.resize();
  }

  private readonly resize = () => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    const cap = this.quality === "low" ? 1 : this.quality === "medium" ? 1.5 : 2;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cap));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  };

  show(on: boolean) {
    this.canvas.hidden = !on;
    if (on && !this.running) {
      this.running = true;
      this.lastT = performance.now();
      requestAnimationFrame(this.frame);
    }
    if (!on) this.running = false;
  }

  get visible(): boolean {
    return this.running;
  }

  /** Screen position (game canvas pixels) → world pixels on the floor, for tap-to-walk. */
  screenToWorld(sx: number, sy: number, width: number, height: number): { x: number; y: number } | null {
    const ndc = new THREE.Vector2((sx / width) * 2 - 1, -(sy / height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.floorPlane, hit)) return null;
    return { x: hit.x * TILE_PX, y: hit.z * TILE_PX };
  }

  async setMap(name: string) {
    if (name === this.mapName) return;
    this.mapName = name;
    const res = await fetch(`${ASSET_BASE}maps/${name}/terrain.json`);
    if (!res.ok || this.mapName !== name) return;
    this.terrain = parseTerrain(await res.json());
    this.buildWorld(this.terrain);
  }

  private clearWorld() {
    for (const o of [...this.world.children]) {
      this.world.remove(o);
      o.traverse((c) => {
        const m = c as THREE.Mesh;
        m.geometry?.dispose();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else mat?.dispose();
      });
    }
    this.walls = null;
    this.cutRow = -1;
  }

  /** Turn the terrain layer into voxels: a floor block per tile, walls three blocks high, furniture and rocks as low blocks. */
  private buildWorld(t: Terrain) {
    this.clearWorld();
    const cube = new THREE.BoxGeometry(1, 1, 1);
    const floors: { m: THREE.Matrix4; c: THREE.Color }[] = [];
    const props: { m: THREE.Matrix4; c: THREE.Color }[] = [];
    const wallTiles: { tx: number; ty: number; level: number; c: THREE.Color }[] = [];
    const liquids: { m: THREE.Matrix4; c: THREE.Color; lava: boolean }[] = [];
    const at = (x: number, y: number, z: number, sx = 1, sy = 1, sz = 1) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(sx, sy, sz));
    for (let ty = 0; ty < t.h; ty++)
      for (let tx = 0; tx < t.w; tx++) {
        const i = ty * t.w + tx;
        const k = kindAt(t, tx, ty);
        const ground = t.ground[i]!;
        const top = t.top[i]!;
        const cx = tx + 0.5;
        const cz = ty + 0.5;
        if (k === "w" || k === "l") {
          liquids.push({ m: at(cx, -0.35, cz, 1, 0.3, 1), c: new THREE.Color(k === "l" ? 0xff7a1a : 0x3f8fc8), lava: k === "l" });
          continue;
        }
        if (ground !== NO_COLOUR) floors.push({ m: at(cx, -0.5, cz), c: shade(rgb24(ground), tx, ty, 0) });
        else if (k === "W") floors.push({ m: at(cx, -0.5, cz), c: shade(rgb24(top !== NO_COLOUR ? top : 0x654), tx, ty, 0) });
        if (k === "W") {
          const colour = rgb24(top !== NO_COLOUR ? top : 0xa98);
          for (let level = 0; level < WALL_BLOCKS; level++) wallTiles.push({ tx, ty, level, c: shade(colour, tx, ty, level + 1) });
        } else if (k === "f" || k === "r") {
          const h = k === "f" ? 0.7 : 0.55;
          const colour = rgb24(top !== NO_COLOUR ? top : 0x865);
          props.push({ m: at(cx, h / 2, cz, 0.82, h, 0.82), c: shade(colour, tx, ty, 9) });
        }
      }
    const instanced = (list: { m: THREE.Matrix4; c: THREE.Color }[], material: THREE.Material, shadows: boolean) => {
      if (!list.length) return null;
      const mesh = new THREE.InstancedMesh(cube, material, list.length);
      list.forEach((e, n) => {
        mesh.setMatrixAt(n, e.m);
        mesh.setColorAt(n, e.c);
      });
      mesh.castShadow = shadows;
      mesh.receiveShadow = true;
      this.world.add(mesh);
      return mesh;
    };
    instanced(floors, new THREE.MeshLambertMaterial(), false);
    instanced(props, new THREE.MeshLambertMaterial(), true);
    const water = liquids.filter((l) => !l.lava);
    const lava = liquids.filter((l) => l.lava);
    instanced(water, new THREE.MeshLambertMaterial({ transparent: true, opacity: 0.8 }), false);
    instanced(lava, new THREE.MeshBasicMaterial(), false);
    if (wallTiles.length) {
      const mesh = new THREE.InstancedMesh(cube, new THREE.MeshLambertMaterial(), wallTiles.length);
      wallTiles.forEach((w, n) => mesh.setColorAt(n, w.c));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.world.add(mesh);
      this.walls = { mesh, tiles: wallTiles };
      this.layoutWalls(Infinity);
    }
  }

  /**
   * Cut-away walls: walls in front of you (nearer the camera) drop to a stub so they never hide
   * you, like a dolls' house with the front open.
   */
  private layoutWalls(row: number) {
    if (!this.walls || row === this.cutRow) return;
    this.cutRow = row;
    const m = new THREE.Matrix4();
    this.walls.tiles.forEach((w, n) => {
      const cut = w.ty > row;
      if (cut && w.level > 0) m.makeScale(0, 0, 0);
      else m.compose(new THREE.Vector3(w.tx + 0.5, cut ? 0.2 : w.level + 0.5, w.ty + 0.5), new THREE.Quaternion(), new THREE.Vector3(1, cut ? 0.4 : 1, 1));
      this.walls!.mesh.setMatrixAt(n, m);
    });
    this.walls.mesh.instanceMatrix.needsUpdate = true;
  }

  private figure(e: SnapEntity): Figure {
    const key = `${e.kind}|${e.skin}|${e.outfit}|${e.legs}|${e.hair}|${e.name}`;
    const old = this.figures.get(e.id);
    if (old && old.key === key) return old;
    if (old) this.removeFigure(e.id);
    const box = (w: number, h: number, d: number, colour: number) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshLambertMaterial({ color: colour }));
      m.castShadow = true;
      return m;
    };
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);
    let legL: THREE.Mesh;
    let legR: THREE.Mesh;
    let armL: THREE.Mesh;
    let armR: THREE.Mesh;
    if (e.kind === "mob") {
      // A chunky beast: body, head and four short legs.
      const torso = box(0.7, 0.45, 0.9, e.skin);
      torso.position.y = 0.5;
      const head = box(0.45, 0.4, 0.4, e.skin);
      head.position.set(0, 0.7, 0.55);
      const eyeL = box(0.08, 0.08, 0.02, 0xffe080);
      eyeL.position.set(-0.12, 0.75, 0.76);
      const eyeR = eyeL.clone();
      eyeR.position.x = 0.12;
      legL = box(0.16, 0.3, 0.16, e.legs);
      legL.position.set(-0.22, 0.15, 0.3);
      legR = box(0.16, 0.3, 0.16, e.legs);
      legR.position.set(0.22, 0.15, 0.3);
      armL = box(0.16, 0.3, 0.16, e.legs);
      armL.position.set(-0.22, 0.15, -0.3);
      armR = box(0.16, 0.3, 0.16, e.legs);
      armR.position.set(0.22, 0.15, -0.3);
      body.add(torso, head, eyeL, eyeR, legL, legR, armL, armR);
    } else {
      // A person: legs, tunic, arms, head and hair — blocky, like the voxel style.
      legL = box(0.2, 0.5, 0.22, e.legs);
      legL.position.set(-0.12, 0.25, 0);
      legR = box(0.2, 0.5, 0.22, e.legs);
      legR.position.set(0.12, 0.25, 0);
      const torso = box(0.52, 0.5, 0.3, e.outfit);
      torso.position.y = 0.75;
      armL = box(0.14, 0.46, 0.18, e.outfit);
      armL.position.set(-0.34, 0.76, 0);
      armR = box(0.14, 0.46, 0.18, e.outfit);
      armR.position.set(0.34, 0.76, 0);
      const head = box(0.4, 0.4, 0.38, e.skin);
      head.position.y = 1.2;
      const hair = box(0.44, 0.14, 0.42, e.hair);
      hair.position.y = 1.44;
      const fringe = box(0.44, 0.18, 0.08, e.hair);
      fringe.position.set(0, 1.32, -0.17);
      const eyeL = box(0.06, 0.06, 0.02, 0x241a12);
      eyeL.position.set(-0.09, 1.22, 0.2);
      const eyeR = eyeL.clone();
      eyeR.position.x = 0.09;
      body.add(legL, legR, torso, armL, armR, head, hair, fringe, eyeL, eyeR);
    }
    const label = this.label(e.name, e.me ? "#9fe3ff" : e.kind === "npc" ? "#ffe3a3" : e.kind === "mob" ? "#ff9a8a" : "#f3e6c8");
    label.position.y = e.kind === "mob" ? 1.25 : 1.95;
    root.add(label);
    this.scene.add(root);
    const f: Figure = { root, legL, legR, armL, armR, body, label, last: new THREE.Vector2(e.x, e.y), walk: 0, speed: 0, heading: 0, key };
    this.figures.set(e.id, f);
    // Arrive with a little pop.
    root.scale.setScalar(0.01);
    return f;
  }

  private label(text: string, colour: string): THREE.Sprite {
    const c = document.createElement("canvas");
    const ctx = c.getContext("2d")!;
    ctx.font = "bold 28px system-ui, sans-serif";
    const w = Math.ceil(ctx.measureText(text).width) + 16;
    c.width = w;
    c.height = 40;
    ctx.font = "bold 28px system-ui, sans-serif";
    ctx.lineWidth = 6;
    ctx.strokeStyle = "#000";
    ctx.fillStyle = colour;
    ctx.textBaseline = "middle";
    ctx.strokeText(text, 8, 21);
    ctx.fillText(text, 8, 21);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
    s.scale.set(w / 64, 40 / 64, 1);
    s.renderOrder = 10;
    return s;
  }

  private removeFigure(id: string) {
    const f = this.figures.get(id);
    if (!f) return;
    this.scene.remove(f.root);
    f.root.traverse((c) => {
      const m = c as THREE.Mesh;
      m.geometry?.dispose();
      const mat = m.material as THREE.Material | undefined;
      if (mat && "map" in mat) (mat as THREE.SpriteMaterial).map?.dispose();
      mat?.dispose();
    });
    this.figures.delete(id);
  }

  private readonly frame = (t: number) => {
    if (!this.running) return;
    requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, (t - this.lastT) / 1000);
    this.lastT = t;
    const snap = this.snapshot();
    if (!snap || snap.map !== this.mapName || !this.terrain) {
      this.renderer.render(this.scene, this.camera);
      return;
    }
    const seen = new Set<string>();
    let me: SnapEntity | null = null;
    for (const e of snap.entities) {
      seen.add(e.id);
      if (e.me) me = e;
      const f = this.figure(e);
      const x = e.x / TILE_PX;
      const z = e.y / TILE_PX;
      // Walking: face where you're going, swing arms and legs, bob a little.
      const dx = e.x - f.last.x;
      const dy = e.y - f.last.y;
      const moved = Math.hypot(dx, dy);
      f.speed += ((dt > 0 ? moved / dt : 0) - f.speed) * Math.min(1, dt * 12);
      if (moved > 0.05) f.heading = Math.atan2(dx, dy);
      f.last.set(e.x, e.y);
      let turn = f.heading - f.root.rotation.y;
      turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      f.root.rotation.y += turn * Math.min(1, dt * 14);
      // Keep the name label facing the camera regardless of turning (sprites do this already).
      const walking = f.speed > 8;
      f.walk += dt * (walking ? Math.min(14, f.speed / 6) : 0);
      const swing = walking ? Math.sin(f.walk) * 0.7 : f.legL.rotation.x * 0.8;
      f.legL.rotation.x = swing;
      f.legR.rotation.x = -swing;
      f.armL.rotation.x = -swing * 0.8;
      f.armR.rotation.x = swing * 0.8;
      f.body.position.y = walking ? Math.abs(Math.sin(f.walk)) * 0.06 : 0;
      f.root.position.set(x, 0, z);
      if (f.root.scale.x < 1) f.root.scale.setScalar(Math.min(1, f.root.scale.x + dt * 5));
    }
    for (const id of [...this.figures.keys()]) if (!seen.has(id)) this.removeFigure(id);

    if (me) {
      const x = me.x / TILE_PX;
      const z = me.y / TILE_PX;
      this.layoutWalls(Math.floor(z) + 1);
      this.camTarget.lerp(new THREE.Vector3(x, 0, z), this.camTarget.lengthSq() === 0 ? 1 : Math.min(1, dt * 6));
      this.camera.position.set(this.camTarget.x, this.camTarget.y + 15, this.camTarget.z + 11.5);
      this.camera.lookAt(this.camTarget.x, this.camTarget.y + 0.6, this.camTarget.z);
      this.lantern.position.set(x, 2.2, z + 0.5);
      this.sun.position.set(this.camTarget.x - 8, 18, this.camTarget.z + 6);
      this.sun.target.position.copy(this.camTarget);
    }
    this.renderer.render(this.scene, this.camera);
  };

  destroy() {
    this.running = false;
    window.removeEventListener("resize", this.resize);
    for (const id of [...this.figures.keys()]) this.removeFigure(id);
    this.clearWorld();
    this.renderer.dispose();
    this.canvas.remove();
  }
}
