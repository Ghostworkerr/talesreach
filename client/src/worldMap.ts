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
      if (name === "Ground") {
        this.underlay(chunk, rows);
        if (this.name === "highpass") this.snowCover(key, chunk, rows);
      }
      if (name === "Ground" || name === "Above") continue;
      rows.forEach((r, y) =>
        r.forEach((g, x) => {
          const l = LIGHT_TILES[g];
          if (l) this.lights.push({ x: (chunk.x + x) * 16 + 8, y: (chunk.y + y) * 16 + 8, ...l, seed: this.lights.length * 1.7, chunk: key });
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
    for (const g of this.snow.get(key) ?? []) g.destroy();
    this.snow.delete(key);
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
const gaps = new Map<number, { x: number; y: number } | null>();
let sheetPixels: { data: Uint8ClampedArray; w: number } | null | undefined;
function gapOf(scene: Phaser.Scene, gid: number): { x: number; y: number } | null {
  if (gid <= 0 || gid >= 1 + 57 * 31) return null; // only the outdoor sheet has edge tiles
  const known = gaps.get(gid);
  if (known !== undefined) return known;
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
  let gap: { x: number; y: number } | null = null;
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
    // A few clear pixels are a gap; a mostly clear tile is a decoration, not ground.
    if (n > 0 && n < 200) gap = { x: sx / n, y: sy / n };
  }
  gaps.set(gid, gap);
  return gap;
}
