import type { Appearance, KingdomId } from "@talesreach/shared";
import type { Traits } from "./society.js";

/**
 * Notable figures (docs/NOTABLE_FIGURES.md) — SERVER ONLY, like spawn tables: who they are, where
 * they stand, their hand-picked looks and personalities, the heroes' roads, and the places where
 * quest deeds happen. The client learns about a figure only by meeting them.
 */

/** Where someone stands: a map, the spots they move between, and how far they may stray from them. */
export interface Post {
  map: string;
  spots: string[];
  /** Stand within this many tiles of a spot. */
  scatter?: number;
}

export interface NotableDef {
  id: string;
  name: string;
  title: string;
  faction: "thief" | "hero" | "legend" | "cult";
  kingdom: KingdomId;
  /** Society town id ("crossroads", "millbrook", "saltcove", "highpass" or "cap_<kingdom>"). */
  town: string;
  look: Appearance;
  traits: Traits;
  /** Their own line of work (for talk and the society). */
  job: { place: string; ache: string; wage: number };
  /** Where they are by day and by night (heroes use `route` instead). */
  day?: Post;
  night?: Post;
  /** When they can be met at all (legends, acolytes): world hours [from, to), may wrap. */
  hours?: [number, number][];
  /** Words: a greeting, and lines they pick from. */
  hello: string;
  lines: string[];
  /** Nobody picks their pocket. */
  guarded?: boolean;
}

const look = (body: number, legs: number, outfit: number, hairStyle: number, hairColour: number, beard: number, hat: number): Appearance => ({ body, legs, outfit, hairStyle, hairColour, beard, hat });
const t = (kindness: number, ambition: number, curiosity: number, temper: number, sociability: number): Traits => ({ kindness, ambition, curiosity, temper, sociability });

const THIEF_JOB = { place: "the crowd", ache: "my fingers ache from all that fine work", wage: 3 };

/** The capitals' maps (region grid squares, docs/WORLDS_AND_KINGDOMS.md). */
export const CAPITAL_MAPS: Partial<Record<KingdomId, string>> = {
  thornmarch: "r_-5_0", frosthold: "r_0_-5", sunreach: "r_0_5", saltmere: "r_5_0", emberfall: "r_5_-5", verdance: "r_-5_5",
};
const capital = (k: KingdomId, spots: string[], scatter = 3): Post => ({ map: CAPITAL_MAPS[k]!, spots, scatter });

