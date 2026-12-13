import type { Client } from "@colyseus/core";
import {
  COURT_HEARTS, DIVORCE_HEARTS, FRIEND_DAY_MS, GIFT_GAIN, HEART, ITEMS, MAX_HEARTS, OFFICIANT, PROPOSE_HEARTS, QUEST_GAIN, RING_ITEM, SPOUSE_NOTE_MS, TALK_GAIN, VILLAGERS, WEDDING_FEE,
  ageGroup, clampFriendship, hearts, isGiftableId, isSuitorId, isVillager,
  type ClientMessage, type GiftTaste, type HeartsView, type RomanceStatus,
} from "@talesreach/shared";
import { getAccountStore, news } from "../services.js";
import type { Account } from "../db/store.js";
import type { DialogOption } from "../world/dialogue.js";
import { COURTING_HELLO, SPOUSE_HELLO, spouseNote, tasteOf, tastesFor } from "../world/romance.js";
import type { PlayerState } from "./WorldState.js";

export interface RomanceHooks {
  account(sid: string): Account | undefined;
  client(sid: string): Client | undefined;
  player(sid: string): PlayerState | undefined;
  reject(client: Client, reason: string): void;
  /** Standing beside this NPC? */
  near(client: Client, npc: string): boolean;
  npc(id: string): { name: string; title: string; frame: number } | undefined;
  ownsHouse(accountId: string): Promise<boolean>;
  sendWallet(client: Client): Promise<unknown>;
  refreshInventory(sid: string): Promise<unknown>;
  notifyNear(sid: string, type: string, msg: unknown): void;
  broadcast(type: string, msg: unknown): void;
  /** Quests you finished for them, newest first (for the spouse's notes). */
  helped?(sid: string, npc: string): string[];
  /** Married to another player (task 3.7b): no villager romance. */
  playerMarried?(sid: string): boolean;
  /**
   * Beyond the twelve (the towns' families, the capitals' folk): may this player court this one?
   * "ok", or why not ("not courtable": a child, an elder, the Watch…; "spoken for": already
   * partnered in the society). Without this hook only the twelve can be courted.
   */
  suitor?(sid: string, npc: string): "ok" | "not courtable" | "spoken for";
  /** Can this villager take a gift at all (never a child)? */
  giftable?(npc: string): boolean;
  /** The society hears of it: courting, engaged, wed (tie) or parted (untie). */
  tie?(sid: string, npc: string, kind: "courting" | "betrothed" | "spouse"): void;
  untie?(sid: string, npc: string): void;
  /** A gift was given (the villager's opinion of you changes). */
  gave?(sid: string, npc: string, taste: GiftTaste): void;
  now?(): number;
}

/** What's saved per character. */
interface RomanceData {
  /** Friendship points per villager (the twelve, and other grown-up townsfolk you've befriended). */
  f: Record<string, number>;
  /** When you last chatted with / gave a gift to each. */
  talk: Record<string, number>;
  gift: Record<string, number>;
  /** Gift tastes you've discovered: item ids they loved / liked / disliked. */
  seen: Record<string, { l: string[]; k: string[]; d: string[] }>;
  court: string;
  engaged: string;
  spouse: string;
  since: number;
  /** When the spouse last left a note. */
  note: number;
}

const empty = (): RomanceData => ({ f: {}, talk: {}, gift: {}, seen: {}, court: "", engaged: "", spouse: "", since: 0, note: 0 });
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x in ITEMS).slice(0, 30) : []);
const who = (v: unknown): string => (typeof v === "string" && isSuitorId(v) ? v : "");
/** How many villagers beyond the twelve one character keeps track of. */
export const MAX_FOLK = 40;
const isFolk = (id: string) => !isVillager(id) && isGiftableId(id);

