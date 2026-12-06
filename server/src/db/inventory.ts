/**
 * Inventory rules (task 2.7), shared by both account stores: given what a player owns, work
 * out what changes for a move, a gift of new items, or a discard. Pure functions, so the
 * same rules run inside a Postgres transaction and in the in-memory store.
 */
import { BAG_SIZE, EQUIP_SLOTS, ITEMS, type EquipSlot, type ItemView } from "@talesreach/shared";

export const bagPlace = (i: number) => `b${i}`;
export const isEquipSlot = (place: string): place is EquipSlot => (EQUIP_SLOTS as readonly string[]).includes(place);

/** The first empty bag space, or -1. */
export function freeBagSpace(items: ItemView[], taken = new Set<string>()): number {
  const used = new Set(items.map((i) => i.place));
  for (let i = 0; i < BAG_SIZE; i++) if (!used.has(bagPlace(i)) && !taken.has(bagPlace(i))) return i;
  return -1;
}

export interface Grant {
  def: string;
  qty: number;
}

export interface GrantPlan {
  /** Existing stacks that grow. */
  grow: { id: string; qty: number; add: number; def: string }[];
  /** New rows (new unique ids are made by the store). */
  create: { def: string; qty: number; dur: number; place: string }[];
  /** What didn't fit (bags full). */
  lost: Grant[];
}

/** Where new items go: onto matching stacks first, then into empty spaces. Unknown kinds are refused. */
export function planGrant(items: ItemView[], grants: Grant[]): GrantPlan {
  const plan: GrantPlan = { grow: [], create: [], lost: [] };
  const stacks = items.filter((i) => i.place.startsWith("b")).map((i) => ({ ...i }));
  const taken = new Set<string>();
  for (const g of grants) {
    const def = ITEMS[g.def];
    if (!def || !Number.isInteger(g.qty) || g.qty <= 0 || g.qty > 999) continue;
    let left = g.qty;
    if (def.stack > 1) {
      for (const s of stacks) {
        if (left <= 0) break;
        if (s.def !== g.def || s.qty >= def.stack) continue;
        const add = Math.min(left, def.stack - s.qty);
        s.qty += add;
        left -= add;
        const existing = plan.grow.find((x) => x.id === s.id);
        if (existing) {
          existing.qty = s.qty;
          existing.add += add;
        } else plan.grow.push({ id: s.id, qty: s.qty, add, def: s.def });
      }
    }
    while (left > 0) {
      const space = freeBagSpace(items, taken);
      if (space < 0) {
        plan.lost.push({ def: g.def, qty: left });
        break;
      }
      const qty = Math.min(left, def.stack);
      const place = bagPlace(space);
      taken.add(place);
      plan.create.push({ def: g.def, qty, dur: def.durability ?? 0, place });
      // Later grants of the same kind can stack onto this new pile.
      if (def.stack > 1) stacks.push({ id: `new:${plan.create.length - 1}`, def: g.def, qty, dur: 0, place });
      left -= qty;
    }
  }
  // Stacks that are themselves new: fold their growth into the create list.
  for (const gr of [...plan.grow]) {
    if (!gr.id.startsWith("new:")) continue;
    plan.create[Number(gr.id.slice(4))]!.qty = gr.qty;
    plan.grow.splice(plan.grow.indexOf(gr), 1);
  }
  return plan;
}

export type MoveResult = "ok" | "missing" | "wrong slot" | "same";
export interface MovePlan {
  result: MoveResult;
  /** Rows whose place (and maybe quantity) change; `delete` removes a stack merged away. */
  changes: { id: string; place?: string; qty?: number; delete?: boolean }[];
}

/**
 * Move an item to a bag space or an equipment slot. Into an occupied space: the same stackable
 * kind merges; otherwise the two swap (if the other one can go where this one was).
 */
export function planMove(items: ItemView[], id: string, to: number | EquipSlot): MovePlan {
  const item = items.find((i) => i.id === id);
  if (!item) return { result: "missing", changes: [] };
  const def = ITEMS[item.def];
  const dest = typeof to === "number" ? bagPlace(to) : to;
  if (dest === item.place) return { result: "same", changes: [] };
  if (typeof to === "number" && (to < 0 || to >= BAG_SIZE)) return { result: "wrong slot", changes: [] };
  if (isEquipSlot(dest) && def?.slot !== dest) return { result: "wrong slot", changes: [] };
  const other = items.find((i) => i.place === dest);
  if (!other) return { result: "ok", changes: [{ id, place: dest }] };
  // Same kind of stackable thing: pile them together.
  if (other.def === item.def && def && def.stack > 1) {
    const room = def.stack - other.qty;
    if (room <= 0) return { result: "ok", changes: [{ id, place: dest }, { id: other.id, place: item.place }] };
    const moved = Math.min(room, item.qty);
    const changes: MovePlan["changes"] = [{ id: other.id, qty: other.qty + moved }];
    changes.push(moved === item.qty ? { id, delete: true } : { id, qty: item.qty - moved });
    return { result: "ok", changes };
  }
  // Swap: the other item goes where this one was — only if it's allowed there.
  if (isEquipSlot(item.place) && ITEMS[other.def]?.slot !== item.place) {
    // Unequipping onto an occupied space with something that can't be worn there: use a free space.
    const free = freeBagSpace(items);
    if (free < 0) return { result: "wrong slot", changes: [] };
    return { result: "ok", changes: [{ id, place: bagPlace(free) }] };
  }
  return { result: "ok", changes: [{ id, place: dest }, { id: other.id, place: item.place }] };
}

/** Starting kit for a new adventurer: something to wear and a bite to eat. */
export const STARTER_KIT: { def: string; qty: number; place: string }[] = [
  { def: "traveller_coat", qty: 1, place: "body" },
  { def: "worn_boots", qty: 1, place: "feet" },
  { def: "bread", qty: 3, place: "b0" },
];
