import { z } from "zod";

/**
 * Task 3.7a: friendship with villagers, courting, weddings and an NPC spouse.
 *
 * Every villager has a friendship score shown as hearts (0–10). Chatting once a day and giving
 * one gift a day raise it; each villager loves, likes and dislikes particular things (you learn
 * them by giving). Quests you finish for them count too.
 *
 * Romance is for adult accounts only (CLAUDE.md player-safety rules): from 6 hearts an adult may
 * court one villager at a time; at 10 hearts, owning a cottage and carrying a silver ring, they may
 * propose; Sister Ama weds them at the chapel. The spouse then lives at their cottage and leaves a
 * note and a small gift each day. Either may end it. Minor accounts get friendship only.
 */

export const HEART = 60;
export const MAX_HEARTS = 10;
export const MAX_FRIENDSHIP = HEART * MAX_HEARTS;
/** Chats and gifts count once per villager per "day" (20 real hours, so the same time daily works). */
export const FRIEND_DAY_MS = 20 * 3600_000;
export const TALK_GAIN = 8;
export const QUEST_GAIN = 40;
export const GIFT_GAIN = { loved: 45, liked: 25, neutral: 10, disliked: -20 } as const;
export type GiftTaste = keyof typeof GIFT_GAIN;
export const COURT_HEARTS = 6;
export const PROPOSE_HEARTS = 10;
export const WEDDING_FEE = 150;
export const RING_ITEM = "silver_ring";
/** After ending a marriage, friendship falls to at most this many hearts. */
export const DIVORCE_HEARTS = 2;
/** A spouse's daily note and gift. */
export const SPOUSE_NOTE_MS = FRIEND_DAY_MS;

/** Villagers you can befriend (and, as an adult, court). Sister Ama marries people instead. */
export const VILLAGERS = ["innkeeper", "server", "bard", "trader", "guard_1", "guard_2", "fence", "smith", "grocer", "captain", "miller", "host"] as const;
export type VillagerId = (typeof VILLAGERS)[number];
export const isVillager = (id: string): id is VillagerId => (VILLAGERS as readonly string[]).includes(id);

/**
 * Beyond the twelve: grown-up townsfolk you can befriend with gifts — the towns' family adults and
 * elders (`hh_<town>_<home>_a1`, `…_e1`) and the capitals' townsfolk, steward and merchant. Never a
 * child (`…_c1`). The server checks again (age, role) whatever the id says.
 */
const GIFTABLE_RE = /^(?:hh_[a-z0-9]{1,8}_[a-z0-9]{1,16}_[ae]\d{1,2}|cap_[a-z]{1,12}_(?:t\d{1,3}|merchant|regent))$/;
/**
 * Who an adult may court beyond the twelve: single grown-up family members (not elders) and the
 * capitals' townsfolk (not the steward or the merchant). The server also checks they're single.
 */
const SUITOR_RE = /^(?:hh_[a-z0-9]{1,8}_[a-z0-9]{1,16}_a\d{1,2}|cap_[a-z]{1,12}_t\d{1,3})$/;
export const isGiftableId = (id: string): boolean => isVillager(id) || GIFTABLE_RE.test(id);
export const isSuitorId = (id: string): boolean => isVillager(id) || SUITOR_RE.test(id);
/** The NPC who holds weddings. */
export const OFFICIANT = "priestess";

export const hearts = (points: number) => Math.max(0, Math.min(MAX_HEARTS, Math.floor(points / HEART)));
export const clampFriendship = (points: number) => Math.max(0, Math.min(MAX_FRIENDSHIP, Math.round(points)));

export type RomanceStatus = "friend" | "courting" | "engaged" | "spouse";
export interface VillagerHearts {
  /** One of the twelve, or another grown-up villager you've befriended. */
  id: string;
  name: string;
  title: string;
  hearts: number;
  /** Progress to the next heart, 0–1. */
  next: number;
  status: RomanceStatus;
  /** Gifts you've seen them love / like / dislike. */
  loves: string[];
  likes: string[];
  dislikes: string[];
  /** Can I chat / give a gift today? */
  talkReady: boolean;
  giftReady: boolean;
}
export interface HeartsView {
  adult: boolean;
  villagers: VillagerHearts[];
  spouse: { id: string; name: string; since: number } | null;
}

// --------------------------------------------------------------------------- messages
const Giftable = z.string().max(48).refine(isGiftableId, "not a villager you can give to");
const Suitor = z.string().max(48).refine(isSuitorId, "not a villager");
/** "npcGift": give one of an item from your bags to a villager you're standing beside. */
export const NpcGiftMessage = z.object({ npc: Giftable, item: z.string().uuid() }).strict();
/** "romance": court, propose, wed (at the chapel) or end a marriage. The server checks everything. */
export const RomanceMessage = z.object({ npc: Suitor, act: z.enum(["court", "propose", "wed", "divorce"]) }).strict();
export type RomanceAct = z.infer<typeof RomanceMessage>["act"];
