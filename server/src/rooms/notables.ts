import type { Client } from "@colyseus/core";
import {
  ACCUSE_GAP_MS, ACCUSE_MAX_PER_CASE, INTERACT_RANGE, MONSTER_NAMES, NOTABLE_ACT_GAP_MS, SPAR_COOLDOWN_MS, VELVET_MIN_INFAMY,
  isNight, worldTime, type ClientMessage, type GameMap, type SkillId,
} from "@talesreach/shared";
import type { Account } from "../db/store.js";
import type { DialogOption, Dialog, TalkContext } from "../world/dialogue.js";
import { GUARD_IDS, type NpcDef, type Routine } from "../world/npcs.js";
import type { Society } from "../world/society.js";
import {
  ACOLYTES, ACOLYTE_RUMOUR, ATTACKS, CASE_DAYS, CUTPURSES, DAYS_PER_STOP, GUILDMASTER, HEROES, HERO_TIES, KILLER_HIDEOUTS, LEGENDS, MARKS, MARK_WHERE,
  NOT_SUSPECTS, PLACE_DEEDS, SMELLS, STOPS, THIEVES, type HeroDef, type NotableDef, type Post,
} from "../world/notables.js";

/**
 * Notable figures (docs/NOTABLE_FIGURES.md): the Velvet Hand, the travelling heroes, the three
 * legends, the Gravecaller's cult and the Ashen Killer. Everything here is decided on the server;
 * the client only ever sends two intentions — "accuse this villager" and "spar / take a warrant /
 * make an arrest" — and both are checked here (range, timing, who may, how often).
 *
 * Cheap by design: one look at the world each world hour (a world hour is 5 real minutes), and a
 * once-a-second check only for players who have a place-quest step open.
 */

/** Just what this module needs from the NPC system (rooms/npcRoom.ts). */
export interface NpcControl {
  place(def: NpcDef, mapName: string, map: GameMap, dialog: (name: string, ctx: TalkContext) => Dialog, opts?: { look?: NotableDef["look"]; guarded?: boolean }): void;
  remove(id: string): void;
  has(id: string): boolean;
  isNear(client: Client, id: string, range?: number): boolean;
  isChild(id: string): boolean;
  position(id: string): { x: number; y: number } | undefined;
  mapOfNpc(id: string): string | undefined;
  setHidden(id: string, on: boolean): void;
  hold(id: string, ms: number): void;
}

export interface QuestControl {
  onDeed(sid: string, deed: string, amount?: number): boolean;
  wantedDeeds(sid: string): string[];
  grantClue(sid: string, clue: string): boolean;
  hasClue(sid: string, clue: string): boolean;
  isDone(sid: string, id: string): boolean;
  isActive(sid: string, id: string): boolean;
}

export interface CombatControl {
  cull(map: string, x: number, y: number, radius: number, max: number): string[];
  perform(sid: string, action: string, ms: number): boolean;
  skillLevel(sid: string, skill: SkillId): number;
  practiseSkill(sid: string, skill: SkillId, amount: number): void;
  isDowned(sid: string): boolean;
  inFight(sid: string): boolean;
}

type Effect = { standing?: Partial<Record<"crossroads" | "adventurers" | "merchants" | "farmers" | "church" | "thieves", number>>; fame?: number; infamy?: number };

export interface NotableHooks {
  maps: Record<string, GameMap>;
  society: Society;
  npcs(): NpcControl | undefined;
  quests(): QuestControl | undefined;
  combat(): CombatControl | undefined;
  wanted(sid: string): number;
  held(sid: string): boolean;
  crime(sid: string, stars: number, effect: Effect): void;
  infamy(sid: string): number;
  apply(sid: string, effect: Effect, why: string): void;
  account(sid: string): Account | undefined;
  client(sid: string): Client | undefined;
  player(sid: string): { map: string; x: number; y: number } | undefined;
  sessions(): string[];
  reject(client: Client, reason: string): void;
  /** Coins from the world (logged in the economy log with the reason). */
  reward(accountId: string, coins: number, reason: string): Promise<number | null>;
  sendWallet(client: Client): Promise<unknown> | void;
  /** The Herald (it never prints a minor's name). */
  news(kind: "event" | "boss" | "justice", subjects: { name: string; dob: string }[], text: (...names: string[]) => string): void;
  load?(key: string): Promise<string | null | undefined>;
  save?(key: string, value: string): Promise<unknown>;
  now?(): number;
  random?(): number;
}

interface Warrant {
  thief: string;
  /** World day and hours [from, to) when the thief works that spot. */
  day: number;
  from: number;
  to: number;
  map: string;
  point: string;
  where: string;
}

interface KillerCase {
  no: number;
  culprit: string;
  town: string;
  start: number;
  clues: string[];
  stage: "open" | "unmasked";
  unmaskedOn?: number;
  /** Accusations made, by account. */
  tries: Record<string, number>;
  /** Accounts who read the Captain's case notes. */
  sleuths: string[];
}

type NecroPhase = "rising" | "ritual" | "broken" | "sealed";

interface Saved {
  jailed: Record<string, number>;
  heat: Record<string, number>;
  warrant: Warrant | null;
  necro: { phase: NecroPhase; until: number };
  kase: KillerCase | null;
  nextCase: number;
  caseNo: number;
  /** Villagers taken away by the Watch (an unmasked culprit), until a world day. */
  away: Record<string, number>;
}

const hashOf = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return h;
};
const pickOf = <T>(list: readonly T[], seed: string): T => list[hashOf(seed) % list.length]!;
const ALL: NotableDef[] = [...THIEVES, ...HEROES, ...LEGENDS, ...ACOLYTES];
const BY_ID = new Map(ALL.map((n) => [n.id, n]));
const HERO_BY_ID = new Map(HEROES.map((h) => [h.id, h]));
/** Kills near a hero earn their respect: this close (pixels). */
const HERO_WITNESS_PX = 10 * 16;
/** A hero clears monsters within this many pixels of where they stand. */
const HERO_CULL_PX = 12 * 16;

