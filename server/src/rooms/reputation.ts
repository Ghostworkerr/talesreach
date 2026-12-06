import type { Client } from "@colyseus/core";
import {
  FACTIONS, REP_MAX, REP_MIN, RENOWN_MAX, STANDINGS, emptyReputation, parseReputation, reputationTitles, reputationView, standingLevel, titleText,
  type FactionId, type Reputation,
} from "@talesreach/shared";
import { getAccountStore } from "../services.js";
import type { Account } from "../db/store.js";
import { DEEDS, type Deed, type DeedEffect } from "../world/reputation.js";
import type { PlayerState } from "./WorldState.js";

export interface ReputationHooks {
  account(sessionId: string): Account | undefined;
  client(sessionId: string): Client | undefined;
  player(sessionId: string): PlayerState | undefined;
  /** New titles earned (the skill sheet lists them). */
  titlesChanged?(sessionId: string): void;
  notifyNear(sessionId: string, type: string, msg: unknown): void;
}

/**
 * Reputation (task 3.3): standing with each town and faction, plus public Fame and Infamy. Loaded
 * when you join, changed only by deeds the server sees, saved now and then and when you leave.
 * Everyone can see your Fame and Infamy (they're on your character); your standings are yours.
 */
export class Reputations {
  private readonly reps = new Map<string, Reputation>();
  private readonly dirty = new Set<string>();

  constructor(private readonly h: ReputationHooks) {}

  async join(sid: string) {
    const account = this.h.account(sid);
    if (!account) return;
    const rep = parseReputation(await getAccountStore().reputation(account.id));
    this.reps.set(sid, rep);
    this.publish(sid, rep);
  }

  /** Someone left: returns what to save (or null if nothing changed). */
  leave(sid: string): string | null {
    const rep = this.reps.get(sid);
    this.reps.delete(sid);
    const changed = this.dirty.delete(sid);
    return rep && changed ? JSON.stringify(rep) : null;
  }

  async saveDirty() {
    const store = getAccountStore();
    for (const sid of [...this.dirty]) {
      const account = this.h.account(sid);
      const rep = this.reps.get(sid);
      this.dirty.delete(sid);
      if (account && rep) await store.saveReputation(account.id, JSON.stringify(rep)).catch(() => this.dirty.add(sid));
    }
  }

  of(sid: string): Reputation {
    return this.reps.get(sid) ?? emptyReputation();
  }

  /** Points with a town/faction (0 = neutral, also for someone unknown). */
  points(sid: string, faction: FactionId): number {
    return this.reps.get(sid)?.standing[faction] ?? 0;
  }

  /** Titles earned by reputation. */
  titles(sid: string): string[] {
    const rep = this.reps.get(sid);
    return rep ? reputationTitles(rep) : [];
  }

  /** Something worth remembering happened. */
  deed(sid: string, deed: Deed) {
    this.apply(sid, DEEDS[deed], deed);
  }

  /** Change reputation by an effect (deeds, and crimes later). */
  apply(sid: string, effect: DeedEffect, why = "") {
    const rep = this.reps.get(sid);
    const client = this.h.client(sid);
    if (!rep) return;
    const titlesBefore = new Set(reputationTitles(rep));
    const changes: { id: FactionId; name: string; delta: number; points: number; standing: string; rose: boolean; fell: boolean }[] = [];
    for (const [id, delta] of Object.entries(effect.standing ?? {}) as [FactionId, number][]) {
      const before = rep.standing[id] ?? 0;
      const after = Math.max(REP_MIN, Math.min(REP_MAX, before + delta));
      if (after === before) continue;
      rep.standing[id] = after;
      const lb = standingLevel(before);
      const la = standingLevel(after);
      changes.push({ id, name: FACTIONS[id].name, delta: after - before, points: after, standing: STANDINGS[la]!, rose: la > lb, fell: la < lb });
    }
    const fame = Math.max(0, Math.min(RENOWN_MAX, rep.fame + (effect.fame ?? 0))) - rep.fame;
    const infamy = Math.max(0, Math.min(RENOWN_MAX, rep.infamy + (effect.infamy ?? 0))) - rep.infamy;
    rep.fame += fame;
    rep.infamy += infamy;
    if (!changes.length && !fame && !infamy) return;
    this.dirty.add(sid);
    this.publish(sid, rep);
    const newTitles = reputationTitles(rep).filter((t) => !titlesBefore.has(t));
    client?.send("repGain", { why, changes, fame, infamy, newTitles: newTitles.map((t) => ({ id: t, text: titleText(t) })) });
    if (changes.some((c) => c.rose) || newTitles.length) this.h.notifyNear(sid, "repCheer", { id: sid });
    if (newTitles.length) this.h.titlesChanged?.(sid);
  }

  send(client: Client) {
    client.send("reputation", reputationView(this.of(client.sessionId)));
  }

  /** Fame and Infamy are public: they ride on the character for everyone to see. */
  private publish(sid: string, rep: Reputation) {
    const p = this.h.player(sid);
    if (!p) return;
    p.fame = rep.fame;
    p.infamy = rep.infamy;
  }
}
