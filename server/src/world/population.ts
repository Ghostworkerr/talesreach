import { AGE_ADULT, AGE_CHILD, AGE_ELDER, KINGDOMS, capitalAt, type AgeBand, type GameMap, type KingdomId } from "@talesreach/shared";
import type { NpcDef, Routine } from "./npcs.js";
import type { Dialog, TalkContext } from "./dialogue.js";

/**
 * The towns' families (owner request: "add more NPCs — kids, adults etc — to give the world more
 * life like a real world"). Every home on a town's map (`home_<n>` points: cottages, huts and the
 * shacks of the poorer quarter; tools/maps/add-homes.mjs and shared/src/worldgen/town.ts) gets a
 * household: one or two grown-ups, up to three children aged 5–14, sometimes a grandparent, all
 * sharing a family name. Their day follows their age — grown-ups work their trade, children go to
 * morning lessons and then play, elders stroll and sit by the well — and everyone is home by dusk.
 *
 * Deterministic: the same map always gives the same people (ids `hh_<town>_<home>_<role><k>`, role
 * a = grown-up, e = elder, c = child; point-name safe). Server-only, like every NPC's data.
 *
 * Children are only ever children: no romance, no trade, no jobs, nobody's mark (npcRoom/law check
 * `age`), and the society never lets them court (society.ts).
 */

export type Gender = "f" | "m";
export type Role = "parent" | "child" | "elder";

export interface Kin {
  id: string;
  name: string;
  /** What this villager calls them: "mum", "son", "wife", "gran"… */
  rel: string;
  years: number;
}

export interface Villager {
  def: NpcDef & { age: AgeBand; years: number };
  role: Role;
  gender: Gender;
  years: number;
  family: string;
  household: string;
  /** Their trade (grown-ups), the trade they retired from (elders), or "" (children). */
  trade: string;
  kin: Kin[];
  dialog: (name: string, ctx: TalkContext) => Dialog;
}

export interface Household {
  id: string;
  family: string;
  map: string;
  town: string;
  kingdom: KingdomId;
  home: string;
  members: Villager[];
}

export interface TownPopulation {
  map: string;
  town: string;
  kingdom: KingdomId;
  households: Household[];
  villagers: Villager[];
}

/** How many extra villagers each kind of town has (inclusive). */
export const POPULATION_TARGETS = {
  crossroads: [30, 60],
  millbrook: [20, 40],
  capital: [25, 45],
} as const;