// ------------------------------------------------------------------------------------ the Velvet Hand
export const GUILDMASTER = "vh_master";
export const THIEVES: NotableDef[] = [
  {
    id: GUILDMASTER, name: "Corvina Vane", title: "Guildmaster", faction: "thief", kingdom: "vale", town: "crossroads",
    look: look(2, 14, 88, 7, 0, 0, 6), traits: t(0.45, 0.9, 0.8, 0.25, 0.55),
    job: { place: "the Den", ache: "keeping a dozen light fingers in line is tiring work", wage: 6 },
    day: { map: "crossroads", spots: ["fence_rest", "bandit_fire"], scatter: 2 }, guarded: true,
    hello: "Mind where you put your hands, stranger. That's my job.",
    lines: [
      "The Velvet Hand has one rule: we never rob travellers. Purses that won't miss a coin. That's the trade.",
      "Wren sells what we lift. I make sure nobody lifts too much. Greed gets you caught.",
      "The Watch posts warrants on my people. Sometimes they even catch one. Sometimes.",
    ],
  },
  {
    id: "vh_tess", name: "Nimble Tess", title: "Pickpocket", faction: "thief", kingdom: "vale", town: "crossroads",
    look: look(4, 6, 40, 3, 1, 0, 2), traits: t(0.5, 0.7, 0.85, 0.3, 0.9), job: THIEF_JOB,
    day: { map: "crossroads", spots: ["market_1", "well_square", "quest_board_1"], scatter: 3 },
    night: { map: "crossroads", spots: ["fence_rest"], scatter: 3 },
    hello: "Oh! Hello. Didn't see you there. Nobody ever sees me, which is rather the point.",
    lines: ["Lovely day for a stroll through the market. Lots of… people.", "I'm a juggler, mostly. Coins, apples, other people's buttons."],
  },
  {
    id: "vh_odo", name: "Odo Quillfinger", title: "Pickpocket", faction: "thief", kingdom: "vale", town: "millbrook",
    look: look(1, 3, 22, 1, 2, 2, 0), traits: t(0.7, 0.35, 0.4, 0.2, 0.35), job: THIEF_JOB,
    day: { map: "millbrook", spots: ["market_2", "well_2", "miller_square"], scatter: 3 },
    night: { map: "millbrook", spots: ["well_2"], scatter: 4 },
    hello: "Sorry! Sorry. Was I in your way? I'm always in someone's way.",
    lines: ["I say sorry to every purse I lift. Under my breath. It's only polite.", "The mill's very loud. Covers all sorts of little sounds."],
  },
  {
    id: "vh_magpie", name: "Magpie Morwen", title: "Pickpocket", faction: "thief", kingdom: "vale", town: "saltcove",
    look: look(6, 10, 63, 5, 4, 0, 0), traits: t(0.4, 0.6, 0.95, 0.4, 0.7), job: THIEF_JOB,
    day: { map: "saltcove", spots: ["hamlet_square", "net_racks", "hamlet_east"], scatter: 3 },
    night: { map: "saltcove", spots: ["hamlet_west"], scatter: 3 },
    hello: "Ooh, is that a buckle? Is it brass? Never mind. Hello.",
    lines: ["Shiny things want to be held. I just help them along.", "The sea gives up the best trinkets. Sailors give up the rest."],
  },
  {
    id: "vh_sloe", name: "Sloe Briarfoot", title: "Cutpurse", faction: "thief", kingdom: "thornmarch", town: "cap_thornmarch",
    look: look(3, 12, 30, 6, 0, 0, 9), traits: t(0.3, 0.8, 0.5, 0.7, 0.4), job: THIEF_JOB,
    day: capital("thornmarch", ["market_thornmarch", "well", "quest_board"]), night: capital("thornmarch", ["well"]),
    hello: "Outlaws are just neighbours who haven't been caught. I'm a very good neighbour.",
    lines: ["The Lodge hunts beasts. The Hand hunts purses. Everyone's hunting something in Briarhold."],
  },
  {
    id: "vh_kettil", name: "Kettil Lightstep", title: "Cutpurse", faction: "thief", kingdom: "frosthold", town: "cap_frosthold",
    look: look(5, 8, 55, 2, 3, 5, 0), traits: t(0.55, 0.5, 0.6, 0.35, 0.5), job: THIEF_JOB,
    day: capital("frosthold", ["market_frosthold", "well", "quest_board"]), night: capital("frosthold", ["well"]),
    hello: "Cold hands, quick hands. That's the Frosthold saying. Well — mine.",
    lines: ["Thick furs, deep pockets. A thief's paradise, if you don't freeze first."],
  },
  {
    id: "vh_zahra", name: "Zahra Quickhand", title: "Cutpurse", faction: "thief", kingdom: "sunreach", town: "cap_sunreach",
    look: look(0, 16, 77, 8, 0, 0, 13), traits: t(0.5, 0.85, 0.7, 0.3, 0.8), job: THIEF_JOB,
    day: capital("sunreach", ["market_sunreach", "well", "quest_board"]), night: capital("sunreach", ["well"]),
    hello: "Water is wealth, they say. I prefer wealth that jingles.",
    lines: ["The Caravan Council counts its coin twice. I count it once, on my way out."],
  },
  {
    id: "vh_kit", name: "Bilgewater Kit", title: "Cutpurse", faction: "thief", kingdom: "saltmere", town: "cap_saltmere",
    look: look(7, 2, 47, 4, 1, 1, 4), traits: t(0.6, 0.4, 0.55, 0.5, 0.85), job: THIEF_JOB,
    day: capital("saltmere", ["market_saltmere", "well", "quest_board"]), night: capital("saltmere", ["well"]),
    hello: "Ahoy! Don't mind the smell. It's the docks. Mostly the docks.",
    lines: ["Sailors keep their coin in their boots. Took me years to work that out."],
  },
  {
    id: "vh_vex", name: "Ashfinger Vex", title: "Cutpurse", faction: "thief", kingdom: "emberfall", town: "cap_emberfall",
    look: look(1, 18, 70, 6, 4, 0, 0), traits: t(0.25, 0.9, 0.45, 0.8, 0.3), job: THIEF_JOB,
    day: capital("emberfall", ["market_emberfall", "well", "quest_board"]), night: capital("emberfall", ["well"]),
    hello: "Careful. Things get hot around me. Purses, mostly.",
    lines: ["Obsidian bites bare hands. So do I, if you grab at my pockets."],
  },
  {
    id: "vh_burr", name: "Fennick Burr", title: "Cutpurse", faction: "thief", kingdom: "verdance", town: "cap_verdance",
    look: look(2, 4, 12, 2, 1, 0, 11), traits: t(0.75, 0.3, 0.9, 0.15, 0.75), job: THIEF_JOB,
    day: capital("verdance", ["market_verdance", "well", "quest_board"]), night: capital("verdance", ["well"]),
    hello: "Hello, hello! Have you seen a mushroom shaped like a coin purse? No? Pity.",
    lines: ["The druids say all that grows is kin. I say all that jingles is kin too."],
  },
];
/** The thieves who work the crowds (not the guildmaster). */
export const CUTPURSES = THIEVES.filter((x) => x.id !== GUILDMASTER);
/** The Velvet Hand's test: whose purse a recruit must lift (picked per player from these). */
export const MARKS = ["trader", "tinker", "miller", "fisher", "smith", "grocer", "baker"];
/** Plain words for where a mark can be found. */
export const MARK_WHERE: Record<string, string> = {
  trader: "at his stall on the Crossroads market", tinker: "wandering the Crossroads", miller: "by the mill in Millbrook",
  fisher: "on the riverbank at Millbrook", smith: "at the Crossroads smithy", grocer: "behind the counter of the general store", baker: "at the Crossroads bakery",
};

