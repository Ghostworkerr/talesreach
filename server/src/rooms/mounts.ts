import type { Client } from "@colyseus/core";
import {
  INDOOR_MAPS, MOUNTS, RIDING_XP_DISTANCE, STABLE_MOUNTS, mountCastMs, mountSpeed, parseStable,
  type ClientMessage, type MountKind, type StableData,
} from "@talesreach/shared";
import { getAccountStore } from "../services.js";
import type { Account } from "../db/store.js";
import type { PlayerState } from "./WorldState.js";

export interface MountHooks {
  account(sid: string): Account | undefined;
  client(sid: string): Client | undefined;
  player(sid: string): PlayerState | undefined;
  sessions(): string[];
  reject(client: Client, reason: string): void;
  sendWallet(client: Client): Promise<unknown>;
  /** Standing by someone who keeps a stable. */
  nearStable(client: Client): boolean;
  /** Why you can't get in the saddle right now (downed, jailed, in a fight, sitting…), or null. */
  blocked(sid: string): string | null;
  /** Start the hop-on (false if busy). */
  cast(sid: string, ms: number): boolean;
  ridingLevel(sid: string): number;
  practise(sid: string, amount: number): void;
  /** Speed changed: refresh the shared walking speed. */
  speedChanged(sid: string): void;
  notifyNear(sid: string, type: string, msg: unknown): void;
  /** When this player last took a hit (epoch ms, 0 = never). */
  lastHitAt(sid: string): number;
  /** Wildkin grown big enough to ride (from the Wildkin module). */
  rideableKin?(sid: string): MountKind[];
}

/** Actions that throw you out of the saddle. Walking and "" keep you up; so does the hop-on itself. */
const KEEPS_YOU_UP = new Set(["", "mounting"]);

/**
 * Mounts (docs/MOUNTS_AND_KIN.md). Owned mounts live in the account's stable JSON; who is riding
 * what is `PlayerState.mount`, so everyone sees it. The server decides speed and every reason you
 * get down; nothing about riding is ever taken from the client.
 */
export class Mounts {
  private readonly stables = new Map<string, StableData>();
  private readonly casting = new Set<string>();
  private readonly ridden = new Map<string, number>();
  private readonly mountedAt = new Map<string, number>();

  constructor(private readonly h: MountHooks) {}

  async join(sid: string) {
    const account = this.h.account(sid);
    if (!account) return;
    this.stables.set(sid, parseStable(await getAccountStore().stable(account.id)));
    this.h.client(sid)?.send("mounts", { owned: this.owned(sid) });
  }

  leave(sid: string) {
    this.stables.delete(sid);
    this.casting.delete(sid);
    this.ridden.delete(sid);
    this.mountedAt.delete(sid);
  }

  /** The character's stable in memory (shared with the Wildkin module). */
  stableOf(sid: string): StableData | undefined {
    return this.stables.get(sid);
  }

  /** Tell the client which mounts it can ride now (a Wildkin grew up). */
  sendOwned(sid: string) {
    this.h.client(sid)?.send("mounts", { owned: this.owned(sid) });
  }

  /** Mounts this character may ride: bought ones and grown Wildkin. */
  owned(sid: string): MountKind[] {
    const bought = this.stables.get(sid)?.mounts ?? [];
    return [...new Set([...bought, ...(this.h.rideableKin?.(sid) ?? [])])];
  }

  /** How much faster you go right now (1 on foot). */
  speedFactor(sid: string): number {
    const p = this.h.player(sid);
    const kind = p?.mount as MountKind | undefined;
    if (!kind || !(kind in MOUNTS)) return 1;
    return mountSpeed(kind, this.h.ridingLevel(sid));
  }

  /** The stable's wares and what you own (Marta's stable). */
  open(client: Client) {
    if (!this.h.nearStable(client)) return this.h.reject(client, "too far");
    this.sendStable(client);
  }

  sendStable(client: Client) {
    const sid = client.sessionId;
    client.send("stable", {
      owned: this.owned(sid),
      forSale: STABLE_MOUNTS.map((k) => ({ kind: k, price: MOUNTS[k].price })),
      riding: this.h.player(sid)?.mount ?? "",
    });
  }

