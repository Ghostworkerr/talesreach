/**
 * A blank Tiled map being drawn (port of createMap / writeMap in tools/maps/lib.mjs), plus the
 * walkability helpers the generators use: flood fill and "carve a way through".
 */
import { SOLID, TILESETS, TRUNK_CANOPY } from "./tiles.js";

export type LayerName = "ground" | "walls" | "decor" | "furniture" | "above";

export interface TiledProperty {
  name: string;
  type: "string" | "int" | "float" | "bool";
  value: string | number | boolean;
}
export interface TiledObjectJson {
  id: number;
  name: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  visible: boolean;
  point?: boolean;
  properties?: TiledProperty[];
}
export interface TiledTileLayerJson {
  id: number;
  name: string;
  type: "tilelayer";
  width: number;
  height: number;
  x: number;
  y: number;
  opacity: number;
  visible: boolean;
  data: number[];
}
export interface TiledObjectLayerJson {
  id: number;
  name: string;
  type: "objectgroup";
  draworder: "topdown";
  opacity: number;
  visible: boolean;
  x: number;
  y: number;
  objects: TiledObjectJson[];
}
/** The Tiled-JSON shape a generated map is written in (the same as the .tmj files). */
export interface TmjMap {
  type: "map";
  version: string;
  tiledversion: string;
  orientation: "orthogonal";
  renderorder: "right-down";
  infinite: false;
  width: number;
  height: number;
  tilewidth: number;
  tileheight: number;
  compressionlevel: number;
  properties: TiledProperty[];
  tilesets: typeof TILESETS;
  layers: (TiledTileLayerJson | TiledObjectLayerJson)[];
  nextlayerid: number;
  nextobjectid: number;
}

export type PropValue = string | number | boolean;

const propsOf = (props: Record<string, PropValue>): TiledProperty[] =>
  Object.entries(props).map(([name, value]) => ({
    name,
    type: typeof value === "number" ? (Number.isInteger(value) ? "int" : "float") : typeof value === "boolean" ? "bool" : "string",
    value,
  }));

/** Which group an object is written in (the order matters: the first area zone wins in zoneAt). */
export type ObjectGroup = "area" | "region" | "door" | "point" | "spawn";

export class MapBuilder {
  readonly W: number;
  readonly H: number;
  readonly layers: Record<LayerName, Uint16Array>;
  readonly collision: Uint8Array;
  private readonly groups: Record<ObjectGroup, Omit<TiledObjectJson, "id">[]> = { area: [], region: [], door: [], point: [], spawn: [] };

  constructor(W: number, H: number) {
    this.W = W;
    this.H = H;
    const blank = () => new Uint16Array(W * H);
    this.layers = { ground: blank(), walls: blank(), decor: blank(), furniture: blank(), above: blank() };
    this.collision = new Uint8Array(W * H);
  }

  inside(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.W && y < this.H;
  }
  put(layer: LayerName, x: number, y: number, gid: number, solid = false) {
    if (!this.inside(x, y)) return;
    this.layers[layer][y * this.W + x] = gid;
    if (solid) this.collision[y * this.W + x] = 1;
  }
  get(layer: LayerName, x: number, y: number): number {
    return this.inside(x, y) ? this.layers[layer][y * this.W + x]! : 0;
  }
  solid(x: number, y: number) {
    if (this.inside(x, y)) this.collision[y * this.W + x] = 1;
  }
  open(x: number, y: number) {
    if (this.inside(x, y)) this.collision[y * this.W + x] = 0;
  }
  isSolid(x: number, y: number): boolean {
    return !this.inside(x, y) || this.collision[y * this.W + x] === 1;
  }
  /** Remove whatever stands on a tile (props, trunks and their canopies) and make it walkable. */
  clearTile(x: number, y: number, keepWalls = false) {
    if (!this.inside(x, y)) return;
    const i = y * this.W + x;
    const trunkTop = TRUNK_CANOPY.get(this.layers.furniture[i]!);
    if (trunkTop && this.get("above", x, y - 1) === trunkTop) this.put("above", x, y - 1, 0);
    this.layers.decor[i] = 0;
    this.layers.furniture[i] = 0;
    if (!keepWalls) this.layers.walls[i] = 0;
    this.collision[i] = 0;
  }

  point(name: string, type: string, tx: number, ty: number, group: ObjectGroup = "point", kind?: string) {
    this.groups[group].push({ name, type, point: true, x: tx * 16 + 8, y: ty * 16 + 8, width: 0, height: 0, rotation: 0, visible: true, ...(kind ? { properties: [{ name: "kind", type: "string", value: kind }] } : {}) });
  }
  zone(name: string, type: string, tx: number, ty: number, tw: number, th: number, props: Record<string, PropValue>, group: ObjectGroup = "area") {
    this.groups[group].push({ name, type, x: tx * 16, y: ty * 16, width: tw * 16, height: th * 16, rotation: 0, visible: true, properties: propsOf(props) });
  }
  /** Points already added (tile coordinates). */
  pointsOfType(type: string): { name: string; x: number; y: number }[] {
    return this.groups.point.filter((o) => o.type === type).map((o) => ({ name: o.name, x: (o.x - 8) / 16, y: (o.y - 8) / 16 }));
  }
  /** Drop points matching a test (e.g. a gathering spot that ended up walled in). */
  removePoints(test: (name: string, type: string) => boolean) {
    this.groups.point = this.groups.point.filter((o) => !test(o.name, o.type));
  }

