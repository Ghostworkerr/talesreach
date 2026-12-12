import type { Client } from "@colyseus/core";
import { worldMap, worldTime, type GameMap } from "@talesreach/shared";
import { getAccountStore } from "../services.js";
import type { Account } from "../db/store.js";
import type { PlayerState } from "./WorldState.js";

/**
 * Treasure chests in generated regions and dungeons (docs/WORLDS_AND_KINGDOMS.md). The map marks
 * where they stand (`chest_<n>` points); what's inside is decided here, on the server, from the
 * place's danger. Each character can open each chest once per world day. Coins and items go
 * through the store (one logged transaction).
 */

const OPEN_RANGE = 26;

/** Loot by danger: [item, weight, min danger]. Server only. */
const LOOT: [string, number, number][] = [
  ["herbs", 6, 0], ["logs", 4, 0], ["stone", 4, 0], ["iron_ore", 5, 0], ["hide_scraps", 4, 0], ["healing_draught", 4, 0],
  ["leather", 4, 1], ["linen", 3, 1], ["wolf_fang", 3, 1], ["ancient_coin", 4, 1], ["stamina_tonic", 3, 1],
  ["iron_ingot", 3, 2], ["venom_sac", 2, 2], ["bone_dust", 3, 2], ["harpy_feather", 2, 3],
  ["frost_shard", 2, 4], ["cult_sigil", 2, 4], ["golem_core", 1, 5], ["grave_ring", 1, 5],
  ["sea_pearl", 1, 6], ["moonsilver_shard", 1, 7], ["serpent_scale", 1, 7], ["giant_tooth", 0.5, 9], ["dragon_scale", 0.4, 10],
];

export interface ChestHooks {
  account(sid: string): Account | undefined;
  player(sid: string): PlayerState | undefined;
  map(name: string): GameMap | undefined;
  reject(client: Client, reason: string): void;
  sendWallet(client: Client): Promise<unknown>;
  refreshInventory(sid: string): Promise<unknown>;
  notifyNear(map: string, x: number, y: number, type: string, msg: unknown): void;
  random?(): number;
}

export class Chests {
  /** "<accountId>|<map>|<chest>" → the world day it was opened. */
  private readonly opened = new Map<string, number>();
  private readonly busy = new Set<string>();

  constructor(private readonly h: ChestHooks) {}

  /** Is this a chest on the player's map? */
  isChest(sid: string, target: string): boolean {
    if (!/^chest_\d+$/.test(target)) return false;
    const p = this.h.player(sid);
    return !!p && !!this.h.map(p.map)?.points.some((q) => q.name === target);
  }

  async open(client: Client, target: string) {
    const sid = client.sessionId;
    const account = this.h.account(sid);
    const p = this.h.player(sid);
    if (!account || !p) return;
    const map = this.h.map(p.map);
    const pt = map?.points.find((q) => q.name === target);
    if (!pt) return this.h.reject(client, "no chest");
    if (Math.hypot(pt.x - p.x, pt.y - p.y) > OPEN_RANGE) return this.h.reject(client, "too far");
    const key = `${account.id}|${p.map}|${target}`;
    const day = worldTime(Date.now()).day;
    if (this.opened.get(key) === day) return this.h.reject(client, "chest empty");
    if (this.busy.has(sid)) return this.h.reject(client, "busy");
    this.busy.add(sid);
    try {
      const danger = Math.max(0, worldMap(p.map)?.danger ?? 0);
      const rnd = this.h.random ?? Math.random;
      const coins = Math.round(4 + danger * 6 + rnd() * (6 + danger * 4));
      const pool = LOOT.filter(([, , min]) => min <= danger);
      const total = pool.reduce((s, [, w]) => s + w, 0);
      const rolls = 1 + (danger >= 3 ? 1 : 0) + (danger >= 7 ? 1 : 0);
      const give: { def: string; qty: number }[] = [];
      for (let i = 0; i < rolls; i++) {
        let r = rnd() * total;
        for (const [def, w] of pool) {
          r -= w;
          if (r <= 0) {
            const had = give.find((g) => g.def === def);
            if (had) had.qty += 1;
            else give.push({ def, qty: 1 + (rnd() < 0.3 ? 1 : 0) });
            break;
          }
        }
      }
      const result = await getAccountStore().exchange(account.id, { give, coins, reason: `chest:${p.map}:${target}` });
      if (result !== "ok") return this.h.reject(client, result === "full" ? "bags full" : String(result));
      this.opened.set(key, day);
      client.send("chestLoot", { coins, items: give });
      client.send("itemsGained", { given: give, lost: [] });
      this.h.notifyNear(p.map, pt.x, pt.y, "chestOpened", { id: sid, chest: target });
      await this.h.sendWallet(client);
      await this.h.refreshInventory(sid);
    } finally {
      this.busy.delete(sid);
    }
  }
}
