/**
 * 3D upgrade, step 1: the floor-height layer. Each map has assets/maps/<name>/terrain.json, built
 * from the same tiles and Collision layer the 2D game and the server use (tools/maps/build-terrain.mjs).
 * For now the server stays flat: heights are for drawing only, and anything solid here is solid on
 * the server because both come from the same Collision layer (a test keeps them in step).
 */
export type TerrainKind = "." | "w" | "l" | "x" | "r" | "f" | "W";
export const TERRAIN_KINDS: readonly TerrainKind[] = [".", "w", "l", "x", "r", "f", "W"];

/** How high each kind stands, in tiles (water and lava sit a little below the floor). */
export const KIND_HEIGHT: Record<TerrainKind, number> = { ".": 0, w: -0.35, l: -0.25, x: 0, r: 0.75, f: 1, W: 3 };
/** Can you walk on this kind? (Matches the Collision layer exactly.) */
export function walkableKind(k: TerrainKind): boolean {
  return k === ".";
}

/** "No colour here" in the colour arrays. */
export const NO_COLOUR = 0xffff;

export interface Terrain {
  w: number;
  h: number;
  kind: Uint8Array;
  /** 12-bit colours (0xRGB), NO_COLOUR where empty. */
  ground: Uint16Array;
  top: Uint16Array;
  above: Uint16Array;
}

interface TerrainJson {
  w: number;
  h: number;
  kind: string;
  ground: string;
  top: string;
  above: string;
}

const colours = (s: string, n: number): Uint16Array => {
  const out = new Uint16Array(n);
  for (let i = 0; i < n; i++) {
    const c = s.slice(i * 3, i * 3 + 3);
    out[i] = c === "---" || c.length < 3 ? NO_COLOUR : parseInt(c, 16);
  }
  return out;
};

export function parseTerrain(json: unknown): Terrain {
  const t = json as TerrainJson;
  if (!t || !Number.isInteger(t.w) || !Number.isInteger(t.h) || typeof t.kind !== "string") throw new Error("not a terrain file");
  const n = t.w * t.h;
  if (t.kind.length !== n || t.ground.length !== n * 3 || t.top.length !== n * 3 || t.above.length !== n * 3) throw new Error("terrain size mismatch");
  const kind = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const k = TERRAIN_KINDS.indexOf(t.kind[i] as TerrainKind);
    kind[i] = k < 0 ? 0 : k;
  }
  return { w: t.w, h: t.h, kind, ground: colours(t.ground, n), top: colours(t.top, n), above: colours(t.above, n) };
}

export function kindAt(t: Terrain, tx: number, ty: number): TerrainKind {
  if (tx < 0 || ty < 0 || tx >= t.w || ty >= t.h) return "x";
  return TERRAIN_KINDS[t.kind[ty * t.w + tx]!]!;
}

/** Height of the top of this tile, in tiles. */
export function floorHeight(t: Terrain, tx: number, ty: number): number {
  return KIND_HEIGHT[kindAt(t, tx, ty)];
}

/** 0xRGB (12-bit) → 0xRRGGBB. */
export function rgb24(c: number): number {
  const r = (c >> 8) & 15;
  const g = (c >> 4) & 15;
  const b = c & 15;
  return (r * 17) * 65536 + (g * 17) * 256 + b * 17;
}
