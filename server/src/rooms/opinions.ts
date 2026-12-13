import type { Client } from "@colyseus/core";
import {
  COLD_OPINION, FRIEND_GIFTS, ageGroup, FRIEND_GIFTS_PER_DAY, FRIEND_GIFT_CHANCE, HOSTILE_OPINION, ITEMS, feelingOf,
  type Feeling,
} from "@talesreach/shared";
import { getAccountStore } from "../services.js";
import type { Account } from "../db/store.js";
import { hash, hourAt, type Society } from "../world/society.js";

/**
 * What villagers think of a player (world/society.ts) shapes how they treat them: a warm or a cold
 * greeting, a small gift now and then from a friend, a shopkeeper who won't deal with someone they
 * dislike, and the Watch keeping an eye on a troublemaker. Opinions are the server's alone; the
 * player only learns the feeling of the villager they're talking to.
 */
export interface OpinionHooks {
  society: Society;
  account(sid: string): Account | undefined;
  client(sid: string): Client | undefined;
  refreshInventory(sid: string): Promise<unknown>;
  /** Name and title of a villager (for the toast). */
  npc(id: string): { name: string; title: string } | undefined;
  isChild?(npc: string): boolean;
  now?(): number;
  random?(): number;
}

const GUARDS = /^(watch|guard|captain)$/i;

const HELLO: Record<Exclude<Feeling, "neutral">, string[]> = {
  warm: ["Ah, my friend! Good to see you.", "There you are! I was hoping you'd come by.", "Well met, friend — always a pleasure."],
  cold: ["Oh. It's you.", "Hm. What is it?", "I've heard things about you, you know."],
  hostile: ["You've got some nerve, coming to me after what I've heard.", "Say your piece and go.", "I've nothing kind to say to you."],
};
const CHILD_HELLO: Record<Exclude<Feeling, "neutral">, string[]> = {
  warm: ["It's you! You're my favourite adventurer!", "Hi again! Want to see my secret hiding spot?"],
  cold: ["Mum says I'm not to bother you.", "Um... hello."],
  hostile: ["Mum says I'm not to talk to you.", "I'm not supposed to talk to you."],
};
const GIFT_SAY = [
  "Here — I thought you might like this.",
  "Take this, friend. Don't argue!",
  "I had a spare. It's yours.",
  "For you — for being so good to us.",
];

export class Opinions {
  /** Friend gifts: `${account}:${npc}` → world day given; and per account, the world day and how many. */
  private readonly given = new Map<string, number>();
  private readonly daily = new Map<string, { day: number; n: number }>();

  constructor(private readonly h: OpinionHooks) {}

  private now() {
    return this.h.now?.() ?? Date.now();
  }

  private day() {
    return Math.floor(hourAt(this.now()) / 24);
  }

  /** -100..100: what this villager thinks of this player. */
  opinion(sid: string, npc: string): number {
    const a = this.h.account(sid);
    return a ? this.h.society.opinionOf(npc, a.id) : 0;
  }

  feeling(sid: string, npc: string): Feeling {
    return feelingOf(this.opinion(sid, npc));
  }

  /** A first word that shows how they feel ("" when they've no strong feeling). */
  greeting(sid: string, npc: string): string {
    const f = this.feeling(sid, npc);
    if (f === "neutral") return "";
    // A young player is never greeted unkindly: a gentle word instead.
    if (f !== "warm" && ageGroup(this.h.account(sid)?.dob ?? "") !== "adult") return "Oh — hello. I do hope you'll make things right.";
    const list = (this.h.isChild?.(npc) ? CHILD_HELLO : HELLO)[f];
    return list[hash(`${npc}:${sid}:${this.day()}`) % list.length]!;
  }

  /** The Watch keep an eye on someone the town has turned against (flavour only). */
  watchLine(sid: string, npc: string, title: string): string {
    if (!GUARDS.test(title.trim())) return "";
    const a = this.h.account(sid);
    const town = this.h.society.townOf(npc);
    if (!a || !town) return "";
    const own = this.h.society.opinionOf(npc, a.id);
    const townFeel = this.h.society.townOpinion(town, a.id);
    if (Math.min(own, townFeel) > COLD_OPINION) return "";
    return "Folk in town have been talking about you. I'll be keeping an eye on you, so mind how you go.";
  }

  /** A shopkeeper who dislikes you won't deal with you (the fence doesn't care about such things). */
  refuses(sid: string, npc: string): boolean {
    if (npc === "fence") return false;
    return this.opinion(sid, npc) <= HOSTILE_OPINION;
  }

  /** For the language model: how this villager feels about the traveller, and why, in a sentence. */
  towards(sid: string, npc: string, young = false): string {
    const a = this.h.account(sid);
    if (!a) return "";
    const v = this.h.society.opinionOf(npc, a.id);
    const f = feelingOf(v);
    const why = this.h.society.reasonOf(npc, a.id);
    const because = why ? ` (because ${why})` : "";
    // A young player is never spoken to unkindly, whatever they did: a gentle word instead.
    if (young && (f === "cold" || f === "hostile")) return `You're a little disappointed in this young traveller${because}, but you stay kind and hope they'll make it right.`;
    if (f === "warm") return `You like this traveller and count them a friend${because}. Greet them warmly.`;
    if (f === "cold") return `You're wary of this traveller${because}. Be polite but cool and brief.`;
    if (f === "hostile") return `You dislike this traveller${because}. Be curt and unfriendly, but never cruel, rude or threatening; they could still make amends with gifts or by helping you and your friends.`;
    return v > 10 ? `You've a good impression of this traveller${because}.` : v < -10 ? `You're a little unsure of this traveller${because}.` : "";
  }

  /**
   * A friend sometimes presses a small gift on you when you chat: at most once a world day each,
   * at most FRIEND_GIFTS_PER_DAY a world day in all. Given through the store (logged as `gift:<npc>`).
   */
  async maybeGift(sid: string, npc: string): Promise<string | null> {
    const a = this.h.account(sid);
    if (!a || this.feeling(sid, npc) !== "warm") return null;
    const day = this.day();
    const key = `${a.id}:${npc}`;
    if (this.given.get(key) === day) return null;
    const mine = this.daily.get(a.id);
    const n = mine?.day === day ? mine.n : 0;
    if (n >= FRIEND_GIFTS_PER_DAY) return null;
    // Asked today, whatever the answer (chatting again doesn't re-roll the dice).
    if (this.given.size > 20_000) this.given.clear();
    this.given.set(key, day);
    if ((this.h.random?.() ?? Math.random()) >= FRIEND_GIFT_CHANCE) return null;
    const def = FRIEND_GIFTS[hash(`${key}:${day}`) % FRIEND_GIFTS.length]!;
    if (!ITEMS[def]) return null;
    const { given } = await getAccountStore().grantItems(a.id, [{ def, qty: 1 }], `gift:${npc}`);
    if (!given.length) return null;
    if (this.daily.size > 20_000) this.daily.clear();
    this.daily.set(a.id, { day, n: n + 1 });
    await this.h.refreshInventory(sid);
    const who = this.h.npc(npc);
    const text = GIFT_SAY[hash(`${key}:${day}:say`) % GIFT_SAY.length]!;
    this.h.client(sid)?.send("friendGift", { npc, name: who?.name ?? "A friend", def, text });
    return def;
  }
}
