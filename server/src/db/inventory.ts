/**
 * Inventory rules (task 2.7), shared by both account stores: given what a player owns, work
 * out what changes for a move, a gift of new items, or a discard. Pure functions, so the
 * same rules run inside a Postgres transaction and in the in-memory store.
 */
import { BAG_SIZE, EQUIP_SLOTS, ITEMS, isBagPlace, maxDurability, type EquipSlot, type ItemView } from "@talesreach/shared";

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
  /** Crafted gear (task 3.2): its quality and, for a Masterwork, its maker. */
  quality?: number;
  maker?: string;
}

export interface GrantPlan {
  /** Existing stacks that grow. */
  grow: { id: string; qty: number; add: number; def: string }[];
  /** New rows (new unique ids are made by the store). */
  create: { def: string; qty: number; dur: number; place: string; quality?: number; maker?: string }[];
  /** What didn't fit (bags full). */
  lost: Grant[];
}

/** Where new items go: onto matching stacks first, then into empty spaces. Unknown kinds are refused. */
export function planGrant(items: ItemView[], grants: Grant[]): GrantPlan {
  const plan: GrantPlan = { grow: [], create: [], lost: [] };
  const stacks = items.filter((i) => isBagPlace(i.place)).map((i) => ({ ...i }));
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
      const quality = def.stack === 1 && g.quality !== undefined ? Math.max(0, Math.min(3, g.quality)) : undefined;
      plan.create.push({
        def: g.def, qty, dur: maxDurability(def, quality ?? 1), place,
        ...(quality !== undefined && quality !== 1 ? { quality } : {}),
        ...(quality === 3 && g.maker ? { maker: g.maker.slice(0, 24) } : {}),
      });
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
  // Only things in your bags or worn can be moved (not goods waiting at the Trading Post).
  if (!item || !(isBagPlace(item.place) || isEquipSlot(item.place))) return { result: "missing", changes: [] };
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

/**
 * Starting kit for a new adventurer: something to wear, a bite to eat and (from 2.8) a camping
 * kit. `v` is the kit version: accounts that got an older kit get just the newer pieces.
 */
export const STARTER_KIT: { def: string; qty: number; place?: EquipSlot; v: number }[] = [
  { def: "traveller_coat", qty: 1, place: "body", v: 1 },
  { def: "worn_boots", qty: 1, place: "feet", v: 1 },
  { def: "bread", qty: 3, v: 1 },
  { def: "camp_kit", qty: 1, v: 2 },
  { def: "apple", qty: 2, v: 2 },
];
export const KIT_VERSION = Math.max(...STARTER_KIT.map((k) => k.v));

/** Where each piece of the kit goes: its slot if free, else the bags (pieces that don't fit are skipped). */
export function planKit(items: ItemView[], given: number): { def: string; qty: number; dur: number; place: string }[] {
  const out: { def: string; qty: number; dur: number; place: string }[] = [];
  const taken = new Set(items.map((i) => i.place));
  for (const k of STARTER_KIT) {
    if (k.v <= given) continue;
    let place: string | null = k.place && !taken.has(k.place) ? k.place : null;
    if (!place) {
      const free = freeBagSpace(items, taken);
      if (free < 0) continue;
      place = bagPlace(free);
    }
    taken.add(place);
    out.push({ def: k.def, qty: k.qty, dur: ITEMS[k.def]?.durability ?? 0, place });
  }
  return out;
}

/**
 * A swap with the world (task 2.9): take some things (by kind from your bags, or one particular
 * item), give some things, and change your coins. Used for crafting, gathering, buying and
 * selling. All or nothing: missing inputs, full bags or too few coins refuse the lot.
 */
export interface ExchangeRequest {
  /** Things used up, by kind (taken from bag stacks, smallest first). */
  take?: Grant[];
  /** One particular item (selling): its id and how many. */
  takeItem?: { id: string; qty: number };
  /** Things received. */
  give?: Grant[];
  /** Coins gained (positive) or paid (negative). */
  coins?: number;
  reason: string;
}
export type ExchangeResult = "ok" | "missing" | "full" | "poor";
export interface ExchangePlan {
  result: ExchangeResult;
  /** Rows that shrink (qty = what's left; 0 = delete). */
  shrink: { id: string; def: string; qty: number; delta: number }[];
  grant: GrantPlan;
}

export function planExchange(items: ItemView[], req: ExchangeRequest): ExchangePlan {
  const none: GrantPlan = { grow: [], create: [], lost: [] };
  const fail = (result: ExchangeResult): ExchangePlan => ({ result, shrink: [], grant: none });
  const left = new Map(items.map((i) => [i.id, i.qty]));
  const shrink = new Map<string, { id: string; def: string; qty: number; delta: number }>();
  const use = (it: ItemView, n: number) => {
    const now = left.get(it.id)!;
    left.set(it.id, now - n);
    const s = shrink.get(it.id) ?? { id: it.id, def: it.def, qty: now, delta: 0 };
    s.qty = now - n;
    s.delta -= n;
    shrink.set(it.id, s);
  };
  if (req.takeItem) {
    const it = items.find((i) => i.id === req.takeItem!.id);
    const n = req.takeItem.qty;
    if (!it || !isBagPlace(it.place) || !Number.isInteger(n) || n <= 0 || n > it.qty) return fail("missing");
    use(it, n);
  }
  for (const t of req.take ?? []) {
    if (!Number.isInteger(t.qty) || t.qty <= 0) return fail("missing");
    let need = t.qty;
    const stacks = items.filter((i) => i.def === t.def && isBagPlace(i.place)).sort((a, b) => (left.get(a.id) ?? 0) - (left.get(b.id) ?? 0));
    for (const s of stacks) {
      if (need <= 0) break;
      const n = Math.min(need, left.get(s.id) ?? 0);
      if (n > 0) use(s, n);
      need -= n;
    }
    if (need > 0) return fail("missing");
  }
  const after = items.filter((i) => (left.get(i.id) ?? 0) > 0).map((i) => ({ ...i, qty: left.get(i.id)! }));
  const grant = req.give?.length ? planGrant(after, req.give) : none;
  if (grant.lost.length) return fail("full");
  return { result: "ok", shrink: [...shrink.values()], grant };
}