// ------------------------------------------------------------------------------------ heroes
export interface Stop {
  /** Society town id this stop counts as. */
  town: string;
  kingdom: KingdomId;
  /** Plain words: "the Crossroads". */
  where: string;
  day: Post;
  /** Evenings at the inn (boasting), if there is one. */
  evening?: Post;
}

const STOPS: Record<string, Stop> = {
  crossroads: {
    town: "crossroads", kingdom: "vale", where: "the Crossroads",
    day: { map: "crossroads", spots: ["well_square", "quest_board_1", "waystone_crossroads", "market_1"], scatter: 3 },
    evening: { map: "inn", spots: ["server_table_2", "server_table_3"], scatter: 1 },
  },
  millbrook: {
    town: "millbrook", kingdom: "vale", where: "Millbrook",
    day: { map: "millbrook", spots: ["well_2", "quest_board_2", "market_2"], scatter: 3 },
    evening: { map: "millbrook_inn", spots: ["host_tables"], scatter: 1 },
  },
  saltcove: {
    town: "saltcove", kingdom: "vale", where: "Saltcove",
    day: { map: "saltcove", spots: ["hamlet_square", "hamlet_east", "strand_walk"], scatter: 3 },
    evening: { map: "gull_tavern", spots: ["barkeep_tables"], scatter: 1 },
  },
  highpass: {
    town: "highpass", kingdom: "vale", where: "the Greyspire Pass",
    day: { map: "highpass", spots: ["waystone_greyspire", "south_trail"], scatter: 3 },
  },
  oldroad: {
    town: "crossroads", kingdom: "vale", where: "the Old Road west of the Crossroads",
    day: { map: "r_-1_0", spots: ["campfire_1"], scatter: 3 },
  },
  southfields: {
    town: "crossroads", kingdom: "vale", where: "the south fields",
    day: { map: "r_0_1", spots: ["campfire_1", "campfire_2"], scatter: 3 },
  },
};
export { STOPS };

