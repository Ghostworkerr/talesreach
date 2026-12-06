import { guildChestPlace, isBagPlace, isGuildChestPlace, type ItemView } from "@talesreach/shared";
import { bagPlace, freeBagSpace } from "./inventory.js";
import type { PlanResult, TradePlan } from "./market.js";

/**
 * Task 3.6d: the guild hall chest. Its items belong to the guild's hidden vault account, in places
 * "gchest:N". Putting in and taking out move the item row between the member and the vault (same
 * id, nothing copied), inside one transaction with both accounts locked, logged on both sides.
 */
const plan = (): TradePlan => ({ ops: [], itemLog: [], coins: [] });

export function planGuildPut(memberId: string, mine: ItemView[], vaultId: string, vault: ItemView[], itemId: string, size: number, guildId: number): PlanResult<"missing" | "chest full"> {
  const item = mine.find((i) => i.id === itemId);
  if (!item || !isBagPlace(item.place)) return { result: "missing" };
  const used = new Set(vault.filter((i) => isGuildChestPlace(i.place)).map((i) => i.place));
  let slot = -1;
  for (let n = 0; n < size; n++) if (!used.has(guildChestPlace(n))) { slot = n; break; }
  if (slot < 0) return { result: "chest full" };
  const p = plan();
  p.ops.push({ k: "move", id: item.id, to: vaultId, place: guildChestPlace(slot) });
  p.itemLog.push({ accountId: memberId, itemId: item.id, def: item.def, qtyDelta: -item.qty, reason: `guild_chest_in:${guildId}` });
  p.itemLog.push({ accountId: vaultId, itemId: item.id, def: item.def, qtyDelta: item.qty, reason: `guild_chest_in:${memberId}` });
  return { result: "ok", plan: p };
}

export function planGuildTake(memberId: string, mine: ItemView[], vaultId: string, vault: ItemView[], itemId: string, guildId: number): PlanResult<"missing" | "bags full"> {
  const item = vault.find((i) => i.id === itemId);
  if (!item || !isGuildChestPlace(item.place)) return { result: "missing" };
  const space = freeBagSpace(mine);
  if (space < 0) return { result: "bags full" };
  const p = plan();
  p.ops.push({ k: "move", id: item.id, to: memberId, place: bagPlace(space) });
  p.itemLog.push({ accountId: vaultId, itemId: item.id, def: item.def, qtyDelta: -item.qty, reason: `guild_chest_out:${memberId}` });
  p.itemLog.push({ accountId: memberId, itemId: item.id, def: item.def, qtyDelta: item.qty, reason: `guild_chest_out:${guildId}` });
  return { result: "ok", plan: p };
}