/** Hours windows → a day of routines: there in the windows, out of sight ("home") otherwise. */
export function routinesFor(hours: [number, number][] | undefined, spots: string[], activity: Routine["activity"]): Routine[] {
  if (!hours?.length) return [{ from: 0, to: 24, activity, spots, pause: [30, 90] }];
  const on = new Array<boolean>(24).fill(false);
  for (const [a, b] of hours) {
    const n = (((b - a) % 24) + 24) % 24 || 24;
    for (let k = 0; k < n; k++) on[(a + k) % 24] = true;
  }
  const out: Routine[] = [];
  let start = 0;
  for (let h = 1; h <= 24; h++) {
    if (h === 24 || on[h] !== on[start]) {
      out.push({ from: start, to: h, activity: on[start] ? activity : "home", spots, pause: [30, 90] });
      start = h;
    }
  }
  return out;
}

/** Is a world hour inside [from, to) (which may wrap past midnight)? */
export const inHours = (hour: number, from: number, to: number) => (from <= to ? hour >= from && hour < to : hour >= from || hour < to);

export class Notables {
  private s: Saved = { jailed: {}, heat: {}, warrant: null, necro: { phase: "rising", until: 0 }, kase: null, nextCase: 0, caseNo: 0, away: {} };
  /** Where each figure stands now ("map|mode"), so they're only moved when that changes. */
  private readonly at = new Map<string, string>();
  private lastHour = -1;
  private loaded = false;
  private dirty = false;
  private readonly lastAct = new Map<string, number>();
  private readonly lastSpar = new Map<string, number>();
  private readonly lastAccuse = new Map<string, number>();
  private readonly linger = new Map<string, { deed: string; since: number }>();
  /** Things heroes drove off since their last boast. */
  private readonly tally = new Map<string, number>();

  constructor(private readonly h: NotableHooks) {}

  private now() {
    return this.h.now?.() ?? Date.now();
  }

  private rand() {
    return this.h.random?.() ?? Math.random();
  }

  private time() {
    return worldTime(this.now());
  }

  // ------------------------------------------------------------------------------ set-up
  /** Everyone joins the society (call before the society loads, so their saved lives return). */
  register() {
    for (const n of ALL) this.h.society.registerNotable({ ...n, start: (n.day ?? HEROES.find((x) => x.id === n.id)?.route.map((r) => STOPS[r]!.day)[0])?.spots[0] ?? "" }, n.kingdom, n.town, { faction: n.faction, traits: n.traits, job: n.job });
    for (const [a, b, v] of HERO_TIES) if (!this.h.society.opinionOfNpc(a, b)) this.h.society.feel(a, b, v);
  }

  /** Load what was saved (jailed thieves, the Gravecaller's phase, the Killer's case). */
  async load() {
    try {
      const raw = this.h.load ? await this.h.load("notables") : null;
      if (raw) {
        const v = JSON.parse(raw) as Partial<Saved>;
        this.s = { ...this.s, ...v, necro: v.necro ?? this.s.necro, jailed: v.jailed ?? {}, heat: v.heat ?? {}, away: v.away ?? {} };
      }
    } catch {
      // A bad row: start afresh.
    }
    this.loaded = true;
    this.placeAll();
  }

  async save() {
    if (!this.dirty || !this.loaded) return;
    this.dirty = false;
    await this.h.save?.("notables", JSON.stringify(this.s)).catch(() => undefined);
  }

  /** A generated map was just built (a capital, a far region): whoever belongs there arrives. */
  mapLoaded(_map: string) {
    this.placeAll();
  }

  /** Who is this (for quest journals)? */
  name(id: string): string | undefined {
    return BY_ID.get(id)?.name;
  }

  isNotable(id: string): boolean {
    return BY_ID.has(id);
  }

  // ------------------------------------------------------------------------------ placing people
  private dialogFor(n: NotableDef) {
    return (name: string, ctx: TalkContext): Dialog => {
      const line = ctx.talks === 0 ? n.hello : pickOf(n.lines, `${n.id}:${ctx.time.day}:${ctx.time.hour}:${ctx.talks}`);
      return { speaker: name, point: "", text: line, options: [{ id: "bye", label: "Farewell" }] };
    };
  }

  private put(n: NotableDef, key: string, post: Post, routines: Routine[]) {
    const npcs = this.h.npcs();
    const map = this.h.maps[post.map];
    if (!npcs) return;
    if (!map) {
      // Their road leads somewhere nobody has visited yet: they're simply away for now.
      if (this.at.get(n.id)) npcs.remove(n.id);
      this.at.delete(n.id);
      return;
    }
    if (this.at.get(n.id) === key && npcs.has(n.id)) return;
    const def: NpcDef = { id: n.id, name: n.name, title: n.title, frame: 0, map: post.map, start: post.spots[0]!, routines, scatter: post.scatter ?? 0 };
    npcs.place(def, post.map, map, this.dialogFor(n), { look: n.look, guarded: n.guarded || n.faction === "hero" });
    this.at.set(n.id, key);
  }

  private off(id: string) {
    if (!this.at.has(id)) return;
    this.h.npcs()?.remove(id);
    this.at.delete(id);
  }