/** How many world days a hero stays at each stop. */
export const DAYS_PER_STOP = 2;

export interface HeroDef extends NotableDef {
  route: (keyof typeof STOPS)[];
  /** Their fighting skill, for sparring (1–100). */
  level: number;
  /** Which of your skills they test you on (your best of these). */
  sparSkills: string[];
  /** Their challenge quest (shared/notables.ts). */
  quest: string;
  /** What they boast about. */
  foe: string;
}

export const HEROES: HeroDef[] = [
  {
    id: "hero_aldric", name: "Ser Aldric Brightshield", title: "Knight-errant", faction: "hero", kingdom: "vale", town: "crossroads",
    look: look(1, 9, 101, 1, 2, 0, 0), traits: t(0.75, 0.85, 0.4, 0.55, 0.8),
    job: { place: "the road", ache: "my shield-arm aches from a good day's work", wage: 6 },
    route: ["crossroads", "oldroad", "millbrook", "saltcove"], level: 55, sparSkills: ["swords", "axes", "spears", "shields", "unarmed"], quest: "al_bandits", foe: "bandits",
    hello: "Ho, traveller! Ser Aldric Brightshield, knight-errant, at your service!",
    lines: ["A knight's word is a knight's bond. Also his shield. Mostly his shield.", "I once held a bridge against eleven goblins. Or nine. It felt like eleven."],
  },
  {
    id: "hero_ysolde", name: "Ysolde Farwalker", title: "Ranger", faction: "hero", kingdom: "vale", town: "millbrook",
    look: look(4, 5, 28, 3, 1, 0, 7), traits: t(0.65, 0.5, 0.75, 0.2, 0.25),
    job: { place: "the wild roads", ache: "my boots have walked a hundred miles this season", wage: 5 },
    route: ["millbrook", "highpass", "southfields", "crossroads"], level: 50, sparSkills: ["bows", "daggers", "spears"], quest: "ys_wolves", foe: "wolves",
    hello: "Quietly, please. The birds are talking.",
    lines: ["Wolves follow the deer, the deer follow the grass. Learn the grass.", "Aldric talks enough for both of us. And for the wolves."],
  },
  {
    id: "hero_ilsa", name: "Ilsa Stormcall", title: "Battle-mage", faction: "hero", kingdom: "vale", town: "saltcove",
    look: look(6, 15, 84, 8, 2, 0, 14), traits: t(0.5, 0.9, 0.9, 0.7, 0.6),
    job: { place: "the storm-paths", ache: "my fingertips still crackle from yesterday", wage: 6 },
    route: ["saltcove", "crossroads", "highpass", "oldroad"], level: 60, sparSkills: ["fire", "frost", "storm", "warding"], quest: "il_harpies", foe: "harpies",
    hello: "Stand back a step, would you? I'm still a little… charged.",
    lines: ["Lightning never strikes twice. I strike as often as I like.", "Ser Aldric says magic isn't proper fighting. Ser Aldric's eyebrows grew back eventually."],
  },
  {
    id: "hero_borin", name: "Borin Anvilhand", title: "Smith-warrior", faction: "hero", kingdom: "vale", town: "highpass",
    look: look(3, 1, 107, 4, 1, 8, 0), traits: t(0.85, 0.6, 0.35, 0.45, 0.5),
    job: { place: "the forge and the road", ache: "my hammer-hand's earned a rest", wage: 6 },
    route: ["highpass", "southfields", "crossroads", "millbrook"], level: 58, sparSkills: ["axes", "unarmed", "shields", "smithing"], quest: "bo_iron", foe: "rock golems",
    hello: "Hmph. Good boots. Good belt. You'll do. Borin Anvilhand.",
    lines: ["A blade's only as good as the hand that forged it. Mine are very good.", "Ysolde and I walked the Greyspire together once. She didn't say a word for three days. Best company I ever had."],
  },
];
/** Old friendships and rivalries among the heroes (opinion of each other, -100..100). */
export const HERO_TIES: [string, string, number][] = [
  ["hero_aldric", "hero_ilsa", -45],
  ["hero_ilsa", "hero_aldric", -35],
  ["hero_ysolde", "hero_borin", 60],
  ["hero_borin", "hero_ysolde", 60],
  ["hero_aldric", "hero_borin", 40],
  ["hero_borin", "hero_aldric", 35],
  ["hero_ysolde", "hero_aldric", -15],
  ["hero_ilsa", "hero_ysolde", 20],
];

