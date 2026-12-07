import { MONSTER_PLURALS, type Objective, type QuestMonster, type Reward } from "@talesreach/shared";

/**
 * The quest board on the market square (task 2.10) — server-only. Jobs are written from what's
 * happening in the world: monsters that are thriving get hunts posted, things the trader is short
 * of get deliveries. Bounties from the Watch sit beside them. Pay tables stay here.
 */

/** A job or bounty, as stored in a player's journal once taken. */
export interface BoardQuest {
  id: string;
  kind: "job" | "bounty";
  title: string;
  text: string;
  objectives: Objective[];
  reward: Reward;
}

export const BOARD_JOBS = 4;
export const BOARD_REFRESH_MS = 20 * 60_000;

/** Hunts the board can post: how many to ask for and the pay per kill. */
export const HUNTS: Partial<Record<QuestMonster, { min: number; max: number; pay: number; text: string }>> = {
  field_rat: { min: 4, max: 7, pay: 4, text: "The rats are back in Brightfield's barley. The farmers pay per tail." },
  wild_boar: { min: 2, max: 3, pay: 9, text: "Boars are rooting up the forest edge. Thin the herd — the butcher's grateful." },
  grey_wolf: { min: 2, max: 3, pay: 12, text: "Wolves are bold near the forest roads again. Travellers are scared." },
  goblin_scout: { min: 2, max: 4, pay: 11, text: "Goblin scouts are watching the north road. Chase them off." },
  bog_lurker: { min: 2, max: 3, pay: 14, text: "Lurkers in the Fenmarsh have dragged off a fisherman's boat. Again." },
  ghoul: { min: 3, max: 4, pay: 13, text: "The dead walk at the Old Barrow Graveyard. The priest asks for help." },
  bandit: { min: 2, max: 3, pay: 16, text: "Bandits at the hideout robbed a cart on the west road. Teach them a lesson." },
  // Task 5.1: the wild regions.
  harpy: { min: 2, max: 4, pay: 14, text: "Harpies are snatching packs from travellers on Greyspire Pass. Arrows work best." },
  shore_crab: { min: 4, max: 6, pay: 5, text: "Crabs have overrun the Saltcove strand. The cook at the Mill Wheel wants the shells cleared." },
  smuggler: { min: 2, max: 3, pay: 17, text: "Smugglers at Saltcove are dodging the crown's tax. Break up their cove." },
  skeleton: { min: 3, max: 5, pay: 12, text: "The dead of the Ashen Ruins are stirring. Lay them to rest — maces and holy light work best." },
  cultist: { min: 2, max: 3, pay: 18, text: "Ashen cultists chant in the Sunken Temple, trying to wake something. Stop them." },
};

/** Deliveries the board can post (for the trader): how many and the pay per item. */
export const DELIVERIES: Record<string, { min: number; max: number; pay: number }> = {
  berries: { min: 4, max: 8, pay: 3 },
  mushroom: { min: 3, max: 6, pay: 4 },
  herbs: { min: 2, max: 4, pay: 6 },
  logs: { min: 3, max: 6, pay: 5 },
  raw_fish: { min: 2, max: 4, pay: 6 },
  iron_ore: { min: 2, max: 4, pay: 8 },
};

