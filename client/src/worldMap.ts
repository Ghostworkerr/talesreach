import Phaser from "phaser";
import { ASSET_BASE } from "./portal";
import { CHUNK_TILES, parseTiledMap, type GameMap } from "@talesreach/shared";
import { SHEETS } from "./art";
import { prefs, preloadTiles } from "./prefs";
import type { LightSource } from "./lighting";
// Map tiles that give light at night (shared with the 3D view).
import { LIGHT_TILES } from "./three/voxels";

/** Draw order of the map layers (characters go between Furniture and Above). */
export interface LayerDepths {
  ground: number;
  walls: number;
  decor: number;
  furniture: number;
  above: number;
}


interface Chunk {
  x: number;
  y: number;
  w: number;
  h: number;
  layers: Partial<Record<string, number[][]>>;
}

/** Gravestones and tombs (a small lantern light at night). */
const GRAVE_TILES = new Set([678, 679, 680, 681, 622, 623, 624]);

const LAYER_NAMES = ["Ground", "Walls", "Decor", "Furniture", "Above"] as const;
/** Drop chunks this far (in chunks) outside the needed area (saves memory on phones). */
const UNLOAD_MARGIN = 1;

/**
 * A map streamed in chunks (task 2.1): the small meta file (collision, places, zones)
 * comes first; the drawn tiles arrive 32 x 32 tiles at a time around the camera.
 */
export class StreamedMap {
  readonly map: GameMap;
  /** Light sources of the loaded chunks (the Lighting effect reads this list every frame). */
  readonly lights: LightSource[] = [];
  private readonly tilemap: Phaser.Tilemaps.Tilemap;
  private readonly layers = new Map<string, Phaser.Tilemaps.TilemapLayer>();
  private readonly loaded = new Set<string>();
  private readonly loading = new Map<string, Promise<void>>();
  private readonly cols: number;
  private readonly rows: number;
  private destroyed = false;
  /** Snow lying on the grey mountain ground (Greyspire), one drawing per chunk. */
  private readonly snow = new Map<string, Phaser.GameObjects.Graphics[]>();
  /** Tiles drawn as hedge (their bush tile was taken away). */
  private readonly hedgeAt = new Set<string>();

  private constructor(
    private readonly scene: Phaser.Scene,
    readonly name: string,
    meta: unknown,
    depths: LayerDepths,
  ) {
    this.map = parseTiledMap(meta);
    const { width, height, tile } = this.map.grid;
    this.cols = Math.ceil(width / CHUNK_TILES);
    this.rows = Math.ceil(height / CHUNK_TILES);
    this.tilemap = scene.make.tilemap({ width, height, tileWidth: tile, tileHeight: tile });
    const rpg = this.tilemap.addTilesetImage("rpg", SHEETS.rpg.key, 16, 16, 0, 1, 1);
    const indoor = this.tilemap.addTilesetImage("indoor", SHEETS.indoor.key, 16, 16, 0, 1, 1 + 57 * 31);
    const sets = [rpg, indoor].filter((t): t is Phaser.Tilemaps.Tileset => t !== null);
    const depthOf: Record<string, number> = {
      Ground: depths.ground,
      Walls: depths.walls,
      Decor: depths.decor,
      Furniture: depths.furniture,
      Above: depths.above,
    };
    // Under the ground: fills the see-through pixels of edge tiles (path corners, shorelines),
    // which otherwise showed the black background as notches and squares.
    const under = this.tilemap.createBlankLayer("Under", sets, 0, 0, width, height);
    if (under) this.layers.set("Under", under.setDepth(depths.ground - 0.5));
    // Under the walls: the gable end of a cottage shows through the open middle of its roof tiles.
    const wallUnder = this.tilemap.createBlankLayer("WallUnder", sets, 0, 0, width, height);
    if (wallUnder) this.layers.set("WallUnder", wallUnder.setDepth((depths.ground + depths.walls) / 2));
    for (const n of LAYER_NAMES) {
      const layer = this.tilemap.createBlankLayer(n, sets, 0, 0, width, height);
      if (layer) this.layers.set(n, layer.setDepth(depthOf[n] ?? 0));
    }
  }