/** Read saved data, keeping only what makes sense (never trust old or odd JSON). */
export function parseRomance(json: string): RomanceData {
  const out = empty();
  let raw: Record<string, unknown>;
  try {
    raw = json ? (JSON.parse(json) as Record<string, unknown>) : {};
  } catch {
    return out;
  }
  if (!raw || typeof raw !== "object") return out;
  const rf = raw.f && typeof raw.f === "object" ? (raw.f as Record<string, unknown>) : {};
  const folk = Object.keys(rf).filter(isFolk).slice(0, MAX_FOLK);
  for (const v of [...VILLAGERS, ...folk]) {
    const f = num(rf[v]);
    if (f) out.f[v] = clampFriendship(f);
    const t = num((raw.talk as Record<string, unknown> | undefined)?.[v]);
    if (t) out.talk[v] = t;
    const g = num((raw.gift as Record<string, unknown> | undefined)?.[v]);
    if (g) out.gift[v] = g;
    const s = (raw.seen as Record<string, { l?: unknown; k?: unknown; d?: unknown }> | undefined)?.[v];
    if (s) out.seen[v] = { l: ids(s.l), k: ids(s.k), d: ids(s.d) };
  }
  out.court = who(raw.court);
  out.engaged = who(raw.engaged);
  out.spouse = who(raw.spouse);
  out.since = num(raw.since);
  out.note = num(raw.note);
  // Only one romance at a time.
  if (out.spouse) out.court = out.engaged = "";
  else if (out.engaged) out.court = "";
  return out;
}


/**
 * Task 3.7a: friendship with villagers, courting, weddings and an NPC spouse. The client only
 * asks ("give this to Marta", "propose"); every rule — distance, hearts, age, the ring, the house,
 * the fee — is checked here. Romance is for adult accounts only.
 *
 * Beyond the twelve named villagers, an adult may befriend and court the grown-up townsfolk of the
 * towns' families and the capitals (never children, elders, the Watch, stewards or merchants), as
 * long as they're single in the society (rooms hook `suitor`). Those are each one person's: once
 * you court one, the society knows they're spoken for.
 */
export class Romance {
  private readonly data = new Map<string, RomanceData>();
  private readonly adult = new Map<string, boolean>();

  constructor(private readonly h: RomanceHooks) {}

  private now() {
    return this.h.now?.() ?? Date.now();
  }

  async load(sid: string) {
    const account = this.h.account(sid);
    if (!account) return;
    const d = parseRomance(await getAccountStore().romance(account.id));
    const adult = ageGroup(account.dob) === "adult";
    // Safety: a minor account never carries a romance, whatever was saved.
    if (!adult) d.court = d.engaged = d.spouse = "";
    this.data.set(sid, d);
    this.adult.set(sid, adult);
    // The society remembers who's spoken for (in case its last save was missed).
    const mine = d.spouse || d.engaged || d.court;
    if (mine && !isVillager(mine)) this.h.tie?.(sid, mine, d.spouse ? "spouse" : d.engaged ? "betrothed" : "courting");
    this.showSpouse(sid);
    await this.dailyNote(sid);
  }

  leave(sid: string) {
    this.data.delete(sid);
    this.adult.delete(sid);
  }

  private async save(sid: string) {
    const account = this.h.account(sid);
    const d = this.data.get(sid);
    if (account && d) await getAccountStore().saveRomance(account.id, JSON.stringify(d));
  }

  private showSpouse(sid: string) {
    const p = this.h.player(sid);
    const d = this.data.get(sid);
    if (!p) return;
    if (d?.spouse) p.spouse = this.h.npc(d.spouse)?.name ?? "";
    else if (!this.h.playerMarried?.(sid)) p.spouse = "";
  }

  private status(d: RomanceData, v: string): RomanceStatus {
    return d.spouse === v ? "spouse" : d.engaged === v ? "engaged" : d.court === v ? "courting" : "friend";
  }

  /** Can this villager be befriended (hearts, gifts) at all? The twelve, or grown-up townsfolk who exist here. */
  private befriendable(npc: string): boolean {
    if (isVillager(npc)) return true;
    return isGiftableId(npc) && !!this.h.npc(npc) && (this.h.giftable?.(npc) ?? false);
  }

  /** Married or engaged to a villager. */
  bound(sid: string): boolean {
    const d = this.data.get(sid);
    return !!d && (!!d.spouse || !!d.engaged);
  }

  heartsOf(sid: string, npc: string): number {
    return hearts(this.data.get(sid)?.f[npc] ?? 0);
  }

