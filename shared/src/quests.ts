import { z } from "zod";
import type { SkillId } from "./skills.js";

/**
 * Quests (task 2.10): five hand-written quests from the people of the Crossroads, jobs on the
 * market-square board that follow what's happening in the world, and bounties posted by the
 * Watch on dangerous beasts. The client only ever asks ("accept", "hand in"); the server checks
 * every step and pays every reward.
 */

/** Monster names as players see them (what each one does stays on the server). */
export const MONSTER_NAMES = {
  field_rat: "Field rat",
  wild_boar: "Wild boar",
  grey_wolf: "Grey wolf",
  goblin_scout: "Goblin scout",
  goblin_shaman: "Goblin shaman",
  bog_lurker: "Bog lurker",
  forest_troll: "Forest troll",
  ghoul: "Ghoul",
  bandit: "Bandit",
  hollow_stag: "The Hollow Stag",
  harpy: "Harpy",
  rock_golem: "Rock golem",
  frost_giant: "Frost giant",
  shore_crab: "Shore crab",
  smuggler: "Smuggler",
  sea_serpent: "Sea serpent",
  skeleton: "Skeleton",
  cultist: "Ashen cultist",
  elder_wyrm: "Ashmaw the Elder Wyrm",
} as const;
export type QuestMonster = keyof typeof MONSTER_NAMES;
/** "Grey wolves", not "Grey wolfs". */
export const MONSTER_PLURALS: Record<QuestMonster, string> = {
  field_rat: "Field rats",
  wild_boar: "Wild boars",
  grey_wolf: "Grey wolves",
  goblin_scout: "Goblin scouts",
  goblin_shaman: "Goblin shamans",
  bog_lurker: "Bog lurkers",
  forest_troll: "Forest trolls",
  ghoul: "Ghouls",
  bandit: "Bandits",
  hollow_stag: "The Hollow Stag",
  harpy: "Harpies",
  rock_golem: "Rock golems",
  frost_giant: "Frost giants",
  shore_crab: "Shore crabs",
  smuggler: "Smugglers",
  sea_serpent: "Sea serpents",
  skeleton: "Skeletons",
  cultist: "Ashen cultists",
  elder_wyrm: "Ashmaw the Elder Wyrm",
};

/** What a quest asks of you. */
export type Objective =
  | { type: "kill"; monster: QuestMonster; count: number }
  | { type: "bring"; def: string; count: number }
  | { type: "visit"; place: string; label: string };

export interface Reward {
  coins: number;
  items?: { def: string; qty: number }[];
  xp?: { skill: SkillId; amount: number };
}

export interface QuestDef {
  id: string;
  title: string;
  /** NPC id who gives it and takes it back. */
  giver: string;
  /** What they say when offering it. */
  intro: string;
  /** What they say when you hand it in. */
  thanks: string;
  objectives: Objective[];
  reward: Reward;
  /** Another quest you must finish first. */
  requires?: string;
}