// ------------------------------------------------------------------------------------ names
type Culture = KingdomId;
const NAMES: Record<Culture, { f: string[]; m: string[]; family: string[] }> = {
  vale: {
    f: ["Alys", "Maud", "Edith", "Rosa", "Agnes", "Joan", "Tilly", "Mabel", "Isolde", "Wenna", "Elsie", "Hettie", "Molly", "Bryony", "Cecily", "Ada"],
    m: ["Wat", "Hob", "Tam", "Piers", "Roger", "Ned", "Osric", "Gil", "Alfie", "Hugh", "Ralf", "Simkin", "Dunstan", "Jem", "Colin", "Wilfred"],
    family: ["Cooper", "Thatcher", "Miller", "Fletcher", "Baker", "Hayward", "Brook", "Ashdown", "Greenhill", "Tanner", "Weaver", "Oakes", "Fairweather", "Holt", "Marsh", "Penny"],
  },
  thornmarch: {
    f: ["Briar", "Sable", "Wren", "Nettle", "Ivy", "Sloe", "Rowan", "Hazel", "Fenna", "Linnet"],
    m: ["Rook", "Thane", "Hawke", "Moss", "Ashby", "Corvin", "Garrick", "Bracken", "Holt", "Tamsin"],
    family: ["Thornwood", "Blackbriar", "Hollowell", "Greenleaf", "Ashgrove", "Stagg", "Wolfe", "Ferncombe", "Oakhart", "Mossley"],
  },
  frosthold: {
    f: ["Sigrun", "Hilde", "Ragna", "Eira", "Ylva", "Astrid", "Solveig", "Brynja", "Gerd", "Inga"],
    m: ["Bjarne", "Torvald", "Halvard", "Gunnar", "Leif", "Orm", "Sven", "Erling", "Ulf", "Knut"],
    family: ["Ironside", "Frostbeard", "Stonefist", "Snowdon", "Hammerfell", "Coldwater", "Greycliff", "Bearsson", "Winterholt", "Icevale"],
  },
  sunreach: {
    f: ["Amira", "Layla", "Nadia", "Yasmin", "Zara", "Leila", "Soraya", "Farah", "Samira", "Dalia"],
    m: ["Darius", "Karim", "Tariq", "Samir", "Idris", "Rami", "Hakim", "Omar", "Faris", "Jamal"],
    family: ["al-Rashid", "Sandwell", "Dunewalker", "al-Nadir", "Oasisborn", "Sunmantle", "Goldsand", "al-Hamra", "Palmer", "Starwatch"],
  },
  saltmere: {
    f: ["Marina", "Coral", "Nerys", "Pearl", "Isla", "Merrow", "Tamsin", "Morwenna", "Kerra", "Elowen"],
    m: ["Finn", "Jory", "Callum", "Dorran", "Bosun", "Ronan", "Gale", "Kit", "Petroc", "Cadan"],
    family: ["Netley", "Saltash", "Tidewell", "Kelp", "Harbour", "Seaborne", "Rockpool", "Gullsby", "Driftwood", "Anchor"],
  },
  emberfall: {
    f: ["Cinder", "Pyra", "Ember", "Morra", "Thera", "Sorrel", "Ashka", "Vela", "Rhea", "Kindra"],
    m: ["Vesh", "Ashlo", "Ignis", "Kael", "Drak", "Voss", "Calder", "Brann", "Tor", "Fenn"],
    family: ["Ashborn", "Emberly", "Flintlock", "Coalridge", "Firebrand", "Smoulder", "Basalt", "Cindervale", "Scorch", "Hearthstone"],
  },
  verdance: {
    f: ["Fern", "Willow", "Hazel", "Sage", "Clover", "Juniper", "Laurel", "Briony", "Daisy", "Poppy"],
    m: ["Rowan", "Alder", "Linden", "Thistle", "Birch", "Oakley", "Ash", "Bramble", "Reed", "Heath"],
    family: ["Greenbough", "Mossfoot", "Leafwhistle", "Bloomfield", "Rootwell", "Dewberry", "Thornapple", "Fernsby", "Willowmere", "Petalbrook"],
  },
};

const TRADES = ["Baker", "Weaver", "Cooper", "Mason", "Fisher", "Herbalist", "Tanner", "Potter", "Carpenter", "Brewer", "Chandler", "Cobbler", "Farmer", "Shepherd", "Tailor", "Thatcher", "Woodcutter", "Washer"];
/** Trades the poorer quarter's folk mostly do. */
const HUMBLE = ["Washer", "Woodcutter", "Tanner", "Fisher", "Thatcher", "Cobbler", "Farmer"];

/** What a child boasts about a parent's trade (finishes "My mum …"). */
const BOAST: Record<string, string> = {
  Baker: "bakes the best bread in town",
  Weaver: "can weave cloth in every colour of the rainbow",
  Cooper: "makes barrels so tight not one drop gets out",
  Mason: "built half the walls in town. Well, some of them",
  Fisher: "once caught a fish as big as me",
  Herbalist: "knows a plant for every ache and sniffle",
  Tanner: "makes the softest leather. It smells funny though",
  Potter: "makes pots and lets me paint the flowers on them",
  Carpenter: "made my bed and my stool and a wooden horse",
  Brewer: "makes the cider everyone drinks at festivals",
  Chandler: "makes candles that smell like honey",
  Cobbler: "made my boots, and they've never once let water in",
  Farmer: "grows the fattest turnips you ever saw",
  Shepherd: "knows every one of our sheep by name",
  Tailor: "sewed my coat with a secret pocket",
  Thatcher: "can climb roofs like a squirrel",
  Woodcutter: "can split a log with one swing",
  Washer: "gets every shirt in town clean as snow",
};

