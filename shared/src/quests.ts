import { z } from "zod";
import type { SkillId } from "./skills.js";
import { NOTABLE_QUESTS } from "./notables.js";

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
  necromancer: "Morvane the Gravecaller",
  ashen_killer: "The Ashen Killer",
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
  necromancer: "Morvane the Gravecaller",
  ashen_killer: "The Ashen Killer",
};

/** What a quest asks of you. */
export type Objective =
  | { type: "kill"; monster: QuestMonster; count: number }
  | { type: "bring"; def: string; count: number }
  | { type: "visit"; place: string; label: string }
  /** Something the server sees you do (notable figures: lift a purse, case a door at night…). */
  | { type: "do"; deed: string; count: number; label: string };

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
  /**
   * A hidden quest (owner request: "hidden quests"): no "!" over the giver's head, and only offered
   * once you've found its clue (a rumour someone tells you, or something you find out in the world)
   * and/or only after dark. Which clue unlocks which quest is the server's secret; the client is only
   * ever told a quest exists once it's on offer.
   */
  secret?: { clue?: string; night?: boolean };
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
  // ---- More people, more places (owner request: "a multitude of … people to talk to"). ----
  {
    id: "hilde_flour",
    title: "Bread for the Crossroads",
    giver: "baker",
    intro: "The mill's slow and I'm down to my last sack. Bring me four bundles of wheat — grow it, or buy it, I don't mind — and I'll keep the whole town in bread.",
    thanks: "Lovely golden wheat! The ovens thank you, and so do I. Take a few loaves, still warm.",
    objectives: [{ type: "bring", def: "wheat", count: 4 }],
    reward: { coins: 30, items: [{ def: "bread", qty: 3 }], xp: { skill: "farming", amount: 25 } },
  },
  {
    id: "bess_wolves",
    title: "Paw prints by the coop",
    giver: "farmwife",
    intro: "Something's been at my hens, and the prints are as big as my hand. Wolves, down from the Northwood past Millbrook. See off three of them before I've no hens left.",
    thanks: "Three! The hens will lay again now they can sleep. Here — and take some apples for the road.",
    objectives: [{ type: "kill", monster: "grey_wolf", count: 3 }],
    reward: { coins: 40, items: [{ def: "apple", qty: 3 }] },
  },
  {
    id: "corwin_ore",
    title: "The tinker's ore",
    giver: "tinker",
    intro: "Pots don't mend themselves, friend, and iron's dear this season. Bring me three lumps of iron ore from the rocks and I'll pay you in coin and a tale.",
    thanks: "Good honest ore! The tale? Once, a tinker gave a fair price. True story. Here's yours.",
    objectives: [{ type: "bring", def: "iron_ore", count: 3 }],
    reward: { coins: 35, xp: { skill: "smithing", amount: 25 } },
  },
  {
    id: "bryn_timber",
    title: "Timber for toys",
    giver: "woodcarver",
    intro: "I promised the children toys for midsummer and I've run out of wood. Four logs from the forest would do it — mind the goblins at the forest edge.",
    thanks: "Fine straight logs. The children will get their toys — and you get a stool. I made it myself.",
    objectives: [{ type: "bring", def: "logs", count: 4 }],
    reward: { coins: 25, items: [{ def: "wooden_stool", qty: 1 }], xp: { skill: "carpentry", amount: 20 } },
  },
  {
    id: "jory_wheel",
    title: "Something in the millrace",
    giver: "millhand",
    intro: "Something big lives in the bog downstream and it keeps tangling the wheel. Bog lurkers, Hob says. Drive off two and the mill can turn again.",
    thanks: "Listen — she's turning! Flour for the Vale again. Here's your pay, and two sacks of the first grind.",
    objectives: [{ type: "kill", monster: "bog_lurker", count: 2 }],
    reward: { coins: 45, items: [{ def: "flour", qty: 2 }] },
  },
  {
    id: "agnes_herbs",
    title: "Flowers for the hives",
    giver: "beekeeper",
    intro: "My bees are hungry and the hills are bare. Bring me three bunches of herbs — they flower, if you leave them be — and I'll plant them by the hives.",
    thanks: "They'll love these. Here — a little posy for you, and some coin. Bees never forget a friend.",
    objectives: [{ type: "bring", def: "herbs", count: 3 }],
    reward: { coins: 25, items: [{ def: "posy", qty: 1 }], xp: { skill: "foraging", amount: 20 } },
  },
  {
    id: "maren_crabs",
    title: "Crab stew",
    giver: "barkeep",
    intro: "The strand's crawling with crabs and my stew pot's empty. Five of them, if you please — and mind your toes.",
    thanks: "Five fine crabs! Tonight's stew is on the house. And this.",
    objectives: [{ type: "kill", monster: "shore_crab", count: 5 }],
    reward: { coins: 40, items: [{ def: "cooked_fish", qty: 2 }] },
  },
  {
    id: "gilly_nets",
    title: "Cut nets",
    giver: "netmender",
    intro: "Someone's cutting our nets at night — smugglers from the cove, I'd stake my thimble on it. Teach three of them some manners.",
    thanks: "No more cut nets, I'll warrant. Saltcove owes you. Here.",
    objectives: [{ type: "kill", monster: "smuggler", count: 3 }],
    reward: { coins: 55 },
  },
  // ---- Hidden quests: no "!" — found by listening, exploring, or calling after dark. ----
  {
    id: "rook_moonpetal",
    title: "Moonlight gathering",
    giver: "herbalist",
    secret: { night: true },
    intro: "You came after dark — good. My old eyes can't find mushrooms in the moonlight any more. Three mushrooms and two bunches of herbs, picked tonight, and I'll brew you something special.",
    thanks: "Still cool with the night air. Perfect. You've a gatherer's hands — here's your pay, and a little of my wisdom.",
    objectives: [
      { type: "bring", def: "mushroom", count: 3 },
      { type: "bring", def: "herbs", count: 2 },
    ],
    reward: { coins: 50, xp: { skill: "foraging", amount: 45 } },
  },
  {
    id: "nell_ring",
    title: "Arn's ring",
    giver: "widow",
    secret: { clue: "arn_ring" },
    intro: "Will you look by Arn's grave in the Old Barrow? Something's been digging there, and his ring… Ghouls walk at night. Put two to rest, and see his grave is whole.",
    thanks: "His grave is quiet again. Thank you. Arn would want the ring to go to someone brave — take it.",
    objectives: [
      { type: "visit", place: "grave_6", label: "Look by Arn's grave in the Old Barrow" },
      { type: "kill", monster: "ghoul", count: 2 },
    ],
    reward: { coins: 40, items: [{ def: "silver_ring", qty: 1 }] },
  },
  {
    id: "quill_page",
    title: "A page from the Library of Embers",
    giver: "scribe",
    secret: { clue: "burned_page" },
    intro: "You've heard the tale too? The Ashen Ruins were the Library of Embers, and the altar there still bears writing. Go — copy what you can — and come back alive. Words are worth that much. You are worth more.",
    thanks: "The seal of the eye… and a name under it. This changes everything I thought I knew. Here — you've earned every coin.",
    objectives: [{ type: "visit", place: "altar", label: "Read the writing on the Ashen Ruins' altar" }],
    reward: { coins: 80, items: [{ def: "candle_stand", qty: 1 }] },
  },
  {
    id: "fenwick_bell",
    title: "The drowned bell",
    giver: "sailor",
    secret: { clue: "wreck_glint" },
    intro: "That's… the clapper of the Sea-Bell. Where did you — the wreck? Then the smugglers have been diving for the rest. Stop four of them, before they ring it.",
    thanks: "The bell stays silent, and the sea stays quiet. Take this pearl. It came up in my nets the night my ship went down.",
    objectives: [{ type: "kill", monster: "smuggler", count: 4 }],
    reward: { coins: 90, items: [{ def: "sea_pearl", qty: 1 }] },
  },
  {
    id: "ulric_shield",
    title: "The hermit's shield",
    giver: "hermit",
    secret: { clue: "hermit_tale" },
    intro: "Hob told you? Old fool. …Yes. The harpies took my shield and with it my name. Four of them nest on the crags. If you can drive them off, I'll know my shield is avenged.",
    thanks: "Then it's done. I was Ulric of the Watch, once. Take my old helm — I've no more use for it, and you've every use.",
    objectives: [{ type: "kill", monster: "harpy", count: 4 }],
    reward: { coins: 70, items: [{ def: "iron_helm", qty: 1 }] },
  },
];
/** Plain words for an objective ("Defeat Field rats", "Bring Mushroom"). */
export function objectiveText(o: Objective, itemName: (def: string) => string): string {
  if (o.type === "kill") return `Defeat ${o.count > 1 ? MONSTER_PLURALS[o.monster] : MONSTER_NAMES[o.monster]}`;
  if (o.type === "bring") return `Bring ${itemName(o.def)}`;
  return o.label;
}

/** Every quest people can give: the hand-written ones and the notable figures' questlines. */
export const ALL_QUESTS: QuestDef[] = [...QUESTS, ...NOTABLE_QUESTS];
export const QUEST_BY_ID: Record<string, QuestDef> = Object.fromEntries(ALL_QUESTS.map((q) => [q.id, q]));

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