  /** Greyspire: the grey stony ground is covered in snow (as in the 3D view), drifting softly at grass edges. */
  private snowCover(key: string, chunk: Chunk, rows: number[][]) {
    const top = this.scene.add.graphics().setDepth(0.4);
    // (Under the see-through edges of path tiles, too: between the underlay and the ground.)
    const low = this.scene.add.graphics().setDepth(-0.25);
    const under = this.layers.get("Under");
    rows.forEach((r, y) =>
      r.forEach((gid, x) => {
        const g = greyGround(this.scene, gid) ? top : greyGround(this.scene, under?.getTileAt(chunk.x + x, chunk.y + y)?.index ?? 0) ? low : null;
        if (!g) return;
        const px = (chunk.x + x) * 16;
        const py = (chunk.y + y) * 16;
        g.fillStyle(0xf2f6fb, 0.82).fillRect(px, py, 16, 16);
        // A few blue-grey pixels of texture so it isn't a flat sheet.
        const h = ((chunk.x + x) * 73856093) ^ ((chunk.y + y) * 19349663);
        for (let k = 0; k < 3; k++) {
          const v = (h >>> (k * 8)) & 255;
          g.fillStyle(k === 2 ? 0xffffff : 0xc9d4e3, 0.9).fillRect(px + (v & 15), py + (v >> 4), k === 2 ? 2 : 1, 1);
        }
      }),
    );
    for (const g of this.snow.get(key) ?? []) g.destroy();
    this.snow.set(key, [top, low]);
  }

  /**
   * Market stalls: the map has only their striped awnings; a wooden counter with goods stands
   * under each one, so a stall reads as a stall (art review: "awnings on sticks look like flags").
   */
  private stallCounters(key: string, chunk: Chunk, rows: number[][]) {
    const made: Phaser.GameObjects.Graphics[] = [];
    const goods = [0xd2503c, 0xe8b440, 0x7fb04a, 0xc8783a, 0xe8dcc0];
    rows.forEach((r, y) =>
      r.forEach((gid, x) => {
        if (gid !== 68 && gid !== 69) return;
        const px = (chunk.x + x) * 16;
        const py = (chunk.y + y + 1) * 16;
        // Sorted with the characters by its front edge.
        const g = this.scene.add.graphics().setDepth(py + 9);
        g.fillStyle(0x000000, 0.22).fillRect(px + 1, py + 8, 15, 2);
        g.fillStyle(0x7a5232, 1).fillRect(px, py, 16, 3); // counter top
        g.fillStyle(0x5a3b22, 1).fillRect(px, py + 3, 16, 6); // front
        g.fillStyle(0x8a6240, 1).fillRect(px + 1, py + 4, 14, 1).fillRect(px + 1, py + 7, 14, 1);
        // Goods on the counter: a basket and a few round things.
        const h = (chunk.x + x) * 31 + (chunk.y + y) * 17;
        g.fillStyle(0xb88a4a, 1).fillRect(px + 2, py - 2, 6, 3);
        for (let k = 0; k < 4; k++) g.fillStyle(goods[(h + k) % goods.length]!, 1).fillRect(px + 2 + k * 1.5 + (k > 1 ? 1 : 0), py - 3 - (k % 2), 2, 2);
        g.fillStyle(goods[(h + 2) % goods.length]!, 1).fillRect(px + 10, py - 2, 3, 2).fillRect(px + 12, py - 3, 2, 2);
        made.push(g);
      }),
    );
    for (const old of this.snow.get(`stall:${key}`) ?? []) old.destroy();
    if (made.length) this.snow.set(`stall:${key}`, made);
  }

  /**
   * Rows of little round bushes (field borders) are drawn as one continuous clipped hedge
   * (art review: "rows of tiny lollipop trees, not a hedge"). A bush on its own stays a bush.
   */
  private hedges(key: string, chunk: Chunk, rows: number[][], layer: Phaser.Tilemaps.TilemapLayer) {
    const BUSH = 527;
    const at = (x: number, y: number): boolean => {
      const r = rows[y - chunk.y];
      if (r && x >= chunk.x && x - chunk.x < r.length) return r[x - chunk.x] === BUSH;
      return layer.getTileAt(x, y)?.index === BUSH || !!this.hedgeAt.has(`${x},${y}`);
    };
    const made: Phaser.GameObjects.Graphics[] = [];
    rows.forEach((r, y) =>
      r.forEach((gid, x) => {
        if (gid !== BUSH) return;
        const tx = chunk.x + x;
        const ty = chunk.y + y;
        const l = at(tx - 1, ty);
        const rr = at(tx + 1, ty);
        const u = at(tx, ty - 1);
        const d = at(tx, ty + 1);
        if (!l && !rr && !u && !d) return;
        this.hedgeAt.add(`${tx},${ty}`);
        layer.putTileAt(-1, tx, ty);
        const px = tx * 16;
        const py = ty * 16;
        const g = this.scene.add.graphics().setDepth(py + 13);
        const x0 = px + (l ? 0 : 2);
        const x1 = px + (rr ? 16 : 14);
        const y0 = py + (u ? 0 : 3);
        const y1 = py + (d ? 16 : 13);
        g.fillStyle(0x000000, 0.2).fillRect(x0 + 1, y1, x1 - x0, 2);
        g.fillStyle(0x3f7a2c, 1).fillRect(x0, y0, x1 - x0, y1 - y0);
        g.fillStyle(0x325f24, 1).fillRect(x0, y1 - 3, x1 - x0, 3); // shaded foot
        g.fillStyle(0x5a9a3c, 1).fillRect(x0, y0, x1 - x0, 2); // clipped top
        // Leafy texture.
        const h = tx * 73 + ty * 37;
        for (let k = 0; k < 6; k++) {
          const v = (h * (k + 3)) % 97;
          g.fillStyle(k % 2 ? 0x6fae44 : 0x2f5a20, 1).fillRect(x0 + (v % Math.max(1, x1 - x0 - 2)), y0 + 2 + ((v >> 2) % Math.max(1, y1 - y0 - 5)), 2, 1);
        }
        made.push(g);
      }),
    );
    for (const old of this.snow.get(`hedge:${key}`) ?? []) old.destroy();
    if (made.length) this.snow.set(`hedge:${key}`, made);
  }