/** Bounties from the Watch on dangerous beasts. Claim one, then it's gone for you for a while. */
export const BOUNTIES: (BoardQuest & { waitMs: number })[] = [
  {
    id: "bounty_shamans",
    kind: "bounty",
    title: "Wanted: goblin shamans",
    text: "The goblin camp's shamans keep their warriors alive. Put two of them down. — Captain Hale of the Watch",
    objectives: [{ type: "kill", monster: "goblin_shaman", count: 2 }],
    reward: { coins: 50 },
    waitMs: 8 * 3600_000,
  },
  {
    id: "bounty_bandits",
    kind: "bounty",
    title: "Wanted: the hideout gang",
    text: "Three bandits from the western hideout, any three. They know what they did. — Captain Hale",
    objectives: [{ type: "kill", monster: "bandit", count: 3 }],
    reward: { coins: 65, items: [{ def: "bread", qty: 2 }] },
    waitMs: 8 * 3600_000,
  },
  {
    id: "bounty_troll",
    kind: "bounty",
    title: "Wanted: the Whisperwood troll",
    text: "A troll is crushing carts in the northern forest. It heals fast — bring fire. — Captain Hale",
    objectives: [{ type: "kill", monster: "forest_troll", count: 1 }],
    reward: { coins: 120 },
    waitMs: 20 * 3600_000,
  },
  {
    id: "bounty_stag",
    kind: "bounty",
    title: "Wanted: the Hollow Stag",
    text: "The white stag of the Ancient Grove has turned on travellers by night. Bring friends. — Captain Hale",
    objectives: [{ type: "kill", monster: "hollow_stag", count: 1 }],
    reward: { coins: 250 },
    waitMs: 20 * 3600_000,
  },
  // Task 5.1.
  {
    id: "bounty_golem",
    kind: "bounty",
    title: "Wanted: rock golems on the pass",
    text: "Golems have woken in Greyspire's boulder fields and the miners won't go up. Bring a hammer. — Captain Hale",
    objectives: [{ type: "kill", monster: "rock_golem", count: 2 }],
    reward: { coins: 140 },
    waitMs: 20 * 3600_000,
  },
  {
    id: "bounty_giant",
    kind: "bounty",
    title: "Wanted: the frost giant of the Frostpeaks",
    text: "A frost giant has closed the high pass. Fire melts its temper. Go with friends. — Captain Hale",
    objectives: [{ type: "kill", monster: "frost_giant", count: 1 }],
    reward: { coins: 220 },
    waitMs: 20 * 3600_000,
  },
  {
    id: "bounty_serpent",
    kind: "bounty",
    title: "Wanted: the Saltcove serpent",
    text: "Something long and green lurks in the Saltcove surf and the fishermen won't go out. — Captain Hale",
    objectives: [{ type: "kill", monster: "sea_serpent", count: 1 }],
    reward: { coins: 200 },
    waitMs: 20 * 3600_000,
  },
  {
    id: "bounty_wyrm",
    kind: "bounty",
    title: "The realm's call: slay Ashmaw",
    text: "Ashmaw the Elder Wyrm sleeps on its hoard in the Ashen Ruins, beyond Greyspire Pass. When it wakes, the realm needs every blade. Fire won't hurt it; frost will. — By order of the crown",
    objectives: [{ type: "kill", monster: "elder_wyrm", count: 1 }],
    reward: { coins: 500, items: [{ def: "healing_draught", qty: 3 }] },
    waitMs: 48 * 3600_000,
  },
];
export const BOUNTY_BY_ID: Record<string, (typeof BOUNTIES)[number]> = Object.fromEntries(BOUNTIES.map((b) => [b.id, b]));

export interface AreaInfo {
  kind: string;
  alive: number;
  count: number;
}

const between = (random: () => number, min: number, max: number) => min + Math.floor(random() * (max - min + 1));

/**
 * A fresh set of jobs. Hunts come from monster kinds that are out in force right now (their areas
 * are mostly full); deliveries from things the trader is short of. Ids are numbered by `seq`.
 */
export function writeJobs(
  areas: AreaInfo[],
  isShort: (def: string) => boolean,
  itemName: (def: string) => string,
  random: () => number,
  seq: number,
): BoardQuest[] {
  // Monster kinds weighted by how full their areas are.
  const strength = new Map<string, { alive: number; count: number }>();
  for (const a of areas) {
    if (!HUNTS[a.kind as QuestMonster]) continue;
    const s = strength.get(a.kind) ?? { alive: 0, count: 0 };
    s.alive += a.alive;
    s.count += a.count;
    strength.set(a.kind, s);
  }
  const thriving = [...strength.entries()].filter(([, s]) => s.count > 0 && s.alive / s.count >= 0.6).map(([k]) => k as QuestMonster);
  const short = Object.keys(DELIVERIES).filter((d) => isShort(d));
  const shuffle = <T>(list: T[]) => {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [list[i], list[j]] = [list[j]!, list[i]!];
    }
    return list;
  };
  const jobs: BoardQuest[] = [];
  const hunts = shuffle(thriving).slice(0, 2);
  const deliveries = shuffle(short).slice(0, BOARD_JOBS - hunts.length);
  for (const kind of hunts) {
    const h = HUNTS[kind]!;
    const n = between(random, h.min, h.max);
    jobs.push({
      id: `job_${seq}_${jobs.length}`,
      kind: "job",
      title: `Hunt: ${n} ${MONSTER_PLURALS[kind].toLowerCase()}`,
      text: h.text,
      objectives: [{ type: "kill", monster: kind, count: n }],
      reward: { coins: n * h.pay, xp: { skill: "hunting", amount: n * 4 } },
    });
  }
  for (const def of deliveries) {
    const d = DELIVERIES[def]!;
    const n = between(random, d.min, d.max);
    jobs.push({
      id: `job_${seq}_${jobs.length}`,
      kind: "job",
      title: `Deliver: ${n} × ${itemName(def)}`,
      text: `Bram the trader has run out of ${itemName(def).toLowerCase()} and his customers are grumbling. Bring some to the board; the Watch passes them on.`,
      objectives: [{ type: "bring", def, count: n }],
      reward: { coins: n * d.pay },
    });
  }
  return jobs;
}
