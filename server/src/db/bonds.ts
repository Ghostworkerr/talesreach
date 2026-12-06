import { HOUSE_CHEST_SIZE, chestPlace, isBagPlace, isChestPlace, type ItemView } from "@talesreach/shared";
import { bagPlace, freeBagSpace } from "./inventory.js";
import { PARCEL_PLACE, type PlanResult, type TradePlan } from "./market.js";

/**
 * Task 3.7b: a married couple share the cottage's storage barrel. The barrel's items belong to the
 * cottage owner (places "hchest:N"); when the owner's spouse puts something in, the item row moves
 * to the owner's account; when they take something, it moves to theirs. Same id, nothing copied,
 * one transaction with both accounts locked, logged on both sides.
 */
const plan = (): TradePlan => ({ ops: [], itemLog: [], coins: [] });

export function planHouseholdPut(memberId: string, mine: ItemView[], ownerId: string, owner: ItemView[], itemId: string): PlanResult<"missing" | "chest full"> {
  const item = mine.find((i) => i.id === itemId);
  if (!item || !isBagPlace(item.place)) return { result: "missing" };
  const used = new Set(owner.filter((i) => isChestPlace(i.place)).map((i) => i.place));
  let slot = -1;
  for (let n = 0; n < HOUSE_CHEST_SIZE; n++) if (!used.has(chestPlace(n))) { slot = n; break; }
  if (slot < 0) return { result: "chest full" };
  const p = plan();
  p.ops.push({ k: "move", id: item.id, to: ownerId, place: chestPlace(slot) });
  p.itemLog.push({ accountId: memberId, itemId: item.id, def: item.def, qtyDelta: -item.qty, reason: `household_in:${ownerId}` });
  p.itemLog.push({ accountId: ownerId, itemId: item.id, def: item.def, qtyDelta: item.qty, reason: `household_in:${memberId}` });
  return { result: "ok", plan: p };
}

export function planHouseholdTake(memberId: string, mine: ItemView[], ownerId: string, owner: ItemView[], itemId: string): PlanResult<"missing" | "bags full"> {
  const item = owner.find((i) => i.id === itemId);
  if (!item || !isChestPlace(item.place)) return { result: "missing" };
  const space = freeBagSpace(mine);
  if (space < 0) return { result: "bags full" };
  const p = plan();
  p.ops.push({ k: "move", id: item.id, to: memberId, place: bagPlace(space) });
  p.itemLog.push({ accountId: ownerId, itemId: item.id, def: item.def, qtyDelta: -item.qty, reason: `household_out:${memberId}` });
  p.itemLog.push({ accountId: memberId, itemId: item.id, def: item.def, qtyDelta: item.qty, reason: `household_out:${ownerId}` });
  return { result: "ok", plan: p };
}

/** Ending a marriage: every other thing in the barrel (by slot) goes to the other spouse's parcels. */
export function planSplitChest(ownerId: string, owner: ItemView[], otherId: string): TradePlan {
  const p = plan();
  const chest = owner.filter((i) => isChestPlace(i.place)).sort((a, b) => slotOf(a.place) - slotOf(b.place));
  chest.forEach((item, n) => {
    if (n % 2 === 0) return;
    p.ops.push({ k: "move", id: item.id, to: otherId, place: PARCEL_PLACE });
    p.itemLog.push({ accountId: ownerId, itemId: item.id, def: item.def, qtyDelta: -item.qty, reason: `divorce_split:${otherId}` });
    p.itemLog.push({ accountId: otherId, itemId: item.id, def: item.def, qtyDelta: item.qty, reason: `divorce_split:${ownerId}` });
  });
  return p;
}

const slotOf = (place: string) => Number(place.split(":")[1] ?? 0);