  private gain(d: RomanceData, v: string, n: number) {
    d.f[v] = clampFriendship((d.f[v] ?? 0) + n);
    // Keep the list of townsfolk you know short: the faintest acquaintance is forgotten first.
    const folk = Object.keys(d.f).filter((k) => !isVillager(k));
    if (folk.length > MAX_FOLK) {
      const keep = new Set([d.court, d.engaged, d.spouse, v]);
      const weakest = folk.filter((k) => !keep.has(k)).sort((a, b) => (d.f[a] ?? 0) - (d.f[b] ?? 0))[0];
      if (weakest) {
        delete d.f[weakest];
        delete d.talk[weakest];
        delete d.gift[weakest];
        delete d.seen[weakest];
      }
    }
  }

  /** A chat: a little friendship, once a day per villager. */
  talked(sid: string, npc: string) {
    const d = this.data.get(sid);
    if (!d || !this.befriendable(npc)) return;
    const now = this.now();
    if (now - (d.talk[npc] ?? 0) < FRIEND_DAY_MS) return;
    d.talk[npc] = now;
    this.gain(d, npc, TALK_GAIN);
    void this.save(sid).catch(() => undefined);
  }

  /** Finished a quest for them. */
  helped(sid: string, npc: string) {
    const d = this.data.get(sid);
    if (!d || !this.befriendable(npc)) return;
    this.gain(d, npc, QUEST_GAIN);
    void this.save(sid).catch(() => undefined);
  }

  /** A first word in their greeting when you're courting or married. */
  hello(sid: string, npc: string): string {
    const d = this.data.get(sid);
    if (!d || !npc) return "";
    const day = Math.floor(this.now() / 3_600_000);
    if (d.spouse === npc) return SPOUSE_HELLO[day % SPOUSE_HELLO.length]!;
    if (d.court === npc || d.engaged === npc) return COURTING_HELLO[day % COURTING_HELLO.length]!;
    return "";
  }

  /** May this adult court this villager (beyond the hearts)? "ok" or the refusal. */
  private courtCheck(sid: string, npc: string): string {
    if (isVillager(npc)) return "ok";
    if (!isSuitorId(npc) || !this.h.suitor) return "not courtable";
    return this.h.suitor(sid, npc);
  }

  /** The friendship and romance choices in a villager's (or Sister Ama's) conversation. */
  options(sid: string, npc: string): DialogOption[] {
    const d = this.data.get(sid);
    if (!d) return [];
    const out: DialogOption[] = [];
    const adult = this.adult.get(sid) === true;
    if (npc === OFFICIANT && adult && d.engaged) {
      out.push({ id: `romance:wed:${d.engaged}`, label: `💒 Hold our wedding — ${this.h.npc(d.engaged)?.name ?? "my betrothed"} and me (${WEDDING_FEE} coins)` });
      return out;
    }
    if (!this.befriendable(npc)) return out;
    if (this.now() - (d.gift[npc] ?? 0) >= FRIEND_DAY_MS) out.push({ id: `gift:${npc}`, label: "💝 Give a gift…" });
    if (!adult || !isSuitorId(npc)) return out;
    const h = hearts(d.f[npc] ?? 0);
    const name = this.h.npc(npc)?.name ?? "them";
    if (d.spouse === npc) out.push({ id: `romance:divorce:${npc}`, label: "💔 End our marriage…" });
    else if (!d.spouse && !d.engaged && !d.court && h >= COURT_HEARTS && !this.h.playerMarried?.(sid) && this.courtCheck(sid, npc) === "ok") out.push({ id: `romance:court:${npc}`, label: `🌹 Ask to court ${name}` });
    else if (d.court === npc && h >= PROPOSE_HEARTS) out.push({ id: `romance:propose:${npc}`, label: `💍 Propose to ${name}` });
    return out;
  }