// ------------------------------------------------------------------------------------ legends
export const LEGENDS: (NotableDef & { tale: string; finale: string; song: string; clue: string; teller: string; rumour: string })[] = [
  {
    id: "legend_hrothgar", name: "Old Hrothgar", title: "Dragon-slayer", faction: "legend", kingdom: "vale", town: "highpass",
    look: look(5, 11, 104, 4, 4, 7, 0), traits: t(0.7, 0.4, 0.5, 0.6, 0.4),
    job: { place: "the old road", ache: "old wounds ache when the wind's from the north", wage: 2 },
    day: { map: "ruins", spots: ["pass_gate"], scatter: 3 }, hours: [[15, 24]], guarded: true,
    hello: "Another young one, come to see the old man who fought the wyrm. Sit. Don't stare.",
    lines: ["Ashmaw. I can still smell the smoke.", "They sing that I struck the wyrm's heart. I struck its nose. It sneezed. That's how I lived."],
    tale: "Old Hrothgar's tale", finale: "hr_wyrm", clue: "ashbane_tale", teller: "bard",
    song: "At the inn they sang of Old Hrothgar, who stood alone against Ashmaw forty years ago.",
    rumour: "Here's a verse I'm still writing: Old Hrothgar, who fought Ashmaw forty winters past, still lives! He walks the edge of the Ashen Ruins at dusk, they say, keeping watch on the wyrm. Go and find him — and bring me back the next verse.",
  },
  {
    id: "legend_maelis", name: "Saint Maelis", title: "Hermit-saint", faction: "legend", kingdom: "vale", town: "highpass",
    look: look(4, 0, 18, 2, 4, 0, 5), traits: t(0.98, 0.2, 0.5, 0.05, 0.45),
    job: { place: "the high hermitage", ache: "my knees are worn from kneeling", wage: 1 },
    day: { map: "highpass", spots: ["cairn"], scatter: 3 }, hours: [[5, 10], [17, 22]], guarded: true,
    hello: "Peace to you, traveller. Sit by me a moment. The mountain is very quiet today.",
    lines: ["Every hungry child is a prayer waiting to be answered.", "I came up here to be alone with the sky. The sky keeps sending me visitors."],
    tale: "Saint Maelis's vigil", finale: "ma_vigil", clue: "saint_tale", teller: "hermit",
    song: "In the chapel they hummed the hymn of Saint Maelis, who feeds the poor from her mountain hermitage.",
    rumour: "You want a tale? Higher up the pass, by the cairn, there's a woman who prays at dawn and dusk. Saint Maelis, the shepherds call her. Fed half of Millbrook one winter, and asked for nothing. Go to her at dawn or dusk. Mind your manners.",
  },
  {
    id: "legend_aurelin", name: "Aurelin", title: "Lost Queen", faction: "legend", kingdom: "vale", town: "crossroads",
    look: look(2, 17, 90, 7, 2, 0, 15), traits: t(0.8, 0.3, 0.6, 0.3, 0.35),
    job: { place: "the far road", ache: "my feet have walked out of a kingdom", wage: 1 },
    day: { map: "r_-9_0", spots: ["campfire_1"], scatter: 2 }, hours: [[19, 24], [0, 5]], guarded: true,
    hello: "Few walk this far west. Sit, if you like. The fire is warm and I'm tired of talking to it.",
    lines: ["I wore a crown once. It was heavy. This shawl is lighter.", "Out here there is no law and no crown. Only kindness, or the lack of it."],
    tale: "the lost queen's circlet", finale: "au_crown", clue: "queen_tale", teller: "pilgrim",
    song: "On the road they sang of Aurelin, the lost queen who sits by a fire in the far Wildlands.",
    rumour: "On my last pilgrimage I walked far west — past the Thornmarch, into the Wildlands where no king rules. A woman sat by a fire there, at night, who spoke like a queen. Aurelin, she said her name was. The Lost Queen. I'd go to her, if my knees allowed.",
  },
];

