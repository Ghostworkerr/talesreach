import type { Client } from "@colyseus/core";
import { ADULT_ONLY_ITEMS, ageGroup, DISH_MS, DISH_RANGE, EMPTY_PLATE_MS, MAX_DISHES, SERVE_TIMEOUT_MS, TABLE_MENUS, dishSpot, type ClientMessage, type GameMap } from "@talesreach/shared";
import { getAccountStore } from "../services.js";
import type { Account } from "../db/store.js";
import { DishState, type WorldState } from "./WorldState.js";

export interface ServiceHooks {
  state: WorldState;
  maps: Record<string, GameMap>;
  account(sid: string): Account | undefined;
  client(sid: string): Client | undefined;
  reject(client: Client, reason: string): void;
  sendWallet(client: Client): Promise<unknown>;
  /** The chair this player is sitting on (undefined if not sitting on one). */
  seat(sid: string): string | undefined;
  /** Send an NPC walking somewhere (null: back to their routine), or keep them still a moment. */
  walkNpc(id: string, to: { x: number; y: number } | null): void;
  holdNpc(id: string, ms: number): void;
  npcPosition(id: string): { x: number; y: number } | undefined;
  /** Eating: the "eating" animation (false if busy), the food's effects, and "too full?". */
  startEating(sid: string): boolean;
  nourish(client: Client, def: string): void;
  wouldHelp(sid: string, def: string): boolean;
  notifyNear(map: string, x: number, y: number, type: string, msg: unknown): void;
  now?(): number;
}

interface Order {
  sid: string;
  pid: string;
  map: string;
  def: string;
  dish: { x: number; y: number };
  /** Where the waiter stands to put it down (beside the customer). */
  stand: { x: number; y: number };
  started: number;
}

/**
 * Table service (owner request). Orders are paid up front (logged), then the inn's waiter walks
 * to your table and sets the dish down. Each waiter carries one order at a time; the rest wait.
 */
export class TableService {
  private readonly queues = new Map<string, Order[]>();
  private readonly until = new Map<string, number>();
  private nextId = 1;
  private readonly ordering = new Set<string>();

  constructor(private readonly h: ServiceHooks) {}

  private now() {
    return this.h.now?.() ?? Date.now();
  }

  private mine(pid: string) {
    let n = 0;
    this.h.state.dishes.forEach((d) => (n += d.owner === pid && d.def ? 1 : 0));
    for (const q of this.queues.values()) n += q.filter((o) => o.pid === pid).length;
    return n;
  }

  async order(client: Client, msg: ClientMessage<"orderMeal">) {
    const sid = client.sessionId;
    const p = this.h.state.players.get(sid);
    const account = this.h.account(sid);
    if (!p || !account) return;
    const menu = TABLE_MENUS[p.map];
    const seatName = this.h.seat(sid);
    const seat = seatName ? this.h.maps[p.map]?.points.find((pt) => pt.name === seatName) : undefined;
    if (!menu || !seat || (seat.type !== "seat_s" && seat.type !== "seat_n")) return this.h.reject(client, "sit at a table");
    const price = menu.dishes[msg.dish];
    if (price === undefined) return this.h.reject(client, "not on the menu");
    if (ADULT_ONLY_ITEMS.includes(msg.dish) && ageGroup(account.dob) !== "adult") return this.h.reject(client, "adults only");
    const waiter = this.h.state.npcs.get(menu.waiter);
    if (!waiter || waiter.map !== p.map || waiter.activity === "resting" || waiter.activity === "sleeping") return this.h.reject(client, "kitchen closed");
    if (this.mine(p.pid) >= MAX_DISHES) return this.h.reject(client, "table full");
    if (this.ordering.has(sid)) return this.h.reject(client, "busy");
    this.ordering.add(sid);
    try {
      const paid = await getAccountStore().spend(account.id, price, `meal:${msg.dish}`);
      if (paid !== "ok") return this.h.reject(client, "not enough coins");
    } finally {
      this.ordering.delete(sid);
    }
    await this.h.sendWallet(client);
    const dish = dishSpot(seat.type, seat.x, seat.y);
    const side = (this.h.npcPosition(menu.waiter)?.x ?? seat.x) < seat.x ? -14 : 14;
    const order: Order = { sid, pid: p.pid, map: p.map, def: msg.dish, dish, stand: { x: seat.x + side, y: seat.y + 2 }, started: 0 };
    const q = this.queues.get(menu.waiter) ?? [];
    q.push(order);
    this.queues.set(menu.waiter, q);
    client.send("ordered", { dish: msg.dish, waiter: waiter.name, ahead: q.length - 1 });
  }

  eat(client: Client, msg: ClientMessage<"eatDish">) {
    const sid = client.sessionId;
    const p = this.h.state.players.get(sid);
    const d = this.h.state.dishes.get(msg.id);
    if (!p || !d) return this.h.reject(client, "gone");
    if (d.owner !== p.pid) return this.h.reject(client, "not yours");
    if (!d.def) return this.h.reject(client, "empty plate");
    if (d.map !== p.map || Math.hypot(d.x - p.x, d.y - p.y) > DISH_RANGE) return this.h.reject(client, "too far");
    if (!this.h.wouldHelp(sid, d.def)) return this.h.reject(client, "not hungry");
    if (!this.h.startEating(sid)) return this.h.reject(client, "busy");
    const def = d.def;
    d.def = ""; // the plate stays a little while, empty
    this.until.set(msg.id, this.now() + EMPTY_PLATE_MS);
    this.h.nourish(client, def);
  }

  /** Waiters walk and serve; old dishes are cleared away. */
  update() {
    const now = this.now();
    for (const [waiter, q] of this.queues) {
      const o = q[0];
      if (!o) continue;
      if (!o.started) {
        o.started = now;
        this.h.walkNpc(waiter, o.stand);
      }
      const at = this.h.npcPosition(waiter);
      const arrived = at && Math.hypot(at.x - o.stand.x, at.y - o.stand.y) < 10;
      if (!arrived && now - o.started < SERVE_TIMEOUT_MS) continue;
      q.shift();
      this.h.walkNpc(waiter, null);
      this.h.holdNpc(waiter, 1500);
      const id = `dish_${this.nextId++}`;
      const d = new DishState();
      Object.assign(d, { map: o.map, x: o.dish.x, y: o.dish.y, def: o.def, owner: o.pid });
      this.h.state.dishes.set(id, d);
      this.until.set(id, now + DISH_MS);
      this.h.notifyNear(o.map, o.dish.x, o.dish.y, "served", { npc: waiter, dish: id, for: o.pid });
    }
    for (const [id, t] of this.until) {
      if (t > now) continue;
      this.until.delete(id);
      this.h.state.dishes.delete(id);
    }
  }
}