/** A grown-up's word about their own work. */
const TRADE_TALK: Record<string, string> = {
  Baker: "The ovens were lit before the cock crowed. Bread waits for no one.",
  Weaver: "The loom's clacking all day. I dream in threads.",
  Cooper: "A good barrel holds water and secrets alike.",
  Mason: "Stone remembers every mistake. So I don't make any.",
  Fisher: "The fish were shy this morning. Tomorrow they'll come.",
  Herbalist: "Mint for the belly, willow for the head. Remember that.",
  Tanner: "Hard work, tanning. Honest, though.",
  Potter: "Clay up to my elbows, as usual.",
  Carpenter: "Measure twice, cut once. My father's words, and his father's.",
  Brewer: "This year's cider will be a good one. I can feel it.",
  Chandler: "Long nights mean good trade for a candle-maker.",
  Cobbler: "Every boot in town has passed through my hands at least once.",
  Farmer: "Rain's been kind to the fields this season.",
  Shepherd: "The lambs are growing fast. So is the work.",
  Tailor: "A stitch in time, as they say. I'd know.",
  Thatcher: "A good roof keeps a family dry for twenty winters.",
  Woodcutter: "Plenty of wood for the winter, if my back holds.",
  Washer: "Mud, grass, soup — I've scrubbed it all.",
};

const KID_BRAG = [
  "is the fastest runner in {town}",
  "knows every bird by its song",
  "wants to be a knight, bless them",
  "can already read the signposts",
  "found a lost lamb all by themselves last spring",
  "sings louder than the bard",
];
const DREAMS = ["a knight", "a baker", "a sailor", "a healer", "an explorer", "a smith", "a bard", "a ranger", "a hero like you"];
const PLAY = [
  "We're playing tag. You're it!",
  "We found a frog by the well. We named him Sir Hops.",
  "{sib} always wins at hopscotch. It's not fair!",
  "{sib} and I are building a fort out of crates.",
  "Shh! I'm hiding from {sib}. Don't tell!",
];

// ------------------------------------------------------------------------------------ helpers
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return h;
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pickR = <T>(r: () => number, list: readonly T[]): T => list[Math.floor(r() * list.length) % list.length]!;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Which town a map is (and whose): the Vale's two villages, or a kingdom's capital. */
export function townOfMap(mapName: string): { town: string; kingdom: KingdomId; key: string; kind: keyof typeof POPULATION_TARGETS } | null {
  if (mapName === "crossroads") return { town: "crossroads", kingdom: "vale", key: "cr", kind: "crossroads" };
  if (mapName === "millbrook") return { town: "millbrook", kingdom: "vale", key: "mb", kind: "millbrook" };
  const m = /^r_(-?\d+)_(-?\d+)$/.exec(mapName);
  const k = m ? capitalAt(Number(m[1]), Number(m[2])) : null;
  if (k && k !== "vale") return { town: `cap_${k}`, kingdom: k, key: k.slice(0, 5), kind: "capital" };
  return null;
}

/** The places a town's folk go, read from its map's points. */
function placesOf(map: GameMap) {
  const names = new Set(map.points.map((p) => p.name));
  const named = (...list: string[]) => list.filter((n) => names.has(n));
  const homes = map.points
    .filter((p) => /^home_\d+$/.test(p.name))
    .sort((a, b) => Number(a.name.slice(5)) - Number(b.name.slice(5)));
  const square = [
    ...named("well_square", "miller_square"),
    ...map.points.filter((p) => p.type === "well" || p.type === "quest_board" || p.type === "market").map((p) => p.name),
  ];
  const lessons = named("chapel_front").length ? named("chapel_front") : map.points.filter((p) => p.type === "quest_board").map((p) => p.name);
  const benches = [...named("inn_front", "chapel_front"), ...map.points.filter((p) => p.type === "well").map((p) => p.name)];
  const fronts = [
    ...map.points.filter((p) => /_front$/.test(p.name)).map((p) => p.name),
    ...map.points.filter((p) => /^townsfolk_\d+$/.test(p.name)).map((p) => p.name).slice(0, 12),
  ];
  const fields = named("farm_gate", "miller_fields", "north_trail", "east_road");
  const water = map.points.filter((p) => p.type === "water").map((p) => p.name).slice(0, 4);
  const work: Record<string, string[]> = {
    Farmer: fields, Shepherd: fields, Woodcutter: fields, Fisher: water,
    Baker: named("bakery_front"), Herbalist: named("rook_house_front"), Washer: [...named("well_square"), ...map.points.filter((p) => p.type === "well").map((p) => p.name)],
  };
  return { homes, square: square.length ? square : fronts.slice(0, 3), lessons: lessons.length ? lessons : square, benches: benches.length ? benches : square, fronts, work };
}