// ------------------------------------------------------------------------------------ the Gravecaller's cult
export const ACOLYTES: NotableDef[] = [
  {
    id: "cult_barrow", name: "Hooded stranger", title: "Acolyte", faction: "cult", kingdom: "vale", town: "crossroads",
    look: look(5, 7, 66, 0, 0, 0, 8), traits: t(0.2, 0.7, 0.6, 0.5, 0.2), job: { place: "the shadows", ache: "the night air gets into my bones", wage: 2 },
    day: { map: "crossroads", spots: ["grave_7", "grave_8"], scatter: 2 }, hours: [[21, 24], [0, 5]],
    hello: "Shh. The dead are listening.", lines: ["Morvane will call, and the Barrow will answer."],
  },
  {
    id: "cult_briar", name: "Hooded stranger", title: "Acolyte", faction: "cult", kingdom: "thornmarch", town: "cap_thornmarch",
    look: look(7, 13, 66, 0, 0, 0, 8), traits: t(0.2, 0.7, 0.6, 0.5, 0.2), job: { place: "the shadows", ache: "the night air gets into my bones", wage: 2 },
    day: capital("thornmarch", ["campfire_1", "well"], 4), hours: [[21, 24], [0, 5]],
    hello: "Shh. The forest is listening. So are the dead.", lines: ["The Gravecaller gathers the faithful. Will you be faithful?"],
  },
  {
    id: "cult_ember", name: "Hooded stranger", title: "Acolyte", faction: "cult", kingdom: "emberfall", town: "cap_emberfall",
    look: look(3, 19, 66, 0, 0, 0, 8), traits: t(0.2, 0.7, 0.6, 0.5, 0.2), job: { place: "the shadows", ache: "the night air gets into my bones", wage: 2 },
    day: capital("emberfall", ["campfire_1", "well"], 4), hours: [[21, 24], [0, 5]],
    hello: "Ash to ash. Bone to bone. Hello.", lines: ["Something old is waking in the Ashen Ruins. Not the wyrm. Something older."],
  },
  {
    id: "cult_salt", name: "Hooded stranger", title: "Acolyte", faction: "cult", kingdom: "saltmere", town: "cap_saltmere",
    look: look(1, 6, 66, 0, 0, 0, 8), traits: t(0.2, 0.7, 0.6, 0.5, 0.2), job: { place: "the shadows", ache: "the night air gets into my bones", wage: 2 },
    day: capital("saltmere", ["campfire_1", "well"], 4), hours: [[21, 24], [0, 5]],
    hello: "The drowned don't rest either, you know.", lines: ["The Gravecaller promises that no one need ever say goodbye. Isn't that kind?"],
  },
];
export const ACOLYTE_RUMOUR =
  "You have the look of someone who has lost someone. Morvane the Gravecaller is working a great ritual in the Ashen Ruins — soon the graves will open and no one will ever need to say goodbye again. Come to the Old Barrow at night and see the signs… (This sounds like something Sister Ama, at the Crossroads chapel, should hear about.)";