/** The hand-written quests. */
export const QUESTS: QuestDef[] = [
  {
    id: "marta_rats",
    title: "Rats in the barley",
    giver: "innkeeper",
    intro:
      "The farmers bring me their barley, and lately the rats get to it first. They come out at night in Brightfield Farms, east of town. Thin them out — five should teach them — and supper's on me.",
    thanks: "Five! The farmers will sing your name. Here — coin, and bread fresh from my oven.",
    objectives: [{ type: "kill", monster: "field_rat", count: 5 }],
    reward: { coins: 30, items: [{ def: "bread", qty: 2 }] },
  },
  {
    id: "tobin_stew",
    title: "Mushrooms for the pot",
    giver: "server",
    intro:
      "Marta wants mushroom stew on the menu and guess who has to find the mushrooms? Me. Could you fetch three mushrooms and a bunch of herbs from the woods up north? I'd owe you one. Well — I'd pay you.",
    thanks: "That's the stuff! Smells like the forest. Here's your pay, and a bowl of the first batch.",
    objectives: [
      { type: "bring", def: "mushroom", count: 3 },
      { type: "bring", def: "herbs", count: 1 },
    ],
    reward: { coins: 20, items: [{ def: "mushroom_stew", qty: 1 }], xp: { skill: "foraging", amount: 30 } },
  },
  {
    id: "lark_grove",
    title: "The song of the Hollow Stag",
    giver: "bard",
    intro:
      "Every bard needs a song nobody else has. They say a white stag walks the Ancient Grove, to the north-west. Go and stand in the heart of the grove — by day, if you're wise — and tell me what you saw. I'll make it a ballad.",
    thanks: "Moss, old stones, and a silence like held breath... oh, that's a verse already. Thank you, friend. Here.",
    objectives: [{ type: "visit", place: "grove_heart", label: "Stand in the heart of the Ancient Grove" }],
    reward: { coins: 25, items: [{ def: "apple", qty: 2 }] },
  },
  {
    id: "bram_iron",
    title: "Iron for the stall",
    giver: "trader",
    intro:
      "Travellers keep asking for iron and I've none to sell. Bring me two iron bars — mine ore from the rocks out east or west, smelt it at the anvil by the inn — and I'll pay better than fair.",
    thanks: "Proper bars, these! Good honest work. Here's your coin, as promised.",
    objectives: [{ type: "bring", def: "iron_ingot", count: 2 }],
    reward: { coins: 45, xp: { skill: "smithing", amount: 20 } },
  },
  {
    id: "marta_graves",
    title: "The restless dead",
    giver: "innkeeper",
    requires: "marta_rats",
    intro:
      "You dealt with the rats, so maybe you can help with something worse. Something's climbing out of the Old Barrow Graveyard at night, west of town. Ghouls. Put four of them back to rest, and come home safe.",
    thanks: "You came back! The graveyard's quiet tonight, thanks to you. Take this — and this cap, it was my brother's.",
    objectives: [{ type: "kill", monster: "ghoul", count: 4 }],
    reward: { coins: 60, items: [{ def: "leather_cap", qty: 1 }] },
  },
];
/** Plain words for an objective ("Defeat Field rats", "Bring Mushroom"). */
export function objectiveText(o: Objective, itemName: (def: string) => string): string {
  if (o.type === "kill") return `Defeat ${o.count > 1 ? MONSTER_PLURALS[o.monster] : MONSTER_NAMES[o.monster]}`;
  if (o.type === "bring") return `Bring ${itemName(o.def)}`;
  return o.label;
}

export const QUEST_BY_ID: Record<string, QuestDef> = Object.fromEntries(QUESTS.map((q) => [q.id, q]));

/** How many quests, jobs and bounties you can carry at once. */
export const MAX_ACTIVE_QUESTS = 5;
/** How close you must be to the board (pixels). */
export const BOARD_RANGE = 40;
/** How close to a place counts as "visited". */
export const VISIT_RANGE = 48;

/** What the client is shown about one active quest. */
export interface QuestView {
  id: string;
  title: string;
  /** NPC id, or "board" for jobs and bounties. */
  giver: string;
  giverName: string;
  text: string;
  objectives: { text: string; have: number; need: number; def?: string }[];
  reward: Reward;
  kind: "story" | "job" | "bounty";
}

/** A job or bounty on the board, as shown before you take it. */
export interface BoardEntry {
  id: string;
  title: string;
  text: string;
  objectives: { text: string; need: number; def?: string }[];
  reward: Reward;
  kind: "job" | "bounty";
  /** You already took this one. */
  taken: boolean;
  /** You claimed this bounty recently: back later. */
  waitUntil?: number;
}

// ----------------------------------------------------------------- messages
/** Quest, job and bounty ids: short, lower-case. */
export const QuestId = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/);
/** Open the quest board (you must stand at it). */
export const BoardOpenMessage = z.object({}).strict();
/** Take a quest from an NPC, or a job or bounty from the board. */
export const QuestAcceptMessage = z.object({ id: QuestId }).strict();
/** Hand a finished quest in (to its giver, or at the board). */
export const QuestTurnInMessage = z.object({ id: QuestId }).strict();
/** Give up a quest (no penalty; story quests can be taken again). */
export const QuestAbandonMessage = z.object({ id: QuestId }).strict();
/** Ask for your quest log. */
export const QuestLogMessage = z.object({}).strict();