  /** A small lit lantern on a stake beside each grave (its light comes from the light list). */
  private graveLanterns(key: string, chunk: Chunk, rows: number[][]) {
    const made: Phaser.GameObjects.Graphics[] = [];
    rows.forEach((r, y) =>
      r.forEach((gid, x) => {
        if (!GRAVE_TILES.has(gid)) return;
        const px = (chunk.x + x) * 16 + 12;
        const py = (chunk.y + y) * 16 + 13;
        const g = this.scene.add.graphics().setDepth(py + 1);
        g.fillStyle(0x000000, 0.25).fillEllipse(px, py + 1, 5, 2);
        g.fillStyle(0x3a2a1a, 1).fillRect(px - 0.5, py - 7, 1, 7); // stake
        g.fillStyle(0x2a2420, 1).fillRect(px - 2, py - 11, 4, 5); // lantern frame
        g.fillStyle(0xffc860, 1).fillRect(px - 1, py - 10, 2, 3); // flame
        g.fillStyle(0x2a2420, 1).fillRect(px - 1.5, py - 12, 3, 1);
        made.push(g);
      }),
    );
    for (const old of this.snow.get(`grave:${key}`) ?? []) old.destroy();
    if (made.length) this.snow.set(`grave:${key}`, made);
  }

  /** Roof tiles open at the bottom (cottage gables): the wall tile below them shows through. */
  private wallUnderlay(chunk: Chunk, rows: number[][]) {
    const under = this.layers.get("WallUnder");
    const walls = this.layers.get("Walls");
    if (!under || !walls) return;
    const at = (x: number, y: number): number => {
      const r = rows[y - chunk.y];
      if (r && x >= chunk.x && x - chunk.x < r.length) return r[x - chunk.x] ?? 0;
      return walls.getTileAt(x, y)?.index ?? 0;
    };
    const out = rows.map((r) => r.map(() => -1));
    rows.forEach((r, y) =>
      r.forEach((g, x) => {
        const gap = gapOf(this.scene, g, true);
        if (!gap || gap.y < 1) return;
        // Look down the column for the wall face (past other roof tiles).
        for (let d = 1; d <= 4; d++) {
          const below = at(chunk.x + x, chunk.y + y + d);
          if (below <= 0) return;
          if (!gapOf(this.scene, below, true)) {
            out[y]![x] = below;
            return;
          }
        }
      }),
    );
    under.putTilesAt(out, chunk.x, chunk.y, false);
  }

