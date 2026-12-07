import type { Client } from "@colyseus/core";
import { WAYSTONES, WAYSTONE_CAST_MS, policy, WAYSTONE_RANGE, type ClientMessage, type GameMap } from "@talesreach/shared";
import { getAccountStore } from "../services.js";
import { treasury } from "../treasury.js";
import type { Account } from "../db/store.js";
import type { PlayerState } from "./WorldState.js";

export interface WaystoneHooks {
  maps: Record<string, GameMap>;
  account(sid: string): Account | undefined;
  client(sid: string): Client | undefined;
  player(sid: string): PlayerState | undefined;
  sessions(): string[];
  reject(client: Client, reason: string): void;
  sendWallet(client: Client): Promise<unknown>;
  /** Can't travel: Wanted, held, downed, or in a fight. */
  blocked(sid: string): string | null;
  /** Start the glow (false if busy). */
  cast(sid: string): boolean;
  travel(sid: string, map: string, spot: string): void;
  notifyNear(sid: string, type: string, msg: unknown): void;
}

/**
 * Waystones (owner request). Which ones each character has found is saved on the account. The
 * server notices when you walk near one; travel is only from a stone you're standing at, to one
 * you've found, and costs a small logged fee.
 */
export class Waystones {
  private readonly found = new Map<string, Set<string>>();
  private readonly casting = new Set<string>();

  constructor(private readonly h: WaystoneHooks) {}

  async join(sid: string) {
    const account = this.h.account(sid);
    if (!account) return;
    const list = await getAccountStore().waystones(account.id);
    this.found.set(sid, new Set(list));
    this.h.client(sid)?.send("waystones", { found: list });
  }

  leave(sid: string) {
    this.found.delete(sid);
    this.casting.delete(sid);
  }

  private stoneNear(p: PlayerState) {
    return WAYSTONES.find((w) => {
      if (w.map !== p.map) return false;
      const pt = this.h.maps[w.map]?.points.find((q) => q.name === w.point);
      return !!pt && Math.hypot(pt.x - p.x, pt.y - p.y) <= WAYSTONE_RANGE;
    });
  }

  /** Once a second: anyone standing by a stone they haven't found yet finds it. */
  update() {
    for (const sid of this.h.sessions()) {
      const p = this.h.player(sid);
      const mine = this.found.get(sid);
      if (!p || !mine) continue;
      const w = this.stoneNear(p);
      if (!w || mine.has(w.id)) continue;
      mine.add(w.id);
      const account = this.h.account(sid);
      if (account) void getAccountStore().addWaystone(account.id, w.id).catch(() => undefined);
      this.h.client(sid)?.send("waystoneFound", { id: w.id, found: [...mine] });
      this.h.notifyNear(sid, "attuned", { id: sid });
    }
  }

  async travel(client: Client, msg: ClientMessage<"waystoneTravel">) {
    const sid = client.sessionId;
    const p = this.h.player(sid);
    const account = this.h.account(sid);
    const mine = this.found.get(sid);
    if (!p || !account || !mine) return;
    const here = this.stoneNear(p);
    if (!here) return this.h.reject(client, "no waystone here");
    const dest = WAYSTONES.find((w) => w.id === msg.to)!;
    if (!mine.has(dest.id)) return this.h.reject(client, "waystone unknown");
    if (dest.id === here.id) return this.h.reject(client, "already here");
    const why = this.h.blocked(sid);
    if (why) return this.h.reject(client, why);
    if (this.casting.has(sid)) return this.h.reject(client, "busy");
    this.casting.add(sid);
    let scheduled = false;
    try {
      const paid = await getAccountStore().spend(account.id, policy.waystoneFee, `waystone:${dest.id}`);
      if (paid !== "ok") return this.h.reject(client, "not enough coins");
      void treasury().income(policy.waystoneFee, "toll", account.id).catch(() => undefined);
      await this.h.sendWallet(client);
      if (!this.h.cast(sid)) return this.h.reject(client, "busy");
      this.h.notifyNear(sid, "waystoneCast", { id: sid });
      scheduled = true;
      setTimeout(() => {
        this.casting.delete(sid);
        const still = this.h.player(sid);
        // Wanted or downed while glowing: the stone lets you go (the fee is the stone's).
        if (!still || this.h.blocked(sid)) return;
        this.h.travel(sid, dest.map, `${dest.point}_arrive`);
        this.h.notifyNear(sid, "waystoneArrive", { id: sid });
      }, WAYSTONE_CAST_MS);
    } finally {
      if (!scheduled) this.casting.delete(sid);
    }
  }
}
