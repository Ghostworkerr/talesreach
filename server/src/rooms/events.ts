import type { Client } from "@colyseus/core";
import {
  FESTIVALS, ITEMS, RARE_CHANCE, RARE_EVENTS, RARE_EVENT_IDS, RARE_ROLL_MS, festivalAt, pickRareEvent, upcomingFestivals,
  type CalendarView, type FestivalDate, type RareEventId, type SkillId,
} from "@talesreach/shared";
import type { Account } from "../db/store.js";
import { getAccountStore, news } from "../services.js";

export interface EventsHooks {
  broadcast(type: string, msg: unknown): void;
  client(sid: string): Client | undefined;
  account(sid: string): Account | undefined;
  reject(client: Client, reason: string): void;
  nearBoard(sid: string): boolean;
  refreshInventory(sid: string): Promise<unknown>;
  /** Ashmaw (or any world boss) wakes now if it's sleeping. */
  wakeBoss(): void;
  now?(): number;
  random?(): number;
}

interface Saved {
  rare: { id: RareEventId; until: number } | null;
  lastRoll: number;
  /** The festival last announced ("id:startsAt"), and who has collected its gift. */
  festival: string;
  gifts: string[];
}
const META_KEY = "worldEvents";

export function parseEvents(raw: string | null | undefined): Saved {
  const out: Saved = { rare: null, lastRoll: 0, festival: "", gifts: [] };
  try {
    const v = JSON.parse(raw || "{}") as Partial<Saved>;
    if (v.rare && RARE_EVENT_IDS.includes(v.rare.id) && Number.isFinite(v.rare.until)) out.rare = { id: v.rare.id, until: Number(v.rare.until) };
    if (Number.isFinite(v.lastRoll)) out.lastRoll = Number(v.lastRoll);
    if (typeof v.festival === "string" && v.festival.length < 80) out.festival = v.festival;
    if (Array.isArray(v.gifts)) out.gifts = v.gifts.filter((g): g is string => typeof g === "string").slice(0, 100_000);
  } catch {
    /* start fresh */
  }
  return out;
}

const keyOf = (f: FestivalDate) => `${f.id}:${f.startsAt}`;

/**
 * Task 5.2: festivals and rare world events. The server keeps the calendar, announces each
 * festival and event to everyone (and the Herald), hands out festival gifts once per character,
 * and tells the other systems what bonuses are running.
 */
export class WorldEvents {
  private s: Saved = parseEvents(null);
  private loaded = false;
  private readonly claiming = new Set<string>();

  constructor(private readonly h: EventsHooks) {}

  private now() {
    return this.h.now?.() ?? Date.now();
  }

  async load() {
    this.s = parseEvents(await getAccountStore().meta(META_KEY));
    this.loaded = true;
  }

  private async save() {
    await getAccountStore().saveMeta(META_KEY, JSON.stringify(this.s));
  }

  /** The rare event running now, if any. */
  rare(now = this.now()): RareEventId | null {
    return this.s.rare && this.s.rare.until > now ? this.s.rare.id : null;
  }

  active(id: RareEventId): boolean {
    return this.rare() === id;
  }

  /** Practice multiplier for a skill right now (festival × rare event). */
  xpMult(skill: SkillId, now = this.now()): number {
    const f = festivalAt(now);
    const r = this.rare(now);
    return (f ? (FESTIVALS[f.id].xp[skill] ?? 1) : 1) * (r ? RARE_EVENTS[r].xpAll : 1);
  }

  growthMult(now = this.now()): number {
    const f = festivalAt(now);
    return f ? FESTIVALS[f.id].growth : 1;
  }

  /** What shops pay for this thing, as a multiple. */
  sellMult(def: string, now = this.now()): number {
    const f = festivalAt(now);
    return f && ITEMS[def]?.kind === "food" ? FESTIVALS[f.id].sellFood : 1;
  }