  /** Where every figure should be right now. */
  placeAll() {
    if (!this.loaded || !this.h.npcs()) return;
    const t = this.time();
    for (const n of THIEVES) {
      if ((this.s.jailed[n.id] ?? 0) > t.day) {
        this.off(n.id);
        continue;
      }
      const w = this.s.warrant;
      if (w && w.thief === n.id && w.day === t.day && inHours(t.hour, w.from, w.to)) {
        this.put(n, `warrant|${w.map}|${w.point}`, { map: w.map, spots: [w.point], scatter: 1 }, [{ from: 0, to: 24, activity: "wandering", spots: [w.point], pause: [5, 15] }]);
        continue;
      }
      const day = n.day!;
      const night = n.night ?? day;
      const routines: Routine[] = n.id === GUILDMASTER
        ? [{ from: 0, to: 24, activity: "lurking", spots: day.spots, pause: [40, 90] }]
        : [{ from: 7, to: 21, activity: "wandering", spots: day.spots, pause: [20, 60] }, { from: 21, to: 7, activity: "lurking", spots: night.spots, pause: [60, 120] }];
      this.put(n, `post|${day.map}`, day, routines);
    }
    for (const n of [...LEGENDS, ...ACOLYTES]) {
      const post = n.day!;
      this.put(n, `post|${post.map}`, post, routinesFor(n.hours, post.spots, n.faction === "cult" ? "lurking" : "resting"));
    }
    for (const hero of HEROES) this.placeHero(hero, t.day, t.hour);
    // A villager the Watch took away stays out of sight until they're back.
    for (const [id, until] of Object.entries(this.s.away)) {
      const unmasked = this.s.kase?.stage === "unmasked" && this.s.kase.culprit === id;
      this.h.npcs()?.setHidden(id, until > t.day || unmasked);
      if (until <= t.day && !unmasked) {
        delete this.s.away[id];
        this.dirty = true;
      }
    }
  }

  /** Which stop of their road a hero is at on a world day. */
  stopOf(hero: HeroDef, day: number) {
    const i = (Math.floor((day - 1) / DAYS_PER_STOP) + HEROES.indexOf(hero)) % hero.route.length;
    return STOPS[hero.route[i]!]!;
  }

  private placeHero(hero: HeroDef, day: number, hour: number) {
    const stop = this.stopOf(hero, day);
    this.h.society.moveTo(hero.id, stop.town, stop.kingdom);
    const evening = stop.evening && (hour >= 19 || hour < 6);
    if (evening) {
      this.put(hero, `eve|${stop.evening!.map}`, stop.evening!, [
        { from: 19, to: 23, activity: "performing", spots: stop.evening!.spots, pause: [40, 90] },
        { from: 23, to: 19, activity: "home", spots: stop.evening!.spots, pause: [60, 120] },
      ]);
    } else {
      this.put(hero, `day|${stop.day.map}`, stop.day, [
        { from: 6, to: 19, activity: "patrolling", spots: stop.day.spots, pause: [10, 30] },
        { from: 19, to: 6, activity: "resting", spots: stop.day.spots.slice(0, 1), pause: [60, 120] },
      ]);
    }
  }

  // ------------------------------------------------------------------------------ the clock
  /** Call often (every second): the world-hour step, and players' place-quest steps. */
  update() {
    if (!this.loaded) return;
    const t = this.time();
    const hourIndex = t.day * 24 + t.hour;
    if (hourIndex !== this.lastHour) {
      const first = this.lastHour < 0;
      this.lastHour = hourIndex;
      if (!first) this.hourly(t.day, t.hour);
      this.placeAll();
    }
    this.placeDeeds();
  }

  private hourly(day: number, hour: number) {
    this.thievesHour(day, hour);
    this.heroesHour(day, hour);
    this.necroHour(day, hour);
    this.killerHour(day, hour);
    if (hour === 12) this.sing(day);
    this.dirty = true;
  }

  // ------------------------------------------------------------------------------ the Velvet Hand
  private thievesHour(day: number, hour: number) {
    const soc = this.h.society;
    for (const t of CUTPURSES) {
      if ((this.s.jailed[t.id] ?? 0) > day) continue;
      if ((this.s.jailed[t.id] ?? 0) === day) {
        delete this.s.jailed[t.id];
        soc.announce(t.id, `${t.name} is out of the cells and back on the streets.`, 2);
      }
      if (hour >= 9 && hour < 19 && this.rand() < 0.12) {
        // A purse lifted: never a child, never another notable figure, never the Watch.
        const marks = soc.folkOf(t.town).filter((id) => id !== t.id && soc.isAdult(id) && !BY_ID.has(id) && !GUARD_IDS.includes(id) && id !== "captain");
        if (!marks.length) continue;
        const victim = marks[Math.floor(this.rand() * marks.length)]!;
        const took = soc.lift(t.id, victim, 3 + Math.floor(this.rand() * 10), t.day?.spots[0]?.replace(/_\d+$/, "").replace(/_/g, " ") ?? "the market");
        if (!took) continue;
        this.s.heat[t.id] = (this.s.heat[t.id] ?? 0) + 1;
        const who = soc.mind(victim)?.name ?? "someone";
        soc.tale(t.town, `${who} had a purse lifted in broad daylight, and never saw who did it`, 2, -1);
      }
      if ((hour >= 22 || hour < 2) && soc.wealthOf(t.id) > 20 && this.rand() < 0.25) {
        // Fencing the take: Sly Wren buys, the guildmaster takes her cut.
        const paid = soc.pay(t.id, "fence", Math.floor(soc.wealthOf(t.id) * 0.3));
        soc.pay(t.id, GUILDMASTER, Math.floor(paid / 3));
      }
    }
    // The Watch posts a warrant for the busiest cutpurse (one at a time).
    const w = this.s.warrant;
    if (w && (w.day < day || (w.day === day && hour >= w.to))) {
      if (this.s.jailed[w.thief] === undefined) soc.announce("captain", `The warrant for ${this.name(w.thief)} ran out; the Watch never caught them in the act.`, 2);
      this.s.warrant = null;
    }
    if (!this.s.warrant && hour === 8) {
      const hot = CUTPURSES.filter((t) => (this.s.heat[t.id] ?? 0) >= 3 && !((this.s.jailed[t.id] ?? 0) > day)).sort((a, b) => (this.s.heat[b.id] ?? 0) - (this.s.heat[a.id] ?? 0))[0];
      if (hot) this.postWarrant(hot, day + 1);
    }
  }

  private postWarrant(t: NotableDef, day: number) {
    const from = pickOf([9, 11, 13, 15], `${t.id}:${day}`);
    const point = pickOf(t.day!.spots, `${t.id}:${day}:spot`);
    const place = this.placeWords(t.day!.map, point);
    this.s.warrant = { thief: t.id, day, from, to: from + 3, map: t.day!.map, point, where: place };
    this.h.society.announce("captain", `The Watch has posted a warrant for ${t.name}, a cutpurse seen at ${place}.`, 3);
    this.dirty = true;
  }