  async buy(client: Client, msg: ClientMessage<"buyMount">) {
    const sid = client.sessionId;
    const account = this.h.account(sid);
    const st = this.stables.get(sid);
    if (!account || !st) return;
    if (!this.h.nearStable(client)) return this.h.reject(client, "too far");
    const def = MOUNTS[msg.kind];
    if (!def.price) return this.h.reject(client, "not for sale");
    if (this.casting.has(sid)) return this.h.reject(client, "busy");
    this.casting.add(sid);
    try {
      const res = await getAccountStore().buyMount(account.id, msg.kind, def.price);
      if (res === "owned") return this.h.reject(client, "already owned");
      if (res !== "ok") return this.h.reject(client, "not enough coins");
      if (!st.mounts.includes(msg.kind)) st.mounts.push(msg.kind);
      await this.h.sendWallet(client);
      client.send("mountBought", { kind: msg.kind });
      this.sendStable(client);
    } finally {
      this.casting.delete(sid);
    }
  }

  mountUp(client: Client, msg: ClientMessage<"mountUp">) {
    const sid = client.sessionId;
    const p = this.h.player(sid);
    if (!p) return;
    if (!this.owned(sid).includes(msg.kind)) return this.h.reject(client, "not your mount");
    if (p.mount) return this.h.reject(client, "already riding");
    if (INDOOR_MAPS.includes(p.map)) return this.h.reject(client, "indoors");
    const why = this.h.blocked(sid);
    if (why) return this.h.reject(client, why);
    if (this.casting.has(sid)) return this.h.reject(client, "busy");
    const ms = mountCastMs(this.h.ridingLevel(sid));
    if (!this.h.cast(sid, ms)) return this.h.reject(client, "busy");
    this.casting.add(sid);
    const at = { x: p.x, y: p.y, map: p.map };
    this.h.notifyNear(sid, "mounting", { id: sid, kind: msg.kind });
    setTimeout(() => {
      this.casting.delete(sid);
      const still = this.h.player(sid);
      // Moved, changed map, got hurt or blocked while climbing on: no ride.
      if (!still || still.map !== at.map || Math.hypot(still.x - at.x, still.y - at.y) > 4 || this.h.blocked(sid)) return;
      if (INDOOR_MAPS.includes(still.map) || still.mount) return;
      still.mount = msg.kind;
      this.mountedAt.set(sid, Date.now());
      this.h.speedChanged(sid);
      this.h.notifyNear(sid, "mounted", { id: sid, kind: msg.kind });
    }, ms);
  }

  /** Get down by choice. */
  mountDown(client: Client) {
    if (!this.h.player(client.sessionId)?.mount) return this.h.reject(client, "not riding");
    this.dismount(client.sessionId, "chose");
  }

  /** Off the mount (asked, hit, attacked, went inside…). */
  dismount(sid: string, why: string) {
    const p = this.h.player(sid);
    if (!p?.mount) return;
    p.mount = "";
    this.mountedAt.delete(sid);
    this.h.speedChanged(sid);
    this.h.notifyNear(sid, "dismounted", { id: sid, why });
  }

  /** Every ridden step: practice for Riding, and a check that nothing threw you off. */
  rode(sid: string, distance: number) {
    this.check(sid);
    if (!this.h.player(sid)?.mount || !(distance > 0)) return;
    const total = (this.ridden.get(sid) ?? 0) + distance;
    const points = Math.floor(total / RIDING_XP_DISTANCE);
    this.ridden.set(sid, total - points * RIDING_XP_DISTANCE);
    if (points > 0) {
      const before = this.h.ridingLevel(sid);
      this.h.practise(sid, points);
      if (this.h.ridingLevel(sid) !== before) this.h.speedChanged(sid);
    }
  }

  /** Thrown off: hurt, swinging, casting, sitting, downed, jailed, or indoors. */
  check(sid: string) {
    const p = this.h.player(sid);
    if (!p?.mount) return;
    if (this.h.lastHitAt(sid) > (this.mountedAt.get(sid) ?? 0)) return this.dismount(sid, "hit");
    if (!KEEPS_YOU_UP.has(p.action)) return this.dismount(sid, p.action);
    if (INDOOR_MAPS.includes(p.map) || p.jailed || p.downedUntil > 0) return this.dismount(sid, "place");
  }

  /** Several times a second from the room: nobody keeps riding after something threw them off. */
  update() {
    for (const sid of this.h.sessions()) this.check(sid);
  }
}
