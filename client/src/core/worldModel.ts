import { Interpolator, Predictor, findPath, type CollisionGrid, type Vec2 } from "@talesreach/shared";
import { InputStepper } from "./inputStepper.js";

/**
 * The world as the game understands it, with no drawing at all (3D upgrade, step 1).
 *
 * It follows the server's state — players, villagers and monsters on my map — smooths everyone
 * else between updates, predicts my own walking (and accepts the server's corrections gently),
 * and turns held directions or a tapped destination into the same "input" messages the 2D view
 * sends. A renderer (the 3D view now; the 2D view bit by bit) only asks "who is where?".
 * The server stays in charge: this only ever sends intentions.
 */
export type EntityKind = "player" | "npc" | "mob";

export interface Entity {
  id: string;
  kind: EntityKind;
  name: string;
  /** Monster kind, villager sprite frame, or "" for players. */
  look: string;
  me: boolean;
  interp: Interpolator;
  face: Vec2;
}

export interface EntityPosition {
  id: string;
  kind: EntityKind;
  name: string;
  look: string;
  me: boolean;
  x: number;
  y: number;
  face: Vec2;
}

interface Positioned {
  x: number;
  y: number;
  name?: string;
  map?: string;
  faceX?: number;
  faceY?: number;
}
interface StateLike {
  players?: { forEach(cb: (p: Positioned & { ack?: number; speed?: number }, id: string) => void): void };
  npcs?: { forEach(cb: (n: Positioned & { frame?: number }, id: string) => void): void };
  mobs?: { forEach(cb: (m: Positioned & { kind?: string }, id: string) => void): void };
}

export class WorldModel {
  readonly entities = new Map<string, Entity>();
  private predictor: Predictor | null = null;
  private readonly stepper = new InputStepper();
  private correction: Vec2 = { x: 0, y: 0 };
  private path: Vec2[] = [];
  /** The map I'm on (as the server says). */
  map = "";

  constructor(
    private readonly myId: string,
    private grid: CollisionGrid | undefined,
    private readonly send: (type: "input", msg: { seq: number; x: number; y: number }) => void,
  ) {}

  /** A new map was loaded: use its collision for prediction and paths. */
  setGrid(grid: CollisionGrid | undefined) {
    this.grid = grid;
    this.predictor = null;
    this.path = [];
    this.stepper.reset();
  }

  /** Feed a server update (call on every state change). */
  sync(state: StateLike, now: number) {
    const seen = new Set<string>();
    const mine = (() => {
      let me: (Positioned & { ack?: number; speed?: number }) | undefined;
      state.players?.forEach((p, id) => {
        if (id === this.myId) me = p;
      });
      return me;
    })();
    if (mine?.map) this.map = mine.map;
    const onMyMap = (e: Positioned) => !e.map || !this.map || e.map === this.map;
    const upsert = (id: string, kind: EntityKind, e: Positioned, look: string) => {
      seen.add(id);
      let ent = this.entities.get(id);
      if (!ent) {
        ent = { id, kind, name: e.name ?? "", look, me: id === this.myId, interp: new Interpolator(), face: { x: 0, y: 1 } };
        this.entities.set(id, ent);
      }
      ent.name = e.name ?? ent.name;
      ent.look = look;
      if (e.faceX !== undefined && e.faceY !== undefined && (e.faceX || e.faceY)) ent.face = { x: e.faceX, y: e.faceY };
      if (ent.me) {
        if (!this.predictor) this.predictor = new Predictor({ x: e.x, y: e.y }, this.grid);
        const p = e as { ack?: number; speed?: number };
        const fix = this.predictor.reconcile({ x: e.x, y: e.y }, p.ack ?? 0);
        this.correction.x -= fix.x;
        this.correction.y -= fix.y;
        if (p.speed) this.predictor.speed = p.speed / 100;
      } else ent.interp.add(now, { x: e.x, y: e.y });
    };
    state.players?.forEach((p, id) => {
      if (onMyMap(p)) upsert(id, "player", p, "");
    });
    state.npcs?.forEach((n, id) => upsert(`npc:${id}`, "npc", n, String(n.frame ?? 0)));
    state.mobs?.forEach((m, id) => {
      if (onMyMap(m)) upsert(`mob:${id}`, "mob", m, m.kind ?? "");
    });
    for (const id of [...this.entities.keys()]) if (!seen.has(id)) this.entities.delete(id);
  }

  /** Walk towards a spot (tap-to-move); any held direction cancels it. */
  walkTo(target: Vec2) {
    const me = this.predictor?.position;
    if (!me || !this.grid) return;
    this.path = findPath(this.grid, me, target) ?? [];
  }

  get walking(): boolean {
    return this.path.length > 0 || this.stepper.direction.x !== 0 || this.stepper.direction.y !== 0;
  }

  /**
   * One frame: turn the held direction (or the tapped route) into inputs, then report where
   * everyone should be drawn.
   */
  frame(now: number, deltaMs: number, held: Vec2): EntityPosition[] {
    let want = held;
    if (want.x || want.y) this.path = [];
    else if (this.path.length && this.predictor) want = this.follow(this.predictor.position);
    if (this.predictor) for (const input of this.stepper.step(this.predictor, want, deltaMs)) this.send("input", input);
    this.correction.x *= 0.8;
    this.correction.y *= 0.8;
    const me = this.entities.get(this.myId);
    if (me && (want.x || want.y)) me.face = { x: want.x, y: want.y };
    const out: EntityPosition[] = [];
    for (const e of this.entities.values()) {
      let pos: Vec2 | null;
      if (e.me && this.predictor) {
        const ahead = this.stepper.ahead(this.predictor, this.grid);
        pos = { x: ahead.x + this.correction.x, y: ahead.y + this.correction.y };
      } else pos = e.interp.sample(now);
      if (pos) out.push({ id: e.id, kind: e.kind, name: e.name, look: e.look, me: e.me, x: pos.x, y: pos.y, face: e.face });
    }
    return out;
  }

  private follow(me: Vec2): Vec2 {
    while (this.path.length && Math.hypot(this.path[0]!.x - me.x, this.path[0]!.y - me.y) < 3) this.path.shift();
    const wp = this.path[0];
    if (!wp) return { x: 0, y: 0 };
    const dx = wp.x - me.x;
    const dy = wp.y - me.y;
    const d = Math.hypot(dx, dy) || 1;
    return { x: Math.round((dx / d) * 100) / 100, y: Math.round((dy / d) * 100) / 100 };
  }
}