  private placeWords(map: string, point: string) {
    const town: Record<string, string> = { crossroads: "the Crossroads", millbrook: "Millbrook", saltcove: "Saltcove", "r_-5_0": "Briarhold", "r_0_-5": "Hammerfast", r_0_5: "Qasr Amber", r_5_0: "Gullhaven", "r_5_-5": "Cinderspire", "r_-5_5": "Mossheart" };
    const what = /market/.test(point) ? "the market" : /well/.test(point) ? "the well" : /board/.test(point) ? "the notice board" : /square/.test(point) ? "the square" : /net/.test(point) ? "the net racks" : "the lanes";
    return `${what} in ${town[map] ?? "town"}`;
  }

  /** The Captain's word on the open warrant. */
  private warrantWords(day: number) {
    const w = this.s.warrant;
    if (!w) return null;
    const when = w.day === day ? "today" : "tomorrow";
    return `There's a warrant out for ${this.name(w.thief)}. Word is they'll be working ${w.where} ${when}, between the ${w.from}th and ${w.to}th hour. Take the warrant and catch them in the act.`;
  }

  /** The guildmaster names a mark: always the same one for the same recruit. */
  markOf(accountId: string): string {
    return pickOf(MARKS, `mark:${accountId}`);
  }

  /** A clean lift (rooms/law.ts): was it the mark the Velvet Hand named? */
  lifted(sid: string, npc: string) {
    const a = this.h.account(sid);
    if (a && npc === this.markOf(a.id)) this.h.quests()?.onDeed(sid, "vh_mark");
  }

  // ------------------------------------------------------------------------------ heroes
  private heroesHour(day: number, hour: number) {
    const soc = this.h.society;
    const npcs = this.h.npcs();
    for (const hero of HEROES) {
      const stop = this.stopOf(hero, day);
      // By day they clear the roads near where they stand (a monster or two each hour).
      if (hour >= 7 && hour < 18 && npcs?.has(hero.id)) {
        const map = npcs.mapOfNpc(hero.id);
        const p = npcs.position(hero.id);
        const kinds = map && p ? (this.h.combat()?.cull(map, p.x, p.y, HERO_CULL_PX, 1) ?? []) : [];
        if (kinds.length) this.tally.set(hero.id, (this.tally.get(hero.id) ?? 0) + kinds.length);
        if (kinds.length && this.rand() < 0.3) soc.note(hero.id, "fight", `drove off a ${MONSTER_NAMES[kinds[0] as keyof typeof MONSTER_NAMES] ?? "beast"} near ${stop.where}`, 2, 1);
      } else if (hour >= 7 && hour < 18 && this.rand() < 0.08) {
        // Off on a far road: the tale arrives anyway.
        this.tally.set(hero.id, (this.tally.get(hero.id) ?? 0) + 1);
      }
      // Evenings at the inn: a boast.
      if (hour === 20 && stop.evening) {
        const n = this.tally.get(hero.id) ?? 0;
        this.tally.set(hero.id, 0);
        soc.announce(hero.id, n > 0 ? `${hero.name} boasted at the inn in ${stop.where} of ${n} ${n === 1 ? "foe" : "foes"} driven off the roads.` : `${hero.name} told old tales of ${hero.foe} at the inn in ${stop.where}.`, 2);
      }
    }
    // Rivals in the same town: a war of words (and sometimes a grudging nod).
    if (hour === 21) {
      for (const [a, b, v] of HERO_TIES) {
        const ha = HERO_BY_ID.get(a)!;
        const hb = HERO_BY_ID.get(b)!;
        if (v >= 0 || this.stopOf(ha, day).town !== this.stopOf(hb, day).town || a > b) continue;
        soc.feel(a, b, -2);
        soc.announce(a, `${ha.name} and ${hb.name} argued at the inn over who had saved more travellers this season.`, 3, [a, b]);
      }
    }
  }

  /** A kill near a hero: they saw, and think the better of you. */
  private heroWitness(sids: string[]) {
    const npcs = this.h.npcs();
    if (!npcs) return;
    for (const hero of HEROES) {
      const map = npcs.mapOfNpc(hero.id);
      const hp = npcs.position(hero.id);
      if (!map || !hp) continue;
      for (const sid of sids) {
        const p = this.h.player(sid);
        const a = this.h.account(sid);
        if (!p || !a || p.map !== map || Math.hypot(p.x - hp.x, p.y - hp.y) > HERO_WITNESS_PX) continue;
        this.h.society.respect(hero.id, a.id, 3, `heroseen:${hero.id}`, { name: a.name, dob: a.dob });
      }
    }
  }

  // ------------------------------------------------------------------------------ the Gravecaller
  get necroPhase(): NecroPhase {
    return this.s.necro.phase;
  }

  /** Rare world events the spawn tables ask about (rooms/combat.ts). */
  eventActive(id: string): boolean | undefined {
    if (id === "gravecaller_ritual") return this.s.necro.phase === "ritual";
    if (id === "undead_walk") return this.s.necro.phase === "ritual" || this.s.necro.phase === "rising";
    if (id.startsWith("killer:")) {
      const k = this.s.kase;
      return !!k && k.stage === "unmasked" && KILLER_HIDEOUTS[k.town]?.area === id.slice(7);
    }
    return undefined;
  }

  private necroHour(day: number, hour: number) {
    const n = this.s.necro;
    const soc = this.h.society;
    if (n.phase === "rising") {
      if (!n.until) n.until = day + 2;
      if (hour === 7) soc.tale("crossroads", pickOf(["The graves in the Old Barrow were found disturbed at dawn, with chalk circles drawn around them", "Grey ash was found scattered over the graves by the chapel this morning", "A hooded figure was seen among the graves at midnight, and the candles in the chapel all went out"], `graves:${day}`), 3, -1);
      if (day >= n.until) {
        n.phase = "ritual";
        n.until = 0;
        soc.announce("priestess", "The dead are restless: Morvane the Gravecaller has begun a great ritual in the Ashen Ruins.", 4);
      }
    } else if ((n.phase === "broken" || n.phase === "sealed") && day >= n.until) {
      n.phase = "rising";
      n.until = day + 2;
      soc.announce("priestess", "Candles flicker in the Ashen Ruins again. They say Morvane the Gravecaller has returned.", 4);
    }
  }

