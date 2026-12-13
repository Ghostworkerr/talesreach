import { z } from "zod";
import type { QuestDef } from "./quests.js";

/**
 * Notable figures (docs/NOTABLE_FIGURES.md): the Velvet Hand thieves' guild, wandering heroes,
 * living legends, the Gravecaller's cult and the Ashen Killer mystery. Who they are, where they go,
 * and what they do lives on the server (server/src/world/notables.ts); here are only the things the
 * client may know: the two message types it can send, and the questlines (quests are shown in full
 * once offered, like every other quest).
 *
 * Safety: everything is wholesome. The "killer" is told through wounds and disappearances only
 * ("attacked", "found wounded", "never came home"); nobody is ever shown hurt.
 */

/** An NPC id (same shape as every other NPC id). */
const NpcId = z.string().regex(/^[a-z][a-z0-9_]{0,23}$/);

/**
 * "accuse": name the villager you're standing beside as the Ashen Killer. The server checks the
 * case is open, you're close, they're a grown-up villager, and you haven't accused too often.
 */
export const AccuseMessage = z.object({ npc: NpcId }).strict();

/** What you can do with a notable figure (the server checks who, where and when). */
export const NOTABLE_ACTS = ["spar", "warrant", "arrest"] as const;
export type NotableAct = (typeof NOTABLE_ACTS)[number];
/**
 * "notableAct": spar with a hero, take the Watch's warrant for a thief (from the Captain or a
 * guard), or arrest that thief when you catch them at it.
 */
export const NotableActMessage = z.object({ npc: NpcId, act: z.enum(NOTABLE_ACTS) }).strict();

/** Seconds between accusations, and how many each account may make in one case. */
export const ACCUSE_GAP_MS = 60_000;
export const ACCUSE_MAX_PER_CASE = 3;
/** Seconds between notable actions (spar, warrant, arrest) per account. */
export const NOTABLE_ACT_GAP_MS = 2_000;
/** Spar with the same hero at most this often. */
export const SPAR_COOLDOWN_MS = 3 * 60_000;
/** Infamy the Velvet Hand looks for before it whispers an invitation. */
export const VELVET_MIN_INFAMY = 25;

/** Unique rewards of the legends' questlines (and the others'), by quest. */
export const NOTABLE_REWARDS = {
  velvet: "velvet_hood",
  hrothgar: "ashbane_blade",
  maelis: "saints_mantle",
  aurelin: "aurelin_circlet",
  gravecaller: "gravewarden_boots",
} as const;

