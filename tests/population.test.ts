import { describe, expect, it } from "vitest";
import type { Client as ServerClient } from "@colyseus/core";
import {
  AGE_ADULT, AGE_CHILD, AGE_ELDER, KINGDOMS, KINGDOM_IDS, WORLD_EPOCH_MS, configureWorld, containsBlockedWord, feetBlocked, type GameMap, type KingdomId,
} from "@talesreach/shared";
import { loadMap } from "../server/src/world/maps.js";
import { POPULATION_TARGETS, townPopulation, type TownPopulation } from "../server/src/world/population.js";
import { NPC_DEFS, NpcBrain, ageBandOf } from "../server/src/world/npcs.js";
import { HOUR_MS, Society } from "../server/src/world/society.js";
import { COARSE_EVERY, Npcs } from "../server/src/rooms/npcRoom.js";
import { PlayerState, WorldState } from "../server/src/rooms/WorldState.js";
import { AiTalk } from "../server/src/rooms/aiTalk.js";
import { Law } from "../server/src/rooms/law.js";
import { Reputations } from "../server/src/rooms/reputation.js";
import { openStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";

// The towns' families (owner request: "add more NPCs — kids, adults etc — to give the world more
// life like a real world"): households in real homes, days by age, looks by age, safe for children.

configureWorld();
const CAPITALS = KINGDOM_IDS.filter((k) => k !== "vale").map((k) => ({ k, map: `r_${KINGDOMS[k].capital.x}_${KINGDOMS[k].capital.y}` }));
const TOWNS: { map: string; kind: keyof typeof POPULATION_TARGETS }[] = [
  { map: "crossroads", kind: "crossroads" },
  { map: "millbrook", kind: "millbrook" },
  ...CAPITALS.map((c) => ({ map: c.map, kind: "capital" as const })),
];
const pops = new Map<string, { map: GameMap; pop: TownPopulation }>();
for (const t of TOWNS) {
  const map = loadMap(t.map);
  pops.set(t.map, { map, pop: townPopulation(t.map, map)! });
}
const everyone = () => [...pops.values()].flatMap((p) => p.pop.villagers);
/** Day 270 of the world, at an hour. */
const at = (hour: number) => WORLD_EPOCH_MS + 269 * 24 * HOUR_MS + hour * HOUR_MS + 1000;

describe("households", () => {
  it("are the same every time, and each town is within its numbers", () => {
    for (const t of TOWNS) {
      const { map, pop } = pops.get(t.map)!;
      const again = townPopulation(t.map, map)!;
      expect(again.villagers.map((v) => `${v.def.id}:${v.def.name}:${v.years}:${v.family}`)).toEqual(pop.villagers.map((v) => `${v.def.id}:${v.def.name}:${v.years}:${v.family}`));
      const [min, max] = POPULATION_TARGETS[t.kind];
      expect(pop.villagers.length, t.map).toBeGreaterThanOrEqual(min);
      expect(pop.villagers.length, t.map).toBeLessThanOrEqual(max);
      // Every home is lived in (a home is a point in front of a real door).
      const homes = map.points.filter((p) => /^home_\d+$/.test(p.name));
      expect(homes.length, t.map).toBeGreaterThanOrEqual(10);
      expect(new Set(pop.households.map((h) => h.home)).size).toBe(pop.households.length);
    }
    // Not a town: nobody.
    expect(townPopulation("highpass", loadMap("highpass"))).toBeNull();
  });

  it("are real families: grown-ups, children of 5 to 14, sometimes a grandparent, one family name", () => {
    for (const { pop } of pops.values()) {
      for (const h of pop.households) {
        const parents = h.members.filter((m) => m.role === "parent");
        const kids = h.members.filter((m) => m.role === "child");
        const elders = h.members.filter((m) => m.role === "elder");
        expect(parents.length + elders.length, h.id).toBeGreaterThan(0);
        expect(parents.length).toBeLessThanOrEqual(2);
        expect(kids.length).toBeLessThanOrEqual(3);
        if (kids.length) expect(parents.length, `${h.id} children have a parent`).toBeGreaterThan(0);
        for (const k of kids) {
          expect(k.years).toBeGreaterThanOrEqual(5);
          expect(k.years).toBeLessThanOrEqual(14);
          expect(k.def.age).toBe(AGE_CHILD);
          expect(k.kin.some((x) => x.rel === "mum" || x.rel === "dad")).toBe(true);
        }
        for (const e of elders) expect(e.def.age).toBe(AGE_ELDER);
        for (const p of parents) expect(p.def.age).toBe(AGE_ADULT);
        for (const m of h.members) {
          expect(m.family).toBe(h.family);
          expect(m.def.start).toBe(h.home);
        }
        if (parents.length === 2) expect(parents[0]!.kin.find((k) => k.id === parents[1]!.def.id)?.rel).toMatch(/wife|husband/);
      }
    }
  });

  it("have point-name-safe, unique ids, and everyone starts and goes only to real, walkable places", () => {
    const ids = new Set(NPC_DEFS.map((d) => d.id));
    for (const { map, pop } of pops.values()) {
      const names = new Set(map.points.map((p) => p.name));
      for (const v of pop.villagers) {
        expect(v.def.id).toMatch(/^[a-z][a-z0-9_]{0,23}$/);
        expect(ids.has(v.def.id), v.def.id).toBe(false);
        ids.add(v.def.id);
        const brain = new NpcBrain(v.def, map, () => 0.5);
        expect(feetBlocked(map.grid, brain.x, brain.y), `${v.def.id} starts on open ground`).toBe(false);
        for (const r of v.def.routines) for (const s of r.spots) expect(names.has(s), `${v.def.id} → ${s}`).toBe(true);
        // Home by dusk: every one of them spends the night at home.
        expect(v.def.routines.some((r) => r.activity === "home" && r.spots[0] === v.def.start)).toBe(true);
      }
    }
  });

  it("live their day by age: grown-ups work, children learn then play, elders sit, all home by night", () => {
    const { map, pop } = pops.get("crossroads")!;
    const kid = pop.villagers.find((v) => v.role === "child")!;
    const adult = pop.villagers.find((v) => v.role === "parent")!;
    const elder = pop.villagers.find((v) => v.role === "elder")!;
    const activityAt = (v: typeof kid, hour: number) => {
      const b = new NpcBrain(v.def, map, () => 0);
      for (let i = 0; i < 600; i++) b.update(0.5, at(hour));
      return b.activity;
    };
    expect(activityAt(kid, 9)).toBe("learning");
    expect(activityAt(kid, 13)).toBe("playing");
    expect(activityAt(adult, 12)).toBe("working");
    expect(activityAt(elder, 11)).toBe("sitting");
    for (const v of [kid, adult, elder]) expect(activityAt(v, 23)).toBe("home");
  });
});

describe("children are only ever children", () => {
  function room(pop: TownPopulation, map: GameMap) {
    const state = new WorldState();
    const player = new PlayerState();
    Object.assign(player, { map: pop.map, x: 0, y: 0 });
    state.players.set("p1", player);
    const sent: { type: string; msg: unknown }[] = [];
    const client = { sessionId: "p1", send: (type: string, msg: unknown) => sent.push({ type, msg }) } as unknown as ServerClient;
    const npcs = new Npcs({
      map, mapName: pop.map, maps: { [pop.map]: map }, state,
      position: () => player,
      account: () => ({ id: "acct-1", name: "Aldric", dob: "1985-01-01" }) as never,
      isRented: async () => false,
      reject: (_c, r) => sent.push({ type: "reject", msg: r }),
      broadcast: () => undefined,
      romanceOptions: (_sid, npc) => [{ id: `romance:court:${npc}`, label: "court" }, { id: `gift:${npc}`, label: "gift" }],
      freeTalk: () => true,
    });
    npcs.addTownsfolk(pop.map, map, pop.villagers);
    return { npcs, state, player, client, sent };
  }

  it("never get romance, gifts or a pocket-picking choice in talk; grown-ups still have pockets", async () => {
    const { map, pop } = pops.get("millbrook")!;
    const r = room(pop, map);
    const kid = pop.villagers.find((v) => v.role === "child")!;
    const adult = pop.villagers.find((v) => v.role === "parent")!;
    for (const v of [kid, adult]) {
      const p = r.npcs.position(v.def.id)!;
      Object.assign(r.player, { x: p.x, y: p.y });
      await r.npcs.talk(r.client, v.def.id);
    }
    const dialogs = r.sent.filter((m) => m.type === "dialog").map((m) => m.msg as { text: string; options: { id: string }[] });
    expect(dialogs).toHaveLength(2);
    const [kidTalk, adultTalk] = dialogs as [(typeof dialogs)[number], (typeof dialogs)[number]];
    expect(kidTalk.options.some((o) => /pickpocket|romance|gift|trade/.test(o.id))).toBe(false);
    expect(kidTalk.options.some((o) => o.id === `ask:${kid.def.id}`)).toBe(true); // they may still chat
    expect(adultTalk.options.some((o) => o.id.startsWith("pickpocket:"))).toBe(true);
    expect(r.npcs.isChild(kid.def.id)).toBe(true);
    expect(r.npcs.isChild(adult.def.id)).toBe(false);
    expect(r.npcs.isChild("kid_pip")).toBe(false); // not on this map
    expect(ageBandOf(NPC_DEFS.find((d) => d.id === "kid_pip")!)).toBe(AGE_CHILD);
    expect(ageBandOf(NPC_DEFS.find((d) => d.id === "hob")!)).toBe(AGE_ELDER);
  });

  it("abuse: a cheating client asking to pick a child's pocket is refused by the server", async () => {
    const { map, pop } = pops.get("crossroads")!;
    const kid = pop.villagers.find((v) => v.role === "child")!;
    const store = (await openStore("", { engine: "memory" })).store;
    setAccountStore(store);
    const { account } = await store.createGuest("1990-01-01");
    const r = room(pop, map);
    const p = r.npcs.position(kid.def.id)!;
    Object.assign(r.player, { x: p.x, y: p.y, name: "A", pid: "pid-a-xxxxxxxx" });
    const rejected: string[] = [];
    const reps = new Reputations({ account: () => account, client: () => r.client, player: () => r.player, notifyNear: () => undefined });
    const law = new Law({
      maps: { [pop.map]: map }, account: () => account, client: () => r.client, player: () => r.player, sessions: () => ["p1"],
      reject: (_c: unknown, why: string) => rejected.push(why), sendWallet: async () => undefined, reps, npcs: () => r.npcs,
      perform: () => true, stealth: () => 1, practise: () => undefined, downed: () => false, nearBoard: () => false, remember: () => undefined,
      findPeer: () => null, notifyNear: () => undefined, place: () => undefined, random: () => 0.01, now: () => Date.now(),
    } as never);
    await reps.join("p1");
    await law.join("p1");
    const before = (await store.wallet(account.id)).coins;
    await law.pickpocket(r.client, { npc: kid.def.id });
    expect(rejected).toContain("can't steal that");
    expect((await store.wallet(account.id)).coins).toBe(before);
  });

  it("never court, wed or move away in the society, and family stay fond of each other", () => {
    const s = new Society({ now: () => at(9) });
    for (const { pop } of pops.values()) {
      for (const v of pop.villagers) s.register(v.def, pop.kingdom, pop.town, { years: v.years, family: v.family, child: v.role === "child", elder: v.role === "elder" });
      s.registerFamily(pop.villagers.map((v) => ({ id: v.def.id, kin: v.kin })));
    }
    const kids = everyone().filter((v) => v.role === "child");
    const couples = everyone().filter((v) => v.role === "parent" && v.kin.some((k) => k.rel === "wife" || k.rel === "husband"));
    for (const c of couples) expect(s.mind(c.def.id)!.tie).toBe("spouse");
    const t0 = performance.now();
    for (let h = 0; h < 24 * 20; h++) s.step(269 * 24 + h);
    const ms = performance.now() - t0;
    console.log(`[population] society: ${s.size} minds, 20 world days in ${ms.toFixed(0)} ms`);
    for (const k of kids) {
      const m = s.mind(k.def.id)!;
      expect(m.young).toBe(true);
      expect(m.canWed).toBe(false);
      expect(m.partner, k.def.id).toBeUndefined();
      // Their parents are still dear to them after twenty days of squabbles and making up.
      for (const p of k.kin.filter((x) => x.rel === "mum" || x.rel === "dad")) expect(s.opinionOfNpc(k.def.id, p.id)).toBeGreaterThanOrEqual(30);
    }
    for (const e of everyone().filter((v) => v.role === "elder")) expect(s.mind(e.def.id)!.canWed).toBe(false);
    const events = KINGDOM_IDS.flatMap((k) => s.events(k as KingdomId, 40)).map((e) => e.text);
    // (Names only children have, so a grown-up namesake doesn't count.)
    const grownNames = new Set([...NPC_DEFS.map((d) => d.name), ...everyone().filter((v) => v.role !== "child").map((v) => v.def.name)]);
    const kidNames = kids.map((k) => k.def.name).filter((n) => !grownNames.has(n));
    expect(kidNames.length).toBeGreaterThan(0);
    expect(events.some((t) => kidNames.some((n) => t.includes(n)) && /walking out|to be wed|were wed/.test(t))).toBe(false);
    for (const t of events) expect(containsBlockedWord(t)).toBe(false);
    // Twenty world days for ~350 minds stays quick (catch-up on wake).
    expect(ms).toBeLessThan(1500);
    // The model is told a child is a child.
    const kid = kids[0]!;
    expect(s.persona(kid.def.id)).toContain(`${kid.years}-year-old child`);
    const prompt = new AiTalk({ account: () => undefined, reject: () => undefined, nearNpc: () => true, persona: () => null, fallback: () => "" } as never)
      .prompt({ name: kid.def.name, title: kid.def.title, place: "the Crossroads", age: "child", years: kid.years }, "Aldric", false, "What do you like to do?");
    expect(prompt[0]!.content).toContain(`You are a child of ${kid.years}`);
    expect(prompt[0]!.content).toContain("no romance");
  });

  it("save and load with their families (a crowded kingdom spills into extra rows)", () => {
    const make = () => {
      const s = new Society({ now: () => at(9) });
      for (const { pop } of pops.values()) {
        for (const v of pop.villagers) s.register(v.def, pop.kingdom, pop.town, { years: v.years, family: v.family, child: v.role === "child", elder: v.role === "elder" });
        s.registerFamily(pop.villagers.map((v) => ({ id: v.def.id, kin: v.kin })));
      }
      return s;
    };
    const a = make();
    for (let h = 0; h < 48; h++) a.step(269 * 24 + h);
    const rows = a.serialize();
    for (const [k, v] of Object.entries(rows)) {
      expect(k === "society" || /^society:\w+$/.test(k)).toBe(true);
      expect(v.length).toBeLessThan(50_000);
    }
    expect(Object.keys(rows).some((k) => /^society:vale_\d$/.test(k))).toBe(true);
    const b = make();
    b.restore(rows);
    expect(b.serialize()).toEqual(rows);
  });
});

describe("looks carry the age band", () => {
  it("children are drawn as children and elders with grey or white hair, in the synced state", () => {
    const { map, pop } = pops.get(CAPITALS[0]!.map)!;
    const state = new WorldState();
    const npcs = new Npcs({ map, mapName: pop.map, maps: { [pop.map]: map }, state, position: () => undefined, account: () => undefined, isRented: async () => false, reject: () => undefined, broadcast: () => undefined });
    npcs.addTownsfolk(pop.map, map, pop.villagers);
    for (const v of pop.villagers) {
      const s = state.npcs.get(v.def.id)!;
      expect(s.age, v.def.id).toBe(v.def.age);
      if (v.role === "child") expect(s.beard).toBe(0);
      if (v.role === "elder") expect(s.hairColour).toBeGreaterThanOrEqual(3); // grey, white
    }
    expect(state.npcs.get(pop.villagers.find((v) => v.role === "child")!.def.id)!.age).toBe(AGE_CHILD);
  });
});

describe("room cost", () => {
  it("a few hundred ticks of every town's folk stay cheap; villagers nobody is near move in coarse steps", () => {
    const state = new WorldState();
    const maps = Object.fromEntries([...pops].map(([name, p]) => [name, p.map]));
    const npcs = new Npcs({ map: maps.crossroads!, mapName: "crossroads", maps, state, position: () => undefined, account: () => undefined, isRented: async () => false, reject: () => undefined, broadcast: () => undefined });
    for (const { map, pop } of pops.values()) npcs.addTownsfolk(pop.map, map, pop.villagers);
    const total = npcs.size;
    expect(total).toBeGreaterThan(NPC_DEFS.length + 250);
    // One player in the Crossroads square.
    const player = new PlayerState();
    Object.assign(player, { map: "crossroads", x: 1032, y: 1288 });
    state.players.set("p1", player);
    const TICKS = 400;
    let stepped = 0;
    let worst = 0;
    const t0 = performance.now();
    for (let i = 0; i < TICKS; i++) {
      npcs.update(0.05, at(12) + i * 50);
      stepped += npcs.lastUpdate.stepped;
      worst = Math.max(worst, npcs.lastUpdate.ms);
    }
    const ms = performance.now() - t0;
    const perTick = ms / TICKS;
    console.log(`[population] ${total} NPCs, ${TICKS} ticks: ${perTick.toFixed(3)} ms/tick avg, worst ${worst.toFixed(2)} ms, ${(stepped / TICKS).toFixed(1)} brains stepped/tick`);
    // A 20 Hz room has 50 ms a tick for everything; villagers get a small slice of it.
    expect(perTick).toBeLessThan(3);
    // Far-away villagers step about once every COARSE_EVERY ticks.
    expect(stepped / TICKS).toBeLessThan(total / COARSE_EVERY + 80);
  });
});