  // ------------------------------------------------------------------------------ the Ashen Killer
  get killerCase(): Readonly<KillerCase> | null {
    return this.s.kase;
  }

  private suspects(): string[] {
    const npcs = this.h.npcs();
    return this.h.society.adults(Object.keys(KILLER_HIDEOUTS)).filter((id) =>
      !NOT_SUSPECTS.has(id) && !GUARD_IDS.includes(id) && !BY_ID.has(id) && !!npcs?.has(id) && !npcs.isChild(id) && !this.s.away[id]);
  }

  /** Open a new case (the server picks the culprit; never a child, a notable figure or a player). */
  openCase(day: number, seed = this.rand()): KillerCase | null {
    const list = this.suspects().sort();
    if (!list.length) return null;
    const culprit = list[Math.floor(seed * list.length) % list.length]!;
    const town = this.h.society.mind(culprit)?.town ?? "crossroads";
    this.s.caseNo++;
    this.s.kase = { no: this.s.caseNo, culprit, town, start: day, clues: [], stage: "open", tries: {}, sleuths: [] };
    const where = town === "millbrook" ? "Millbrook" : "the Crossroads";
    this.h.society.tale(town, pickOf(ATTACKS, `atk:${this.s.caseNo}`).replace("{town}", where), 4, -1);
    this.h.society.announce("captain", `A figure in a grey cloak is attacking travellers near ${where}. The Watch calls them the Ashen Killer.`, 4);
    this.dirty = true;
    return this.s.kase;
  }

  /** The clue for each day of a case (more and sharper as days pass). */
  clueFor(k: KillerCase, n: number): string {
    const m = this.h.society.mind(k.culprit);
    const name = m?.name ?? "someone";
    const where = k.town === "millbrook" ? "Millbrook" : "the Crossroads";
    const job = m?.job.id ?? "odd";
    switch (n) {
      case 0: return `The grey-cloaked attacker was seen slipping back into ${where} before dawn.`;
      case 1: return `A witness who was attacked and got away says the grey cloak smelled of ${SMELLS[job] ?? "lye soap"}.`;
      case 2: return `A scrap of a letter was found where the last traveller was attacked, signed with a single letter: ${name.replace(/^(old|mother|young)\s+/i, "").charAt(0).toUpperCase()}.`;
      case 3: return `The Watch found ash-grey threads on the road — the kind a ${(m?.title ?? "villager").toLowerCase()} might carry home on their sleeve.`;
      default: return `Someone saw the attacker's face for a moment by lantern-light. They say it was ${name}, but they're too frightened to say it aloud.`;
    }
  }

  private killerHour(day: number, hour: number) {
    const k = this.s.kase;
    if (!k) {
      if (hour === 9 && day >= this.s.nextCase) this.openCase(day);
      return;
    }
    const soc = this.h.society;
    if (k.stage === "open") {
      const want = Math.min(5, day - k.start + 1);
      while (k.clues.length < want) {
        const clue = this.clueFor(k, k.clues.length);
        k.clues.push(clue);
        soc.tale(k.town, clue, 3, -1);
      }
      if (hour === 21 && this.rand() < 0.5) soc.tale(k.town, pickOf(ATTACKS, `atk:${k.no}:${day}`).replace("{town}", k.town === "millbrook" ? "Millbrook" : "the Crossroads"), 3, -1);
      if (day - k.start >= CASE_DAYS) {
        soc.announce("captain", "The attacks have stopped as suddenly as they began. The Ashen Killer slipped away — for now.", 4);
        this.closeCase(day);
      }
    } else if (k.stage === "unmasked" && day - (k.unmaskedOn ?? day) >= 3) {
      soc.announce("captain", `${this.h.society.mind(k.culprit)?.name ?? "The Ashen Killer"} escaped the hideout before anyone could stop them. The Watch has taken them in at last.`, 3);
      this.closeCase(day);
    }
  }

  private closeCase(day: number) {
    const k = this.s.kase;
    if (k?.stage === "unmasked") this.s.away[k.culprit] = day + 14;
    this.s.kase = null;
    this.s.nextCase = day + 2;
    this.dirty = true;
    this.placeAll();
  }

  /** May this player accuse that villager (for the dialog option)? */
  private canAccuse(accountId: string, npc: string): boolean {
    const k = this.s.kase;
    return !!k && k.stage === "open" && k.sleuths.includes(accountId) && this.h.society.isAdult(npc) && !BY_ID.has(npc) && !NOT_SUSPECTS.has(npc) && !GUARD_IDS.includes(npc)
      && Object.keys(KILLER_HIDEOUTS).includes(this.h.society.mind(npc)?.town ?? "") && (k.tries[accountId] ?? 0) < ACCUSE_MAX_PER_CASE;
  }