  /** Check the calendar (a few times a minute): announce festivals, start and end rare events. */
  async tick() {
    if (!this.loaded) return;
    const now = this.now();
    let dirty = false;
    const f = festivalAt(now);
    if (f && this.s.festival !== keyOf(f)) {
      this.s.festival = keyOf(f);
      this.s.gifts = [];
      dirty = true;
      const def = FESTIVALS[f.id];
      this.h.broadcast("worldEvent", { kind: "festival", id: f.id, name: def.name, icon: def.icon, blurb: def.blurb, endsAt: f.endsAt });
      void news().post("festival", [], () => `${def.icon} ${def.name} has begun! ${def.blurb}`);
    }
    if (this.s.rare && this.s.rare.until <= now) {
      const ended = RARE_EVENTS[this.s.rare.id];
      this.s.rare = null;
      dirty = true;
      this.h.broadcast("worldEvent", { kind: "rareEnd", id: ended.id, name: ended.name, icon: ended.icon });
    }
    if (!this.s.rare && now - this.s.lastRoll >= RARE_ROLL_MS) {
      this.s.lastRoll = now;
      dirty = true;
      const random = this.h.random ?? Math.random;
      if (random() < RARE_CHANCE) this.startRare(pickRareEvent(random()), now);
    }
    if (dirty) await this.save();
  }

  /** Begin a rare event (the roll, or tests). */
  startRare(id: RareEventId, now = this.now()) {
    const def = RARE_EVENTS[id];
    this.s.rare = { id, until: now + def.ms };
    this.h.broadcast("worldEvent", { kind: "rare", id, name: def.name, icon: def.icon, blurb: def.blurb, endsAt: now + def.ms });
    void news().post("event", [], () => `${def.icon} ${def.name}! ${def.blurb}`);
    if (id === "dragon_sighting") this.h.wakeBoss();
    // Remember it, so a restart doesn't forget the plague or the dragon.
    void this.save().catch(() => undefined);
  }

  view(accountId: string, now = this.now()): CalendarView {
    const f = festivalAt(now);
    const r = this.rare(now);
    return {
      festival: f ? { ...f, name: FESTIVALS[f.id].name, icon: FESTIVALS[f.id].icon, blurb: FESTIVALS[f.id].blurb, gift: FESTIVALS[f.id].gift, giftTaken: this.s.festival === keyOf(f) && this.s.gifts.includes(accountId) } : null,
      upcoming: upcomingFestivals(now, 5).filter((u) => !f || u.startsAt !== f.startsAt).slice(0, 4).map((u) => ({ ...u, name: FESTIVALS[u.id].name, icon: FESTIVALS[u.id].icon })),
      rare: r ? { id: r, name: RARE_EVENTS[r].name, icon: RARE_EVENTS[r].icon, blurb: RARE_EVENTS[r].blurb, endsAt: this.s.rare!.until } : null,
    };
  }

  send(client: Client) {
    const account = this.h.account(client.sessionId);
    if (account) client.send("calendar", this.view(account.id));
  }

  /** Collect this festival's gift at a quest board: once per character per festival. */
  async gift(client: Client) {
    const sid = client.sessionId;
    const account = this.h.account(sid);
    if (!account) return;
    const f = festivalAt(this.now());
    if (!f || this.s.festival !== keyOf(f)) return this.h.reject(client, "no festival");
    if (!this.h.nearBoard(sid)) return this.h.reject(client, "too far");
    // Mark it taken before any await, so two quick taps can't both collect.
    if (this.s.gifts.includes(account.id) || this.claiming.has(account.id)) return this.h.reject(client, "gift taken");
    this.claiming.add(account.id);
    try {
      this.s.gifts.push(account.id);
      await this.save();
      const { given, lost } = await getAccountStore().grantItems(account.id, FESTIVALS[f.id].gift, `festival:${f.id}`);
      client.send("itemsGained", { given, lost });
      client.send("festivalGift", { id: f.id, name: FESTIVALS[f.id].name, icon: FESTIVALS[f.id].icon });
      await this.h.refreshInventory(sid);
      this.send(client);
    } finally {
      this.claiming.delete(account.id);
    }
  }
}