  /** For each partly see-through ground tile, the full tile beside it on the see-through side. */
  private underlay(chunk: Chunk, rows: number[][]) {
    const under = this.layers.get("Under");
    const ground = this.layers.get("Ground");
    if (!under || !ground) return;
    const gidAt = (x: number, y: number): number => {
      const r = rows[y - chunk.y];
      if (r && x >= chunk.x && x - chunk.x < r.length) return r[x - chunk.x] ?? 0;
      return ground.getTileAt(x, y)?.index ?? 0;
    };
    const out = rows.map((r) => r.map(() => -1));
    rows.forEach((r, y) =>
      r.forEach((g, x) => {
        const gap = gapOf(this.scene, g);
        if (!gap) return;
        const tx = chunk.x + x;
        const ty = chunk.y + y;
        let best = 0;
        let bestScore = -Infinity;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const n = gidAt(tx + dx, ty + dy);
            if (n <= 0 || gapOf(this.scene, n) || n === g) continue;
            const score = (dx * gap.x + dy * gap.y) / Math.hypot(dx, dy);
            if (score > bestScore) {
              bestScore = score;
              best = n;
            }
          }
        if (best) out[y]![x] = best;
      }),
    );
    under.putTilesAt(out, chunk.x, chunk.y, false);
  }

  /** Load a map's meta file and the chunks around a starting point. */
  static async load(scene: Phaser.Scene, name: string, depths: LayerDepths, around?: { x: number; y: number }): Promise<StreamedMap> {
    const res = await fetch(`${ASSET_BASE}maps/${name}/meta.json`);
    if (!res.ok) throw new Error(`map ${name} missing`);
    const m = new StreamedMap(scene, name, await res.json(), depths);
    const p = around ?? { x: m.map.pixelWidth / 2, y: m.map.pixelHeight / 2 };
    const half = { w: scene.scale.width / scene.cameras.main.zoom / 2, h: scene.scale.height / scene.cameras.main.zoom / 2 };
    await m.stream(new Phaser.Geom.Rectangle(p.x - half.w, p.y - half.h, half.w * 2, half.h * 2));
    return m;
  }

  /** Load chunks the camera needs (plus a margin); unload ones far away. */
  stream(view: Phaser.Geom.Rectangle): Promise<void> {
    const t = this.map.grid.tile;
    const pad = preloadTiles(prefs.get()) * t;
    const span = CHUNK_TILES * t;
    const cx0 = Math.max(0, Math.floor((view.x - pad) / span));
    const cy0 = Math.max(0, Math.floor((view.y - pad) / span));
    const cx1 = Math.min(this.cols - 1, Math.floor((view.right + pad) / span));
    const cy1 = Math.min(this.rows - 1, Math.floor((view.bottom + pad) / span));
    const waits: Promise<void>[] = [];
    for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) waits.push(this.ensure(cx, cy));
    for (const key of [...this.loaded]) {
      const [cx = 0, cy = 0] = key.split("_").map(Number);
      if (cx < cx0 - UNLOAD_MARGIN || cx > cx1 + UNLOAD_MARGIN || cy < cy0 - UNLOAD_MARGIN || cy > cy1 + UNLOAD_MARGIN) this.unload(key);
    }
    return Promise.all(waits).then(() => undefined);
  }

  /** True when something overhead (a tree crown, a roof) is drawn over this spot. */
  covered(x: number, y: number): boolean {
    const above = this.layers.get("Above");
    if (!above) return false;
    return [y - 4, y - 12].some((yy) => (above.getTileAtWorldXY(x, yy)?.index ?? -1) > 0);
  }

  get loadedChunks(): number {
    return this.loaded.size;
  }

  private ensure(cx: number, cy: number): Promise<void> {
    const key = `${cx}_${cy}`;
    if (this.loaded.has(key)) return Promise.resolve();
    const busy = this.loading.get(key);
    if (busy) return busy;
    const job = fetch(`${ASSET_BASE}maps/${this.name}/${key}.json`)
      .then((r) => (r.ok ? (r.json() as Promise<Chunk>) : null))
      .then((chunk) => {
        if (chunk && !this.destroyed) this.place(key, chunk);
      })
      .catch(() => undefined) // offline: try again next time the camera moves
      .finally(() => this.loading.delete(key));
    this.loading.set(key, job);
    return job;
  }

  private place(key: string, chunk: Chunk) {
    for (const [name, rows] of Object.entries(chunk.layers)) {
      const layer = this.layers.get(name);
      if (!layer || !rows) continue;
      layer.putTilesAt(rows.map((r) => r.map((g) => (g ? g : -1))), chunk.x, chunk.y, false);
      if (name === "Walls") this.wallUnderlay(chunk, rows);
      if (name === "Furniture") {
        this.graveLanterns(key, chunk, rows);
        this.stallCounters(key, chunk, rows);
        this.hedges(key, chunk, rows, layer);
      }
      if (name === "Ground") {
        this.underlay(chunk, rows);
        if (this.name === "highpass") this.snowCover(key, chunk, rows);
      }
      if (name === "Ground" || name === "Above") continue;
      rows.forEach((r, y) =>
        r.forEach((g, x) => {
          const l = LIGHT_TILES[g];
          if (l) this.lights.push({ x: (chunk.x + x) * 16 + 8, y: (chunk.y + y) * 16 + 8, ...l, seed: this.lights.length * 1.7, chunk: key });
          // House windows glow at night (the 2D view only; 3D buildings have their own).
          // Graves have a little lantern burning (as in 3D), so the ruins aren't a flat grey at night.
          if (GRAVE_TILES.has(g)) this.lights.push({ x: (chunk.x + x) * 16 + 12, y: (chunk.y + y) * 16 + 4, radius: 26, strength: 0.85, flicker: 0.15, seed: this.lights.length * 1.7, chunk: key });
          if (g === 159 || g === 216) this.lights.push({ x: (chunk.x + x) * 16, y: (chunk.y + y) * 16, radius: 0, strength: 1, flicker: 0, seed: 0, chunk: key, window: g === 159 ? "top" : "bottom" });
        }),
      );
    }
    this.loaded.add(key);
  }

  private unload(key: string) {
    const [cx = 0, cy = 0] = key.split("_").map(Number);
    const x = cx * CHUNK_TILES;
    const y = cy * CHUNK_TILES;
    for (const layer of this.layers.values()) layer.fill(-1, x, y, CHUNK_TILES, CHUNK_TILES, false);
    for (const k of [key, `stall:${key}`, `hedge:${key}`, `grave:${key}`]) {
      for (const g of this.snow.get(k) ?? []) g.destroy();
      this.snow.delete(k);
    }
    for (let i = this.lights.length - 1; i >= 0; i--) if (this.lights[i]!.chunk === key) this.lights.splice(i, 1);
    this.loaded.delete(key);
  }

  destroy() {
    this.destroyed = true;
    for (const list of this.snow.values()) for (const g of list) g.destroy();
    this.tilemap.destroy();
  }
}