  /** "accuse": name the Ashen Killer to their face. */
  accuse(client: Client, msg: ClientMessage<"accuse">) {
    const sid = client.sessionId;
    const a = this.h.account(sid);
    const npcs = this.h.npcs();
    const k = this.s.kase;
    const now = this.now();
    if (!a || !npcs) return this.h.reject(client, "not ready");
    if (now - (this.lastAccuse.get(sid) ?? -Infinity) < ACCUSE_GAP_MS) return this.h.reject(client, "too soon");
    if (!k || k.stage !== "open") return this.h.reject(client, "no case");
    if (!k.sleuths.includes(a.id)) return this.h.reject(client, "read the case first");
    if ((k.tries[a.id] ?? 0) >= ACCUSE_MAX_PER_CASE) return this.h.reject(client, "no more accusations");
    if (!npcs.has(msg.npc) || npcs.isChild(msg.npc) || !this.h.society.isAdult(msg.npc) || BY_ID.has(msg.npc)) return this.h.reject(client, "not a suspect");
    if (!npcs.isNear(client, msg.npc, INTERACT_RANGE)) return this.h.reject(client, "too far");
    if (this.h.held(sid) || this.h.combat()?.isDowned(sid)) return this.h.reject(client, "busy");
    this.lastAccuse.set(sid, now);
    k.tries[a.id] = (k.tries[a.id] ?? 0) + 1;
    this.dirty = true;
    const soc = this.h.society;
    const name = soc.mind(msg.npc)?.name ?? "They";
    if (msg.npc !== k.culprit) {
      soc.recordPlayerDeed(msg.npc, a.id, "accused me of being the Ashen Killer in front of everyone", { valence: -1, weight: 4, who: { name: a.name, dob: a.dob } });
      this.h.apply(sid, { standing: { crossroads: -4 } }, "wrongly accused a villager");
      client.send("notice", { text: `⚖️ ${name} is shocked and hurt — and has three neighbours who saw them at home that night. It wasn't them. (${ACCUSE_MAX_PER_CASE - k.tries[a.id]!} accusations left)` });
      return;
    }
    // Right! The culprit flees to their hideout; the hunt is on.
    const hide = KILLER_HIDEOUTS[k.town]!;
    k.stage = "unmasked";
    k.unmaskedOn = this.time().day;
    npcs.setHidden(msg.npc, true);
    this.s.away[msg.npc] = this.time().day + 30;
    this.h.apply(sid, { standing: { crossroads: 5 }, fame: 5 }, "unmasked the Ashen Killer");
    soc.announce("captain", `The Ashen Killer has been unmasked: ${name}! They fled to ${hide.where} before the Watch could take them.`, 4, ["captain", msg.npc]);
    client.send("notice", { text: `⚖️ ${name} goes pale, throws a handful of ash in your eyes, and runs! They've fled to ${hide.where}. Bring them to justice.` });
  }

  // ------------------------------------------------------------------------------ "notableAct"
  /** Spar with a hero, take a warrant from the Watch, or arrest a thief in the act. */
  act(client: Client, msg: ClientMessage<"notableAct">) {
    const sid = client.sessionId;
    const now = this.now();
    if (now - (this.lastAct.get(sid) ?? -Infinity) < NOTABLE_ACT_GAP_MS) return this.h.reject(client, "too soon");
    this.lastAct.set(sid, now);
    const a = this.h.account(sid);
    const npcs = this.h.npcs();
    if (!a || !npcs) return this.h.reject(client, "not ready");
    if (this.h.held(sid) || this.h.combat()?.isDowned(sid)) return this.h.reject(client, "busy");
    if (msg.act === "spar") return this.spar(client, a, msg.npc);
    if (msg.act === "warrant") return this.takeWarrant(client, a, msg.npc);
    return this.arrest(client, a, msg.npc);
  }

  private spar(client: Client, a: Account, npc: string) {
    const sid = client.sessionId;
    const hero = HERO_BY_ID.get(npc);
    const npcs = this.h.npcs()!;
    const combat = this.h.combat();
    if (!hero || !combat) return this.h.reject(client, "not a hero");
    if (!npcs.isNear(client, npc, INTERACT_RANGE)) return this.h.reject(client, "too far");
    if (!this.h.quests()?.isDone(sid, hero.quest)) return this.h.reject(client, "earn their respect first");
    if (this.h.wanted(sid) > 0) return this.h.reject(client, "heroes don't spar with the Wanted");
    if (combat.inFight(sid)) return this.h.reject(client, "in a fight");
    if (this.now() - (this.lastSpar.get(sid) ?? -Infinity) < SPAR_COOLDOWN_MS) return this.h.reject(client, "catch your breath first");
    this.lastSpar.set(sid, this.now());
    const levels = hero.sparSkills.map((s) => [s, combat.skillLevel(sid, s as SkillId)] as const).sort((x, y) => y[1] - x[1]);
    const [skill, mine] = levels[0]!;
    const chance = Math.max(0.08, Math.min(0.92, 0.5 + (mine - hero.level) / 80));
    const win = this.rand() < chance;
    combat.perform(sid, "sparring", 2500);
    npcs.hold(npc, 4000);
    combat.practiseSkill(sid, skill as SkillId, win ? 60 : 40);
    this.h.society.respect(npc, a.id, win ? 6 : 2, `spar:${npc}`, { name: a.name, dob: a.dob });
    this.h.society.recordPlayerDeed(npc, a.id, win ? "beat me fair and square in a friendly bout" : "sparred with me, and fought well", { valence: 1, weight: win ? 3 : 2, who: { name: a.name, dob: a.dob } });
    client.send("notice", { text: win ? `⚔️ You and ${hero.name} trade blows — and you win the bout! "Well fought," they laugh, rubbing their arm.` : `⚔️ You and ${hero.name} trade blows until you're on your back in the dust. "Not bad at all," they say, and help you up.` });
  }

  private takeWarrant(client: Client, a: Account, npc: string) {
    const sid = client.sessionId;
    const w = this.s.warrant;
    if (npc !== "captain" && !GUARD_IDS.includes(npc)) return this.h.reject(client, "not the Watch");
    if (!this.h.npcs()!.isNear(client, npc, INTERACT_RANGE)) return this.h.reject(client, "too far");
    if (this.h.wanted(sid) > 0) return this.h.reject(client, "the Watch won't deputise the Wanted");
    if (!w) return this.h.reject(client, "no warrant");
    holdersOf(w).add(a.id);
    client.send("notice", { text: `📜 Warrant taken for ${this.name(w.thief)}. ${this.warrantWords(this.time().day)}` });
  }

