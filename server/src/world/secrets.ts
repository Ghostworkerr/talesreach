/**
 * Hidden quests (owner request: "hidden quests"): who lets slip a rumour, and what you find out in
 * the world. Server-only, like drop tables: the client only learns a hidden quest exists once
 * it's offered to you.
 */

/** Rumours: talk to this person (at night, for some) and you learn a clue. */
export const RUMOURS: Record<string, { clue: string; night?: boolean; text: string }> = {
  widow: {
    clue: "arn_ring",
    night: true,
    text: "You're out late too? I come to sit by the chapel. My Arn's buried in the Old Barrow, with the ring he gave me the day we wed. Last week someone — something — dug at his grave. I can't bear to go and look.",
  },
  storyteller: {
    clue: "burned_page",
    text: "Here's one for you. The Ashen Ruins were the Library of Embers once, and its altar still bears the old writing. Quill the scribe, in the Crossroads, would give his last candle to know what it says.",
  },
  hob: {
    clue: "hermit_tale",
    text: "That hermit, Ulric, up by the tarn on Greyspire — the harpies took his shield, years back, and he's never come down since. Someone ought to give that man his pride back. Go and sit at his fire.",
  },
  tinker: {
    clue: "hermit_tale",
    text: "A tale for free: the hermit by the Greyspire tarn was a Watchman once, till the harpies took his shield. Ask him about it — gently.",
  },
};

/** Clues found by walking up to a spot on a map (point type "clue", by name). */
export const CLUE_SPOTS: Record<string, { clue: string; text: string }> = {
  wreck: {
    clue: "wreck_glint",
    text: "Wedged between the wreck's planks: a brass bell-clapper, green with age. An old sailor might know it — the Salty Gull is just up the beach.",
  },
};
