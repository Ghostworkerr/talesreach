/**
 * A tiny voxel modelling kit (no browser needed, so tests can check it). Models are built from
 * small coloured cubes in code — the 3D props, people and monsters are all made with it — and
 * turned into one mesh with hidden faces removed and soft corner shading ("ambient occlusion"),
 * which is what makes voxel art read as solid and handsome rather than flat.
 */

export type Rgb = number; // 0xRRGGBB

/** A voxel model: a sparse grid of coloured cells. */
export class Vox {
  readonly cells = new Map<string, Rgb>();

  set(x: number, y: number, z: number, c: Rgb | null): this {
    const k = `${x},${y},${z}`;
    if (c === null) this.cells.delete(k);
    else this.cells.set(k, c);
    return this;
  }

  get(x: number, y: number, z: number): Rgb | undefined {
    return this.cells.get(`${x},${y},${z}`);
  }

  /** Fill a box (inclusive corners). `c` can vary per cell. */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, c: Rgb | null | ((x: number, y: number, z: number) => Rgb | null)): this {
    for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++)
      for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++)
        for (let z = Math.min(z0, z1); z <= Math.max(z0, z1); z++) this.set(x, y, z, typeof c === "function" ? c(x, y, z) : c);
    return this;
  }

  /** Fill a blob (ellipsoid) centred at cx,cy,cz with radii rx,ry,rz. */
  blob(cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, c: Rgb | ((x: number, y: number, z: number) => Rgb | null)): this {
    for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++)
      for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++)
        for (let z = Math.floor(cz - rz); z <= Math.ceil(cz + rz); z++) {
          const d = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 + ((z - cz) / rz) ** 2;
          if (d <= 1) {
            const v = typeof c === "function" ? c(x, y, z) : c;
            if (v !== null) this.set(x, y, z, v);
          }
        }
    return this;
  }

  /** Add every cell of another model, shifted. */
  add(o: Vox, dx = 0, dy = 0, dz = 0): this {
    for (const [k, c] of o.cells) {
      const [x, y, z] = k.split(",").map(Number) as [number, number, number];
      this.set(x + dx, y + dy, z + dz, c);
    }
    return this;
  }

  get size(): number {
    return this.cells.size;
  }
}

/** A repeatable pseudo-random number in 0..1 from integers (same model every time). */
export function hash3(x: number, y: number, z: number, seed = 0): number {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647 + seed * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Shift a colour's brightness a little (k = 1 means unchanged). */
export function tint(c: Rgb, k: number): Rgb {
  const r = Math.min(255, Math.max(0, Math.round(((c >> 16) & 255) * k)));
  const g = Math.min(255, Math.max(0, Math.round(((c >> 8) & 255) * k)));
  const b = Math.min(255, Math.max(0, Math.round((c & 255) * k)));
  return (r << 16) | (g << 8) | b;
}

/** Mix two colours. */
export function mix(a: Rgb, b: Rgb, t: number): Rgb {
  const ch = (s: number) => Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

/** Jittered colour: each voxel slightly lighter or darker, so surfaces look hand-painted. */
export function speckle(c: Rgb, amount = 0.08, seed = 0): (x: number, y: number, z: number) => Rgb {
  return (x, y, z) => tint(c, 1 - amount + hash3(x, y, z, seed) * amount * 2);
}

export interface VoxMesh {
  pos: number[];
  col: number[];
  nrm: number[];
  idx: number[];
}

// The six faces: normal, two in-plane axes (u, v), and the 4 corners as (u, v) signs, counter-clockwise
// seen from outside. `light` is a fixed per-direction shade (top brightest, bottom darkest).
type V3 = [number, number, number];
const FACES: { n: V3; u: V3; v: V3; corners: [number, number][]; light: number }[] = [
  { n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1], corners: [[-1, -1], [1, -1], [1, 1], [-1, 1]], light: 1.0 },
  { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1], corners: [[-1, -1], [1, -1], [1, 1], [-1, 1]], light: 0.55 },
  { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], corners: [[-1, -1], [1, -1], [1, 1], [-1, 1]], light: 0.88 },
  { n: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0], corners: [[-1, -1], [1, -1], [1, 1], [-1, 1]], light: 0.72 },
  { n: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0], corners: [[-1, -1], [1, -1], [1, 1], [-1, 1]], light: 0.82 },
  { n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0], corners: [[-1, -1], [1, -1], [1, 1], [-1, 1]], light: 0.78 },
];

/**
 * Turn a model into a mesh. `scale` is the size of one voxel; `origin` (in voxels) lands at 0,0,0
 * (usually the middle of the feet). Faces between two voxels are dropped; each corner is darkened
 * by how many neighbours crowd it, so creases and undersides get soft shadows.
 */
export function voxMesh(v: Vox, scale: number, origin: V3 = [0, 0, 0]): VoxMesh {
  const out: VoxMesh = { pos: [], col: [], nrm: [], idx: [] };
  const solid = (x: number, y: number, z: number) => v.cells.has(`${x},${y},${z}`);
  for (const [k, colour] of v.cells) {
    const [x, y, z] = k.split(",").map(Number) as V3;
    // sRGB colours → linear light (what the GPU expects), so models come out rich, not washed out.
    const r = Math.pow(((colour >> 16) & 255) / 255, 2.2);
    const g = Math.pow(((colour >> 8) & 255) / 255, 2.2);
    const b = Math.pow((colour & 255) / 255, 2.2);
    for (const f of FACES) {
      const [nx, ny, nz] = f.n;
      if (solid(x + nx, y + ny, z + nz)) continue;
      const base = out.pos.length / 3;
      const ao: number[] = [];
      // Face centre, half a voxel out along the normal.
      const cx = x + 0.5 + nx * 0.5;
      const cy = y + 0.5 + ny * 0.5;
      const cz = z + 0.5 + nz * 0.5;
      for (const [su, sv] of f.corners) {
        const du: V3 = [f.u[0] * su, f.u[1] * su, f.u[2] * su];
        const dv: V3 = [f.v[0] * sv, f.v[1] * sv, f.v[2] * sv];
        const px = x + nx;
        const py = y + ny;
        const pz = z + nz;
        const s1 = solid(px + du[0], py + du[1], pz + du[2]) ? 1 : 0;
        const s2 = solid(px + dv[0], py + dv[1], pz + dv[2]) ? 1 : 0;
        const sc = solid(px + du[0] + dv[0], py + du[1] + dv[1], pz + du[2] + dv[2]) ? 1 : 0;
        const occl = s1 && s2 ? 3 : s1 + s2 + sc;
        const shade = f.light * (1 - occl * 0.15);
        ao.push(shade);
        const vx = cx + (du[0] + dv[0]) * 0.5;
        const vy = cy + (du[1] + dv[1]) * 0.5;
        const vz = cz + (du[2] + dv[2]) * 0.5;
        out.pos.push((vx - origin[0]) * scale, (vy - origin[1]) * scale, (vz - origin[2]) * scale);
        out.col.push(r * shade, g * shade, b * shade);
        out.nrm.push(nx, ny, nz);
      }
      // Flip the diagonal where it hides the shading seam better.
      if (ao[0]! + ao[2]! < ao[1]! + ao[3]!) out.idx.push(base + 1, base + 2, base + 3, base + 1, base + 3, base);
      else out.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  return out;
}