/** The questlines: the Velvet Hand, the heroes' challenges, the legends and the Gravecaller. */
export const NOTABLE_QUESTS: QuestDef[] = [
  // ------------------------------------------------------------------ the Velvet Hand
  {
    id: "vh_purse",
    title: "A purse for the Hand",
    giver: "vh_master",
    secret: { clue: "velvet_invite" },
    intro:
      "Folk whisper your name in the wrong taverns. Good. The Velvet Hand doesn't take just anyone, so: a test. I'll name you a mark — ask me who, and listen. Lift their purse, quiet as a cat, and come back. We never touch travellers. Only fat purses that won't miss a coin.",
    thanks: "Neat work. Not a whisper from the Watch. You might have the hands for this after all. Next, we see if you have the eyes.",
    objectives: [{ type: "do", deed: "vh_mark", count: 1, label: "Lift a purse from the mark Corvina names (ask her who)" }],
    reward: { coins: 30, xp: { skill: "stealth", amount: 40 } },
  },
  {
    id: "vh_case",
    title: "Casing the houses",
    giver: "vh_master",
    requires: "vh_purse",
    intro:
      "A thief who doesn't look first is a thief in a cell. After dark, walk past three doors in the Crossroads — the bakery, the scribe's house and Old Tam's cottage — and learn them. Don't go in. Don't be Wanted while you do it. Just look.",
    thanks: "Three doors, three locks, and you remember them all. That's the eye. Now the nerve.",
    objectives: [
      { type: "do", deed: "case_bakery", count: 1, label: "After dark, case the bakery door (unseen)" },
      { type: "do", deed: "case_scribe", count: 1, label: "After dark, case the scribe's door (unseen)" },
      { type: "do", deed: "case_tam", count: 1, label: "After dark, case Old Tam's door (unseen)" },
    ],
    reward: { coins: 45, xp: { skill: "stealth", amount: 60 } },
  },
  {
    id: "vh_heist",
    title: "The Amber heist",
    giver: "vh_master",
    requires: "vh_case",
    intro:
      "Qasr Amber, in Sunreach. The Caravan Council keeps its counting-house by the market and counts its tolls twice. Slip in after dark, by the market, and lift the ledger that says who's been cheating whom. Get seen and the Watch will know your face. Get it done and you're one of us.",
    thanks: "The Caravan Council's own ledger! They'll be counting on their fingers for a month. Welcome to the Velvet Hand. Wear this — those who know, will know.",
    objectives: [{ type: "do", deed: "heist_amber", count: 1, label: "After dark, slip into Qasr Amber's counting-house by the market (Stealth helps)" }],
    reward: { coins: 150, items: [{ def: "velvet_hood", qty: 1 }], xp: { skill: "stealth", amount: 120 } },
  },
  // ------------------------------------------------------------------ the heroes' challenges
  {
    id: "al_bandits",
    title: "A knight's errand",
    giver: "hero_aldric",
    intro: "Ho there! A knight-errant can't be on every road at once — more's the pity. Bandits trouble the travellers. Bring four of them to heel and I'll know you for a friend of the road.",
    thanks: "Four! Ha! You fight like someone who means it. My shield-arm salutes you — spar with me whenever you like.",
    objectives: [{ type: "kill", monster: "bandit", count: 4 }],
    reward: { coins: 60, xp: { skill: "swords", amount: 40 } },
  },
  {
    id: "ys_wolves",
    title: "Wolves at the treeline",
    giver: "hero_ysolde",
    intro: "The packs are bold this season. They watch the shepherds from the treeline. Thin them — four will do — and the rest will remember to keep their distance.",
    thanks: "Quietly done. Good. You walk lighter than most. If you want to test that bow-arm against mine, say so.",
    objectives: [{ type: "kill", monster: "grey_wolf", count: 4 }],
    reward: { coins: 50, xp: { skill: "bows", amount: 40 } },
  },
  {
    id: "il_harpies",
    title: "Storm and feather",
    giver: "hero_ilsa",
    intro: "Harpies on the Greyspire crags keep stealing my lightning — well, my thunder-stones. Drive off three and I'll show you a thing or two about storms. Possibly on purpose.",
    thanks: "Three! The crags are quiet and my hair is only slightly singed. You'll do. Spar with me — I promise to aim mostly away from you.",
    objectives: [{ type: "kill", monster: "harpy", count: 3 }],
    reward: { coins: 70, xp: { skill: "storm", amount: 40 } },
  },
  {
    id: "bo_iron",
    title: "Proof in iron",
    giver: "hero_borin",
    intro: "Anyone can swing a hammer. Not everyone can make what's worth swinging. Bring me three iron bars of your own smelting, and we'll talk like smiths.",
    thanks: "Good bars. Honest work. A smith who fights and a fighter who smiths — now that's a friend worth having. Spar with me any day.",
    objectives: [{ type: "bring", def: "iron_ingot", count: 3 }],
    reward: { coins: 60, xp: { skill: "smithing", amount: 40 } },
  },
  // ------------------------------------------------------------------ Old Hrothgar, who fought Ashmaw
  {
    id: "hr_cairn",
    title: "The Ashbane's shield-brother",
    giver: "legend_hrothgar",
    secret: { clue: "ashbane_tale" },
    intro:
      "So the bard's still singing that old song. Yes, I'm Hrothgar. Forty years ago, Ashmaw and I had words in these ruins. My shield-brother Edric didn't come home that day. He lies under a cairn on the Greyspire Pass. Stand by it for me — and leave an old coin, for luck on his road.",
    thanks: "You went. Good. Edric would have liked you — he liked anyone who'd climb a mountain for a stranger.",
    objectives: [
      { type: "visit", place: "cairn", label: "Stand by Edric's cairn on the Greyspire Pass" },
      { type: "bring", def: "ancient_coin", count: 1 },
    ],
    reward: { coins: 40 },
  },
  {
    id: "hr_blade",
    title: "The old blade",
    giver: "legend_hrothgar",
    requires: "hr_cairn",
    intro: "My old blade broke on Ashmaw's scales. Iron and a giant's frost would mend it — frost is the only thing that wyrm fears. Two iron bars and a frost shard, if you can get them.",
    thanks: "Ha! She sings again. Listen to that edge. I'm too old to swing her properly — but you aren't.",
    objectives: [
      { type: "bring", def: "iron_ingot", count: 2 },
      { type: "bring", def: "frost_shard", count: 1 },
    ],
    reward: { coins: 60, xp: { skill: "swords", amount: 60 } },
  },
  {
    id: "hr_brood",
    title: "Ashmaw's keepers",
    giver: "legend_hrothgar",
    requires: "hr_blade",
    intro: "The Ashen cult keeps the wyrm's fires burning. Break their circle — five of them — and Ashmaw will wake hungry and careless. That's when we strike.",
    thanks: "The circle's broken. The wyrm will be cross. Good. Cross wyrms make mistakes.",
    objectives: [{ type: "kill", monster: "cultist", count: 5 }],
    reward: { coins: 80 },
  },
  {
    id: "hr_wyrm",
    title: "The wyrm's reckoning",
    giver: "legend_hrothgar",
    requires: "hr_brood",
    intro: "Now. Bring friends — every friend you have. Ashmaw sleeps on its hoard in the north of these ruins. Finish what I started forty years ago, and the blade is yours for good.",
    thanks: "It's done? It's really done. Forty years… Take the Ashbane blade. The bards will sing your name next to mine now — and yours will be the louder verse.",
    objectives: [{ type: "kill", monster: "elder_wyrm", count: 1 }],
    reward: { coins: 200, items: [{ def: "ashbane_blade", qty: 1 }] },
  },
  // ------------------------------------------------------------------ Saint Maelis of the high hermitage
  {
    id: "ma_bread",
    title: "Bread for the hungry",
    giver: "legend_maelis",
    secret: { clue: "saint_tale" },
    intro: "Peace, traveller. You climbed a long way to see an old woman pray. Since you're here — the poor of Millbrook went hungry last winter. Five loaves, and I'll see they reach the right doors.",
    thanks: "Five loaves, five full bellies. That's a better prayer than any I know.",
    objectives: [{ type: "bring", def: "bread", count: 5 }],
    reward: { coins: 30, xp: { skill: "restoration", amount: 30 } },
  },
  {
    id: "ma_herbs",
    title: "The sick of Saltcove",
    giver: "legend_maelis",
    requires: "ma_bread",
    intro: "A fever's in Saltcove — the damp gets into the chest. Three bunches of herbs and two of bog moss make a poultice that draws it out. Bring them, and I'll teach you the making.",
    thanks: "Good, fresh and green. The fever will break by the new moon. Now you know the making too — use it kindly.",
    objectives: [
      { type: "bring", def: "herbs", count: 3 },
      { type: "bring", def: "bog_moss", count: 2 },
    ],
    reward: { coins: 50, xp: { skill: "restoration", amount: 50 } },
  },
  {
    id: "ma_vigil",
    title: "The long vigil",
    giver: "legend_maelis",
    requires: "ma_herbs",
    intro: "The restless dead of the Old Barrow need putting to rest, and a vigil kept for them. Keep watch by the cairn on the pass one night, then lay four of the restless ones to sleep. Do both, and take my mantle — it has kept me warm for fifty winters.",
    thanks: "You kept the vigil, and the Barrow sleeps. Take the mantle. Wear it in the cold, and remember there's always someone colder.",
    objectives: [
      { type: "do", deed: "vigil_cairn", count: 1, label: "Keep a night's vigil by the cairn on the Greyspire Pass" },
      { type: "kill", monster: "ghoul", count: 4 },
    ],
    reward: { coins: 120, items: [{ def: "saints_mantle", qty: 1 }] },
  },
  // ------------------------------------------------------------------ Aurelin, the lost queen of the Wildlands
  {
    id: "au_fire",
    title: "A stranger at the fire",
    giver: "legend_aurelin",
    secret: { clue: "queen_tale" },
    intro: "Sit, if you like. Few come this far west. I was a queen once, of a kingdom the maps forgot. Now I'm a woman by a fire who'd give a great deal for a hot supper. Two grilled fish?",
    thanks: "Oh, that's good. You've a kind face. Sit a while longer, and I'll tell you how a queen loses a crown.",
    objectives: [{ type: "bring", def: "cooked_fish", count: 2 }],
    reward: { coins: 40 },
  },
  {
    id: "au_throne",
    title: "The empty throne",
    giver: "legend_aurelin",
    requires: "au_fire",
    intro: "My grandmother's crown sat once on the throne of Briarhold, in the Thornmarch, before the Lodge took the forest. Go and stand before that throne. Tell me if it is still carved with a crowned rose.",
    thanks: "A crowned rose, still. Then they never quite forgot us. Thank you, friend.",
    objectives: [{ type: "do", deed: "au_briarhold", count: 1, label: "Stand before the throne of Briarhold, in the Thornmarch" }],
    reward: { coins: 60 },
  },
  {
    id: "au_usurper",
    title: "The usurper's riders",
    giver: "legend_aurelin",
    requires: "au_throne",
    intro: "The men who drove me out still ride as bandits under a black rag. Six of them, and they'll ride no more. I don't ask for revenge — only that the roads be safe for the next woman walking alone.",
    thanks: "Six. The roads are a little safer tonight. That's the only crown I want now.",
    objectives: [{ type: "kill", monster: "bandit", count: 6 }],
    reward: { coins: 90 },
  },
  {
    id: "au_crown",
    title: "The circlet of the lost queen",
    giver: "legend_aurelin",
    requires: "au_usurper",
    intro: "One last thing. My circlet was made of moonsilver, and broke the night I fled. Bring me a shard of moonsilver, and sit with me by this fire one night, and I'll make it whole — for you.",
    thanks: "There. Whole again. It was always meant to be worn by someone brave, not someone royal. Wear it, and tell them a queen gave it to you.",
    objectives: [
      { type: "bring", def: "moonsilver_shard", count: 1 },
      { type: "do", deed: "au_vigil", count: 1, label: "Sit by Aurelin's fire in the far Wildlands one night" },
    ],
    reward: { coins: 250, items: [{ def: "aurelin_circlet", qty: 1 }] },
  },
  // ------------------------------------------------------------------ the Gravecaller
  {
    id: "nc_graves",
    title: "Disturbed graves",
    giver: "priestess",
    secret: { clue: "gravecaller" },
    intro: "You've heard the whispers too. Someone has been at the Old Barrow at night, and the dead don't rest. Look at the graves after dark, and lay four of the restless ones back to sleep. Gently, if you can.",
    thanks: "Chalk circles on the graves, and ash. This is no ghoul's doing — someone is calling them. The old word for such a person is Gravecaller.",
    objectives: [
      { type: "do", deed: "night_graves", count: 1, label: "Look at the disturbed graves in the Old Barrow after dark" },
      { type: "kill", monster: "ghoul", count: 4 },
    ],
    reward: { coins: 40, xp: { skill: "restoration", amount: 30 } },
  },
  {
    id: "nc_sigils",
    title: "The cult's sigils",
    giver: "priestess",
    requires: "nc_graves",
    intro: "The chalk circles bear the Ashen cult's sign. Break three of their circle in the Ashen Ruins and bring me two of their sigils — I'll read where they meet.",
    thanks: "These sigils are newly made, and all point to one place: the old well in the Ashen Ruins. Be careful.",
    objectives: [
      { type: "kill", monster: "cultist", count: 3 },
      { type: "bring", def: "cult_sigil", count: 2 },
    ],
    reward: { coins: 60 },
  },
  {
    id: "nc_lair",
    title: "The Gravecaller's lair",
    giver: "priestess",
    requires: "nc_sigils",
    intro: "Go to the old well in the Ashen Ruins after dark and search it. If the Gravecaller's lair is there, you'll find the way down — and the ritual.",
    thanks: "Steps under the well, and a circle of a hundred candles. Then it's true. The ritual must be stopped.",
    objectives: [{ type: "do", deed: "find_lair", count: 1, label: "After dark, search the old well in the Ashen Ruins" }],
    reward: { coins: 50 },
  },
  {
    id: "nc_ritual",
    title: "Stop the ritual",
    giver: "priestess",
    requires: "nc_lair",
    intro: "Morvane the Gravecaller works the ritual among the old graves of the ruins. Bring friends. Break the circle and bring the Gravecaller down — if the ritual is under way, you'll find them there.",
    thanks: "Morvane is down! But a Gravecaller's circle remembers. Unless it's sealed, they'll rise again.",
    objectives: [{ type: "kill", monster: "necromancer", count: 1 }],
    reward: { coins: 120 },
  },
  {
    id: "nc_seal",
    title: "Seal the grave-circle",
    giver: "priestess",
    requires: "nc_ritual",
    intro: "Four measures of bone dust, blessed, poured round the altar of the Ashen Ruins: that seals a grave-circle for good. Do it soon — if the circle stays open, Morvane will come back.",
    thanks: "Sealed. The ruins will be quiet for a long while now. Take these boots — the Church's wardens wore them to walk among the graves.",
    objectives: [
      { type: "bring", def: "bone_dust", count: 4 },
      { type: "visit", place: "altar", label: "Pour the blessing round the Ashen Ruins' altar" },
    ],
    reward: { coins: 150, items: [{ def: "gravewarden_boots", qty: 1 }] },
  },
];