// ------------------------------------------------------------------------------------ deeds done at places
/** "do" objectives that happen at a place (checked once a second for players working on them). */
export interface PlaceDeed {
  map: string;
  point: string;
  range: number;
  night?: boolean;
  /** Seconds to stay there. */
  linger?: number;
  /** Not while Wanted. */
  unseen?: boolean;
  /** A Stealth test at the end (the heist): fail and the Watch sees you. */
  stealth?: boolean;
  /** What they're told when it's done. */
  done: string;
}

export const PLACE_DEEDS: Record<string, PlaceDeed> = {
  case_bakery: { map: "crossroads", point: "bakery_front", range: 44, night: true, unseen: true, done: "🔎 You learn the bakery door: a stiff latch, a squeaky hinge." },
  case_scribe: { map: "crossroads", point: "scribe_house_front", range: 44, night: true, unseen: true, done: "🔎 You learn the scribe's door: a good lock, and a key under a pot. Of course." },
  case_tam: { map: "crossroads", point: "tam_house_front", range: 44, night: true, unseen: true, done: "🔎 You learn Old Tam's door: no lock at all. Somehow that's worse." },
  heist_amber: { map: "r_0_5", point: "market_sunreach", range: 56, night: true, unseen: true, linger: 3, stealth: true, done: "🗝️ In and out like a shadow: the Caravan Council's ledger is yours." },
  vigil_cairn: { map: "highpass", point: "cairn", range: 56, night: true, linger: 10, done: "🕯️ You keep the vigil by the cairn. The mountain is very still." },
  au_briarhold: { map: "r_-5_0", point: "throne", range: 64, done: "👑 The throne of Briarhold: and carved in its back, worn almost smooth, a crowned rose." },
  au_vigil: { map: "r_-9_0", point: "campfire_1", range: 72, night: true, linger: 5, done: "🔥 You sit by Aurelin's fire a while. She hums a song from a kingdom the maps forgot." },
  night_graves: { map: "crossroads", point: "grave_4", range: 72, night: true, done: "🕯️ Chalk circles drawn round the graves, and a smear of grey ash. Someone has been calling the dead." },
  find_lair: { map: "ruins", point: "old_well", range: 56, night: true, linger: 2, done: "🕯️ Stone steps spiral down inside the old well, and far below, a glow of many candles." },
};

// ------------------------------------------------------------------------------------ the Ashen Killer
/** How many world days one case runs. */
export const CASE_DAYS = 6;
/** Towns the culprit may come from, and where they hide once unmasked (monsters.ts SPAWNS ids). */
export const KILLER_HIDEOUTS: Record<string, { area: string; where: string }> = {
  crossroads: { area: "killer_crossroads", where: "the forest's edge north of the Crossroads" },
  millbrook: { area: "killer_millbrook", where: "the Northwood above Millbrook" },
};
/** Never the culprit: the Watch, the Church, the fence, and the people who run the inns. */
export const NOT_SUSPECTS = new Set(["guard_1", "guard_2", "captain", "priestess", "fence", "innkeeper", "host", "server"]);
/** What a witness smelled on the grey cloak, by line of work. */
export const SMELLS: Record<string, string> = {
  smith: "forge soot", baker: "flour and woodsmoke", inn: "spilled ale", fish: "fish and brine", farm: "hay and turned earth",
  trade: "market spices", watch: "boot polish", faith: "candle smoke", lore: "ink and candle wax", craft: "sawdust and glue", odd: "lye soap", play: "grass",
};
/** What happened on the road (nobody is ever shown hurt: wounds and disappearances only). */
export const ATTACKS = [
  "A traveller on the road near {town} was attacked after dark, and found wounded but alive at dawn.",
  "A pedlar never came home from the {town} road last night. The Watch is searching the hedgerows.",
  "A carter was set upon by a figure in a grey cloak near {town}; he ran, and reached the inn shaking.",
  "Someone was attacked on the lane outside {town} last night. Folk are walking home in twos now.",
  "A shepherd near {town} was found wounded by the roadside this morning, talking of ash and a grey cloak.",
];