  /** The finished map in Tiled JSON (both tilesets, standard layer order, as writeMap). */
  toTmj(displayName: string, extra: Record<string, PropValue> = {}): TmjMap {
    let layerId = 1;
    const tileLayer = (name: string, data: ArrayLike<number>): TiledTileLayerJson => ({
      id: layerId++, name, type: "tilelayer", width: this.W, height: this.H, x: 0, y: 0, opacity: 1, visible: true, data: Array.from(data),
    });
    let objectId = 1;
    const objects: TiledObjectJson[] = (["area", "region", "door", "point", "spawn"] as const).flatMap((g) => this.groups[g].map((o) => ({ id: objectId++, ...o })));
    const collision = tileLayer("Collision", Array.from(this.collision, (c) => (c ? SOLID : 0)));
    collision.visible = false;
    collision.opacity = 0.5;
    const layers: (TiledTileLayerJson | TiledObjectLayerJson)[] = [
      tileLayer("Ground", this.layers.ground),
      tileLayer("Walls", this.layers.walls),
      tileLayer("Decor", this.layers.decor),
      tileLayer("Furniture", this.layers.furniture),
      tileLayer("Above", this.layers.above),
      collision,
    ];
    layers.push({ id: layerId++, name: "Objects", type: "objectgroup", draworder: "topdown", opacity: 1, visible: true, x: 0, y: 0, objects });
    return {
      type: "map", version: "1.10", tiledversion: "1.10.2", orientation: "orthogonal", renderorder: "right-down",
      infinite: false, width: this.W, height: this.H, tilewidth: 16, tileheight: 16, compressionlevel: -1,
      properties: propsOf({ displayName, ...extra }),
      tilesets: TILESETS,
      layers,
      nextlayerid: layerId,
      nextobjectid: objectId,
    };
  }
}

/** Tiles reachable (4 directions) from the start tiles over walkable ground. */
export function floodFill(W: number, H: number, blocked: ArrayLike<number>, starts: readonly (readonly [number, number])[]): Uint8Array {
  const seen = new Uint8Array(W * H);
  const queue = new Int32Array(W * H);
  let head = 0;
  let tail = 0;
  for (const [x, y] of starts) {
    if (x < 0 || y < 0 || x >= W || y >= H) continue;
    const i = y * W + x;
    if (blocked[i] || seen[i]) continue;
    seen[i] = 1;
    queue[tail++] = i;
  }
  while (head < tail) {
    const i = queue[head++]!;
    const x = i % W;
    const y = (i - x) / W;
    const visit = (j: number) => {
      if (seen[j] || blocked[j]) return;
      seen[j] = 1;
      queue[tail++] = j;
    };
    if (x > 0) visit(i - 1);
    if (x < W - 1) visit(i + 1);
    if (y > 0) visit(i - W);
    if (y < H - 1) visit(i + W);
  }
  return seen;
}

/**
 * The cheapest way from a tile to any tile in `reach` (Dijkstra over the grid; `cost(i)` is the
 * price of stepping onto tile i, Infinity = never). Returns the tile indices to open, target first.
 */
export function cheapestWay(W: number, H: number, reach: Uint8Array, from: number, cost: (i: number) => number): number[] {
  const dist = new Float64Array(W * H).fill(Infinity);
  const prev = new Int32Array(W * H).fill(-1);
  // A small binary heap of [dist, index].
  const heapD: number[] = [];
  const heapI: number[] = [];
  const push = (d: number, i: number) => {
    let k = heapD.length;
    heapD.push(d);
    heapI.push(i);
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (heapD[p]! <= d) break;
      heapD[k] = heapD[p]!;
      heapI[k] = heapI[p]!;
      k = p;
    }
    heapD[k] = d;
    heapI[k] = i;
  };
  const pop = (): [number, number] => {
    const d = heapD[0]!;
    const i = heapI[0]!;
    const lastD = heapD.pop()!;
    const lastI = heapI.pop()!;
    if (heapD.length) {
      let k = 0;
      const n = heapD.length;
      for (;;) {
        const l = 2 * k + 1;
        if (l >= n) break;
        const c = l + 1 < n && heapD[l + 1]! < heapD[l]! ? l + 1 : l;
        if (heapD[c]! >= lastD) break;
        heapD[k] = heapD[c]!;
        heapI[k] = heapI[c]!;
        k = c;
      }
      heapD[k] = lastD;
      heapI[k] = lastI;
    }
    return [d, i];
  };
  dist[from] = 0;
  push(0, from);
  while (heapD.length) {
    const [d, i] = pop();
    if (d > dist[i]!) continue;
    if (reach[i]) {
      const path: number[] = [];
      for (let k = i; k !== -1; k = prev[k]!) if (!reach[k]) path.push(k);
      return path;
    }
    const x = i % W;
    const y = (i - x) / W;
    const step = (j: number) => {
      const c = cost(j);
      if (c === Infinity) return;
      const nd = d + c;
      if (nd < dist[j]!) {
        dist[j] = nd;
        prev[j] = i;
        push(nd, j);
      }
    };
    if (x > 0) step(i - 1);
    if (x < W - 1) step(i + 1);
    if (y > 0) step(i - W);
    if (y < H - 1) step(i + W);
  }
  return [];
}