// ------------------------------------------------------------------------------------ households
interface Plan {
  role: Role;
  gender: Gender;
  years: number;
  first: string;
  trade: string;
}

/** Everyone who lives in this town's homes (deterministic; [] if the map isn't a town with homes). */
export function townPopulation(mapName: string, map: GameMap): TownPopulation | null {
  const t = townOfMap(mapName);
  if (!t) return null;
  const places = placesOf(map);
  const names = NAMES[t.kingdom];
  const [min, max] = POPULATION_TARGETS[t.kind];
  // ---- who lives in each home ----
  const plans: { home: string; kind: string; family: string; people: Plan[] }[] = [];
  const usedFamilies = new Set<string>();
  const usedFirsts = new Map<string, number>();
  const firstName = (r: () => number, g: Gender) => {
    const list = names[g];
    // Prefer a name not yet used in this town (a little variety), but never loop forever.
    let best = pickR(r, list);
    for (let i = 0; i < 4 && (usedFirsts.get(best) ?? 0) > 0; i++) best = pickR(r, list);
    usedFirsts.set(best, (usedFirsts.get(best) ?? 0) + 1);
    return best;
  };
  for (const home of places.homes) {
    const r = rng(hash(`${mapName}:${home.name}`));
    const kind = home.kind ?? "cottage";
    let family = pickR(r, names.family);
    for (let i = 0; i < 6 && usedFamilies.has(family); i++) family = pickR(r, names.family);
    usedFamilies.add(family);
    const people: Plan[] = [];
    const poor = kind === "shack";
    const tradeOf = () => pickR(r, poor ? HUMBLE : TRADES);
    const roll = r();
    if (roll < 0.08 && !poor) {
      // An old couple whose children have grown and gone.
      people.push({ role: "elder", gender: "f", years: 64 + Math.floor(r() * 14), first: firstName(r, "f"), trade: tradeOf() });
      people.push({ role: "elder", gender: "m", years: 64 + Math.floor(r() * 14), first: firstName(r, "m"), trade: tradeOf() });
    } else {
      const two = r() < (poor ? 0.6 : 0.85);
      const g1: Gender = r() < 0.5 ? "f" : "m";
      const y1 = 26 + Math.floor(r() * 18);
      people.push({ role: "parent", gender: g1, years: y1, first: firstName(r, g1), trade: tradeOf() });
      if (two) {
        const g2: Gender = g1 === "f" ? "m" : "f";
        people.push({ role: "parent", gender: g2, years: Math.max(24, y1 + Math.floor(r() * 7) - 3), first: firstName(r, g2), trade: tradeOf() });
      }
      const kidsRoll = r();
      const kids = kidsRoll < 0.12 ? 0 : kidsRoll < 0.42 ? 1 : kidsRoll < 0.8 ? 2 : 3;
      for (let k = 0; k < kids; k++) {
        const g: Gender = r() < 0.5 ? "f" : "m";
        people.push({ role: "child", gender: g, years: 5 + Math.floor(r() * 10), first: firstName(r, g), trade: "" });
      }
      if (r() < (poor ? 0.12 : 0.28)) {
        const g: Gender = r() < 0.55 ? "f" : "m";
        people.push({ role: "elder", gender: g, years: 62 + Math.floor(r() * 18), first: firstName(r, g), trade: tradeOf() });
      }
    }
    plans.push({ home: home.name, kind, family, people });
  }
  // ---- keep the town within its numbers (drop the last-born, or add one) ----
  const total = () => plans.reduce((n, p) => n + p.people.length, 0);
  for (let i = plans.length - 1; total() > max && i >= 0; i--) {
    const p = plans[i]!;
    while (total() > max && p.people.length > 1) p.people.pop();
  }
  for (let i = 0; total() < min && plans.length && i < plans.length * 3; i++) {
    const p = plans[i % plans.length]!;
    if (p.people.filter((x) => x.role === "child").length >= 3 || !p.people.some((x) => x.role === "parent")) continue;
    const r = rng(hash(`${mapName}:${p.home}:more${i}`));
    const g: Gender = r() < 0.5 ? "f" : "m";
    p.people.push({ role: "child", gender: g, years: 5 + Math.floor(r() * 10), first: firstName(r, g), trade: "" });
  }

  // ---- the people ----
  const households: Household[] = [];
  const all: Villager[] = [];
  const homeNames = places.homes.map((h) => h.name);
  const city = t.kind === "capital" ? KINGDOMS[t.kingdom].capital.name : t.town === "crossroads" ? "the Crossroads" : "Millbrook";
  for (const plan of plans) {
    const hi = plan.home.slice(5);
    const hid = `hh_${t.key}_${hi}`;
    const counts = { a: 0, c: 0, e: 0 };
    const members: Villager[] = [];
    // Children by age, oldest first (so "big sister" reads right).
    const ordered = [...plan.people.filter((p) => p.role !== "child"), ...plan.people.filter((p) => p.role === "child").sort((a, b) => b.years - a.years)];
    for (const p of ordered) {
      const letter = p.role === "parent" ? "a" : p.role === "child" ? "c" : "e";
      const id = `hh_${t.key}_${hi}_${letter}${++counts[letter]}`;
      const band: AgeBand = p.role === "child" ? AGE_CHILD : p.role === "elder" ? AGE_ELDER : AGE_ADULT;
      const title = p.role === "child" ? (p.gender === "f" ? "Village lass" : "Village lad") : p.role === "elder" ? `Retired ${p.trade.toLowerCase()}` : p.trade;
      const def: Villager["def"] = {
        id, name: p.first, title, frame: 0, map: mapName, start: plan.home, age: band, years: p.years,
        speed: band === AGE_CHILD ? 46 : band === AGE_ELDER ? 27 : 36,
        scatter: band === AGE_CHILD ? 2 : 1,
        routines: [],
      };
      members.push({ def, role: p.role, gender: p.gender, years: p.years, family: plan.family, household: hid, trade: p.trade, kin: [], dialog: () => ({ speaker: "", point: "", text: "", options: [] }) });
    }
    // ---- family ties, from each one's point of view ----
    const parents = members.filter((m) => m.role === "parent");
    const word = (rel: Record<Gender, string>, g: Gender) => rel[g];
    for (const m of members) {
      for (const o of members) {
        if (o === m) continue;
        let rel: string;
        if (m.role === "child") {
          if (o.role === "parent") rel = word({ f: "mum", m: "dad" }, o.gender);
          else if (o.role === "child") rel = word({ f: "sister", m: "brother" }, o.gender);
          else rel = word({ f: "gran", m: "grandad" }, o.gender);
        } else if (m.role === "parent") {
          if (o.role === "parent") rel = word({ f: "wife", m: "husband" }, o.gender);
          else if (o.role === "child") rel = word({ f: "daughter", m: "son" }, o.gender);
          // The grandparent is the first grown-up's parent (in-law to the other).
          else rel = m === parents[0] ? word({ f: "mother", m: "father" }, o.gender) : word({ f: "mother-in-law", m: "father-in-law" }, o.gender);
        } else {
          if (o.role === "elder") rel = word({ f: "wife", m: "husband" }, o.gender);
          else if (o.role === "parent") rel = o === parents[0] ? word({ f: "daughter", m: "son" }, o.gender) : word({ f: "daughter-in-law", m: "son-in-law" }, o.gender);
          else rel = word({ f: "granddaughter", m: "grandson" }, o.gender);
        }
        m.kin.push({ id: o.def.id, name: o.def.name, rel, years: o.years });
      }
    }
    // ---- their days ----
    const hIndex = homeNames.indexOf(plan.home);
    const neighbours = [homeNames[(hIndex + 1) % homeNames.length]!, homeNames[(hIndex + homeNames.length - 1) % homeNames.length]!];
    for (const m of members) {
      const r = rng(hash(`${m.def.id}:day`));
      const s = Math.floor(r() * 2); // early or late risers
      const home = plan.home;
      const sq = places.square;
      const some = (list: string[], n: number) => Array.from({ length: Math.min(n, list.length) }, (_, i) => list[(Math.floor(r() * list.length) + i) % list.length]!);
      let routines: Routine[];
      if (m.role === "child") {
        const playSpots = [...some(sq, 3), ...some(places.fronts, 2), neighbours[0]!, ...some(sq, 1)];
        routines = [
          { from: 7, to: 8, activity: "wandering", spots: [home, sq[0]!], pause: [5, 15] },
          { from: 8, to: 11, activity: "learning", spots: some(places.lessons, 1), pause: [40, 90] },
          { from: 11, to: 17, activity: "playing", spots: playSpots, pause: [2, 7] },
          { from: 17, to: 19, activity: "playing", spots: [home, ...neighbours, home], pause: [3, 9] },
          { from: 19, to: 7, activity: "home", spots: [home], pause: [60, 120] },
        ];
      } else if (m.role === "elder") {
        const [b1, b2] = some(places.benches, 2);
        routines = [
          { from: 7, to: 10, activity: "wandering", spots: [home, ...some(sq, 1), home], pause: [25, 50] },
          { from: 10, to: 13, activity: "sitting", spots: [b1 ?? sq[0]!], pause: [60, 120] },
          { from: 13, to: 15, activity: "wandering", spots: [home, ...some(places.fronts, 1), ...some(sq, 1)], pause: [25, 50] },
          { from: 15, to: 18, activity: "sitting", spots: [b2 ?? b1 ?? sq[0]!], pause: [60, 120] },
          { from: 18, to: 7, activity: "home", spots: [home], pause: [60, 120] },
        ];
      } else {
        const work = places.work[m.trade]?.length ? some(places.work[m.trade]!, 2) : [];
        const workSpots = [...work, ...some(sq, 1), ...some(places.fronts, 2 - Math.min(1, work.length)), home];
        routines = [
          { from: 6, to: 7 + s, activity: "wandering", spots: [home, ...some(sq, 1)], pause: [10, 25] },
          { from: 7 + s, to: 17 + s, activity: "working", spots: workSpots, pause: [20, 50] },
          { from: 17 + s, to: 20, activity: "wandering", spots: [...some(sq, 2), ...some(places.benches, 1), home], pause: [15, 35] },
          { from: 20, to: 6, activity: "home", spots: [home], pause: [60, 120] },
        ];
      }
      m.def.routines = routines.map((x) => ({ ...x, spots: x.spots.filter(Boolean) })).filter((x) => x.spots.length);
      m.dialog = talkFor(m, members, city);
    }
    const h: Household = { id: hid, family: plan.family, map: mapName, town: t.town, kingdom: t.kingdom, home: plan.home, members };
    households.push(h);
    all.push(...members);
  }
  return { map: mapName, town: t.town, kingdom: t.kingdom, households, villagers: all };
}

