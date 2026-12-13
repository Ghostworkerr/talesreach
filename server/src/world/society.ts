import {
  FRIEND_OPINION, KIN, KINGDOMS, POLICIES, WORLD_DAY_MS, WORLD_EPOCH_MS, ageGroup, containsBlockedWord, festivalAt, FESTIVALS, isVillager, policyDef, policyFor, territoryOf,
  type AnyPolicyId, type KingdomId,
} from "@talesreach/shared";
import { NPC_DEFS, type NpcDef } from "./npcs.js";

/**
 * The living society: every villager has a mind of their own and keeps living while nobody is
 * online. A small utility-AI (no language model): each simulated world hour (5 real minutes) every
 * awake mind scores a handful of actions — work, eat, rest, socialise, gossip, trade, help someone,
 * celebrate a festival, worry about the kingdom, and very rarely a big life event — and does the
 * best one. That moves their needs, coin, opinions and memories, and makes world events ("Sigrun
 * and Bjarne fell out over a fishing spot") that other villagers gossip about, that dialogue can
 * mention, and that the Herald prints when they're notable.
 *
 * Everything is wholesome by construction: courtship only between adult NPCs (never involving
 * players or the marriageable villagers), no violence, only fixed templates plus filtered names.
 * The simulation is deterministic (seeded by hour and id), so tests and catch-up are repeatable.
 *
 * Persistence: the store's meta rows — "society" (clock, Herald state, known player names) and
 * "society:<kingdom>" (that kingdom's minds and events), each kept under the 50 000-char limit.
 * When the server wakes after sleeping, the missed hours are simulated quickly (capped).
 */

export const HOUR_MS = WORLD_DAY_MS / 24;
/** At most this many missed world hours are simulated on wake-up (14 world days). */
export const MAX_CATCHUP_HOURS = 14 * 24;
/** A brand-new society lives two world days before anyone meets it, so it has a past. */
export const WARMUP_HOURS = 48;
export const MAX_MEMORIES = 6;
export const MAX_EVENTS = 40;
const MAX_OPINIONS = 10;
const MAX_PLAYER_OPINIONS = 12;
const MAX_PLAYERS = 300;
const SHARD_LIMIT = 48_000;
/** Events this weighty are Herald news (at most one a world day). */
export const NEWS_WEIGHT = 4;

export const hourAt = (nowMs: number) => Math.floor(Math.max(0, nowMs - WORLD_EPOCH_MS) / HOUR_MS);

// ------------------------------------------------------------------------------------ types
export interface Traits {
  kindness: number;
  ambition: number;
  curiosity: number;
  temper: number;
  sociability: number;
}
export const TRAIT_KEYS = ["kindness", "ambition", "curiosity", "temper", "sociability"] as const;

export interface Needs {
  food: number;
  rest: number;
  coin: number;
  company: number;
  purpose: number;
}
const NEED_KEYS = ["food", "rest", "coin", "company", "purpose"] as const;

export type Action = "sleep" | "work" | "eat" | "rest" | "socialise" | "gossip" | "trade" | "help" | "celebrate" | "worry" | "life";

export interface Memory {
  /** World day it happened. */
  d: number;
  /** What kind of thing. */
  k: string;
  /** A verb phrase from the owner's point of view: "fell out with Bjarne over a fishing spot". `{p}` = a player. */
  t: string;
  /** 1 small … 5 unforgettable. */
  w: number;
  /** -1 sad, 0, 1 happy. */
  v: number;
  /** Who it's about: an NPC id, or "p:<accountId>" for a player. */
  a?: string;
}

export interface SocietyEvent {
  /** Absolute world hour. */
  h: number;
  k: KingdomId;
  /** Town id. */
  t: string;
  /** A sentence; `{p}` = the player in `p`. */
  x: string;
  w: number;
  who: string[];
  p?: string;
}

interface Job {
  id: string;
  /** Makes or sells things (so can have a record day). */
  sells?: boolean;
  place: string;
  ache: string;
  wage: number;
}

export interface Mind {
  id: string;
  name: string;
  title: string;
  kingdom: KingdomId;
  town: string;
  home: string;
  /** Not one of the hand-made NPCs (its identity is saved too). */
  dynamic: boolean;
  job: Job;
  young: boolean;
  canWed: boolean;
  /** Townsfolk families (population.ts): age in years, family name, and kin (id -> what they call them). Not saved: rebuilt on registering. */
  years?: number;
  family?: string;
  kin?: Map<string, string>;
  mobile: boolean;
  traits: Traits;
  needs: Needs;
  wealth: number;
  opinions: Map<string, number>;
  players: Map<string, number>;
  memories: Memory[];
  partner?: string;
  tie?: "courting" | "betrothed" | "spouse";
  /** Courting, engaged to or married to a player (an adult account): no villager courtship then. */
  playerPartner?: string;
  playerTie?: "courting" | "betrothed" | "spouse";
  tieDay?: number;
  pet?: string;
  stall?: boolean;
  /** A trade taken up later in life (the NPC's sign still shows the old one). */
  newTrade?: string;
  last: Action;
  /** Who they last spent time with (not saved). */
  lastWith?: string;
  /** A notable figure (docs/NOTABLE_FIGURES.md): their faction. Never courted, never the Killer, no life events. Not saved: set on registering. */
  notable?: string;
}

/** What the society needs from the rest of the server (all optional, so tests can run it bare). */
export interface SocietyHooks {
  now?: () => number;
  /** How a kingdom stands: a ruler on the throne, a war. */
  realm?: (k: KingdomId) => { ruled: boolean; atWar: boolean; foe?: string } | undefined;
  /** Print a line in the Herald. */
  post?: (line: string) => void;
  /** Saved state (the store's meta rows). */
  load?: (key: string) => Promise<string>;
  save?: (key: string, value: string) => Promise<void>;
}

/** A player as the society knows them: name, and whether they may be named in public. */
interface PlayerInfo {
  name: string;
  adult: boolean;
}

// ------------------------------------------------------------------------------------ helpers
export function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return h;
}

