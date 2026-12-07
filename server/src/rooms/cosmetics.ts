import type { Client } from "@colyseus/core";
import {
  AD_REWARDS_PER_DAY, COSMETIC_EMOTES, ageGroup, isCosmetic, nextCosmetic,
  type CosmeticId, type CosmeticsView, type EmoteId,
} from "@talesreach/shared";
import type { Account } from "../db/store.js";
import { getAccountStore } from "../services.js";

export interface CosmeticsHooks {
  account(sid: string): Account | undefined;
  reject(client: Client, reason: string): void;
  /** Show an emote to everyone near this player. */
  showEmote(sid: string, id: EmoteId): void;
  now?(): number;
}

interface Saved {
  unlocked: CosmeticId[];
  /** UTC day ("2026-12-07") and rewards taken on it. */
  day: string;
  today: number;
}

export function parseCosmetics(raw: string | null | undefined): Saved {
  const out: Saved = { unlocked: [], day: "", today: 0 };
  try {
    const v = JSON.parse(raw || "{}") as Partial<Saved>;
    if (Array.isArray(v.unlocked)) out.unlocked = COSMETIC_EMOTES.filter((c) => v.unlocked!.includes(c));
    if (typeof v.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.day)) out.day = v.day;
    if (Number.isInteger(v.today) && v.today! >= 0) out.today = Math.min(v.today!, AD_REWARDS_PER_DAY);
  } catch {
    /* start fresh */
  }
  return out;
}

const keyOf = (accountId: string) => `cosmetics:${accountId}`;

/**
 * Task 5.3: emotes and the cosmetics earned by opt-in rewarded videos on portals like CrazyGames.
 * The server can't see the video itself, so a reward is only ever cosmetic, at most
 * AD_REWARDS_PER_DAY a day, never for minor accounts, and never tradeable.
 */
export class Cosmetics {
  private readonly saved = new Map<string, Saved>();
  private readonly busy = new Set<string>();

  constructor(private readonly h: CosmeticsHooks) {}

  private today() {
    return new Date(this.h.now?.() ?? Date.now()).toISOString().slice(0, 10);
  }

  private async get(accountId: string): Promise<Saved> {
    let s = this.saved.get(accountId);
    if (!s) {
      s = parseCosmetics(await getAccountStore().meta(keyOf(accountId)));
      this.saved.set(accountId, s);
    }
    if (s.day !== this.today()) {
      s.day = this.today();
      s.today = 0;
    }
    return s;
  }

  forget(accountId: string) {
    this.saved.delete(accountId);
  }

  private view(account: Account, s: Saved): CosmeticsView {
    const adsOk = ageGroup(account.dob) === "adult";
    return { unlocked: [...s.unlocked], adsLeft: adsOk ? AD_REWARDS_PER_DAY - s.today : 0, adsOk };
  }

  async send(client: Client) {
    const account = this.h.account(client.sessionId);
    if (!account) return;
    client.send("cosmetics", this.view(account, await this.get(account.id)));
  }

  async emote(client: Client, id: EmoteId) {
    const account = this.h.account(client.sessionId);
    if (!account) return;
    if (isCosmetic(id) && !(await this.get(account.id)).unlocked.includes(id)) return this.h.reject(client, "emote locked");
    this.h.showEmote(client.sessionId, id);
  }

  /** A rewarded video finished: unlock the next cosmetic. */
  async adReward(client: Client) {
    const account = this.h.account(client.sessionId);
    if (!account) return;
    if (ageGroup(account.dob) !== "adult") return this.h.reject(client, "ads minor");
    if (this.busy.has(account.id)) return this.h.reject(client, "ad limit");
    this.busy.add(account.id);
    try {
      const s = await this.get(account.id);
      if (s.today >= AD_REWARDS_PER_DAY) return this.h.reject(client, "ad limit");
      const next = nextCosmetic(s.unlocked);
      if (!next) return this.h.reject(client, "ads all");
      s.unlocked.push(next);
      s.today++;
      await getAccountStore().saveMeta(keyOf(account.id), JSON.stringify(s));
      client.send("adReward", { id: next });
      client.send("cosmetics", this.view(account, s));
    } finally {
      this.busy.delete(account.id);
    }
  }
}