  // ------------------------------------------------------------------ requests
  async gift(client: Client, msg: ClientMessage<"npcGift">) {
    const sid = client.sessionId;
    const account = this.h.account(sid);
    const d = this.data.get(sid);
    if (!account || !d) return;
    const npc = msg.npc;
    if (!this.befriendable(npc)) return this.h.reject(client, "can't give that");
    if (!this.h.near(client, npc)) return this.h.reject(client, "too far");
    if (this.now() - (d.gift[npc] ?? 0) < FRIEND_DAY_MS) return this.h.reject(client, "gifted today");
    const given = await getAccountStore().giveAway(account.id, msg.item, `gift:${npc}`);
    if (given.result !== "ok") return this.h.reject(client, "missing");
    const taste = tasteOf(npc, given.def);
    const before = hearts(d.f[npc] ?? 0);
    d.gift[npc] = this.now();
    this.gain(d, npc, GIFT_GAIN[taste]);
    if (taste !== "neutral") {
      const s = (d.seen[npc] ??= { l: [], k: [], d: [] });
      const list = taste === "loved" ? s.l : taste === "liked" ? s.k : s.d;
      if (!list.includes(given.def)) list.push(given.def);
    }
    await this.save(sid);
    await this.h.refreshInventory(sid);
    this.h.gave?.(sid, npc, taste);
    const after = hearts(d.f[npc] ?? 0);
    client.send("giftReaction", { npc, taste, text: tastesFor(npc).say[taste], hearts: after, up: after > before, item: given.def });
    this.h.notifyNear(sid, "giftGiven", { id: sid, npc, taste });
    this.sendView(client);
  }

  async act(client: Client, msg: ClientMessage<"romance">) {
    const sid = client.sessionId;
    const account = this.h.account(sid);
    const d = this.data.get(sid);
    if (!account || !d) return;
    // Player-safety rule: romance is for adult accounts only.
    if (this.adult.get(sid) !== true) return this.h.reject(client, "adults only");
    if (msg.act !== "divorce" && this.h.playerMarried?.(sid)) return this.h.reject(client, "already married");
    const npc = msg.npc;
    if (!isVillager(npc) && !this.h.npc(npc)) return this.h.reject(client, "too far");
    const name = this.h.npc(npc)?.name ?? "them";
    const h = hearts(d.f[npc] ?? 0);
    const me = this.h.player(sid)?.name || "A traveller";

    if (msg.act === "wed") {
      if (!this.h.near(client, OFFICIANT)) return this.h.reject(client, "too far");
      if (d.engaged !== npc) return this.h.reject(client, "not engaged");
      const why = this.courtCheck(sid, npc);
      if (why !== "ok") return this.h.reject(client, why);
      const paid = await getAccountStore().spend(account.id, WEDDING_FEE, `wedding:${npc}`);
      if (paid !== "ok") return this.h.reject(client, "not enough coins");
      d.engaged = "";
      d.spouse = npc;
      d.since = this.now();
      d.note = this.now(); // the first note comes tomorrow
      await this.save(sid);
      this.h.tie?.(sid, npc, "spouse");
      this.showSpouse(sid);
      await this.h.sendWallet(client);
      const look = this.h.npc(npc);
      this.h.notifyNear(sid, "weddingScene", { id: sid, npc, name, frame: look?.frame ?? 0 });
      this.h.broadcast("notice", { text: `💒 ${me} and ${name} were wed today at the chapel! Bells ring across the valley.` });
      void news().post("wedding", [{ name: me, dob: account.dob }], (a) => `💒 ${a} and ${name} were wed at the chapel. Sister Ama says she has never seen a happier couple.`);
      return this.sendView(client);
    }

    if (!this.h.near(client, npc)) return this.h.reject(client, "too far");
    if (msg.act === "court") {
      if (d.spouse || d.engaged || d.court) return this.h.reject(client, "already courting");
      // Children, elders, the Watch… are never courted; nor is anyone already spoken for.
      const why = this.courtCheck(sid, npc);
      if (why !== "ok") return this.h.reject(client, why);
      if (h < COURT_HEARTS) return this.h.reject(client, "not close enough");
      d.court = npc;
      await this.save(sid);
      this.h.tie?.(sid, npc, "courting");
      client.send("romanceEvent", { kind: "court", npc, text: `${name} blushes. "I... I'd like that very much."` });
      this.h.notifyNear(sid, "romanceGlow", { id: sid, npc, kind: "court" });
    } else if (msg.act === "propose") {
      if (d.court !== npc) return this.h.reject(client, "not courting");
      const why = this.courtCheck(sid, npc);
      if (why !== "ok") return this.h.reject(client, why);
      if (h < PROPOSE_HEARTS) return this.h.reject(client, "not close enough");
      if (!(await this.h.ownsHouse(account.id))) return this.h.reject(client, "needs a home");
      if (!(await getAccountStore().takeOne(account.id, RING_ITEM, `propose:${npc}`))) return this.h.reject(client, "needs a ring");
      d.court = "";
      d.engaged = npc;
      await this.save(sid);
      this.h.tie?.(sid, npc, "betrothed");
      await this.h.refreshInventory(sid);
      client.send("romanceEvent", { kind: "propose", npc, text: `${name} gasps, then laughs, then says yes — yes! Ask Sister Ama at the chapel to wed you.` });
      this.h.notifyNear(sid, "romanceGlow", { id: sid, npc, kind: "propose" });
    } else if (msg.act === "divorce") {
      if (d.spouse !== npc) return this.h.reject(client, "not married");
      d.spouse = "";
      d.since = 0;
      d.f[npc] = Math.min(d.f[npc] ?? 0, DIVORCE_HEARTS * HEART);
      await this.save(sid);
      this.h.untie?.(sid, npc);
      this.showSpouse(sid);
      client.send("romanceEvent", { kind: "divorce", npc, text: `${name} nods slowly. "I understand. Take care of yourself."` });
    }
    this.sendView(client);
  }