  private arrest(client: Client, a: Account, npc: string) {
    const sid = client.sessionId;
    const w = this.s.warrant;
    const t = this.time();
    if (!w || w.thief !== npc) return this.h.reject(client, "no warrant for them");
    if (!holdersOf(w).has(a.id)) return this.h.reject(client, "take the warrant first");
    if (w.day !== t.day || !inHours(t.hour, w.from, w.to)) return this.h.reject(client, "not caught in the act");
    if (!this.h.npcs()!.isNear(client, npc, INTERACT_RANGE)) return this.h.reject(client, "too far");
    if (this.h.wanted(sid) > 0) return this.h.reject(client, "Wanted");
    const thief = BY_ID.get(npc)!;
    this.s.warrant = null;
    this.s.jailed[npc] = t.day + 4;
    this.s.heat[npc] = 0;
    this.dirty = true;
    this.h.combat()?.perform(sid, "arresting", 1500);
    this.off(npc);
    this.h.apply(sid, { standing: { crossroads: 5, merchants: 3, thieves: -10 }, fame: 3 }, "caught a cutpurse in the act");
    this.h.society.announce("captain", `${thief.name} was caught red-handed and is in the cells.`, 3);
    this.h.news("justice", [{ name: a.name, dob: a.dob }], (n) => `${n} caught the cutpurse ${thief.name} red-handed, warrant in hand.`);
    client.send("notice", { text: `⛓️ You catch ${thief.name} with a hand in a purse. The Watch takes it from here. (+40 coins)` });
    void this.h.reward(a.id, 40, `warrant:${npc}`).then(() => this.h.sendWallet(client)).catch(() => undefined);
  }

  // ------------------------------------------------------------------------------ talk
  /** Extra words when this player talks to this NPC. */
  line(sid: string, npc: string): string | null {
    const a = this.h.account(sid);
    if (!a) return null;
    const t = this.time();
    const q = this.h.quests();
    if (npc === GUILDMASTER && q?.isActive(sid, "vh_purse")) {
      const mark = this.markOf(a.id);
      return `Your mark: ${this.h.society.mind(mark)?.name ?? mark}, ${MARK_WHERE[mark] ?? "about town"}. One clean lift. Don't get seen.`;
    }
    if (npc === GUILDMASTER && q?.isActive(sid, "vh_heist")) return "The Caravan Council's ledger, in Qasr Amber's market, after dark. Linger a moment, and keep your head down.";
    if (npc === "captain" || GUARD_IDS.includes(npc)) {
      const parts: string[] = [];
      const words = this.warrantWords(t.day);
      if (words) parts.push(words);
      const k = this.s.kase;
      if (npc === "captain" && k) {
        if (k.stage === "open") {
          if (!k.sleuths.includes(a.id) && k.sleuths.length < 500) {
            k.sleuths.push(a.id);
            this.dirty = true;
          }
          parts.push(`The Ashen Killer case — what we know: ${k.clues.join(" ") || "Nothing yet. Ask around."} If you're sure who it is, tell them so to their face.`);
        } else {
          parts.push("The Ashen Killer is unmasked and hiding out in the wilds. Bring them in.");
        }
      }
      return parts.length ? parts.join(" ") : null;
    }
    const hero = HERO_BY_ID.get(npc);
    if (hero && q?.isDone(sid, hero.quest)) return `"${pickOf(["Fancy a friendly bout?", "My arm's itching for a good spar.", "Still in one piece, I see. Care to test that?"], `${npc}:${t.hour}`)}"`;
    return null;
  }

  /** Extra choices when this player talks to this NPC. */
  options(sid: string, npc: string): DialogOption[] {
    const a = this.h.account(sid);
    if (!a) return [];
    const out: DialogOption[] = [];
    if (HERO_BY_ID.has(npc) && this.h.quests()?.isDone(sid, HERO_BY_ID.get(npc)!.quest)) out.push({ id: `notable:spar:${npc}`, label: "⚔️ Spar with them" });
    if ((npc === "captain" || GUARD_IDS.includes(npc)) && this.s.warrant && !holdersOf(this.s.warrant).has(a.id)) out.push({ id: `notable:warrant:${npc}`, label: "📜 Take the warrant" });
    const w = this.s.warrant;
    const t = this.time();
    if (w && w.thief === npc && holdersOf(w).has(a.id) && w.day === t.day && inHours(t.hour, w.from, w.to)) out.push({ id: `notable:arrest:${npc}`, label: "⛓️ Arrest them" });
    if (this.canAccuse(a.id, npc)) out.push({ id: `accuse:${npc}`, label: "⚖️ Accuse: “You're the Ashen Killer!”" });
    return out;
  }

  /** Rumours only notable figures' tellers know (a hidden quest's first clue). */
  rumour(sid: string, npc: string): string | null {
    const q = this.h.quests();
    if (!q) return null;
    for (const l of LEGENDS) {
      if (npc === l.teller && !q.hasClue(sid, l.clue) && q.grantClue(sid, l.clue)) return l.rumour;
    }
    if (ACOLYTES.some((c) => c.id === npc) && !q.hasClue(sid, "gravecaller") && q.grantClue(sid, "gravecaller")) return ACOLYTE_RUMOUR;
    if (npc === GUILDMASTER && this.h.infamy(sid) >= VELVET_MIN_INFAMY && !q.hasClue(sid, "velvet_invite") && q.grantClue(sid, "velvet_invite")) {
      return "I've heard your name whispered. Not loudly — just in the right places. The Velvet Hand could use fingers like yours. Prove yourself, and you'll wear our hood.";
    }
    return null;
  }

