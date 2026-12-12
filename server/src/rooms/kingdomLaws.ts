import type { Client } from "@colyseus/core";
import { kingdomOfMap, policyFor } from "@talesreach/shared";
import { getAccountStore } from "../services.js";
import type { Account } from "../db/store.js";
import type { MonsterKind } from "../world/monsters.js";
import type { PlayerState } from "./WorldState.js";

/**
 * The kingdoms' own laws at work (docs/WORLDS_AND_KINGDOMS.md). Each kingdom's monarch sets its
 * law within bounds (shared/realm.ts KINGDOM_LAWS); here the game applies it in that kingdom's land:
 * - Thornmarch, hunter's bounty: a share of a beast's worth paid for every kill in Thornmarch.
 * - Emberfall, dragon-watch reward: coins for fire beasts brought down in Emberfall.
 * - Verdance, Wildkin sanctuary: befriending is easier in Verdance's groves.
 * Payments are logged rewards (a bounded faucet, like other NPC bounties).
 */

/** What a beast is "worth" for the hunter's bounty (the law is a percentage of this). */
const BOUNTY_BASE = 20;
/** Emberfall's fire beasts. */
const FIRE_BEASTS = new Set<MonsterKind>(["elder_wyrm", "rock_golem", "harpy", "cultist", "skeleton"]);

export interface LawHooks {
  player(sid: string): PlayerState | undefined;
  account(sid: string): Account | undefined;
  client(sid: string): Client | undefined;
  sendWallet(client: Client): Promise<unknown>;
}

export class KingdomLaws {
  constructor(private readonly h: LawHooks) {}

  /** Monsters downed: bounties where the law pays them. */
  async onKill(kind: MonsterKind, sids: string[]) {
    for (const sid of sids) {
      const p = this.h.player(sid);
      const account = this.h.account(sid);
      const client = this.h.client(sid);
      if (!p || !account || !client) continue;
      const k = kingdomOfMap(p.map);
      let coins = 0;
      let why = "";
      if (k === "thornmarch") {
        coins = Math.round((BOUNTY_BASE * policyFor(k, "huntBounty")) / 100);
        why = "hunter's bounty";
      } else if (k === "emberfall" && FIRE_BEASTS.has(kind)) {
        coins = Math.round(policyFor(k, "dragonWatch"));
        why = "dragon-watch reward";
      }
      if (coins <= 0) continue;
      const paid = await getAccountStore().reward(account.id, coins, `law:${k}:${kind}`).catch(() => null);
      if (paid === null) continue;
      client.send("notice", { text: `🪙 ${coins} — the ${why} of ${k === "thornmarch" ? "Thornmarch" : "Emberfall"}.` });
      await this.h.sendWallet(client);
    }
  }

  /** Verdance's sanctuary: how much easier befriending is here (1 = no help). */
  befriendBonus(sid: string): number {
    const p = this.h.player(sid);
    if (!p || kingdomOfMap(p.map) !== "verdance") return 1;
    return 1 + policyFor("verdance", "sanctuary") / 100;
  }
}
