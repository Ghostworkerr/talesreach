import { randomUUID } from "node:crypto";
import { HOUSE_CHEST_SIZE, MAX_PLACED, chestPlace, homePlace, isBagPlace, isChestPlace, parseHomePlace, pieceOf, type FurniturePiece, type ItemView } from "@talesreach/shared";
import { bagPlace, freeBagSpace } from "./inventory.js";
import type { PlanResult, TradePlan } from "./market.js";

/**
 * Task 3.6c: the item moves behind build mode and the house chest, as plans the store runs in
 * one locked, logged transaction. Nothing is created or destroyed — only moved (a stack being
 * placed is split: one leaves the stack, one new placed item appears, both logged).
 */

export interface Placed {
  id: string;
  def: string;
  x: number;
  y: number;
  piece: FurniturePiece;
}

/** Your placed pieces, read from where your items are. */
export function placedOf(items: ItemView[]): Placed[] {
  const out: Placed[] = [];
  for (const i of items) {
    const at = parseHomePlace(i.place);
    const piece = at && pieceOf(i.def);
    if (at && piece) out.push({ id: i.id, def: i.def, x: at.x, y: at.y, piece });
  }
  return out;
}

const plan = (): TradePlan => ({ ops: [], itemLog: [], coins: [] });

export type PlaceRefusal = "missing" | "not furniture" | "home full" | "blocked";

export function planPlace(
  accountId: string,
  have: ItemView[],
  itemId: string,
  x: number,
  y: number,
  /** Can this piece go here (room, walls, doors, other pieces, people standing there)? */
  fits: (piece: FurniturePiece, x: number, y: number, placed: Placed[]) => boolean,
): PlanResult<PlaceRefusal> {
  const item = have.find((i) => i.id === itemId);
  if (!item || !isBagPlace(item.place)) return { result: "missing" };
  const piece = pieceOf(item.def);
  if (!piece) return { result: "not furniture" };
  const placed = placedOf(have);
  if (placed.length >= MAX_PLACED) return { result: "home full" };
  if (!fits(piece, x, y, placed)) return { result: "blocked" };
  const p = plan();
  const place = homePlace(x, y);
  if (item.qty > 1) {
    const id = randomUUID();
    p.ops.push({ k: "qty", id: item.id, qty: item.qty - 1 });
    p.ops.push({ k: "create", id, accountId, def: item.def, qty: 1, dur: 0, place });
    p.itemLog.push({ accountId, itemId: item.id, def: item.def, qtyDelta: -1, reason: "placed:split" });
    p.itemLog.push({ accountId, itemId: id, def: item.def, qtyDelta: 1, reason: `placed:${place}` });
  } else {
    p.ops.push({ k: "move", id: item.id, to: accountId, place });
    p.itemLog.push({ accountId, itemId: item.id, def: item.def, qtyDelta: 0, reason: `placed:${place}` });
  }
  return { result: "ok", plan: p };
}

export function planPickup(accountId: string, have: ItemView[], itemId: string): PlanResult<"missing" | "bags full" | "chest not empty"> {
  const item = have.find((i) => i.id === itemId);
  if (!item || !parseHomePlace(item.place)) return { result: "missing" };
  // The last storage barrel holds the chest: empty it first.
  if (pieceOf(item.def)?.use === "chest" && placedOf(have).filter((p) => p.piece.use === "chest").length === 1 && have.some((i) => isChestPlace(i.place))) {
    return { result: "chest not empty" };
  }
  const space = freeBagSpace(have);
  if (space < 0) return { result: "bags full" };
  const p = plan();
  p.ops.push({ k: "move", id: item.id, to: accountId, place: bagPlace(space) });
  p.itemLog.push({ accountId, itemId: item.id, def: item.def, qtyDelta: 0, reason: "picked_up" });
  return { result: "ok", plan: p };
}

export function planChestPut(accountId: string, have: ItemView[], itemId: string): PlanResult<"missing" | "chest full"> {
  const item = have.find((i) => i.id === itemId);
  if (!item || !isBagPlace(item.place)) return { result: "missing" };
  const used = new Set(have.filter((i) => isChestPlace(i.place)).map((i) => i.place));
  let slot = -1;
  for (let n = 0; n < HOUSE_CHEST_SIZE; n++) if (!used.has(chestPlace(n))) { slot = n; break; }
  if (slot < 0) return { result: "chest full" };
  const p = plan();
  p.ops.push({ k: "move", id: item.id, to: accountId, place: chestPlace(slot) });
  p.itemLog.push({ accountId, itemId: item.id, def: item.def, qtyDelta: 0, reason: "house_chest:in" });
  return { result: "ok", plan: p };
}

export function planChestTake(accountId: string, have: ItemView[], itemId: string): PlanResult<"missing" | "bags full"> {
  const item = have.find((i) => i.id === itemId);
  if (!item || !isChestPlace(item.place)) return { result: "missing" };
  const space = freeBagSpace(have);
  if (space < 0) return { result: "bags full" };
  const p = plan();
  p.ops.push({ k: "move", id: item.id, to: accountId, place: bagPlace(space) });
  p.itemLog.push({ accountId, itemId: item.id, def: item.def, qtyDelta: 0, reason: "house_chest:out" });
  return { result: "ok", plan: p };
}

/** Giving the house up: everything placed or in the chest goes to your parcels at the Trading Post. */
export function planMoveOut(accountId: string, have: ItemView[], parcel: string): PlanResult<"empty"> {
  const p = plan();
  for (const i of have) {
    if (!parseHomePlace(i.place) && !isChestPlace(i.place)) continue;
    p.ops.push({ k: "move", id: i.id, to: accountId, place: parcel });
    p.itemLog.push({ accountId, itemId: i.id, def: i.def, qtyDelta: 0, reason: "moved_out" });
  }
  return p.ops.length ? { result: "ok", plan: p } : { result: "empty" };
}