  // ------------------------------------------------------------------------------ quests and kills
  /** A story quest was handed in. */
  done(sid: string, questId: string) {
    const a = this.h.account(sid);
    if (!a) return;
    const who = { name: a.name, dob: a.dob };
    const soc = this.h.society;
    const hero = HEROES.find((x) => x.quest === questId);
    if (hero) {
      soc.respect(hero.id, a.id, 20, `quest:${questId}`, who);
      soc.recordPlayerDeed(hero.id, a.id, `took up my challenge and saw it through`, { valence: 1, weight: 3, who });
    }
    if (questId === "vh_purse") this.h.apply(sid, { standing: { thieves: 5 } }, "passed the Velvet Hand's test");
    if (questId === "vh_heist") {
      this.h.apply(sid, { standing: { thieves: 20 }, infamy: 5 }, "pulled off the Velvet Hand's heist");
      soc.announce(GUILDMASTER, "Someone lifted the Caravan Council's own ledger in Qasr Amber. The Velvet Hand is smiling.", 3);
    }
    const legend = LEGENDS.find((l) => l.finale === questId);
    if (legend) {
      soc.recordPlayerDeed(legend.id, a.id, "walked the whole road of my tale with me", { valence: 1, weight: 5, who });
      soc.tale(legend.town, `${legend.name}'s old tale has a new last verse, and the inns are already singing it`, 4, 1);
      this.h.news("event", [who], (n) => `${n} has seen ${legend.tale} through to the end. The Vale's singers are already adding a verse.`);
    }
    if (questId === "nc_seal") {
      this.s.necro = { phase: "sealed", until: this.time().day + 8 };
      this.dirty = true;
      soc.announce("priestess", "The Gravecaller's altar in the Ashen Ruins has been sealed with grave-dust and prayer. The dead sleep easier.", 4);
      this.h.news("event", [who], (n) => `${n} sealed the Gravecaller's altar in the Ashen Ruins. The dead sleep easier tonight.`);
    }
  }

  /** Something died: heroes saw it, a boss fell, the Ashen Killer was brought down. */
  onKill(kind: string, sids: string[]) {
    this.heroWitness(sids);
    const people = sids.map((sid) => this.h.account(sid)).filter((a): a is Account => !!a);
    if (kind === "necromancer" && this.s.necro.phase === "ritual") {
      this.s.necro = { phase: "broken", until: this.time().day + 3 };
      this.dirty = true;
      this.h.society.announce("priestess", "Morvane the Gravecaller has fallen in the Ashen Ruins, and the ritual is broken. But nobody sealed the altar…", 4);
      this.h.news("boss", people.slice(0, 3).map((a) => ({ name: a.name, dob: a.dob })), (...n) => `${n.join(", ") || "Brave adventurers"} broke the Gravecaller's ritual in the Ashen Ruins.`);
    }
    const k = this.s.kase;
    if (kind === "ashen_killer" && k?.stage === "unmasked") {
      const culprit = this.h.society.mind(k.culprit);
      for (const sid of sids) {
        const a = this.h.account(sid);
        const client = this.h.client(sid);
        if (!a) continue;
        this.h.apply(sid, { standing: { crossroads: 10, adventurers: 5 }, fame: 10 }, "brought the Ashen Killer to justice");
        client?.send("notice", { text: "⚖️ The Ashen Killer is beaten and the Watch takes them away. The roads are safe again. (+150 coins)" });
        void this.h.reward(a.id, 150, `killer:${k.no}`).then(() => client && this.h.sendWallet(client)).catch(() => undefined);
      }
      this.h.society.announce("captain", `${culprit?.name ?? "The Ashen Killer"} has been brought to justice. The roads are safe again.`, 4);
      this.h.news("justice", people.slice(0, 3).map((a) => ({ name: a.name, dob: a.dob })), (...n) => `${n.join(", ") || "Brave adventurers"} brought the Ashen Killer to justice: ${culprit?.name ?? "a villager"}, a ${(culprit?.title ?? "villager").toLowerCase()} who had fooled everyone.`);
      this.closeCase(this.time().day);
    }
  }

  // ------------------------------------------------------------------------------ deeds at places
  private placeDeeds() {
    const q = this.h.quests();
    if (!q) return;
    const now = this.now();
    for (const sid of this.h.sessions()) {
      const deeds = q.wantedDeeds(sid).filter((d) => PLACE_DEEDS[d]);
      if (!deeds.length) {
        this.linger.delete(sid);
        continue;
      }
      const p = this.h.player(sid);
      if (!p) continue;
      let here: string | null = null;
      for (const d of deeds) {
        const pd = PLACE_DEEDS[d]!;
        const pt = p.map === pd.map ? this.h.maps[pd.map]?.points.find((x) => x.name === pd.point) : undefined;
        if (!pt || Math.hypot(p.x - pt.x, p.y - pt.y) > pd.range) continue;
        if (pd.night && !isNight(now)) continue;
        if (pd.unseen && this.h.wanted(sid) > 0) continue;
        here = d;
        break;
      }
      if (!here) {
        this.linger.delete(sid);
        continue;
      }
      const pd = PLACE_DEEDS[here]!;
      const l = this.linger.get(sid);
      if (!l || l.deed !== here) {
        this.linger.set(sid, { deed: here, since: now });
        if (pd.linger) continue;
      } else if (now - l.since < (pd.linger ?? 0) * 1000) continue;
      this.linger.delete(sid);
      if (pd.stealth) {
        const stealth = this.h.combat()?.skillLevel(sid, "stealth") ?? 1;
        this.h.combat()?.practiseSkill(sid, "stealth", 30);
        if (this.rand() > 0.45 + stealth / 150) {
          this.h.crime(sid, 1, { standing: { merchants: -5 }, infamy: 4 });
          this.h.client(sid)?.send("notice", { text: "👀 A caravan guard spots you! Get out of sight and try again another night." });
          continue;
        }
      }
      if (q.onDeed(sid, here)) this.h.client(sid)?.send("notice", { text: pd.done });
    }
  }

  // ------------------------------------------------------------------------------ songs
  /** Villagers sing of the legends (and gossip about them), one song a world day. */
  private sing(day: number) {
    const l = pickOf(LEGENDS, `song:${day}`);
    this.h.society.tale(pickOf(["crossroads", "millbrook", "saltcove"], `songtown:${day}`), l.song, 2, 1);
  }

  /** For tests: the saved state. */
  get debug(): Readonly<Saved> {
    return this.s;
  }

  /** For tests: set a phase / a warrant directly. */
  debugSet(v: Partial<Saved>) {
    Object.assign(this.s, v);
  }
}

/** Who has taken this warrant (kept on the warrant object; not saved: a restart voids them). */
const HOLDERS = new WeakMap<Warrant, Set<string>>();
function holdersOf(w: Warrant): Set<string> {
  let s = HOLDERS.get(w);
  if (!s) HOLDERS.set(w, (s = new Set()));
  return s;
}
