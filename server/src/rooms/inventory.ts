import type { Client } from "@colyseus/core";
import { INTERACT_RANGE, ITEMS, type ClientMessage, type GameMap, type ItemView } from "@talesreach/shared";
import { getAccountStore } from "../services.js";
import type { Account } from "../db/store.js";
import type { Combat } from "./combat.js";
import type { PlayerState } from "./WorldState.js";

export interface InventoryHooks {
  account(sessionId: string): Account | undefined;
  client(sessionId: string): Client | undefined;
  player(sessionId: string): PlayerState | undefined;
  combat(): Combat | null;
  maps: Record<string, GameMap>;
  reject(client: Client, reason: string): void;
  sendWallet(client: Client): Promise<unknown>;
}

/** Anvils mend gear for anyone standing this close. */
export const ANVIL_RANGE = INTERACT_RANGE + 8;

/**
 * Bags and equipment (task 2.7). Clients ask to move, wear, throw away or mend items they own;
 * the store does each in one transaction (with a log entry), then the player gets their fresh
 * inventory and the fight code learns what they're wielding and wearing.
 */
export class Inventory {
  /** How many of each item every player carries (kept fresh on every refresh; for the quest arrow). */
  private readonly counts = new Map<string, Map<string, number>>();

  constructor(private readonly h: InventoryHooks) {}

  /** How many of an item this player carries, as of their last inventory update. */
  count(sid: string, def: string): number {
    return this.counts.get(sid)?.get(def) ?? 0;
  }

  forget(sid: string) {
    this.counts.delete(sid);
  }

  private remember(sid: string, items: ItemView[]) {
    const m = new Map<string, number>();
    for (const i of items) m.set(i.def, (m.get(i.def) ?? 0) + i.qty);
    this.counts.set(sid, m);
  }

  /** A player arrived: the starting kit (once), then their gear. */
  async join(sid: string) {
    const account = this.h.account(sid);
    if (!account) return;
    const store = getAccountStore();
    await store.starterKit(account.id);
    const items = await store.inventory(account.id);
    this.remember(sid, items);
    this.h.combat()?.setGear(sid, items);
  }

  /** Save wear from fighting (before anything reloads items, so it is never lost or undone). */
  async saveWear(sid: string, accountId = this.h.account(sid)?.id) {
    const wear = this.h.combat()?.takeWear(sid);
    if (accountId && wear && Object.keys(wear).length) await getAccountStore().wearItems(accountId, wear);
  }

  /** Fresh inventory to the owner, and gear to the fight code. */
  async refresh(sid: string): Promise<ItemView[]> {
    const account = this.h.account(sid);
    if (!account) return [];
    await this.saveWear(sid, account.id);
    const items = await getAccountStore().inventory(account.id);
    this.remember(sid, items);
    this.h.combat()?.setGear(sid, items);
    this.h.client(sid)?.send("inventory", { items });
    return items;
  }

  async request(client: Client) {
    await this.refresh(client.sessionId);
  }

  async move(client: Client, msg: ClientMessage<"moveItem">) {
    const account = this.h.account(client.sessionId);
    if (!account) return;
    if (this.h.combat()?.isDowned(client.sessionId)) return this.h.reject(client, "downed");
    await this.saveWear(client.sessionId, account.id);
    const result = await getAccountStore().moveItem(account.id, msg.id, msg.to);
    if (result !== "ok" && result !== "same") this.h.reject(client, result);
    await this.refresh(client.sessionId);
    if (result === "ok") client.send("sound", { name: typeof msg.to === "string" ? "cloth" : "select" });
  }

  async discard(client: Client, msg: ClientMessage<"discardItem">) {
    const account = this.h.account(client.sessionId);
    if (!account) return;
    await this.saveWear(client.sessionId, account.id);
    const result = await getAccountStore().discardItem(account.id, msg.id, msg.qty);
    if (result !== "ok") this.h.reject(client, result);
    await this.refresh(client.sessionId);
  }

  async repair(client: Client, msg: ClientMessage<"repairItem">) {
    const account = this.h.account(client.sessionId);
    const p = this.h.player(client.sessionId);
    if (!account || !p) return;
    const map = this.h.maps[p.map];
    const anvil = map?.points.find((pt) => pt.type === "anvil" && Math.hypot(pt.x - p.x, pt.y - p.y) <= ANVIL_RANGE);
    if (!anvil) return this.h.reject(client, "no anvil");
    await this.saveWear(client.sessionId, account.id);
    const { result, cost } = await getAccountStore().repairItem(account.id, msg.id);
    if (result === "poor") {
      this.h.reject(client, "poor");
      client.send("notice", { text: `Mending that costs ${cost} coins.` });
    } else if (result !== "ok") this.h.reject(client, result);
    else {
      client.send("repaired", { id: msg.id, cost });
      await this.h.sendWallet(client);
    }
    await this.refresh(client.sessionId);
  }

  /** A monster dropped things for this player: into their bags (what doesn't fit is lost). */
  async loot(sid: string, accountId: string, defs: string[], reason: string) {
    const grants = defs.filter((d) => ITEMS[d]).map((def) => ({ def, qty: 1 }));
    if (!grants.length) return;
    const { given, lost } = await getAccountStore().grantItems(accountId, grants, reason);
    const client = this.h.client(sid);
    if (!client || this.h.account(sid)?.id !== accountId) return;
    client.send("itemsGained", { given, lost });
    await this.refresh(sid);
  }
}