  /** Once a day a spouse leaves a note and a small gift. */
  async dailyNote(sid: string) {
    const d = this.data.get(sid);
    const account = this.h.account(sid);
    const client = this.h.client(sid);
    if (!d?.spouse || !account || !client) return;
    const now = this.now();
    if (now - d.note < SPOUSE_NOTE_MS) return;
    d.note = now;
    await this.save(sid);
    const gift = tastesFor(d.spouse).spouseGift;
    const { given } = await getAccountStore().grantItems(account.id, [{ def: gift, qty: 1 }], `spouse_gift:${d.spouse}`);
    await this.h.refreshInventory(sid);
    const name = this.h.npc(d.spouse)?.name ?? "Your spouse";
    const p = this.h.player(sid);
    const text = spouseNote(name, account.name, p?.level ?? 1, this.h.helped?.(sid, d.spouse) ?? [], Math.floor(now / 86_400_000));
    client.send("spouseNote", { npc: d.spouse, name, text, gift: given.length ? gift : "" });
  }

  /** Every so often: notes for anyone whose spouse has one ready. */
  async update() {
    for (const sid of this.data.keys()) await this.dailyNote(sid).catch(() => undefined);
  }

  /** My spouse (for drawing them at home). */
  spouseOf(sid: string): string {
    return this.data.get(sid)?.spouse ?? "";
  }

  sendView(client: Client) {
    const sid = client.sessionId;
    const d = this.data.get(sid);
    if (!d) return;
    const now = this.now();
    const folk = Object.keys(d.f).filter((k) => !isVillager(k));
    const view: HeartsView = {
      adult: this.adult.get(sid) === true,
      villagers: [...VILLAGERS, ...folk].flatMap((v) => {
        const look = this.h.npc(v);
        if (!look) return [];
        const pts = d.f[v] ?? 0;
        const hs = hearts(pts);
        const s = d.seen[v];
        return [{
          id: v, name: look.name, title: look.title, hearts: hs, next: hs >= MAX_HEARTS ? 1 : (pts - hs * HEART) / HEART,
          status: this.status(d, v), loves: s?.l ?? [], likes: s?.k ?? [], dislikes: s?.d ?? [],
          talkReady: now - (d.talk[v] ?? 0) >= FRIEND_DAY_MS, giftReady: now - (d.gift[v] ?? 0) >= FRIEND_DAY_MS,
        }];
      }),
      spouse: d.spouse ? { id: d.spouse, name: this.h.npc(d.spouse)?.name ?? "", since: d.since } : null,
    };
    client.send("hearts", view);
  }
}