// ------------------------------------------------------------------------------------ talk
function talkFor(m: Villager, family: Villager[], city: string): (name: string, ctx: TalkContext) => Dialog {
  const kinOf = (role: Role) => m.kin.filter((k) => family.find((f) => f.def.id === k.id)?.role === role);
  const parents = kinOf("parent");
  const kids = kinOf("child");
  const elders = kinOf("elder");
  const partner = m.kin.find((k) => k.rel === "wife" || k.rel === "husband");
  const fill = (s: string) => s.replaceAll("{town}", city);
  return (name, ctx) => {
    const h = hash(`${m.def.id}:${ctx.talks}:${ctx.time.day}`);
    const lines: string[] = [];
    const hour = ctx.time.hour;
    if (m.role === "child") {
      const mum = parents[h % Math.max(1, parents.length)];
      const sib = kids[(h >>> 3) % Math.max(1, kids.length)];
      const gp = elders[0];
      if (ctx.talks === 0) {
        const with_ = [...parents.map((p) => `my ${p.rel}`), ...kids.map((k) => `my ${k.years < m.years ? "little" : "big"} ${k.rel} ${k.name}`), ...elders.map((e) => `my ${e.rel}`)];
        lines.push(`Hello! I'm ${name} ${m.family}. I live in ${city} with ${with_.length ? listOf(with_) : "my family"}.`);
      } else {
        if (mum) {
          const trade = family.find((f) => f.def.id === mum.id)?.trade ?? "";
          if (BOAST[trade]) lines.push(`My ${mum.rel} ${BOAST[trade]}!`);
        }
        if (sib) lines.push(pickN(PLAY, h >>> 7).replaceAll("{sib}", sib.name));
        if (gp) lines.push(gp.rel === "grandad" ? "Grandad says the old road was safer, back when he was little." : "Gran tells the best stories about the old days. Some of them are even true!");
        if (hour >= 8 && hour < 11) lines.push("I'm off to lessons. I know all my letters now — even the squiggly ones!");
        if (hour >= 16) lines.push(`I have to be home before dark, or my ${mum?.rel ?? "family"} will worry.`);
        lines.push(`When I grow up I'm going to be ${pickN(DREAMS, h >>> 11)}!`);
        lines.push("I'm not allowed past the town gate on my own. Is it scary out there?");
      }
      return { speaker: name, point: "", text: pickN(lines, h >>> 2), options: [{ id: "bye", label: "Bye for now!" }] };
    }
    if (m.role === "elder") {
      const gk = kids;
      if (ctx.talks === 0) lines.push(`Sit a while, if you've the time. I'm ${name} ${m.family}. I was a ${m.trade.toLowerCase()} for fifty years; now I'm an expert at sitting.`);
      else {
        lines.push(fill("When I was a child, {town} was half the size it is now. And the winters! Snow up to the windows."));
        if (gk.length) lines.push(`My ${gk.length > 1 ? "grandchildren" : gk[0]!.rel}, ${listOf(gk.map((k) => k.name))}, keep me young. Or old. Depends on the day.`);
        if (partner) lines.push(`${partner.name} and I have been wed longer than you've been alive, I'd wager.`);
        const child = parents[0];
        if (child) lines.push(`My ${child.rel} ${child.name} works too hard. Always did.`);
        lines.push("These old bones say rain's coming.");
        lines.push("The young ones think I'm slow. I'm not slow — I'm thorough.");
      }
      return { speaker: name, point: "", text: pickN(lines, h >>> 2), options: [{ id: "bye", label: "Good day" }] };
    }
    if (ctx.talks === 0) {
      const home = partner || kids.length ? ` I keep house with ${listOf([...(partner ? [`my ${partner.rel} ${partner.name}`] : []), ...(kids.length ? [kids.length > 1 ? "our little ones" : `our ${kids[0]!.rel}`] : [])])}.` : "";
      lines.push(`Good day to you. I'm ${name} ${m.family}, the ${m.trade.toLowerCase()}.${home}`);
    } else {
      if (TRADE_TALK[m.trade]) lines.push(TRADE_TALK[m.trade]!);
      if (kids.length) {
        const k = kids[h % kids.length]!;
        lines.push(fill(`My ${k.rel} ${k.name} ${pickN(KID_BRAG, h >>> 5)}.`));
        lines.push("If you see my little ones by the water, send them home for supper, would you?");
      }
      if (partner) lines.push(`${partner.name} and I have kept house here ${3 + (hash(m.household) % 15)} years now.`);
      else if (kids.length) lines.push("It's just me and the little ones. We manage, and we're happy.");
      const el = elders[0];
      if (el) lines.push(`My ${el.rel} lives with us. Says the winters were harder in ${el.rel.startsWith("m") ? "her" : "his"} day.`);
      lines.push(fill(`{town}'s a good place to raise a family. Mostly quiet. Mostly.`));
    }
    return { speaker: name, point: "", text: pickN(lines, h >>> 2), options: [{ id: "bye", label: "Good day" }] };
  };
}

const pickN = <T>(list: readonly T[], n: number): T => list[n % list.length]!;

function listOf(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** A plain description of someone's family for the language model and the society. */
export function familyLine(v: Pick<Villager, "def" | "role" | "years" | "gender" | "family" | "kin">): string {
  const who = v.role === "child" ? `a ${v.years}-year-old ${v.gender === "f" ? "girl" : "boy"}` : v.role === "elder" ? `an elder of ${v.years}` : `${v.years} years old`;
  const kin = v.kin.map((k) => `${k.rel} ${k.name}`);
  return `${cap(v.def.name)} ${v.family} is ${who}${kin.length ? `; family: ${kin.join(", ")}` : ""}.`;
}
