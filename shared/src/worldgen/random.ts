/**
 * Seeded randomness for the world generator (docs/WORLDS_AND_KINGDOMS.md).
 *
 * Everything here is integer maths (Math.imul, shifts) plus +, -, *, / and Math.floor, which
 * give bit-identical results in every browser and in Node. No Math.random, no Date, and no
 * Math.sin/cos/exp/pow/hypot (engines may round those differently), so the server and every
 * phone build exactly the same land from the same seed.
 */

/** A world seed: a number, or any string (hashed to 32 bits). */
export type WorldSeed = number | string;

/** 32-bit seed from a number or string (FNV-1a for strings). */
export function seedOf(seed: WorldSeed): number {
  if (typeof seed === "number") return Number.isFinite(seed) ? Math.floor(seed) >>> 0 : 0;
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** A good 32-bit integer mixer (lowbias32). */
function mix(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Hash a seed and any number of integers to one unsigned 32-bit integer. */
export function hash(seed: number, ...ints: number[]): number {
  let h = mix((seed >>> 0) ^ 0x9e3779b9);
  for (const v of ints) h = mix(h ^ Math.imul((v | 0) + 0x632be5ab, 0x85ebca6b));
  return h;
}

/** hash(seed, a, b) without the argument list (hot path: noise lattice). */
export function hash2(seed: number, a: number, b: number): number {
  let h = mix((seed >>> 0) ^ 0x9e3779b9);
  h = mix(h ^ Math.imul((a | 0) + 0x632be5ab, 0x85ebca6b));
  return mix(h ^ Math.imul((b | 0) + 0x632be5ab, 0x85ebca6b));
}

/** hash(seed, a, b, c) without the argument list (hot path: per-tile dice). */
export function hash3(seed: number, a: number, b: number, c: number): number {
  return mix(hash2(seed, a, b) ^ Math.imul((c | 0) + 0x632be5ab, 0x85ebca6b));
}

/** The same hash as a float in [0, 1). */
export function hash01(seed: number, ...ints: number[]): number {
  return hash(seed, ...ints) / 4294967296;
}

/** A random-number generator: each call gives a float in [0, 1). */
export type Rng = () => number;

/** mulberry32: small, fast, good enough for map making. */
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A generator seeded from a seed and some integers (e.g. region coordinates and a purpose). */
export function rngFor(seed: number, ...ints: number[]): Rng {
  return mulberry32(hash(seed, ...ints));
}

/** Whole number in [lo, hi] (inclusive). */
export function randInt(r: Rng, lo: number, hi: number): number {
  return lo + Math.floor(r() * (hi - lo + 1));
}

/** One item of a list. */
export function pick<T>(r: Rng, list: readonly T[]): T {
  return list[Math.floor(r() * list.length)]!;
}

/** One item by weight ([item, weight] pairs). */
export function pickWeighted<T>(r: Rng, list: readonly (readonly [T, number])[]): T {
  let total = 0;
  for (const [, w] of list) total += w;
  let roll = r() * total;
  for (const [item, w] of list) {
    roll -= w;
    if (roll < 0) return item;
  }
  return list[list.length - 1]![0];
}

/** Shuffle a copy of a list. */
export function shuffled<T>(r: Rng, list: readonly T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

const smooth = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/**
 * Smooth 2D value noise in [0, 1]. Infinite (lattice values come from the hash, no table), so
 * neighbouring regions sampled in world coordinates join up seamlessly.
 */
export function valueNoise(seed: number, x: number, y: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = smooth(x - x0);
  const ty = smooth(y - y0);
  const a = hash2(seed, x0, y0) / 4294967296;
  const b = hash2(seed, x0 + 1, y0) / 4294967296;
  const c = hash2(seed, x0, y0 + 1) / 4294967296;
  const d = hash2(seed, x0 + 1, y0 + 1) / 4294967296;
  const top = a + (b - a) * tx;
  const bottom = c + (d - c) * tx;
  return top + (bottom - top) * ty;
}

/** Fractal (fBm) value noise in [0, 1]: `octaves` layers, each twice as fine and half as strong. */
export function fbm(seed: number, x: number, y: number, octaves = 3, lacunarity = 2, gain = 0.5): number {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let f = 1;
  // Each octave is turned a little (an exact 3-4-5 rotation) so the lattice never shows as squares.
  let u = x;
  let v = y;
  for (let o = 0; o < octaves; o++) {
    const ru = 0.8 * u - 0.6 * v;
    v = 0.6 * u + 0.8 * v;
    u = ru;
    sum += valueNoise(seed + o * 1013, u * f, v * f) * amp;
    norm += amp;
    amp *= gain;
    f *= lacunarity;
  }
  return sum / norm;
}

/** A noise field bound to a seed and a scale (in tiles or regions per feature). */
export function noiseField(seed: number, scale: number, octaves = 3): (x: number, y: number) => number {
  return (x, y) => fbm(seed, x / scale, y / scale, octaves);
}