function rngFor(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const pick = <T>(list: readonly T[], r: number): T => list[Math.floor(r * list.length) % list.length]!;

/** Personality from the id: the same villager is always the same person. */
export function traitsOf(id: string): Traits {
  const t = {} as Traits;
  for (const k of TRAIT_KEYS) t[k] = Math.round((hash(`${id}:${k}`) / 4294967296) * 100) / 100;
  return t;
}

const JOBS: [RegExp, Job][] = [
  [/smith|miner/i, { id: "smith", sells: true, place: "the forge", ache: "my arms ache from the anvil", wage: 6 }],
  [/baker/i, { id: "baker", sells: true, place: "the ovens", ache: "I was up before dawn with the dough", wage: 4 }],
  [/innkeeper|keeper of|server|barkeep|host|brewer/i, { id: "inn", sells: true, place: "the taproom", ache: "my feet ache from the taproom", wage: 4 }],
  [/fisher|net|sailor|shell/i, { id: "fish", sells: true, place: "the nets", ache: "my hands are raw from the nets", wage: 4 }],
  [/farm|shepherd|goose|mill|beekeeper/i, { id: "farm", sells: true, place: "the fields", ache: "my back aches from the furrows", wage: 3 }],
  [/trader|merchant|shopkeeper|chandler|tinker/i, { id: "trade", sells: true, place: "the stall", ache: "my voice is hoarse from haggling", wage: 5 }],
  [/watch|guard|captain/i, { id: "watch", place: "the watch", ache: "my boots wore thin on patrol", wage: 4 }],
  [/priest|pilgrim|sister|brother/i, { id: "faith", place: "the chapel", ache: "I sat up late with the sick", wage: 2 }],
  [/scribe|storyteller|bard|herbalist|hermit/i, { id: "lore", place: "my work", ache: "my eyes are tired from candlelight", wage: 3 }],
  [/weaver|cooper|mason|tanner|potter|carpenter|carver|cobbler|washer/i, { id: "craft", sells: true, place: "the workshop", ache: "my fingers are stiff from the work", wage: 4 }],
];
const ODD_JOBS: Job = { id: "odd", place: "odd jobs", ache: "I've been on my feet all day", wage: 3 };
const PLAY: Job = { id: "play", place: "play", ache: "I ran about all day", wage: 1 };

export function jobOf(title: string, young = false): Job {
  if (young) return PLAY;
  return JOBS.find(([re]) => re.test(title))?.[1] ?? ODD_JOBS;
}

const YOUNG = /\blad\b|\blass\b|girl|seeker/i;
/** Ids of the towns' family members (population.ts): `_c<k>` a child, `_e<k>` an elder. */
const FAMILY_CHILD = /^hh_[a-z0-9]+_\d+_c\d+$/;
const FAMILY_ELDER = /^hh_[a-z0-9]+_\d+_e\d+$/;
/** How warmly family think of each other at least (kin opinions drift back up to this). */
export const KIN_FLOOR = 40;
/** Minds per saved row (a big kingdom's minds spill into `society:<k>_<n>` rows). */
const MINDS_PER_ROW = 45;
const MAX_ROWS = 6;
const FAMILY_DAYS: Record<string, string[]> = {
  teach: ["whittle a wooden spoon", "bake oat cakes", "tie a fisher's knot", "read the old signposts", "name the stars", "plant beans in rows", "mend a torn sleeve"],
  tale: ["the dragon who loved apples", "the first king of the Vale", "the winter the river froze solid", "the clever goose and the fox", "the lantern in the old mill"],
  build: ["a fort out of crates", "a raft of sticks for the pond", "a snow giant", "a den under the hedge", "a kite from old sacking"],
};
const CLERGY = /priest|sister|brother|pilgrim|hermit/i;
/** The Watch and the crown's people keep to their duties (never courted by players). */
const GUARDISH = /watch|guard|captain|steward|regent|merchant|knight/i;
const MOBILE = /travelling|tinker|pilgrim/i;
const NEW_TRADES = ["Potter", "Weaver", "Brewer", "Herbalist", "Carpenter", "Chandler", "Fisher", "Baker", "Cobbler", "Scribe"];
const PET_NAMES = ["Button", "Bramble", "Clover", "Pebble", "Biscuit", "Sprout", "Tumble", "Fig", "Nutmeg", "Puddle", "Thimble", "Pip"];

/** Town names for the Vale's hand-made places; a capital is `cap_<kingdom>`. */
const VALE_TOWNS: Record<string, string> = { crossroads: "the Crossroads", millbrook: "Millbrook", saltcove: "Saltcove", highpass: "the High Pass" };

export function townName(town: string): string {
  const m = /^cap_(\w+)$/.exec(town);
  if (m && m[1]! in KINGDOMS) return KINGDOMS[m[1] as KingdomId].capital.name;
  return VALE_TOWNS[town] ?? town;
}

function valeTownOf(map: string | undefined): string {
  const m = map ?? "inn";
  const t = territoryOf(m);
  if (t) return t;
  if (m === "saltcove" || m === "gull_tavern" || m === "gilly_house") return "saltcove";
  if (m === "highpass") return "highpass";
  return "crossroads";
}

/** How a law sits with folk: a burden (higher hurts) or a boon (higher helps), and whom it touches. */
const LAW_FEEL: Partial<Record<AnyPolicyId, { burden: boolean; jobs: string[] }>> = {
  salesTax: { burden: true, jobs: ["trade", "craft"] },
  waystoneFee: { burden: true, jobs: ["trade"] },
  roomPrice: { burden: true, jobs: ["inn"] },
  houseUpkeep: { burden: true, jobs: ["craft", "odd"] },
  plotRent: { burden: true, jobs: ["farm"] },
  watchReward: { burden: false, jobs: ["watch"] },
  caravanToll: { burden: true, jobs: ["trade", "craft", "odd"] },
  harbourFee: { burden: true, jobs: ["fish"] },
  forgeTithe: { burden: false, jobs: ["smith", "craft"] },
  huntBounty: { burden: false, jobs: ["watch", "odd", "farm"] },
  dragonWatch: { burden: false, jobs: ["watch", "smith"] },
  sanctuary: { burden: false, jobs: ["lore", "farm", "faith"] },
};

interface Concern {
  id: string;
  /** First person, for talk. */
  say: string;
  /** Memory verb phrase. */
  mem: string;
  v: number;
  w: number;
  jobs?: string[];
  /** Town event, with {folk} and {town}. */
  event?: string;
}

const QUARRELS: Record<string, string[]> = {
  fish: ["a fishing spot", "a tangled net", "the size of a catch"],
  farm: ["a stray goat in the turnips", "a gate left open", "whose hen laid the egg"],
  trade: ["a price at the market", "a shared stall corner"],
  smith: ["a bent horseshoe", "the price of charcoal"],
  inn: ["who sings loudest at the inn", "a spilled jug of cider"],
  play: ["a game of tag", "whose turn it was on the swing"],
  any: ["the last apple tart", "whose turn it was to fetch water", "a borrowed ladder", "the right way to brew tea", "a game of draughts", "the best way to the well"],
};

// ------------------------------------------------------------------------------------ the society
export class Society {
  private readonly minds = new Map<string, Mind>();
  private readonly towns = new Map<string, Mind[]>();
  private readonly rings = new Map<KingdomId, SocietyEvent[]>();
  private readonly players = new Map<string, PlayerInfo>();
  /** Last talk line per account+npc and when the player last chatted (for once-a-day bonds). */
  private readonly chatDay = new Map<string, number>();
  private readonly lastLine = new Map<string, string>();
  /** The last world hour simulated. */
  hour = -1;
  /** The world day the Herald last printed society news. */
  private newsDay = 0;
  private newsFrom = 0;
  private loaded = false;
  /** How many rows each kingdom's minds took at the last save (to empty ones no longer used). */
  private readonly rowsSaved = new Map<KingdomId, number>();

  constructor(private readonly h: SocietyHooks = {}) {
    for (const def of NPC_DEFS) this.add(def, "vale", valeTownOf(def.map), false);
    // Old Tam and Bess have been wed for forty years.
    this.tie("farmer", "farmwife", "spouse", 0);
  }

  private now() {
    return this.h.now?.() ?? Date.now();
  }

  // ---------------------------------------------------------------------------- registering
  /** A villager added after start-up (the kingdoms' capital townsfolk, the towns' families). */
  register(def: Pick<NpcDef, "id" | "name" | "title" | "start">, kingdom: KingdomId, town = kingdom === "vale" ? "crossroads" : `cap_${kingdom}`, family?: { years: number; family: string; child: boolean; elder: boolean }) {
    const m = this.minds.get(def.id) ?? this.add(def, kingdom, town, true);
    m.name = def.name;
    m.title = def.title;
    if (family) {
      m.years = family.years;
      m.family = family.family;
      if (family.child) {
        // Children only ever play: no trade, no courting, no moving away.
        m.young = true;
        m.job = jobOf(m.title, true);
        m.mobile = false;
      }
      if (family.child || family.elder) m.canWed = false;
    }
    return m;
  }

  /**
   * A notable figure joins the society (docs/NOTABLE_FIGURES.md): a thief, a hero, a legend or a
   * cultist, with a personality picked by hand and their own line of work. They live like everyone
   * else (needs, opinions, memories) but are never courted and never have big life events.
   */
  registerNotable(def: Pick<NpcDef, "id" | "name" | "title" | "start">, kingdom: KingdomId, town: string, o: { faction: string; traits?: Partial<Traits>; job?: { place: string; ache: string; wage: number } }) {
    const m = this.minds.get(def.id) ?? this.add(def, kingdom, town, true);
    m.name = def.name;
    m.title = def.title;
    m.notable = o.faction;
    m.canWed = false;
    m.mobile = false;
    m.young = false;
    if (o.traits) Object.assign(m.traits, o.traits);
    if (o.job) m.job = { id: o.faction, ...o.job };
    return m;
  }

  /**
   * A household moves in (population.ts): partners are already wed, and family think warmly of
   * one another for good (kin opinions never fade below KIN_FLOOR). Births aren't simulated.
   */
  registerFamily(members: { id: string; kin: { id: string; rel: string }[] }[]) {
    for (const x of members) {
      const m = this.minds.get(x.id);
      if (!m) continue;
      m.kin = new Map(x.kin.filter((k) => this.minds.has(k.id)).map((k) => [k.id, k.rel]));
      for (const [id] of m.kin) if ((m.opinions.get(id) ?? 0) < KIN_FLOOR + 20) m.opinions.set(id, KIN_FLOOR + 20);
    }
    for (const x of members) {
      const m = this.minds.get(x.id);
      const p = x.kin.find((k) => k.rel === "wife" || k.rel === "husband");
      const o = p ? this.minds.get(p.id) : undefined;
      if (!m || !o || m.partner || o.partner) continue;
      this.tie(m.id, o.id, "spouse", 0);
    }
  }

  private add(def: Pick<NpcDef, "id" | "name" | "title" | "start">, kingdom: KingdomId, town: string, dynamic: boolean): Mind {
    const young = /^kid_/.test(def.id) || FAMILY_CHILD.test(def.id) || YOUNG.test(def.title);
    const traits = traitsOf(def.id);
    const r = hash(`${def.id}:start`);
    const m: Mind = {
      id: def.id, name: def.name, title: def.title, kingdom, town, home: def.start, dynamic,
      job: jobOf(def.title, young), young,
      canWed: !young && !FAMILY_ELDER.test(def.id) && !isVillager(def.id) && !CLERGY.test(def.title) && !/regent|merchant/.test(def.id),
      mobile: !young && MOBILE.test(def.title),
      traits,
      needs: { food: 60 + (r % 30), rest: 60 + ((r >>> 5) % 30), coin: 50 + ((r >>> 10) % 30), company: 50 + ((r >>> 15) % 40), purpose: 50 + ((r >>> 20) % 40) },
      wealth: young ? 2 + (r % 5) : 15 + (r % 40),
      opinions: new Map(), players: new Map(), memories: [], last: "rest",
    };
    this.minds.set(m.id, m);
    this.join(m);
    return m;
  }

  private join(m: Mind) {
    const list = this.towns.get(m.town) ?? [];
    if (!list.includes(m)) list.push(m);
    this.towns.set(m.town, list);
  }

  private leaveTown(m: Mind) {
    const list = this.towns.get(m.town);
    if (list) this.towns.set(m.town, list.filter((x) => x !== m));
  }

  private tie(a: string, b: string, kind: NonNullable<Mind["tie"]>, day: number) {
    const x = this.minds.get(a);
    const y = this.minds.get(b);
    if (!x || !y) return;
    x.partner = b;
    y.partner = a;
    x.tie = y.tie = kind;
    x.tieDay = y.tieDay = day;
    x.opinions.set(b, Math.max(x.opinions.get(b) ?? 0, 70));
    y.opinions.set(a, Math.max(y.opinions.get(a) ?? 0, 70));
  }

  has(id: string) {
    return this.minds.has(id);
  }

  mind(id: string): Mind | undefined {
    return this.minds.get(id);
  }

  get size() {
    return this.minds.size;
  }

  // ---------------------------------------------------------------------------- the clock
  /** Called every few real seconds: lives the world hours that passed, and prints notable news. */
  tick(nowMs = this.now()) {
    if (!this.loaded) return;
    const target = hourAt(nowMs);
    if (target > this.hour) this.advanceTo(target, MAX_CATCHUP_HOURS);
    this.flushNews();
  }

  /**
   * Live every world hour up to `target`. More than `max` missed hours: the rest are summarised
   * (everyone's needs settle to an ordinary day) and only the last `max` hours are lived.
   */
  advanceTo(target: number, max = MAX_CATCHUP_HOURS): { simulated: number; skipped: number; ms: number } {
    const t0 = performance.now();
    let skipped = 0;
    if (this.hour < 0) this.hour = target - 1;
    if (target - this.hour > max) {
      skipped = target - this.hour - max;
      for (const m of this.minds.values()) for (const k of NEED_KEYS) m.needs[k] = clamp(Math.round((m.needs[k] + 65) / 2), 0, 100);
      this.hour = target - max;
    }
    let simulated = 0;
    while (this.hour < target) {
      this.hour++;
      this.step(this.hour);
      simulated++;
    }
    return { simulated, skipped, ms: performance.now() - t0 };
  }

  /** One world hour for everyone. */
  step(hour: number) {
    const day = Math.floor(hour / 24) + 1;
    const hod = hour % 24;
    if (hod === 0) this.newDay(day);
    const festival = festivalAt(WORLD_EPOCH_MS + hour * HOUR_MS + HOUR_MS / 2);
    const concerns = new Map<KingdomId, Concern[]>();
    const asleep = hod >= 22 || hod < 6;
    // Whoever is worst off in each town (someone kind may help them).
    const needy = new Map<string, Mind>();
    if (!asleep) {
      for (const [town, list] of this.towns) {
        let worst: Mind | undefined;
        let score = 30;
        for (const m of list) {
          const s = Math.min(m.needs.food, m.young ? 100 : m.wealth * 6, m.needs.company + 10);
          if (s < score) {
            score = s;
            worst = m;
          }
        }
        if (worst) needy.set(town, worst);
      }
    }
    for (const m of this.minds.values()) {
      const rng = rngFor(hash(m.id) ^ Math.imul(hour + 1, 2654435761));
      this.drift(m, asleep);
      if (asleep) {
        m.needs.rest = clamp(m.needs.rest + 14, 0, 100);
        m.last = "sleep";
        continue;
      }
      if (!concerns.has(m.kingdom)) concerns.set(m.kingdom, this.concernsOf(m.kingdom));
      if (!m.notable && rng() < 0.0012 * (0.5 + m.traits.ambition + m.traits.curiosity) && this.lifeEvent(m, rng, day, hour)) {
        m.last = "life";
        continue;
      }
      const action = this.choose(m, rng, hod, { festival: !!festival, concerns: concerns.get(m.kingdom)!, needy: needy.get(m.town), day });
      m.last = action;
      this.act(m, action, rng, day, hour, { festival: festival?.id, concerns: concerns.get(m.kingdom)!, needy: needy.get(m.town) });
    }
  }

  private newDay(day: number) {
    for (const m of this.minds.values()) {
      // Rent, firewood, a new pair of boots: living costs.
      if (!m.young) m.wealth = Math.max(0, m.wealth - Math.ceil(m.job.wage * 3 + (m.stall ? 4 : 0) + m.wealth * 0.03));
      m.memories = m.memories.filter((x) => day - x.d <= ({ 1: 2, 2: 5, 3: 12, 4: 30 } as Record<number, number>)[x.w]! || x.w >= 5);
      for (const [id, v] of m.opinions) {
        // Family fall out and make up, but always drift back to fondness.
        const nv = m.kin?.has(id) ? (v < KIN_FLOOR ? v + 2 : v > KIN_FLOOR + 20 ? v - 1 : v) : v > 0 ? v - 1 : v < 0 ? v + 1 : 0;
        if (nv === 0 && id !== m.partner && !m.kin?.has(id)) m.opinions.delete(id);
        else m.opinions.set(id, nv);
      }
      // What they think of players fades too: grudges a little faster than fondness (amends are possible).
      for (const [id, v] of m.players) {
        const nv = v > 0 ? v - 1 : v < 0 ? Math.min(0, v + 2) : 0;
        if (nv === 0 && m.playerPartner !== id) m.players.delete(id);
        else m.players.set(id, nv);
      }
    }
  }

  private drift(m: Mind, asleep: boolean) {
    const n = m.needs;
    n.food = clamp(n.food - (asleep ? 1.5 : 4), 0, 100);
    if (!asleep) n.rest = clamp(n.rest - 3, 0, 100);
    // Coin: how many days of living they have put by (comfortable at ~3 days' wages).
    n.coin = m.young ? 60 : clamp(Math.round((m.wealth / (m.job.wage * 18)) * 70), 0, 100);
    n.company = clamp(n.company - (asleep ? 0.5 : 1 + m.traits.sociability * 3), 0, 100);
    n.purpose = clamp(n.purpose - (asleep ? 0 : 2 + m.traits.ambition * 3), 0, 100);
  }

  /** Score each action; the best one (with a little noise) wins. */
  choose(m: Mind, rng: () => number, hod: number, ctx: { festival: boolean; concerns: Concern[]; needy?: Mind; day: number }): Action {
    const u = (v: number) => (100 - v) / 100;
    const t = m.traits;
    const n = m.needs;
    const workHours = hod >= 8 && hod < 18;
    const meal = hod === 7 || hod === 12 || hod === 19;
    const scores: [Action, number][] = [
      ["work", (workHours ? 0.4 : 0.02) + u(n.coin) * 0.5 + u(n.purpose) * 0.5 + t.ambition * 0.25 - u(n.rest) * 0.4],
      ["eat", u(n.food) * 1.3 - 0.2 + (meal ? 0.3 : 0)],
      ["rest", u(n.rest) * 1.2 - 0.25],
      ["socialise", u(n.company) * (0.4 + t.sociability * 0.8) + (hod >= 17 ? 0.15 : 0)],
      ["gossip", this.gossipable(m, ctx.day) ? t.curiosity * 0.35 + t.sociability * 0.2 + u(n.company) * 0.25 : -1],
      ["trade", m.young || m.wealth < 5 ? -1 : (m.job.id === "trade" || m.stall ? 0.25 : 0.05) + t.ambition * 0.25],
      ["help", ctx.needy && ctx.needy !== m && m.wealth >= 3 ? 0.1 + t.kindness * 0.6 : -1],
      // Festivals last a whole real day (a dozen world days): the merrymaking is in the evenings.
      ["celebrate", ctx.festival && hod >= 17 ? 0.25 + t.sociability * 0.35 : -1],
      ["worry", ctx.concerns.some((c) => !c.jobs || c.jobs.includes(m.job.id)) && !m.memories.some((x) => x.k === "worry" && x.d === ctx.day) ? 0.15 + t.temper * 0.3 + t.curiosity * 0.1 : -1],
    ];
    let best: Action = "rest";
    let bestScore = -Infinity;
    for (const [a, s] of scores) {
      if (s < 0) continue;
      const v = s + rng() * 0.3;
      if (v > bestScore) {
        bestScore = v;
        best = a;
      }
    }
    return best;
  }

  private act(m: Mind, action: Action, rng: () => number, day: number, hour: number, ctx: { festival?: string; concerns: Concern[]; needy?: Mind }) {
    const n = m.needs;
    switch (action) {
      case "work": {
        m.wealth += Math.round(m.job.wage * (0.6 + rng() * 0.8));
        n.purpose = clamp(n.purpose + 10, 0, 100);
        n.rest = clamp(n.rest - 4, 0, 100);
        if (m.job.sells && rng() < 0.002 + m.traits.ambition * 0.004) {
          m.wealth += m.job.wage * 3;
          this.remember(m, { d: day, k: "record", t: `had a record day at ${m.job.place}`, w: 3, v: 1 });
          this.event(m, hour, `${this.label(m)} had a record day at ${m.job.place}.`, 3, [m.id]);
        }
        break;
      }
      case "eat":
        n.food = clamp(n.food + 40, 0, 100);
        if (!m.young) m.wealth = Math.max(0, m.wealth - 1);
        break;
      case "rest":
        n.rest = clamp(n.rest + 20, 0, 100);
        break;
      case "socialise":
        this.socialise(m, rng, day, hour);
        break;
      case "gossip":
        this.gossip(m, rng, day);
        break;
      case "trade":
        this.trade(m, rng, day, hour);
        break;
      case "help":
        if (ctx.needy) this.help(m, ctx.needy, day, hour);
        break;
      case "celebrate":
        this.celebrate(m, day, hour, ctx.festival);
        break;
      case "worry":
        this.worry(m, ctx.concerns, day, hour);
        break;
      default:
        break;
    }
  }

  // ---------------------------------------------------------------------------- actions
  private companion(m: Mind, rng: () => number): Mind | undefined {
    const list = this.towns.get(m.town);
    if (!list || list.length < 2) return undefined;
    let total = 0;
    const weights: number[] = [];
    for (const o of list) {
      const w = o === m ? 0 : 1 + Math.max(0, (m.opinions.get(o.id) ?? 0) + 50) / 50 + (o.id === m.partner ? 3 : 0) + (o.young === m.young ? 0.5 : 0);
      weights.push(w);
      total += w;
    }
    let r = rng() * total;
    for (let i = 0; i < list.length; i++) {
      r -= weights[i]!;
      if (r <= 0) return list[i];
    }
    return undefined;
  }

  private shift(m: Mind, other: string, d: number) {
    m.opinions.set(other, clamp(Math.round((m.opinions.get(other) ?? 0) + d), -100, 100));
    if (m.opinions.size > MAX_OPINIONS) {
      let weakest: string | undefined;
      for (const [id, v] of m.opinions) if (id !== m.partner && id !== other && !m.kin?.has(id) && (weakest === undefined || Math.abs(v) < Math.abs(m.opinions.get(weakest)!))) weakest = id;
      if (weakest) m.opinions.delete(weakest);
    }
  }

  private socialise(m: Mind, rng: () => number, day: number, hour: number) {
    const o = this.companion(m, rng);
    m.needs.company = clamp(m.needs.company + 25, 0, 100);
    if (!o) return;
    m.lastWith = o.id;
    o.needs.company = clamp(o.needs.company + 15, 0, 100);
    const a = m.traits;
    const b = o.traits;
    const before = m.opinions.get(o.id) ?? 0;
    const beforeO = o.opinions.get(m.id) ?? 0;
    const compat = 1 - (Math.abs(a.kindness - b.kindness) + Math.abs(a.sociability - b.sociability) + Math.abs(a.curiosity - b.curiosity)) / 3;
    let d = 2 + a.kindness * 3 + compat * 4 - (a.temper + b.temper) * 2.5 + (rng() - 0.5) * 8;
    const quarrelChance = 0.03 * (a.temper + b.temper) * (before < 30 ? 1 : 0.4);
    if (rng() < quarrelChance) {
      const topic = pick(m.young !== o.young ? QUARRELS.any! : [...(QUARRELS[m.job.id] ?? []), ...(QUARRELS[o.job.id] ?? []), ...QUARRELS.any!], rng());
      d = -18;
      this.remember(m, { d: day, k: "quarrel", t: `fell out with ${o.name} over ${topic}`, w: 2, v: -1, a: o.id });
      this.remember(o, { d: day, k: "quarrel", t: `fell out with ${m.name} over ${topic}`, w: 2, v: -1, a: m.id });
      this.event(m, hour, `${m.name} and ${o.name} fell out over ${topic}.`, 2, [m.id, o.id]);
    } else if (before < -10 && rng() < 0.15 + a.kindness * 0.3) {
      d = 22;
      const how = pick(["over a shared pot of tea", "with a handshake by the well", "over a slice of honey cake", "after a long walk"], rng());
      this.remember(m, { d: day, k: "makeup", t: `made up with ${o.name} ${how}`, w: 2, v: 1, a: o.id });
      this.remember(o, { d: day, k: "makeup", t: `made up with ${m.name} ${how}`, w: 2, v: 1, a: m.id });
      this.event(m, hour, `${m.name} and ${o.name} made up ${how}.`, 2, [m.id, o.id]);
      this.shift(o, m.id, 18);
    }
    this.shift(m, o.id, d);
    this.shift(o, m.id, d * 0.8);
    const now = m.opinions.get(o.id)!;
    const nowO = o.opinions.get(m.id)!;
    if (now >= 45 && nowO >= 45 && (before < 45 || beforeO < 45)) {
      this.remember(m, { d: day, k: "friend", t: `became firm friends with ${o.name}`, w: 3, v: 1, a: o.id });
      this.remember(o, { d: day, k: "friend", t: `became firm friends with ${m.name}`, w: 3, v: 1, a: m.id });
      this.event(m, hour, `${m.name} and ${o.name} have become firm friends.`, 3, [m.id, o.id]);
    } else if (now <= -45 && before > -45) {
      this.remember(m, { d: day, k: "rival", t: `can't stand ${o.name} these days`, w: 2, v: -1, a: o.id });
      this.event(m, hour, `${m.name} and ${o.name} are rivals now, and the whole of ${townName(m.town)} knows it.`, 2, [m.id, o.id]);
    }
    this.familyTime(m, o, rng, day, hour);
    this.romance(m, o, rng, day, hour);
  }

  /** Time spent with family: a parent teaches, a grandparent tells a tale, brothers and sisters build something. */
  private familyTime(m: Mind, o: Mind, rng: () => number, day: number, hour: number) {
    const rel = m.kin?.get(o.id);
    if (!rel || rng() > 0.06) return;
    let text: string;
    let mine: string;
    let theirs: string;
    if (rel === "son" || rel === "daughter" || rel === "grandson" || rel === "granddaughter") {
      if (rel.startsWith("grand")) {
        const tale = pick(FAMILY_DAYS.tale!, rng());
        text = `${m.name} told ${o.name} the old tale of ${tale}.`;
        mine = `told my ${rel} ${o.name} the tale of ${tale}`;
        theirs = `heard the tale of ${tale} from ${o.kin?.get(m.id) ?? "family"}`;
      } else {
        const skill = pick(FAMILY_DAYS.teach!, rng());
        text = `${m.name} taught ${o.name} to ${skill}.`;
        mine = `taught my ${rel} ${o.name} to ${skill}`;
        theirs = `learned to ${skill} from my ${o.kin?.get(m.id) ?? "family"}`;
      }
    } else if (m.young && o.young && (rel === "brother" || rel === "sister")) {
      const thing = pick(FAMILY_DAYS.build!, rng());
      text = `${m.name} and ${o.name} built ${thing}.`;
      mine = `built ${thing} with my ${rel} ${o.name}`;
      theirs = `built ${thing} with ${m.name}`;
    } else return;
    this.remember(m, { d: day, k: "family", t: mine, w: 2, v: 1, a: o.id });
    this.remember(o, { d: day, k: "family", t: theirs, w: 2, v: 1, a: m.id });
    this.event(m, hour, text, 2, [m.id, o.id]);
  }

  /** Wholesome courtship between two unattached adult villagers (never players, never the marriageable villagers). */
  private romance(m: Mind, o: Mind, rng: () => number, day: number, hour: number) {
    const a = m.opinions.get(o.id) ?? 0;
    const b = o.opinions.get(m.id) ?? 0;
    const town = townName(m.town);
    if (m.partner === o.id) {
      if (m.tie === "courting" && (a < 0 || b < 0)) {
        m.partner = o.partner = undefined;
        m.tie = o.tie = undefined;
        this.remember(m, { d: day, k: "part", t: `parted from ${o.name} as friends`, w: 2, v: -1, a: o.id });
        this.remember(o, { d: day, k: "part", t: `parted from ${m.name} as friends`, w: 2, v: -1, a: m.id });
        this.event(m, hour, `${m.name} and ${o.name} have stopped walking out, and parted as friends.`, 2, [m.id, o.id]);
      } else if (m.tie === "courting" && day - (m.tieDay ?? day) >= 10 && a >= 80 && b >= 80 && rng() < 0.03) {
        this.tie(m.id, o.id, "betrothed", day);
        this.remember(m, { d: day, k: "betroth", t: `promised to wed ${o.name}`, w: 4, v: 1, a: o.id });
        this.remember(o, { d: day, k: "betroth", t: `promised to wed ${m.name}`, w: 4, v: 1, a: m.id });
        this.event(m, hour, `${m.name} and ${o.name} of ${town} are to be wed!`, 4, [m.id, o.id]);
      } else if (m.tie === "betrothed" && day - (m.tieDay ?? day) >= 7 && rng() < 0.08) {
        this.tie(m.id, o.id, "spouse", day);
        this.remember(m, { d: day, k: "wed", t: `married ${o.name}`, w: 5, v: 1, a: o.id });
        this.remember(o, { d: day, k: "wed", t: `married ${m.name}`, w: 5, v: 1, a: m.id });
        this.event(m, hour, `💐 ${m.name} and ${o.name} were wed in ${town}. The whole town came to dance.`, 5, [m.id, o.id]);
      }
      return;
    }
    if (m.canWed && o.canWed && !m.partner && !o.partner && !m.playerPartner && !o.playerPartner && a >= 60 && b >= 60 && rng() < 0.05) {
      this.tie(m.id, o.id, "courting", day);
      this.remember(m, { d: day, k: "court", t: `started walking out with ${o.name}`, w: 3, v: 1, a: o.id });
      this.remember(o, { d: day, k: "court", t: `started walking out with ${m.name}`, w: 3, v: 1, a: m.id });
      this.event(m, hour, `${m.name} and ${o.name} have been seen walking out together in ${town}.`, 3, [m.id, o.id]);
    }
  }

  private gossipable(m: Mind, day: number): Memory | undefined {
    for (let i = m.memories.length - 1; i >= 0; i--) {
      const x = m.memories[i]!;
      if (day - x.d <= 3 && x.w >= 2 && (x.k !== "gossip" || x.w >= 3)) return x;
    }
    return undefined;
  }

  private gossip(m: Mind, rng: () => number, day: number) {
    const story = this.gossipable(m, day);
    const o = this.companion(m, rng);
    m.needs.company = clamp(m.needs.company + 15, 0, 100);
    if (!story || !o || story.a === o.id) return;
    const acct = story.a?.startsWith("p:") ? story.a.slice(2) : undefined;
    const said = acct ? (m.players.get(acct) ?? 0) : 0;
    // A friend of the player won't pass on bad talk about them without standing up for them.
    const defends = !!acct && story.v < 0 && said >= FRIEND_OPINION;
    const base = story.k === "gossip" ? story.t : story.k === "player" ? `heard that ${story.t}` : `heard that ${m.name} ${story.t}`;
    const t = defends ? `${base.slice(0, 60)}, but ${m.name} stood up for {p}` : base;
    if (o.memories.some((x) => x.t === t || x.t === base)) return;
    this.remember(o, { d: day, k: "gossip", t, w: Math.max(1, story.w - 1), v: defends ? 0 : story.v, a: story.a });
    this.shift(o, m.id, 2);
    // What folk say about a player spreads (a little).
    if (acct) this.playerShift(o, acct, defends ? 3 : said * 0.25);
  }

  private trade(m: Mind, rng: () => number, day: number, hour: number) {
    const o = this.companion(m, rng);
    if (!o || o.young) return;
    const amount = 1 + Math.floor(rng() * 4);
    const [buyer, seller] = rng() < 0.5 ? [m, o] : [o, m];
    const paid = Math.min(amount, buyer.wealth);
    buyer.wealth -= paid;
    seller.wealth += paid;
    m.needs.purpose = clamp(m.needs.purpose + 6, 0, 100);
    this.shift(m, o.id, 1);
    if (m.stall && rng() < 0.04) {
      m.wealth += 10;
      this.remember(m, { d: day, k: "record", t: "sold out at the stall by noon", w: 3, v: 1 });
      this.event(m, hour, `${this.label(m)} sold out at the stall by noon.`, 3, [m.id]);
    }
  }

  private help(m: Mind, o: Mind, day: number, hour: number) {
    let how: string;
    if (o.needs.food < 30) {
      how = `brought ${o.name} a warm meal`;
      o.needs.food = clamp(o.needs.food + 35, 0, 100);
      m.wealth = Math.max(0, m.wealth - 1);
    } else if (!o.young && o.wealth < 5) {
      how = `lent ${o.name} a few coins`;
      m.wealth -= 3;
      o.wealth += 3;
    } else {
      how = `kept ${o.name} company for the afternoon`;
      o.needs.company = clamp(o.needs.company + 30, 0, 100);
    }
    m.needs.purpose = clamp(m.needs.purpose + 10, 0, 100);
    this.shift(o, m.id, 12);
    this.shift(m, o.id, 4);
    this.remember(m, { d: day, k: "help", t: how, w: 2, v: 1, a: o.id });
    this.remember(o, { d: day, k: "helped", t: `was looked after by ${m.name}, bless them`, w: 2, v: 1, a: m.id });
    this.event(m, hour, `${m.name} ${how}.`, 2, [m.id, o.id]);
  }

  private celebrate(m: Mind, day: number, hour: number, festival?: string) {
    const f = festival ? FESTIVALS[festival as keyof typeof FESTIVALS] : undefined;
    m.needs.company = clamp(m.needs.company + 15, 0, 100);
    m.needs.food = clamp(m.needs.food + 10, 0, 100);
    if (!f || m.memories.some((x) => x.k === "festival" && day - x.d < 4)) return;
    this.remember(m, { d: day, k: "festival", t: m.young ? `ran about all day at ${f.name}` : `danced at ${f.name}`, w: 2, v: 1 });
    const ring = this.rings.get(m.kingdom) ?? [];
    if (!ring.some((e) => e.t === m.town && e.h >= hour - 24 * 14 && e.x.includes(f.name))) this.event(m, hour, `${f.icon} ${cap(townName(m.town))} danced late into the night for ${f.name}.`, 3, [m.id]);
  }

  private worry(m: Mind, concerns: Concern[], day: number, hour: number) {
    const mine = concerns.filter((c) => !c.jobs || c.jobs.includes(m.job.id));
    const c = mine[hash(`${m.id}:${day}`) % Math.max(1, mine.length)];
    if (!c) return;
    this.remember(m, { d: day, k: "worry", t: c.mem, w: c.w, v: c.v });
    if (c.v < 0) m.needs.purpose = clamp(m.needs.purpose - 5, 0, 100);
    if (c.event) {
      const ring = this.rings.get(m.kingdom) ?? [];
      const dayStart = (day - 1) * 24;
      const folk = m.young ? "children" : plural(m.newTrade ?? m.title);
      const text = c.event.replace("{folk}", folk).replace("{town}", townName(m.town));
      if (!ring.some((e) => e.h >= dayStart && e.x === text)) this.event(m, hour, text, c.w, [m.id]);
    }
  }

  /** Rare and big: a new stall, a new trade, a move, a stray Wildkin taken in. */
  private lifeEvent(m: Mind, rng: () => number, day: number, hour: number): boolean {
    if (m.young) return false;
    const town = townName(m.town);
    const options: (() => boolean)[] = [];
    if (!m.stall && m.wealth >= 60 && m.traits.ambition > 0.5) {
      options.push(() => {
        m.stall = true;
        m.wealth -= 40;
        this.remember(m, { d: day, k: "life", t: `opened a stall of my own in ${town}`, w: 4, v: 1 });
        this.event(m, hour, `${this.label(m)} opened a new stall in ${town}. Wish them luck!`, 4, [m.id]);
        return true;
      });
    }
    if (m.dynamic && m.traits.curiosity > 0.5 && m.needs.purpose < 50) {
      options.push(() => {
        const old = m.newTrade ?? m.title;
        const next = pick(NEW_TRADES.filter((t) => t !== old), rng());
        m.newTrade = next;
        m.job = jobOf(next);
        this.remember(m, { d: day, k: "life", t: `gave up ${old.toLowerCase()} work to try my hand as a ${next.toLowerCase()}`, w: 4, v: 1 });
        this.event(m, hour, `${m.name} of ${town} has given up ${old.toLowerCase()} work to become a ${next.toLowerCase()}.`, 3, [m.id]);
        return true;
      });
    }
    if (m.mobile) {
      const others = [...this.towns.keys()].filter((t) => t !== m.town && (this.towns.get(t)?.length ?? 0) > 0 && this.minds.get(this.towns.get(t)![0]!.id)?.kingdom === m.kingdom);
      if (others.length) {
        options.push(() => {
          const to = pick(others, rng());
          this.leaveTown(m);
          m.town = to;
          this.join(m);
          this.remember(m, { d: day, k: "life", t: `took lodgings in ${townName(to)}`, w: 3, v: 1 });
          this.event(m, hour, `${this.label(m)} has packed up and taken lodgings in ${townName(to)}.`, 3, [m.id]);
          return true;
        });
      }
    }
    if (!m.pet && m.traits.kindness > 0.5) {
      options.push(() => {
        const kin = pick(Object.values(KIN), rng()).name.toLowerCase();
        const name = pick(PET_NAMES, rng());
        m.pet = `${name} the ${kin}`;
        this.remember(m, { d: day, k: "life", t: `took in a stray ${kin} and named it ${name}`, w: 3, v: 1 });
        this.event(m, hour, `${m.name} of ${town} took in a stray ${kin} and named it ${name}.`, 3, [m.id]);
        return true;
      });
    }
    return options.length ? pick(options, rng())() : false;
  }

  // ---------------------------------------------------------------------------- the kingdom
  private concernsOf(k: KingdomId): Concern[] {
    const out: Concern[] = [];
    const r = this.h.realm?.(k);
    if (r?.atWar) {
      const foe = r.foe && r.foe in KINGDOMS ? KINGDOMS[r.foe as KingdomId].name : "our rivals";
      out.push({ id: "war", say: `This war with ${foe} has everyone on edge.`, mem: `lay awake worrying about the war with ${foe}`, v: -1, w: 3, event: `Folk in {town} are anxious about the war with ${foe}.` });
    }
    if (r && !r.ruled) out.push({ id: "throne", say: "The throne still stands empty. Folk wonder who'll take it.", mem: "wondered aloud who will sit the empty throne", v: 0, w: 1 });
    if (r?.ruled && !r.atWar) out.push({ id: "ruled", say: "The crown's kept things steady, I'll give them that.", mem: "gave the crown a grudging nod", v: 1, w: 1 });
    const ids: AnyPolicyId[] = k === "vale" ? ["salesTax", "plotRent", "roomPrice", "watchReward"] : ["salesTax", KINGDOMS[k].law.id as AnyPolicyId];
    for (const id of ids) {
      const feel = LAW_FEEL[id];
      if (!feel) continue;
      const def = policyDef(id);
      const v = policyFor(k, id);
      const name = (id in POLICIES ? def.name : KINGDOMS[k].law.name).toLowerCase();
      const high = v > def.def * 1.25 + 0.5;
      const low = v < def.def * 0.75 - 0.5;
      if (!high && !low) continue;
      const good = feel.burden ? low : high;
      out.push(good
        ? { id, say: `The ${name} is kind to us these days. Bless the crown.`, mem: `gave thanks for the ${name}`, v: 1, w: 2, jobs: feel.jobs, event: `The {folk} of {town} are pleased with the ${name}.` }
        : { id, say: `The ${name} pinches. Hard to make ends meet.`, mem: `grumbled about the ${name}`, v: -1, w: 2, jobs: feel.jobs, event: `The {folk} of {town} are worried about the ${name}.` });
    }
    return out;
  }

  // ---------------------------------------------------------------------------- memory and events
  private remember(m: Mind, mem: Memory) {
    m.memories.push({ ...mem, t: mem.t.slice(0, 100) });
    while (m.memories.length > MAX_MEMORIES) {
      let worst = 0;
      for (let i = 1; i < m.memories.length; i++) if (m.memories[i]!.w < m.memories[worst]!.w) worst = i;
      m.memories.splice(worst, 1);
    }
  }

  private event(m: Mind, hour: number, text: string, w: number, who: string[], p?: string) {
    const ring = this.rings.get(m.kingdom) ?? [];
    ring.push({ h: hour, k: m.kingdom, t: m.town, x: text.slice(0, 200), w, who, ...(p ? { p } : {}) });
    if (ring.length > MAX_EVENTS) {
      // Forget the smallest old news first, so big news lasts.
      let worst = 0;
      for (let i = 1; i < ring.length - 5; i++) if (ring[i]!.w < ring[worst]!.w) worst = i;
      ring.splice(worst, 1);
    }
    this.rings.set(m.kingdom, ring);
  }

  /** "Hilde the baker" (a short trade), or just the name. */
  private label(m: Mind): string {
    const t = (m.newTrade ?? m.title).toLowerCase();
    return t.length <= 12 && !/\s/.test(t) && !m.young ? `${m.name} the ${t}` : m.name;
  }

  // ---------------------------------------------------------------------------- players
  private playerShift(m: Mind, accountId: string, d: number) {
    m.players.set(accountId, clamp(Math.round((m.players.get(accountId) ?? 0) + d), -100, 100));
    if (m.players.size > MAX_PLAYER_OPINIONS) {
      let weakest: string | undefined;
      for (const [id, v] of m.players) if (id !== accountId && (weakest === undefined || Math.abs(v) < Math.abs(m.players.get(weakest)!))) weakest = id;
      if (weakest) m.players.delete(weakest);
    }
  }

  /**
   * Word travels: the family, sweetheart and good friends of someone a player helped (or wronged)
   * think a little better (or worse) of that player too.
   */
  private spread(m: Mind, accountId: string, delta: number) {
    if (!delta) return;
    for (const [id, v] of m.opinions) {
      const o = this.minds.get(id);
      if (!o || o === m) continue;
      const close = m.kin?.has(id) || m.partner === id ? 0.5 : v >= 45 ? 0.35 : 0;
      if (close) this.playerShift(o, accountId, delta * close);
    }
  }

  /** A small change in how a villager feels about a player, at most once a world day per `key` (trades, shifts of work). */
  warm(npcId: string, accountId: string, delta: number, key: string): boolean {
    const m = this.minds.get(npcId);
    if (!m) return false;
    const day = Math.floor(Math.max(0, this.hour) / 24) + 1;
    const k = `${key}:${accountId}:${npcId}`;
    if (this.chatDay.get(k) === day) return false;
    if (this.chatDay.size > 5000) this.chatDay.clear();
    this.chatDay.set(k, day);
    this.playerShift(m, accountId, delta);
    return true;
  }

  /** At most once a world day per key (so a town isn't told the same thing all day). */
  once(key: string): boolean {
    const day = Math.floor(Math.max(0, this.hour) / 24) + 1;
    if (this.chatDay.get(`once:${key}`) === day) return false;
    if (this.chatDay.size > 5000) this.chatDay.clear();
    this.chatDay.set(`once:${key}`, day);
    return true;
  }

  /** How a town feels about a player on the whole: the average of those who have an opinion (0 if nobody does). */
  townOpinion(town: string, accountId: string): number {
    let sum = 0;
    let n = 0;
    for (const m of this.towns.get(town) ?? []) {
      const v = m.players.get(accountId);
      if (v === undefined) continue;
      sum += v;
      n++;
    }
    return n ? Math.round(sum / n) : 0;
  }

  /** The town a villager lives in. */
  townOf(npcId: string): string | undefined {
    return this.minds.get(npcId)?.town;
  }

  /** Why a villager feels as they do about a player, in a few words ("they helped with …"), or "". */
  reasonOf(npcId: string, accountId: string): string {
    const m = this.minds.get(npcId);
    const x = m ? [...m.memories].reverse().find((y) => y.a === `p:${accountId}`) : undefined;
    if (!x) return "";
    return x.t.replaceAll("{p}", "they").replace(/^heard that /, "you heard that ").slice(0, 120);
  }

  // ---------------------------------------------------------------------------- notable figures
  /** Today's world day (1-based), as the society counts it. */
  get day(): number {
    return Math.floor(Math.max(0, this.hour) / 24) + 1;
  }

  /** A notable figure remembers something (gossip spreads it like any memory). */
  note(id: string, kind: string, text: string, weight: number, valence: number, about?: string) {
    const m = this.minds.get(id);
    if (m) this.remember(m, { d: this.day, k: kind, t: text.replace(/[\r\n{}]+/g, " "), w: clamp(Math.round(weight), 1, 5), v: clamp(Math.round(valence), -1, 1), ...(about ? { a: about } : {}) });
  }

  /** Town news about a notable figure (Herald-worthy at NEWS_WEIGHT and up). */
  announce(id: string, text: string, weight: number, who: string[] = [id]) {
    const m = this.minds.get(id);
    const clean = text.replace(/[\r\n{}]+/g, " ").replace(/\s+/g, " ").trim();
    if (m && clean && !containsBlockedWord(clean)) this.event(m, Math.max(0, this.hour), clean, clamp(weight, 1, 5), who);
  }

  /**
   * Something the whole town talks about that isn't about a player (a legend's song, a theft, an
   * attack on the road): a couple of grown-ups remember hearing it, and it's town news.
   */
  tale(town: string, text: string, weight = 3, valence = 0) {
    const clean = text.replace(/[\r\n{}]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 160);
    if (!clean || containsBlockedWord(clean)) return;
    const folk = (this.towns.get(town) ?? []).filter((m) => !m.young && !m.notable);
    if (!folk.length) return;
    const day = this.day;
    const r = hash(`${clean}:${day}`);
    const tellers = [folk[r % folk.length]!, folk[(r >>> 8) % folk.length]!].filter((m, i, all) => all.indexOf(m) === i);
    for (const m of tellers) this.remember(m, { d: day, k: "gossip", t: `heard that ${clean.charAt(0).toLowerCase()}${clean.slice(1)}`.slice(0, 100), w: clamp(weight, 1, 5), v: clamp(valence, -1, 1) });
    this.event(tellers[0]!, Math.max(0, this.hour), `${cap(clean)}${/[.!?]$/.test(clean) ? "" : "."}`, clamp(weight, 1, 5), tellers.map((m) => m.id));
  }

  /** How one villager's feelings for another move (notable figures' rivalries and friendships). */
  feel(a: string, b: string, delta: number) {
    const m = this.minds.get(a);
    if (m && this.minds.has(b)) this.shift(m, b, delta);
  }

  /** A notable figure moves on to another town (heroes on the road). */
  moveTo(id: string, town: string, kingdom?: KingdomId) {
    const m = this.minds.get(id);
    if (!m || m.town === town) return;
    this.leaveTown(m);
    m.town = town;
    if (kingdom) m.kingdom = kingdom;
    this.join(m);
  }

  /** Everyone in a town (ids). */
  folkOf(town: string): string[] {
    return (this.towns.get(town) ?? []).map((m) => m.id);
  }

  /**
   * Grown-up villagers (never children, never notable figures, nobody a player's sweetheart): 18 or
   * over where an age is known.
   * `towns` limits it to those towns.
   */
  adults(towns?: string[]): string[] {
    const out: string[] = [];
    for (const m of this.minds.values()) {
      if (m.young || m.notable || m.playerPartner || (m.years !== undefined && m.years < 18)) continue;
      if (towns && !towns.includes(m.town)) continue;
      out.push(m.id);
    }
    return out;
  }

  /** Is this a grown-up villager (not a child)? */
  isAdult(id: string): boolean {
    const m = this.minds.get(id);
    return !!m && !m.young && (m.years === undefined || m.years >= 18);
  }

  /** A purse lifted from a villager (the Velvet Hand at work): coins move, and the victim remembers. */
  lift(thief: string, victim: string, coins: number, where: string): number {
    const t = this.minds.get(thief);
    const v = this.minds.get(victim);
    if (!t || !v || v.young) return 0;
    const took = Math.max(0, Math.min(Math.round(coins), v.wealth));
    v.wealth -= took;
    t.wealth += took;
    this.remember(v, { d: this.day, k: "robbed", t: `had my purse lifted at ${where}`, w: 3, v: -1 });
    return took;
  }

  /** Coins a villager has (to fence goods, pay a fine). */
  wealthOf(id: string): number {
    return this.minds.get(id)?.wealth ?? 0;
  }

  /** Move coins between villagers (the fence buys, the Watch fines). */
  pay(from: string, to: string | null, coins: number): number {
    const a = this.minds.get(from);
    if (!a) return 0;
    const paid = Math.max(0, Math.min(Math.round(coins), a.wealth));
    a.wealth -= paid;
    const b = to ? this.minds.get(to) : undefined;
    if (b) b.wealth += paid;
    return paid;
  }

  /** A notable figure warms to (or cools on) a player: at most once a world day per key. */
  respect(npcId: string, accountId: string, delta: number, key: string, who?: { name: string; dob: string }): boolean {
    this.knowPlayer(accountId, who);
    return this.warm(npcId, accountId, delta, key);
  }

  /** A player's name fit to print (never a minor's). */
  publicNameOf(accountId: string): string {
    return this.publicName(accountId);
  }

  // ---------------------------------------------------------------------------- players as sweethearts
  /**
   * May this player court this villager? Only grown-up townsfolk who are single — not children,
   * not elders, not the Watch, clergy, stewards or merchants, nobody walking out with a villager or
   * another player. (The twelve named villagers have their own rules in rooms/romance.ts.)
   */
  courtable(npcId: string, accountId: string): "ok" | "not courtable" | "spoken for" {
    const m = this.minds.get(npcId);
    if (!m || !m.dynamic || m.young || !m.canWed || (m.years !== undefined && m.years < 18) || GUARDISH.test(m.title)) return "not courtable";
    if (m.partner || (m.playerPartner && m.playerPartner !== accountId)) return "spoken for";
    return "ok";
  }

  /** Who (which player account) a villager is walking out with, engaged or married to. */
  playerPartnerOf(npcId: string): { accountId: string; tie: NonNullable<Mind["playerTie"]> } | undefined {
    const m = this.minds.get(npcId);
    return m?.playerPartner && m.playerTie ? { accountId: m.playerPartner, tie: m.playerTie } : undefined;
  }

  /** A player (an adult account) courts, gets engaged to or marries a villager: the society knows. */
  tiePlayer(npcId: string, accountId: string, tie: NonNullable<Mind["playerTie"]>, who?: { name: string; dob: string }): boolean {
    const m = this.minds.get(npcId);
    if (!m || this.courtable(npcId, accountId) !== "ok") return false;
    this.knowPlayer(accountId, who);
    // Safety: only an adult account is ever anyone's sweetheart.
    if (this.players.get(accountId)?.adult !== true) return false;
    const before = m.playerTie;
    m.playerPartner = accountId;
    m.playerTie = tie;
    if (before === tie) return true;
    this.playerShift(m, accountId, 10);
    const day = Math.floor(Math.max(0, this.hour) / 24) + 1;
    const hour = Math.max(0, this.hour);
    const text = tie === "spouse" ? "married {p} at the chapel" : tie === "betrothed" ? "promised to wed {p}" : "started walking out with {p}";
    this.remember(m, { d: day, k: tie === "spouse" ? "wed" : tie === "betrothed" ? "betroth" : "court", t: text, w: tie === "courting" ? 3 : 5, v: 1, a: `p:${accountId}` });
    this.event(m, hour, tie === "spouse" ? `💐 ${m.name} of ${townName(m.town)} married {p} at the chapel.` : tie === "betrothed" ? `${m.name} of ${townName(m.town)} is to wed {p}!` : `${m.name} has been seen walking out with {p} in ${townName(m.town)}.`, tie === "courting" ? 3 : 4, [m.id], accountId);
    return true;
  }

  /** The player and the villager part (a divorce, or the player is no longer an adult account's sweetheart). */
  untiePlayer(npcId: string, accountId: string) {
    const m = this.minds.get(npcId);
    if (!m || m.playerPartner !== accountId) return;
    const was = m.playerTie;
    m.playerPartner = undefined;
    m.playerTie = undefined;
    const day = Math.floor(Math.max(0, this.hour) / 24) + 1;
    this.remember(m, { d: day, k: "part", t: was === "spouse" ? "parted from {p}" : "stopped walking out with {p}", w: 3, v: -1, a: `p:${accountId}` });
    this.playerShift(m, accountId, -15);
  }

  /**
   * News about players the whole town talks about (a wedding between two players, sworn friends):
   * names come from publicName, so an under-18 is never named.
   */
  playerTale(town: string, players: { id: string; name: string; dob: string }[], make: (names: string[]) => string, weight = 3) {
    if (!players.length) return;
    for (const p of players) this.knowPlayer(p.id, p);
    const text = make(players.map((p) => this.publicName(p.id))).replace(/[\r\n{}]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 160);
    if (!text || containsBlockedWord(text)) return;
    const folk = (this.towns.get(town) ?? []).filter((m) => !m.young);
    if (!folk.length) return;
    const day = Math.floor(Math.max(0, this.hour) / 24) + 1;
    const r = hash(`${text}:${day}`);
    const tellers = [folk[r % folk.length]!, folk[(r >>> 8) % folk.length]!].filter((m, i, all) => all.indexOf(m) === i);
    for (const m of tellers) this.remember(m, { d: day, k: "gossip", t: `heard that ${text}`.slice(0, 100), w: Math.min(5, weight), v: 1 });
    this.event(tellers[0]!, Math.max(0, this.hour), `${cap(text)}.`, weight, tellers.map((m) => m.id));
  }

  /** Remember who a player is (for naming them — or, if under 18, never naming them in public). */
  knowPlayer(accountId: string, who?: { name: string; dob: string }) {
    if (!who) return;
    this.players.delete(accountId);
    this.players.set(accountId, { name: who.name, adult: ageGroup(who.dob) === "adult" });
    while (this.players.size > MAX_PLAYERS) this.players.delete(this.players.keys().next().value!);
  }

  /** A player's name for public text: their name if an adult; never a minor's. */
  private publicName(accountId: string | undefined): string {
    const p = accountId ? this.players.get(accountId) : undefined;
    return p?.adult ? p.name || "a traveller" : p ? "a young adventurer" : "a traveller";
  }

  /** Text for the public (Herald, other players): player placeholders filled, and no minor ever named. */
  private publicText(text: string, accountId?: string): string {
    let out = text.replaceAll("{p}", this.publicName(accountId));
    for (const p of this.players.values()) if (!p.adult && p.name.length >= 3) out = out.replaceAll(p.name, "a young adventurer");
    return out;
  }

  /**
   * Something a player did becomes a memory (and gossip): `text` is a verb phrase about the player,
   * e.g. "helped with “The Lost Ring”" or "was caught with a hand in a purse". `target` is an NPC id,
   * or a town id (then a couple of townsfolk saw it).
   */
  recordPlayerDeed(target: string, accountId: string, text: string, opts: { valence?: number; weight?: number; who?: { name: string; dob: string } } = {}) {
    const clean = text.replace(/[\r\n{}]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
    if (!clean || containsBlockedWord(clean)) return;
    this.knowPlayer(accountId, opts.who);
    const v = clamp(Math.round(opts.valence ?? 1), -1, 1);
    const w = clamp(Math.round(opts.weight ?? 3), 1, 5);
    const day = Math.floor(Math.max(0, this.hour) / 24) + 1;
    const one = this.minds.get(target);
    const witnesses = one ? [one] : (this.towns.get(target) ?? []).filter((_, i, all) => all.length <= 2 || (hash(`${accountId}:${text}`) + i) % Math.ceil(all.length / 2) === 0).slice(0, 2);
    for (const m of witnesses) {
      this.remember(m, { d: day, k: "player", t: `{p} ${clean}`, w, v, a: `p:${accountId}` });
      this.playerShift(m, accountId, v * 5 * w);
      this.spread(m, accountId, v * 5 * w);
    }
    const first = witnesses[0];
    if (first && w >= 3) this.event(first, Math.max(0, this.hour), `Folk in ${townName(first.town)} say {p} ${clean}.`, w, witnesses.map((x) => x.id), accountId);
  }

  // ---------------------------------------------------------------------------- reading the society
  /** How a villager feels: -100 (miserable) .. 100 (delighted). */
  moodOf(id: string): number {
    const m = this.minds.get(id);
    if (!m) return 0;
    const avg = NEED_KEYS.reduce((s, k) => s + m.needs[k], 0) / NEED_KEYS.length;
    const day = Math.floor(Math.max(0, this.hour) / 24) + 1;
    const recent = m.memories.filter((x) => day - x.d <= 2).reduce((s, x) => s + x.v * x.w * 3, 0);
    return Math.round(clamp((avg - 62) * 1.6 + recent + (m.partner ? 8 : 0), -100, 100));
  }

  static moodWord(mood: number): string {
    return mood <= -40 ? "low" : mood <= -15 ? "out of sorts" : mood < 15 ? "content" : mood < 40 ? "cheerful" : "delighted";
  }

  static wealthWord(w: number): string {
    return w < 5 ? "nearly penniless" : w < 25 ? "getting by" : w < 80 ? "comfortably off" : w < 200 ? "well off" : "wealthy";
  }

  static traitWords(t: Traits): string[] {
    const out: string[] = [];
    if (t.kindness > 0.65) out.push("kind-hearted");
    else if (t.kindness < 0.3) out.push("a bit gruff");
    if (t.ambition > 0.65) out.push("hard-working");
    else if (t.ambition < 0.3) out.push("easy-going");
    if (t.curiosity > 0.65) out.push("nosy");
    else if (t.curiosity < 0.3) out.push("keeps to themselves");
    if (t.temper > 0.65) out.push("quick-tempered");
    else if (t.temper < 0.3) out.push("patient");
    if (t.sociability > 0.65) out.push("chatty");
    else if (t.sociability < 0.3) out.push("shy");
    return out.length ? out : ["even-tempered"];
  }

  /** Everything about a villager, structured. */
  profile(id: string) {
    const m = this.minds.get(id);
    if (!m) return null;
    const mood = this.moodOf(id);
    const nameOf = (x: string) => this.minds.get(x)?.name ?? x;
    const friends = [...m.opinions].filter(([, v]) => v >= 45).map(([x]) => nameOf(x));
    const rivals = [...m.opinions].filter(([, v]) => v <= -45).map(([x]) => nameOf(x));
    return {
      id, name: m.name, title: m.title, trade: m.newTrade ?? m.title, job: m.job.id, workplace: m.job.place,
      town: m.town, townName: townName(m.town), kingdom: m.kingdom, kingdomName: KINGDOMS[m.kingdom].long,
      young: m.young, years: m.years ?? null, family: m.family ?? null, kin: [...(m.kin ?? [])].map(([x, rel]) => ({ name: nameOf(x), rel })), traits: { ...m.traits }, traitWords: Society.traitWords(m.traits), needs: { ...m.needs },
      mood, moodWord: Society.moodWord(mood), wealth: m.wealth, wealthWord: Society.wealthWord(m.wealth),
      partner: m.partner ? { name: nameOf(m.partner), tie: m.tie! } : null, friends, rivals, pet: m.pet ?? null, stall: !!m.stall, doing: m.last,
    };
  }

  /**
   * A few plain sentences about a villager, for a language-model layer: who they are, their
   * nature, mood, trade, and what's happened lately. No minor is named.
   */
  persona(id: string): string | undefined {
    const p = this.profile(id);
    if (!p) return undefined;
    const parts = [
      p.young && p.years
        ? `${p.name}${p.family ? ` ${p.family}` : ""} is a ${p.years}-year-old child of ${p.townName} in ${p.kingdomName}.`
        : p.years && p.years >= 60
          ? `${p.name}${p.family ? ` ${p.family}` : ""} is an elder of ${p.townName} in ${p.kingdomName}, ${p.years} years old, ${p.title.toLowerCase()}.`
          : `${p.name} is ${p.young ? "a youngster" : `the ${p.trade.toLowerCase()}`} of ${p.townName} in ${p.kingdomName}${p.trade !== p.title ? ` (once a ${p.title.toLowerCase()})` : ""}.`,
      `By nature: ${p.traitWords.join(", ")}.`,
      `Today ${p.name} feels ${p.moodWord}${p.young ? "" : ` and is ${p.wealthWord}`}.`,
    ];
    if (p.kin.length) parts.push(`Family: ${p.kin.slice(0, 6).map((k) => `${k.rel} ${k.name}`).join(", ")}.`);
    if (p.partner) parts.push(`${p.partner.tie === "spouse" ? "Married to" : p.partner.tie === "betrothed" ? "Engaged to" : "Walking out with"} ${p.partner.name}.`);
    const pp = this.minds.get(id);
    if (pp?.playerPartner && pp.playerTie) parts.push(`${pp.playerTie === "spouse" ? "Married to" : pp.playerTie === "betrothed" ? "Engaged to" : "Walking out with"} the traveller ${this.publicName(pp.playerPartner)}.`);
    if (p.friends.length) parts.push(`Friends: ${p.friends.slice(0, 3).join(", ")}.`);
    if (p.rivals.length) parts.push(`Doesn't get on with ${p.rivals.slice(0, 2).join(", ")}.`);
    if (p.pet) parts.push(`Keeps a pet: ${p.pet}.`);
    const lately = this.memories(id, 3).map((x) => x.text);
    if (lately.length) parts.push(`Lately: ${lately.join("; ")}.`);
    return parts.join(" ").slice(0, 600);
  }

  /** A villager's most recent memories, newest first (player names public-safe). */
  memories(id: string, n = 5): { day: number; kind: string; text: string; weight: number; feeling: number; about?: string }[] {
    const m = this.minds.get(id);
    if (!m) return [];
    return m.memories
      .slice(-Math.max(0, n))
      .reverse()
      .map((x) => ({ day: x.d, kind: x.k, text: this.publicText(x.t, x.a?.startsWith("p:") ? x.a.slice(2) : undefined), weight: x.w, feeling: x.v, ...(x.a ? { about: x.a } : {}) }));
  }

  /** What a villager thinks of a player: -100..100 (0 = no opinion). */
  opinionOf(npcId: string, accountId: string): number {
    return this.minds.get(npcId)?.players.get(accountId) ?? 0;
  }

  /** What a villager thinks of another villager. */
  opinionOfNpc(npcId: string, otherId: string): number {
    return this.minds.get(npcId)?.opinions.get(otherId) ?? 0;
  }

  /** Recent events in a kingdom (by id) or a town (by id), newest first, public-safe. */
  events(kingdomOrTown: string, n = 10): { hour: number; day: number; town: string; townName: string; kingdom: KingdomId; text: string; weight: number }[] {
    const all = kingdomOrTown in KINGDOMS ? (this.rings.get(kingdomOrTown as KingdomId) ?? []) : [...this.rings.values()].flat().filter((e) => e.t === kingdomOrTown);
    return all
      .slice()
      .sort((a, b) => b.h - a.h)
      .slice(0, Math.max(0, n))
      .map((e) => ({ hour: e.h, day: Math.floor(e.h / 24) + 1, town: e.t, townName: townName(e.t), kingdom: e.k, text: this.publicText(e.x, e.p), weight: e.w }));
  }

  /**
   * A short line from the villager's own life to add after their usual words: how they feel, a
   * memory, gossip, the kingdom. Varies per talk. null = nothing fitting this time.
   */
  talkLine(npcId: string, accountId: string, opts: { talks?: number; who?: { name: string; dob: string }; nowMs?: number } = {}): string | null {
    const m = this.minds.get(npcId);
    if (!m) return null;
    this.knowPlayer(accountId, opts.who);
    const now = opts.nowMs ?? this.now();
    const hour = Math.max(this.hour, 0);
    const day = Math.floor(hour / 24) + 1;
    // A chat a day warms them to you a little.
    const key = `${accountId}:${npcId}`;
    if (this.chatDay.get(key) !== day) {
      if (this.chatDay.size > 5000) this.chatDay.clear();
      this.chatDay.set(key, day);
      if ((m.players.get(accountId) ?? 0) < 30) this.playerShift(m, accountId, 2);
    }
    const seed = hash(`${npcId}:${accountId}:${opts.talks ?? 0}:${hourAt(now)}`);
    const lines: string[] = [];
    // What they remember (or heard) about you comes first.
    const aboutYou = [...m.memories].reverse().find((x) => x.a === `p:${accountId}`);
    if (aboutYou) {
      const t = aboutYou.t.replaceAll("{p}", "you");
      lines.push(aboutYou.k === "gossip" ? `${cap(t.replace(/^heard that /, "I heard that "))}. Word gets around!` : aboutYou.v < 0 ? `I've not forgotten: ${t}. Mind yourself.` : `I've not forgotten: ${t}. Thank you.`);
    }
    const options: string[] = [];
    const n = m.needs;
    const part = hour % 24 < 12 ? "morning" : hour % 24 < 18 ? "afternoon" : "evening";
    const low = NEED_KEYS.map((k) => [k, n[k]] as const).sort((a, b) => a[1] - b[1])[0]!;
    if (low[1] < 35) {
      options.push(
        low[0] === "rest" ? `Rough ${part} — ${m.job.ache}.`
          : low[0] === "food" ? "I could eat a whole loaf by myself, honestly."
          : low[0] === "coin" ? (m.young ? "Not a copper to my name. Not one!" : "Trade's been thin of late. Every coin counts.")
          : low[0] === "company" ? "Quiet days. Good to have someone to talk to."
          : "Been feeling a bit idle. I need something to do with my hands.",
      );
    }
    const mood = this.moodOf(npcId);
    if (mood >= 40) options.push(pick(["Grand day, isn't it? Everything's going right.", "Can't stop smiling today, and I don't mind who knows it."], (seed >>> 3) / 4294967296));
    else if (mood <= -40) options.push("Not my best day, if I'm honest. Tomorrow will be better.");
    const story = [...m.memories].reverse().find((x) => x.k !== "player" && x.k !== "worry" && day - x.d <= 3 && x.w >= 2 && !(x.a?.startsWith("p:")));
    if (story) {
      const tail = story.v > 0 ? pick([" Made my week.", " Still smiling about it.", ""], (seed >>> 7) / 4294967296) : story.v < 0 ? pick([" Still sore about it.", " Ah well.", ""], (seed >>> 7) / 4294967296) : "";
      options.push(`I ${this.publicText(story.t)}.${tail}`);
    }
    const others = [...m.memories].reverse().find((x) => x.k === "gossip" && x.a?.startsWith("p:") && x.a !== `p:${accountId}`);
    if (others) options.push(`I ${this.publicText(others.t, others.a!.slice(2))}. Folk do talk.`);
    if (!m.young) {
      const concerns = this.concernsOf(m.kingdom).filter((c) => !c.jobs || c.jobs.includes(m.job.id));
      if (concerns.length) options.push(concerns[seed % concerns.length]!.say);
    }
    if (m.partner && m.tie) {
      const p = this.minds.get(m.partner)?.name ?? "my sweetheart";
      options.push(m.tie === "spouse" ? `${p} and I are as happy as the day we wed.` : m.tie === "betrothed" ? `${p} and I are to be wed! You'll come, won't you?` : `${p} and I have been walking out. Don't tell everyone!`);
    }
    if (m.pet) options.push(`My ${m.pet.split(" the ")[1]}, ${m.pet.split(" the ")[0]}, stole my supper again.`);
    if (m.stall) options.push(`My stall's doing nicely. Come and see it some time.`);
    const pal = m.lastWith ? this.minds.get(m.lastWith) : undefined;
    if (pal && (m.opinions.get(pal.id) ?? 0) >= 20) options.push(pick([`Just had a good long chat with ${pal.name}.`, `${pal.name} always cheers me up.`], (seed >>> 11) / 4294967296));
    if (m.last === "work" && !m.young) options.push(pick([`Busy day at ${m.job.place}.`, `Back to ${m.job.place} soon. No rest for the busy!`], (seed >>> 13) / 4294967296));
    let best: [string, number] | undefined;
    let worst: [string, number] | undefined;
    for (const [id, v] of m.opinions) {
      if (v >= 40 && (!best || v > best[1])) best = [id, v];
      if (v <= -30 && (!worst || v < worst[1])) worst = [id, v];
    }
    if (best && best[0] !== m.partner) options.push(`${this.minds.get(best[0])?.name ?? "My neighbour"} is the best friend anyone could ask for.`);
    if (worst) options.push(`Don't get me started on ${this.minds.get(worst[0])?.name ?? "certain people"}.`);
    // Town news they weren't part of.
    const news = (this.rings.get(m.kingdom) ?? []).filter((e) => e.t === m.town && hour - e.h <= 48 && !e.who.includes(m.id) && e.p !== accountId).slice(-3);
    const heard = news.length ? news[(seed >>> 17) % news.length] : undefined;
    if (heard) options.push(`Did you hear? ${this.publicText(heard.x, heard.p).replace(/^\p{Extended_Pictographic}\s*/u, "")}`);
    const tw = Society.traitWords(m.traits);
    if (!m.young) {
      if (tw.includes("nosy")) options.push("Seen anything interesting on the road? I do love a bit of news.");
      if (tw.includes("shy")) options.push("Oh! Sorry, I'm not much of a talker.");
      if (tw.includes("kind-hearted")) options.push("If you're ever short of a meal, you know where to find me.");
      if (tw.includes("quick-tempered")) options.push("Don't mind me. Some days everything gets under my skin.");
      if (tw.includes("hard-working")) options.push("Idle hands never filled a purse, my mother used to say.");
    }
    if (m.young) options.push(pick(["Want to race me to the well?", "I found a shiny stone today. Want to see?", "When I grow up I'll be a hero, like you."], (seed >>> 13) / 4294967296));
    if (options.length) {
      // Not the same thing twice running.
      let i = seed % options.length;
      if (options.length > 1 && options[i] === this.lastLine.get(key)) i = (i + 1) % options.length;
      lines.push(options[i]!);
    }
    // Mostly one line: their memory of you if there is one, otherwise something from their life.
    if (!lines.length) return null;
    if (!aboutYou && seed % 10 < 2) return null;
    const line = (aboutYou && seed % 3 !== 0 ? lines[0]! : lines[lines.length - 1]!).replace(/\s+/g, " ").trim();
    if (line.length > 160 || containsBlockedWord(line)) return null;
    if (this.lastLine.size > 5000) this.lastLine.clear();
    this.lastLine.set(key, line);
    return line;
  }

  // ---------------------------------------------------------------------------- the Herald
  /** At most one society story a world day goes to the Herald: the weightiest new one. */
  flushNews() {
    const day = Math.floor(Math.max(0, this.hour) / 24) + 1;
    if (!this.h.post || day <= this.newsDay) return;
    let best: SocietyEvent | undefined;
    for (const ring of this.rings.values()) for (const e of ring) if (e.h >= this.newsFrom && e.w >= NEWS_WEIGHT && (!best || e.w > best.w || (e.w === best.w && e.h > best.h))) best = e;
    if (!best) return;
    this.newsDay = day;
    this.newsFrom = this.hour + 1;
    const line = this.heraldLine(best);
    if (line) this.h.post(line);
  }

  /** The Herald's wording for an event: public names only. */
  heraldLine(e: SocietyEvent): string | null {
    const text = this.publicText(e.x, e.p);
    const line = `🏘️ ${KINGDOMS[e.k].name}: ${text}`.replace(/\s+/g, " ").trim().slice(0, 280);
    return containsBlockedWord(line) ? null : line;
  }

  /** Lines the Herald could print (newest first). */
  newsworthy(n = 5): string[] {
    const all = [...this.rings.values()].flat().filter((e) => e.w >= NEWS_WEIGHT).sort((a, b) => b.h - a.h);
    return all.slice(0, n).map((e) => this.heraldLine(e)).filter((x): x is string => !!x);
  }

  // ---------------------------------------------------------------------------- saving
  /** The saved form: one header row and one row per kingdom. */
  serialize(): Record<string, string> {
    const out: Record<string, string> = {
      society: JSON.stringify({ v: 1, h: this.hour, nd: this.newsDay, nf: this.newsFrom, pl: Object.fromEntries([...this.players].map(([id, p]) => [id, [p.name, p.adult ? 1 : 0]])) }),
    };
    const byKingdom = new Map<KingdomId, Mind[]>();
    for (const m of this.minds.values()) byKingdom.set(m.kingdom, [...(byKingdom.get(m.kingdom) ?? []), m]);
    const kingdoms = new Set<KingdomId>([...byKingdom.keys(), ...this.rings.keys()]);
    for (const k of kingdoms) {
      // A crowded kingdom (the Vale's families) spills over into extra rows of MINDS_PER_ROW.
      const all = byKingdom.get(k) ?? [];
      const rows = Math.min(MAX_ROWS, Math.max(1, Math.ceil(all.length / MINDS_PER_ROW)));
      const per = Math.ceil(all.length / rows);
      for (let row = 0; row < rows; row++) {
        const group = all.slice(row * per, row === rows - 1 ? all.length : (row + 1) * per);
        let keep = MAX_MEMORIES;
        let events = row === 0 ? MAX_EVENTS : 0;
        let json: string;
        for (;;) {
          const minds = Object.fromEntries(group.map((m) => [m.id, this.pack(m, keep)]));
          json = JSON.stringify(row === 0 ? { m: minds, e: (this.rings.get(k) ?? []).slice(-events), ...(rows > 1 ? { r: rows } : {}) } : { m: minds });
          if (json.length <= SHARD_LIMIT || (keep === 0 && events === 0)) break;
          if (keep > 1) keep--;
          else if (events > 0) events = Math.max(0, events - 10);
          else keep = 0;
        }
        out[row === 0 ? `society:${k}` : `society:${k}_${row}`] = json;
      }
      // Rows a bigger society used before are emptied.
      for (let row = rows; row < (this.rowsSaved.get(k) ?? 1); row++) out[`society:${k}_${row}`] = "";
      this.rowsSaved.set(k, rows);
    }
    return out;
  }

  private pack(m: Mind, keep: number) {
    return {
      ...(m.dynamic ? { n: m.name, ti: m.title, hm: m.home } : {}),
      tw: m.town,
      N: NEED_KEYS.map((k) => Math.round(m.needs[k])),
      w: m.wealth,
      o: Object.fromEntries(m.opinions),
      ...(m.players.size ? { p: Object.fromEntries(m.players) } : {}),
      M: m.memories.slice(-keep).map((x) => [x.d, x.k, x.t, x.w, x.v, ...(x.a ? [x.a] : [])]),
      ...(m.partner ? { pt: m.partner, ty: m.tie, td: m.tieDay } : {}),
      ...(m.playerPartner ? { pp: m.playerPartner, pk: m.playerTie } : {}),
      ...(m.pet ? { pet: m.pet } : {}),
      ...(m.stall ? { st: 1 } : {}),
      ...(m.newTrade ? { nt: m.newTrade } : {}),
    };
  }

  /** Restore from saved rows (missing or broken rows are skipped). */
  restore(rows: Record<string, string>) {
    const head = safeParse(rows.society);
    if (head && typeof head.h === "number") {
      this.hour = head.h;
      this.newsDay = typeof head.nd === "number" ? head.nd : 0;
      this.newsFrom = typeof head.nf === "number" ? head.nf : 0;
      const pl = head.pl as Record<string, [string, number]> | undefined;
      if (pl && typeof pl === "object") for (const [id, v] of Object.entries(pl)) if (Array.isArray(v) && typeof v[0] === "string") this.players.set(id, { name: v[0].slice(0, 24), adult: v[1] === 1 });
    }
    for (const k of Object.keys(KINGDOMS) as KingdomId[]) {
      const row = safeParse(rows[`society:${k}`]);
      if (!row) continue;
      const extra = typeof row.r === "number" ? Math.min(MAX_ROWS, row.r) : 1;
      this.rowsSaved.set(k, extra);
      const minds = { ...((row.m ?? {}) as Record<string, Record<string, unknown>>) };
      for (let i = 1; i < extra; i++) Object.assign(minds, (safeParse(rows[`society:${k}_${i}`])?.m ?? {}) as Record<string, Record<string, unknown>>);
      for (const [id, c] of Object.entries(minds)) {
        let m = this.minds.get(id);
        if (!m && typeof c.n === "string" && typeof c.ti === "string") m = this.add({ id, name: c.n, title: c.ti, start: typeof c.hm === "string" ? c.hm : "" }, k, typeof c.tw === "string" ? c.tw : `cap_${k}`, true);
        if (!m) continue;
        this.unpack(m, c);
      }
      if (Array.isArray(row.e)) this.rings.set(k, (row.e as SocietyEvent[]).filter((e) => e && typeof e.x === "string" && typeof e.h === "number").slice(-MAX_EVENTS).map((e) => ({ ...e, k })));
    }
  }

  private unpack(m: Mind, c: Record<string, unknown>) {
    if (typeof c.tw === "string" && c.tw !== m.town) {
      this.leaveTown(m);
      m.town = c.tw;
      this.join(m);
    }
    if (Array.isArray(c.N)) NEED_KEYS.forEach((k, i) => (m.needs[k] = clamp(Number((c.N as unknown[])[i]) || 0, 0, 100)));
    if (typeof c.w === "number") m.wealth = Math.max(0, Math.round(c.w));
    if (c.o && typeof c.o === "object") m.opinions = new Map(Object.entries(c.o as Record<string, number>).filter(([, v]) => typeof v === "number"));
    if (c.p && typeof c.p === "object") m.players = new Map(Object.entries(c.p as Record<string, number>).filter(([, v]) => typeof v === "number"));
    if (Array.isArray(c.M)) {
      m.memories = (c.M as unknown[][])
        .filter((x) => Array.isArray(x) && typeof x[2] === "string")
        .map((x) => ({ d: Number(x[0]) || 0, k: String(x[1]), t: String(x[2]), w: Number(x[3]) || 1, v: Number(x[4]) || 0, ...(typeof x[5] === "string" ? { a: x[5] } : {}) }));
    }
    if (typeof c.pt === "string") {
      m.partner = c.pt;
      m.tie = c.ty === "spouse" || c.ty === "betrothed" ? c.ty : "courting";
      m.tieDay = typeof c.td === "number" ? c.td : 0;
    }
    if (typeof c.pp === "string" && c.pp.length <= 64 && m.dynamic && !m.young && m.canWed) {
      m.playerPartner = c.pp;
      m.playerTie = c.pk === "spouse" || c.pk === "betrothed" ? c.pk : "courting";
    }
    if (typeof c.pet === "string") m.pet = c.pet;
    if (c.st) m.stall = true;
    if (typeof c.nt === "string") {
      m.newTrade = c.nt;
      m.job = jobOf(c.nt, m.young);
    }
  }

  /** Load from the store, then live the hours that passed while the server slept. */
  async load(nowMs = this.now()): Promise<{ simulated: number; skipped: number; ms: number }> {
    const rows: Record<string, string> = {};
    if (this.h.load) {
      for (const key of ["society", ...Object.keys(KINGDOMS).map((k) => `society:${k}`)]) rows[key] = await this.h.load(key).catch(() => "");
      // Overflow rows of crowded kingdoms.
      for (const k of Object.keys(KINGDOMS)) {
        const n = safeParse(rows[`society:${k}`])?.r;
        for (let i = 1; typeof n === "number" && i < Math.min(MAX_ROWS, n); i++) rows[`society:${k}_${i}`] = await this.h.load(`society:${k}_${i}`).catch(() => "");
      }
    }
    this.restore(rows);
    const target = hourAt(nowMs);
    if (this.hour < 0) {
      // A brand-new world: give everyone a couple of days of past, quietly (no Herald news for it).
      this.hour = target - WARMUP_HOURS;
      const r = this.advanceTo(target);
      this.newsDay = Math.floor(target / 24) + 1;
      this.newsFrom = target + 1;
      this.loaded = true;
      return r;
    }
    const r = this.advanceTo(target);
    this.loaded = true;
    return r;
  }

  async save() {
    if (!this.loaded || !this.h.save) return;
    for (const [key, value] of Object.entries(this.serialize())) await this.h.save(key, value).catch(() => undefined);
  }
}

function plural(title: string): string {
  const t = title.toLowerCase();
  if (/watch|guard|captain/.test(t)) return "watchmen";
  if (/(s|sh|ch|x)$/.test(t)) return `${t}es`;
  return `${t}s`;
}

function safeParse(s: string | undefined): Record<string, unknown> | null {
  if (!s) return null;
  try {
    const v = JSON.parse(s) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
