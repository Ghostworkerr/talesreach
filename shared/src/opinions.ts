/**
 * What villagers think of you (the society simulation, server/src/world/society.ts) changes how
 * they treat you: how they greet you, whether friends slip you a small gift, whether a shopkeeper
 * will deal with you at all, and whether the Watch keeps an eye on you. The server keeps every
 * opinion; the client only ever sees the feeling word for the villager it is talking to.
 *
 * Opinions run from -100 (can't stand you) to 100 (would do anything for you).
 */

export type Feeling = "warm" | "neutral" | "cold" | "hostile";

/** From here a villager counts you a friend: a warm hello, and now and then a little gift. */
export const FRIEND_OPINION = 40;
/** From here down they're wary of you. */
export const COLD_OPINION = -20;
/** From here down they dislike you: shopkeepers won't deal with you. */
export const HOSTILE_OPINION = -50;

export function feelingOf(opinion: number): Feeling {
  return opinion >= FRIEND_OPINION ? "warm" : opinion <= HOSTILE_OPINION ? "hostile" : opinion <= COLD_OPINION ? "cold" : "neutral";
}

/** The small mark next to a villager's name in a conversation ("" = nothing to show). */
export const FEELING_MARK: Record<Feeling, string> = {
  warm: "😊 likes you",
  neutral: "",
  cold: "😒 wary of you",
  hostile: "😠 dislikes you",
};

/** Small, useful things a friend might press into your hands. */
export const FRIEND_GIFTS = ["apple", "bread", "berries", "posy", "herbs", "cooked_fish", "apple_juice"] as const;
/** A friend gives at most one gift a world day; you get at most this many friend gifts a world day. */
export const FRIEND_GIFTS_PER_DAY = 3;
/** The chance a friend has something for you when you chat (once per world day each). */
export const FRIEND_GIFT_CHANCE = 0.5;

/** Friendly words for the shop refusal (also used by tests). */
export const WONT_DEAL = "won't deal with you";