/** True for a solid grey (unsaturated, mid-bright) ground tile: Greyspire's stony ground. */
const greys = new Map<number, boolean>();
function greyGround(scene: Phaser.Scene, gid: number): boolean {
  const known = greys.get(gid);
  if (known !== undefined) return known;
  let grey = false;
  if (gid > 0 && gid < 1 + 57 * 31 && !gapOf(scene, gid) && sheetPixels) {
    const cols = Math.floor((sheetPixels.w + 1) / 17);
    const ox = ((gid - 1) % cols) * 17;
    const oy = Math.floor((gid - 1) / cols) * 17;
    let r = 0;
    let gg = 0;
    let b = 0;
    for (let y = 0; y < 16; y++)
      for (let x = 0; x < 16; x++) {
        const i = ((oy + y) * sheetPixels.w + ox + x) * 4;
        r += sheetPixels.data[i]!;
        gg += sheetPixels.data[i + 1]!;
        b += sheetPixels.data[i + 2]!;
      }
    const hi = Math.max(r, gg, b) / 256;
    const lo = Math.min(r, gg, b) / 256;
    grey = hi - lo < 18 && hi > 110;
  }
  greys.set(gid, grey);
  return grey;
}

/**
 * Where a ground tile is see-through: the average direction of its clear pixels from the
 * middle (null when the tile is solid). Worked out once per tile from the sheet image.
 */
const gaps = new Map<number, { x: number; y: number; n: number } | null>();
let sheetPixels: { data: Uint8ClampedArray; w: number } | null | undefined;
function gapOf(scene: Phaser.Scene, gid: number, anySize = false): { x: number; y: number } | null {
  if (gid <= 0 || gid >= 1 + 57 * 31) return null; // only the outdoor sheet has edge tiles
  const known = gaps.get(gid);
  if (known !== undefined) return known && (anySize || known.n < 200) ? known : null;
  if (sheetPixels === undefined) {
    const img = scene.textures.get(SHEETS.rpg.key).getSourceImage() as HTMLImageElement | HTMLCanvasElement;
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (ctx && img.width) {
      ctx.drawImage(img, 0, 0);
      sheetPixels = { data: ctx.getImageData(0, 0, c.width, c.height).data, w: c.width };
    } else sheetPixels = null;
  }
  let gap: { x: number; y: number; n: number } | null = null;
  if (sheetPixels) {
    const cols = Math.floor((sheetPixels.w + 1) / 17);
    const i = gid - 1;
    const ox = (i % cols) * 17;
    const oy = Math.floor(i / cols) * 17;
    let n = 0;
    let sx = 0;
    let sy = 0;
    for (let y = 0; y < 16; y++)
      for (let x = 0; x < 16; x++)
        if (sheetPixels.data[((oy + y) * sheetPixels.w + ox + x) * 4 + 3]! < 128) {
          n++;
          sx += x - 7.5;
          sy += y - 7.5;
        }
    // (A mostly clear tile is a decoration, not ground: callers that want those ask for anySize.)
    if (n > 0 && n < 256) gap = { x: sx / n, y: sy / n, n };
  }
  gaps.set(gid, gap);
  return gap && (anySize || gap.n < 200) ? gap : null;
}
