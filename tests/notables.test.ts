import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Client } from "@colyseus/core";
import {
  ACCUSE_GAP_MS, ACCUSE_MAX_PER_CASE, ALL_QUESTS, ITEMS, MONSTER_NAMES, NOTABLE_QUESTS, NOTABLE_REWARDS, QUESTS, QUEST_BY_ID, SPAR_COOLDOWN_MS,
  WORLD_DAY_MS, WORLD_EPOCH_MS, parseClientMessage, parseTiledMap, type GameMap,
} from "@talesreach/shared";
import { Herald } from "../server/src/herald.js";
import { openStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import { Notables, inHours, routinesFor, type NotableHooks } from "../server/src/rooms/notables.js";
import { Quests } from "../server/src/rooms/quests.js";
import { Combat } from "../server/src/rooms/combat.js";
import { WorldState, PlayerState } from "../server/src/rooms/WorldState.js";
import { MONSTERS, SPAWNS } from "../server/src/world/monsters.js";
import { NPC_DEFS } from "../server/src/world/npcs.js";
import {
  ACOLYTES, CUTPURSES, GUILDMASTER, HEROES, KILLER_HIDEOUTS, LEGENDS, PLACE_DEEDS, STOPS, THIEVES,
} from "../server/src/world/notables.js";
import { Society } from "../server/src/world/society.js";
import { loadMap } from "../server/src/world/maps.js";

// Notable figures (docs/NOTABLE_FIGURES.md): the Velvet Hand, heroes, legends, the Gravecaller and
// the Ashen Killer — data that fits the world, and every client intention checked on the server.

const read = (name: string) => parseTiledMap(JSON.parse(readFileSync(new URL(`../assets/maps/${name}.tmj`, import.meta.url), "utf8")));
const HAND_MADE = ["crossroads", "millbrook", "inn", "ruins", "highpass", "saltcove", "millbrook_inn", "gull_tavern"];
const maps: Record<string, GameMap> = Object.fromEntries(HAND_MADE.map((m) => [m, read(m)]));
const anyMap = (name: string): GameMap => maps[name] ?? (maps[name] = loadMap(name));
const ADULT = { id: "acc_adult", name: "Tobias", dob: "1990-01-01" };
const MINOR = { id: "acc_minor", name: "Pipkin", dob: "2013-05-05" };
const at = (day: number, hour: number) => WORLD_EPOCH_MS + (day - 1) * WORLD_DAY_MS + (hour * WORLD_DAY_MS) / 24 + 1000;

function world(opts: { account?: typeof ADULT } = {}) {
  const t = { now: at(3, 8) };
  const society = new Society();
  const placed = new Map<string, { map: string; x: number; y: number }>();
  const near = new Set<string>();
  const hidden = new Map<string, boolean>();
  const rejected: string[] = [];
  const notices: string[] = [];
  const rewards: { coins: number; reason: string }[] = [];
  const news: { kind: string; line: string; subjects: { name: string; dob: string }[] }[] = [];
  const effects: { why: string; effect: unknown }[] = [];
  const crimes: number[] = [];
  const culled: string[] = [];
  const performed: string[] = [];
  const quest = { done: new Set<string>(), active: new Set<string>(), clues: new Set<string>(), deeds: [] as string[], wanting: [] as string[] };
  const law = { wanted: 0, held: false, infamy: 0 };
  const skill = { level: 20 };
  let rand = 0.5;
  const player = { map: "crossroads", x: 0, y: 0 };
  const account = opts.account ?? ADULT;
  const client = { sessionId: "s1", send: (type: string, msg: { text?: string }) => type === "notice" && notices.push(msg.text ?? "") } as unknown as Client;
  const villagers = new Set(NPC_DEFS.map((d) => d.id));
  const hooks: NotableHooks = {
    maps,
    society,
    npcs: () => ({
      place: (def, mapName, map) => {
        const pt = map.points.find((p) => p.name === def.start);
        placed.set(def.id, { map: mapName, x: pt?.x ?? 0, y: pt?.y ?? 0 });
      },
      remove: (id) => void placed.delete(id),
      has: (id) => placed.has(id) || villagers.has(id),
      isNear: (_c, id) => near.has(id),
      isChild: (id) => /^kid_/.test(id) || id === "goosegirl",
      position: (id) => placed.get(id),
      mapOfNpc: (id) => placed.get(id)?.map,
      setHidden: (id, on) => void hidden.set(id, on),
      hold: () => undefined,
    }),
    quests: () => ({
      onDeed: (_sid, deed) => (quest.deeds.push(deed), true),
      wantedDeeds: () => quest.wanting,
      grantClue: (_sid, clue) => !quest.clues.has(clue) && !!quest.clues.add(clue),
      hasClue: (_sid, clue) => quest.clues.has(clue),
      isDone: (_sid, id) => quest.done.has(id),
      isActive: (_sid, id) => quest.active.has(id),
    }),
    combat: () => ({
      cull: (map) => (culled.push(map), ["grey_wolf"]),
      perform: (_sid, action) => (performed.push(action), true),
      skillLevel: () => skill.level,
      practiseSkill: () => undefined,
      isDowned: () => false,
      inFight: () => false,
    }),
    wanted: () => law.wanted,
    held: () => law.held,
    crime: (_sid, stars) => void crimes.push(stars),
    infamy: () => law.infamy,
    apply: (_sid, effect, why) => void effects.push({ why, effect }),
    account: () => ({ ...account, createdAt: new Date(0) }) as never,
    client: () => client,
    player: () => player,
    sessions: () => ["s1"],
    reject: (_c, reason) => void rejected.push(reason),
    reward: async (_a, coins, reason) => (rewards.push({ coins, reason }), coins),
    sendWallet: () => undefined,
    news: (kind, subjects, text) => void news.push({ kind, subjects, line: text(...subjects.map(Herald.publicName)) }),
    now: () => t.now,
    random: () => rand,
  };
  const n = new Notables(hooks);
  n.register();
  void n.load();
  n.update();
  /** Run the clock forward hour by hour. */
  const hours = (count: number) => {
    for (let i = 0; i < count; i++) {
      t.now += WORLD_DAY_MS / 24;
      n.update();
    }
  };
  return {
    n, t, society, placed, near, hidden, rejected, notices, rewards, news, effects, crimes, culled, performed, quest, law, skill, player, client, hours,
    setRand: (v: number) => (rand = v),
  };
}

describe("notable figures: the data fits the world", () => {
  it("everyone has a valid id, a real place to stand and a hand-picked look", () => {
    const all = [...THIEVES, ...HEROES, ...LEGENDS, ...ACOLYTES];
    const ids = new Set<string>();
    for (const f of all) {
      expect(f.id, f.id).toMatch(/^[a-z][a-z0-9_]{0,23}$/);
      expect(ids.has(f.id), f.id).toBe(false);
      expect(NPC_DEFS.some((d) => d.id === f.id), f.id).toBe(false);
      ids.add(f.id);
      for (const post of [f.day, f.night].filter((p) => !!p)) {
        const map = anyMap(post!.map);
        for (const s of post!.spots) expect(map.points.some((p) => p.name === s), `${f.id}: ${post!.map}/${s}`).toBe(true);
      }
    }
    expect(CUTPURSES.length).toBeGreaterThanOrEqual(6);
    expect(CUTPURSES.length).toBeLessThanOrEqual(10);
    expect(HEROES.length).toBeGreaterThanOrEqual(3);
    expect(LEGENDS).toHaveLength(3);
    for (const stop of Object.values(STOPS)) {
      for (const post of [stop.day, stop.evening].filter((p) => !!p)) {
        const map = anyMap(post!.map);
        for (const s of post!.spots) expect(map.points.some((p) => p.name === s), `${post!.map}/${s}`).toBe(true);
      }
    }
  });

  it("the questlines use real givers, monsters, items, places and clues", () => {
    const notable = new Set([...THIEVES, ...HEROES, ...LEGENDS].map((f) => f.id));
    const npcs = new Set(NPC_DEFS.map((d) => d.id));
    const clueSources = new Set([...LEGENDS.map((l) => l.clue), "gravecaller", "velvet_invite"]);
    for (const q of NOTABLE_QUESTS) {
      expect(QUESTS.some((x) => x.id === q.id), q.id).toBe(false);
      expect(QUEST_BY_ID[q.id]).toBe(q);
      expect(notable.has(q.giver) || npcs.has(q.giver), q.id).toBe(true);
      if (q.requires) expect(ALL_QUESTS.some((x) => x.id === q.requires), q.id).toBe(true);
      if (q.secret?.clue) expect(clueSources.has(q.secret.clue), q.id).toBe(true);
      for (const o of q.objectives) {
        if (o.type === "kill") expect(SPAWNS.some((s) => s.kind === o.monster || s.mix?.kind === o.monster), `${q.id}: ${o.monster}`).toBe(true);
        if (o.type === "bring") expect(ITEMS[o.def], `${q.id}: ${o.def}`).toBeDefined();
        if (o.type === "do") expect(o.deed === "vh_mark" || !!PLACE_DEEDS[o.deed], `${q.id}: ${o.deed}`).toBe(true);
      }
      for (const r of q.reward.items ?? []) expect(ITEMS[r.def], `${q.id}: ${r.def}`).toBeDefined();
    }
    // Every unique reward is a real item, handed out by exactly one quest.
    for (const def of Object.values(NOTABLE_REWARDS)) {
      expect(ITEMS[def], def).toBeDefined();
      expect(NOTABLE_QUESTS.filter((q) => q.reward.items?.some((i) => i.def === def)), def).toHaveLength(1);
    }
    for (const [deed, pd] of Object.entries(PLACE_DEEDS)) expect(anyMap(pd.map).points.some((p) => p.name === pd.point), deed).toBe(true);
  });

  it("the Gravecaller and the Ashen Killer are proper fights", () => {
    for (const kind of ["necromancer", "ashen_killer"] as const) {
      const m = MONSTERS[kind];
      expect(MONSTER_NAMES[kind]).toBe(m.name);
      expect(m.attacks.every((a) => a.windupMs >= 350), kind).toBe(true);
      expect(SPAWNS.some((s) => s.kind === kind), kind).toBe(true);
    }
    expect(MONSTERS.necromancer.attacks.some((a) => a.summon?.kind === "skeleton")).toBe(true);
    for (const h of Object.values(KILLER_HIDEOUTS)) expect(SPAWNS.find((s) => s.id === h.area)?.when).toBe("killer");
  });

  it("hours of the day turn into routines that cover the whole day", () => {
    const r = routinesFor([[19, 24], [0, 5]], ["campfire_1"], "resting");
    expect(r[0]).toEqual(expect.objectContaining({ from: 0, to: 5, activity: "resting" }));
    expect(r.find((x) => x.from === 5)?.activity).toBe("home");
    expect(r.at(-1)).toEqual(expect.objectContaining({ to: 24, activity: "resting" }));
    expect(inHours(23, 22, 2)).toBe(true);
    expect(inHours(3, 22, 2)).toBe(false);
  });
});

describe("the two new messages are checked before anything happens", () => {
  it("accuse and notableAct reject bad, oversized or extra fields", () => {
    expect(parseClientMessage("accuse", { npc: "trader" }).ok).toBe(true);
    expect(parseClientMessage("notableAct", { npc: "hero_aldric", act: "spar" }).ok).toBe(true);
    for (const bad of [{}, { npc: "" }, { npc: "Trader" }, { npc: "x".repeat(40) }, { npc: "trader", culprit: true }, { npc: 7 }, null, "trader"]) {
      expect(parseClientMessage("accuse", bad).ok, JSON.stringify(bad)).toBe(false);
    }
    for (const bad of [{ npc: "hero_aldric" }, { npc: "hero_aldric", act: "steal" }, { npc: "hero_aldric", act: "spar", coins: 999 }, { act: "arrest" }]) {
      expect(parseClientMessage("notableAct", bad).ok, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe("the Velvet Hand", () => {
  it("cutpurses lift villagers' purses (never children, never players) and the Watch posts warrants", () => {
    const w = world();
    w.setRand(0.01);
    w.hours(24 * 2);
    const robbedKids = NPC_DEFS.filter((d) => /^kid_/.test(d.id)).some((d) => w.society.mind(d.id)?.memories.some((m) => m.k === "robbed"));
    expect(robbedKids).toBe(false);
    expect(NPC_DEFS.some((d) => w.society.mind(d.id)?.memories.some((m) => m.k === "robbed"))).toBe(true);
    expect(w.n.debug.warrant).not.toBeNull();
    expect(CUTPURSES.some((c) => c.id === w.n.debug.warrant!.thief)).toBe(true);
  });

  it("only the guildmaster's chosen mark counts, and invitations need Infamy", () => {
    const w = world();
    const mark = w.n.markOf(ADULT.id);
    w.n.lifted("s1", mark === "trader" ? "tinker" : "trader");
    expect(w.quest.deeds).toEqual([]);
    w.n.lifted("s1", mark);
    expect(w.quest.deeds).toEqual(["vh_mark"]);
    expect(w.n.rumour("s1", GUILDMASTER)).toBeNull();
    w.law.infamy = 30;
    expect(w.n.rumour("s1", GUILDMASTER)).toContain("Velvet Hand");
    expect(w.quest.clues.has("velvet_invite")).toBe(true);
    w.quest.active.add("vh_purse");
    expect(w.n.line("s1", GUILDMASTER)).toContain("Your mark");
  });

  it("abuse: no warrant while Wanted, no arrest without a warrant, outside the window or from afar", async () => {
    const w = world();
    const thief = CUTPURSES[0]!;
    const day = 3;
    w.n.debugSet({ warrant: { thief: thief.id, day, from: 11, to: 14, map: thief.day!.map, point: thief.day!.spots[0]!, where: "the market" } });
    const act = (npc: string, a: "spar" | "warrant" | "arrest") => {
      w.t.now += 3000;
      w.n.act(w.client, { npc, act: a });
    };
    // Arrest before taking the warrant.
    w.near.add(thief.id);
    act(thief.id, "arrest");
    expect(w.rejected.pop()).toBe("take the warrant first");
    // Wanted players can't be deputised.
    w.near.add("captain");
    w.law.wanted = 2;
    act("captain", "warrant");
    expect(w.rejected.pop()).toContain("Wanted");
    w.law.wanted = 0;
    // A random villager isn't the Watch.
    w.near.add("trader");
    act("trader", "warrant");
    expect(w.rejected.pop()).toBe("not the Watch");
    act("captain", "warrant");
    expect(w.notices.at(-1)).toContain("Warrant taken");
    // Spam is throttled.
    w.n.act(w.client, { npc: "captain", act: "warrant" });
    expect(w.rejected.pop()).toBe("too soon");
    // Outside the window: not caught in the act.
    act(thief.id, "arrest");
    expect(w.rejected.pop()).toBe("not caught in the act");
    // In the window but too far.
    w.t.now = at(day, 12);
    w.near.delete(thief.id);
    act(thief.id, "arrest");
    expect(w.rejected.pop()).toBe("too far");
    // Wrong person.
    act(CUTPURSES[1]!.id, "arrest");
    expect(w.rejected.pop()).toBe("no warrant for them");
    // Right person, right time, right place.
    w.near.add(thief.id);
    act(thief.id, "arrest");
    expect(w.n.debug.jailed[thief.id]).toBe(day + 4);
    expect(w.n.debug.warrant).toBeNull();
    expect(w.performed).toContain("arresting");
    await new Promise((r) => setTimeout(r, 5));
    expect(w.rewards).toEqual([{ coins: 40, reason: `warrant:${thief.id}` }]);
    expect(w.news.at(-1)?.kind).toBe("justice");
  });

  it("casing houses and the heist need the night, the place and a steady hand", () => {
    const w = world();
    w.quest.wanting = ["case_bakery"];
    const door = maps.crossroads!.points.find((p) => p.name === "bakery_front")!;
    Object.assign(w.player, { map: "crossroads", x: door.x, y: door.y });
    w.t.now = at(3, 13);
    w.n.update();
    expect(w.quest.deeds).toEqual([]); // broad daylight
    w.t.now = at(3, 23) + 1000;
    w.law.wanted = 1;
    w.n.update();
    expect(w.quest.deeds).toEqual([]); // the Watch is after you
    w.law.wanted = 0;
    w.n.update();
    expect(w.quest.deeds).toEqual(["case_bakery"]);
    // The heist: linger a moment in Qasr Amber's market at night; a clumsy thief is seen.
    const market = anyMap("r_0_5").points.find((p) => p.name === "market_sunreach")!;
    w.quest.wanting = ["heist_amber"];
    Object.assign(w.player, { map: "r_0_5", x: market.x, y: market.y });
    w.skill.level = 1;
    w.setRand(0.99);
    w.n.update();
    w.t.now += 4000;
    w.n.update();
    expect(w.crimes).toEqual([1]);
    expect(w.quest.deeds).toEqual(["case_bakery"]);
    w.setRand(0.1);
    w.n.update();
    w.t.now += 4000;
    w.n.update();
    expect(w.quest.deeds).toEqual(["case_bakery", "heist_amber"]);
  });
});

describe("heroes", () => {
  it("travel their roads, clear monsters by day and boast at the inn", () => {
    const w = world();
    w.hours(24 * 3);
    expect(w.culled.length).toBeGreaterThan(0);
    const boasts = HEROES.flatMap((h) => w.society.events("vale").filter((e) => e.text.includes(h.name)));
    expect(boasts.length).toBeGreaterThan(0);
    const days = new Set(HEROES.map((h) => [1, 3, 5, 7].map((d) => w.n.stopOf(h, d).town).join()));
    expect(days.size).toBeGreaterThan(1);
  });

  it("abuse: no spar before the challenge, from afar, while Wanted, or too often", () => {
    const w = world();
    const hero = HEROES[0]!;
    const spar = () => {
      w.t.now += 3000;
      w.n.act(w.client, { npc: hero.id, act: "spar" });
    };
    w.near.add(hero.id);
    spar();
    expect(w.rejected.pop()).toBe("earn their respect first");
    w.quest.done.add(hero.quest);
    w.near.delete(hero.id);
    spar();
    expect(w.rejected.pop()).toBe("too far");
    w.near.add(hero.id);
    w.law.wanted = 1;
    spar();
    expect(w.rejected.pop()).toContain("Wanted");
    w.law.wanted = 0;
    spar();
    expect(w.performed).toContain("sparring");
    expect(w.society.opinionOf(hero.id, ADULT.id)).toBeGreaterThan(0);
    spar();
    expect(w.rejected.pop()).toBe("catch your breath first");
    w.t.now += SPAR_COOLDOWN_MS;
    spar();
    expect(w.performed.filter((a) => a === "sparring")).toHaveLength(2);
    // Can't spar with someone who isn't a hero.
    w.near.add("trader");
    w.t.now += 3000;
    w.n.act(w.client, { npc: "trader", act: "spar" });
    expect(w.rejected.pop()).toBe("not a hero");
  });

  it("a challenge done earns respect", () => {
    const w = world();
    const hero = HEROES[1]!;
    w.n.done("s1", hero.quest);
    expect(w.society.opinionOf(hero.id, ADULT.id)).toBeGreaterThanOrEqual(20);
  });
});

describe("legends", () => {
  it("tellers share the tale once, and finishing it makes the Herald (never naming a minor)", () => {
    const w = world({ account: MINOR });
    const hr = LEGENDS.find((l) => l.id === "legend_hrothgar")!;
    expect(w.n.rumour("s1", hr.teller)).toContain("Hrothgar");
    expect(w.n.rumour("s1", hr.teller)).toBeNull();
    w.n.done("s1", hr.finale);
    const line = w.news.at(-1)!;
    expect(line.kind).toBe("event");
    expect(line.line).not.toContain(MINOR.name);
    expect(line.line).toContain("young adventurer");
  });

  it("the legends keep their hours", () => {
    const w = world();
    expect(w.placed.get("legend_hrothgar")?.map).toBe("ruins");
    expect(w.placed.get("legend_maelis")?.map).toBe("highpass");
    // The lost queen waits in a far region: she's only there once it has been built.
    expect(w.placed.get("legend_aurelin")?.map).toBe(maps["r_-9_0"] ? "r_-9_0" : undefined);
  });
});

describe("the Gravecaller", () => {
  it("rises, holds the ritual, falls, and returns unless the altar is sealed", () => {
    const w = world();
    expect(w.n.eventActive("undead_walk")).toBe(true);
    expect(w.n.eventActive("gravecaller_ritual")).toBe(false);
    w.hours(24 * 3);
    expect(w.n.necroPhase).toBe("ritual");
    expect(w.n.eventActive("gravecaller_ritual")).toBe(true);
    w.n.onKill("necromancer", ["s1"]);
    expect(w.n.necroPhase).toBe("broken");
    expect(w.n.eventActive("undead_walk")).toBe(false);
    expect(w.news.at(-1)?.kind).toBe("boss");
    w.hours(24 * 4);
    expect(["rising", "ritual"]).toContain(w.n.necroPhase);
    // Sealed: a long rest.
    w.n.done("s1", "nc_seal");
    expect(w.n.necroPhase).toBe("sealed");
    w.hours(24 * 4);
    expect(w.n.necroPhase).toBe("sealed");
    expect(w.n.eventActive("something_else")).toBeUndefined();
  });

  it("acolytes whisper of the Gravecaller once", () => {
    const w = world();
    expect(w.n.rumour("s1", ACOLYTES[0]!.id)).toContain("Gravecaller");
    expect(w.quest.clues.has("gravecaller")).toBe(true);
    expect(w.n.rumour("s1", ACOLYTES[0]!.id)).toBeNull();
  });
});

describe("the Ashen Killer", () => {
  it("the culprit is always a grown-up villager: never a child, a notable figure or the Watch", () => {
    const w = world();
    for (let i = 0; i < 40; i++) {
      w.n.debugSet({ kase: null });
      const k = w.n.openCase(3, i / 40)!;
      expect(k).not.toBeNull();
      expect(w.society.isAdult(k.culprit), k.culprit).toBe(true);
      expect(/^kid_|_c\d+$/.test(k.culprit), k.culprit).toBe(false);
      expect(w.n.isNotable(k.culprit)).toBe(false);
      expect(["guard_1", "guard_2", "captain", "priestess"]).not.toContain(k.culprit);
    }
  });

  it("clues come day by day, with nothing graphic", () => {
    const w = world();
    w.n.debugSet({ kase: null, nextCase: 99 });
    w.n.openCase(3, 0.3);
    w.hours(24 * 4);
    const k = w.n.killerCase!;
    expect(k.clues.length).toBeGreaterThanOrEqual(4);
    for (const c of k.clues) expect(c).not.toMatch(/blood|gore|corpse|murder|dead body|stab/i);
  });

  it("abuse: accusing needs the case notes, a grown-up, being close, patience and few tries", () => {
    const w = world();
    w.n.debugSet({ kase: null, nextCase: 99 });
    const k = w.n.openCase(3, 0.5)!;
    const innocent = w.society.adults(["crossroads"]).find((id) => id !== k.culprit && !["guard_1", "guard_2", "captain", "priestess", "fence", "innkeeper", "server", "host"].includes(id))!;
    const accuse = (npc: string) => {
      w.t.now += ACCUSE_GAP_MS;
      w.n.accuse(w.client, { npc });
    };
    w.near.add(innocent);
    accuse(innocent);
    expect(w.rejected.pop()).toBe("read the case first");
    // Reading the Captain's notes makes you an investigator (and offers the choice).
    expect(w.n.line("s1", "captain")).toContain("Ashen Killer");
    expect(w.n.options("s1", innocent).some((o) => o.id === `accuse:${innocent}`)).toBe(true);
    // No accusing children.
    w.near.add("kid_pip");
    accuse("kid_pip");
    expect(w.rejected.pop()).toBe("not a suspect");
    expect(w.n.options("s1", "kid_pip").some((o) => o.id.startsWith("accuse:"))).toBe(false);
    // Nor a notable figure.
    accuse(HEROES[0]!.id);
    expect(w.rejected.pop()).toBe("not a suspect");
    // From across town.
    w.near.delete(innocent);
    accuse(innocent);
    expect(w.rejected.pop()).toBe("too far");
    // Wrong: the villager is hurt, and you lose standing.
    w.near.add(innocent);
    accuse(innocent);
    expect(w.society.opinionOf(innocent, ADULT.id)).toBeLessThan(0);
    expect(w.effects.at(-1)?.why).toBe("wrongly accused a villager");
    // Spam inside the gap is refused.
    w.n.accuse(w.client, { npc: innocent });
    expect(w.rejected.pop()).toBe("too soon");
    for (let i = 1; i < ACCUSE_MAX_PER_CASE; i++) accuse(innocent);
    accuse(innocent);
    expect(w.rejected.pop()).toBe("no more accusations");
    expect(w.n.killerCase?.stage).toBe("open");
  });

  it("the right accusation unmasks them; beating the Ashen Killer closes the case with a logged reward", async () => {
    const w = world();
    w.n.debugSet({ kase: null, nextCase: 99 });
    const k = w.n.openCase(3, 0.7)!;
    w.n.line("s1", "captain");
    w.near.add(k.culprit);
    w.t.now += ACCUSE_GAP_MS;
    w.n.accuse(w.client, { npc: k.culprit });
    expect(w.n.killerCase?.stage).toBe("unmasked");
    expect(w.hidden.get(k.culprit)).toBe(true);
    const area = KILLER_HIDEOUTS[k.town]!.area;
    expect(w.n.eventActive(`killer:${area}`)).toBe(true);
    expect(w.n.eventActive("killer:nowhere")).toBe(false);
    // No more accusations once they're unmasked.
    w.t.now += ACCUSE_GAP_MS;
    w.n.accuse(w.client, { npc: k.culprit });
    expect(w.rejected.pop()).toBe("no case");
    w.n.onKill("ashen_killer", ["s1"]);
    await new Promise((r) => setTimeout(r, 5));
    expect(w.rewards).toEqual([{ coins: 150, reason: `killer:${k.no}` }]);
    expect(w.n.killerCase).toBeNull();
    expect(w.news.at(-1)?.kind).toBe("justice");
    expect(w.n.eventActive(`killer:${area}`)).toBe(false);
  });
});

describe("quests can ask you to do things (\"do\" steps)", () => {
  it("a deed counts only for the quest that wants it, and turning in tells the notable figures", async () => {
    const store = (await openStore("", { engine: "memory" })).store;
    setAccountStore(store);
    const { account } = await store.createGuest("1990-01-01");
    const state = new WorldState();
    const p = new PlayerState();
    Object.assign(p, { name: "Ada", map: "crossroads", x: 100, y: 100 });
    state.players.set("a", p);
    const rejected: string[] = [];
    const done: string[] = [];
    const client = { sessionId: "a", send: () => undefined } as unknown as Client;
    const quests = new Quests({
      state, maps, account: () => account, client: () => client, reject: (_c, r) => rejected.push(r),
      nearNpc: () => true, areas: () => [], traderShortOf: () => false, sendWallet: async () => undefined, refreshInventory: async () => undefined, notifyNear: () => undefined,
      practise: () => undefined, done: (_sid, id) => done.push(id), npcName: (id) => (id === GUILDMASTER ? "Corvina Vane" : undefined),
    });
    await quests.join("a");
    // Hidden until the guildmaster whispers.
    quests.accept(client, { id: "vh_purse" });
    expect(rejected.pop()).toBe("not yet");
    expect(quests.onDeed("a", "vh_mark")).toBe(false);
    expect(quests.grantClue("a", "velvet_invite")).toBe(true);
    quests.accept(client, { id: "vh_purse" });
    expect(quests.isActive("a", "vh_purse")).toBe(true);
    expect(quests.wantedDeeds("a")).toEqual(["vh_mark"]);
    expect(quests.onDeed("a", "case_bakery")).toBe(false);
    expect(quests.onDeed("a", "vh_mark")).toBe(true);
    expect(quests.wantedDeeds("a")).toEqual([]);
    await quests.turnIn(client, { id: "vh_purse" });
    expect(quests.isDone("a", "vh_purse")).toBe(true);
    expect(done).toEqual(["vh_purse"]);
    // Can't skip ahead in a questline.
    quests.accept(client, { id: "vh_heist" });
    expect(rejected.pop()).toBe("not yet");
  });
});

describe("monsters for the stories (rooms/combat.ts)", () => {
  it("the Gravecaller rises only in the ritual, raises a capped number of dead, and heroes can't cull bosses", () => {
    const state = new WorldState();
    let ritual = false;
    const combat = new Combat({
      state, maps, account: () => undefined, client: () => undefined, reject: () => undefined, weatherFire: () => 1,
      notifyNear: () => undefined, wake: async () => undefined, sendWallet: async () => undefined, isNight: () => true,
      eventActive: (id) => (id === "gravecaller_ritual" ? ritual : false),
    }, (() => {
      let seed = 7;
      return () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    })());
    let now = Date.now();
    combat.update(now);
    const bosses = () => [...state.mobs.values()].filter((m) => m.kind === "necromancer");
    expect(bosses()).toHaveLength(0);
    expect([...state.mobs.values()].some((m) => m.kind === "ashen_killer")).toBe(false);
    ritual = true;
    now += 2000;
    combat.update(now);
    expect(bosses()).toHaveLength(1);
    const mobs = (combat as unknown as { mobs: Map<string, { id: string; kind: string; state: { x: number; y: number } }> }).mobs;
    const boss = [...mobs.values()].find((m) => m.kind === "necromancer")!;
    const summon = (combat as unknown as { summon(m: unknown, s: { kind: string; count: number; max: number }, now: number): void }).summon.bind(combat);
    for (let i = 0; i < 4; i++) summon(boss, { kind: "skeleton", count: 2, max: 4 }, now);
    const raised = () => [...mobs.keys()].filter((id) => id.startsWith(`${boss.id}_r`)).length;
    expect(raised()).toBe(4);
    // Heroes never cull a boss (or its raised dead's master).
    expect(combat.cull("ruins", boss.state.x, boss.state.y, 400, 5, now)).not.toContain("necromancer");
    // But they do clear an ordinary wolf near the road.
    const wolf = [...mobs.values()].find((m) => m.kind === "grey_wolf")!;
    expect(combat.cull("crossroads", wolf.state.x, wolf.state.y, 16, 1, now)).toEqual(["grey_wolf"]);
    // The ritual ends: the Gravecaller and the dead it raised fade away.
    ritual = false;
    now += 2000;
    combat.update(now);
    expect(bosses()).toHaveLength(0);
    expect(raised()).toBe(0);
  });
});
