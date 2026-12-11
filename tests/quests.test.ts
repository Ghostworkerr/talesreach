import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as shared from "@talesreach/shared";
import { ITEMS, MAX_ACTIVE_QUESTS, MONSTER_NAMES, QUESTS, parseClientMessage, parseTiledMap, type GameMap } from "@talesreach/shared";
import type { Client } from "@colyseus/core";
import { openStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import { Combat } from "../server/src/rooms/combat.js";
import { Quests, parseJournal, emptyJournal } from "../server/src/rooms/quests.js";
import { MONSTERS } from "../server/src/world/monsters.js";
import { NPC_DEFS } from "../server/src/world/npcs.js";
import { BOUNTIES, HUNTS, DELIVERIES, writeJobs } from "../server/src/world/questBoard.js";
import { forget, recall, remember, FADE_MS } from "../server/src/world/memory.js";
import { memoryLine } from "../server/src/world/dialogue.js";
import { PlayerState, WorldState } from "../server/src/rooms/WorldState.js";

// Task 2.10: hand-written quests, the job board, bounties and NPC memory.
const read = (name: string) => parseTiledMap(JSON.parse(readFileSync(new URL(`../assets/maps/${name}.tmj`, import.meta.url), "utf8")));
const maps: Record<string, GameMap> = { inn: read("inn"), crossroads: read("crossroads"), ruins: read("ruins") };
const board = maps.crossroads!.points.find((p) => p.type === "quest_board")!;
const grove = maps.crossroads!.points.find((p) => p.name === "grove_heart")!;
const flush = () => new Promise((r) => setTimeout(r, 15));
const full = [{ kind: "grey_wolf", alive: 4, count: 4 }, { kind: "field_rat", alive: 1, count: 8 }, { kind: "forest_troll", alive: 1, count: 1 }];

async function setup(engine: "memory" | "pglite" = "memory") {
  const store = (await openStore("", { engine })).store;
  setAccountStore(store);
  const state = new WorldState();
  const { account } = await store.createGuest("1990-01-01");
  const sent: { type: string; msg: Record<string, unknown> }[] = [];
  const rejected: string[] = [];
  const client = { sessionId: "a", send: (type: string, msg: unknown) => sent.push({ type, msg: msg as Record<string, unknown> }) } as unknown as Client;
  const combat = new Combat({
    state, maps, account: () => account, client: () => client, reject: (_c, r) => rejected.push(r), weatherFire: () => 1,
    notifyNear: () => undefined, wake: async () => undefined, sendWallet: async () => undefined, noMonsters: true,
  });
  const p = new PlayerState();
  Object.assign(p, { name: "Ada", map: "crossroads", x: board.x, y: board.y + 20 });
  state.players.set("a", p);
  combat.addPlayer("a", p);
  const world = { nearNpc: true, areas: full, short: new Set(["mushroom", "logs"]) };
  const quests = new Quests({
    state, maps, account: () => account, client: () => client, reject: (_c, r) => rejected.push(r),
    nearNpc: () => world.nearNpc, areas: () => world.areas, traderShortOf: (d) => world.short.has(d),
    practise: (sid, skill, amount) => combat.practiseSkill(sid, skill, amount),
    sendWallet: async () => undefined, refreshInventory: async () => undefined, notifyNear: () => undefined, random: () => 0.3,
  });
  await quests.join("a");
  const count = async (def: string) => (await store.inventory(account.id)).filter((i) => i.def === def).reduce((n, i) => n + i.qty, 0);
  const coins = async () => (await store.wallet(account.id)).coins;
  const last = (type: string) => [...sent].reverse().find((m) => m.type === type)?.msg;
  const active = () => quests.journalOf("a")!.active;
  return { store, state, account, combat, quests, client, p, sent, rejected, world, count, coins, last, active };
}

describe("quest rules", () => {
  it("the hand-written quests use real people, places, items and monsters", () => {
    expect(QUESTS.length).toBeGreaterThanOrEqual(5);
    const npcs = new Set(NPC_DEFS.map((d) => d.id));
    for (const q of QUESTS) {
      expect(npcs.has(q.giver), q.id).toBe(true);
      expect(q.objectives.length).toBeGreaterThan(0);
      if (q.requires) expect(QUESTS.some((x) => x.id === q.requires)).toBe(true);
      for (const o of q.objectives) {
        if (o.type === "kill") expect(MONSTERS[o.monster], o.monster).toBeTruthy();
        if (o.type === "bring") expect(ITEMS[o.def], o.def).toBeTruthy();
        if (o.type === "visit") expect(Object.values(maps).some((m) => m!.points.some((p) => p.name === o.place))).toBe(true);
      }
      for (const it of q.reward.items ?? []) expect(ITEMS[it.def], it.def).toBeTruthy();
    }
    // The public monster names match the server's monsters exactly.
    expect(Object.keys(MONSTER_NAMES).sort()).toEqual(Object.keys(MONSTERS).sort());
    for (const [k, name] of Object.entries(MONSTER_NAMES)) expect(MONSTERS[k as keyof typeof MONSTERS].name).toBe(name);
    expect(board).toBeTruthy();
  });

  it("pay tables and bounty lists stay on the server", () => {
    for (const name of ["HUNTS", "DELIVERIES", "BOUNTIES", "writeJobs", "SPAWNS"]) expect(name in shared).toBe(false);
    for (const def of Object.keys(DELIVERIES)) expect(ITEMS[def]).toBeTruthy();
    for (const b of BOUNTIES) for (const o of b.objectives) if (o.type === "kill") expect(MONSTERS[o.monster]).toBeTruthy();
    for (const k of Object.keys(HUNTS)) expect(MONSTERS[k as keyof typeof MONSTERS]).toBeTruthy();
  });

  it("the board follows the world: hunts where monsters thrive, deliveries for what the trader lacks", () => {
    const jobs = writeJobs(full, (d) => d === "mushroom", (d) => ITEMS[d]!.name, () => 0.3, 1);
    const hunts = jobs.filter((j) => j.objectives[0]!.type === "kill").map((j) => (j.objectives[0] as { monster: string }).monster);
    expect(hunts).toEqual(["grey_wolf"]); // rats are few, the troll is a bounty not a job
    const deliveries = jobs.filter((j) => j.objectives[0]!.type === "bring").map((j) => (j.objectives[0] as { def: string }).def);
    expect(deliveries).toEqual(["mushroom"]);
    for (const j of jobs) expect(j.reward.coins).toBeGreaterThan(0);
    // A quiet world posts nothing to hunt.
    expect(writeJobs([{ kind: "grey_wolf", alive: 0, count: 4 }], () => false, (d) => d, () => 0.3, 2)).toEqual([]);
  });

  it("abuse: quest messages carry only an id — no rewards, progress or made-up fields", () => {
    const bad: [string, unknown][] = [
      ["questAccept", { id: "marta_rats", reward: 999 }],
      ["questAccept", { id: "Marta Rats" }],
      ["questAccept", { id: "x".repeat(40) }],
      ["questAccept", {}],
      ["questTurnIn", { id: "marta_rats", progress: [5] }],
      ["questTurnIn", { id: "marta_rats", coins: 500 }],
      ["questTurnIn", { id: "../journal" }],
      ["questAbandon", { id: 7 }],
      ["boardOpen", { jobs: [] }],
      ["questLog", { all: true }],
    ];
    for (const [type, payload] of bad) expect(parseClientMessage(type, payload).ok, JSON.stringify([type, payload])).toBe(false);
    expect(parseClientMessage("questAccept", { id: "marta_rats" }).ok).toBe(true);
    expect(parseClientMessage("questTurnIn", { id: "job_3_1" }).ok).toBe(true);
    expect(parseClientMessage("boardOpen", {}).ok).toBe(true);
  });
});

describe("story quests", () => {
  it("a hunt: taken from Marta, kills counted, handed in for coins and bread (logged), never twice", async () => {
    const t = await setup();
    t.world.nearNpc = false;
    t.quests.accept(t.client, { id: "marta_rats" });
    expect(t.rejected).toEqual(["too far"]);
    t.world.nearNpc = true;
    t.quests.accept(t.client, { id: "marta_graves" });
    expect(t.rejected.at(-1)).toBe("not yet"); // rats first
    t.quests.onKill("field_rat", ["a"]); // before taking it: doesn't count
    t.quests.accept(t.client, { id: "marta_rats" });
    t.quests.accept(t.client, { id: "marta_rats" });
    expect(t.rejected.at(-1)).toBe("already taken");
    expect(t.active()[0]!.progress).toEqual([0]);
    await t.quests.turnIn(t.client, { id: "marta_rats" });
    expect(t.rejected.at(-1)).toBe("not finished");
    for (let i = 0; i < 7; i++) t.quests.onKill("field_rat", ["a", "someone_else"]);
    t.quests.onKill("ghoul", ["a"]);
    expect(t.active()[0]!.progress).toEqual([5]); // capped
    expect(t.last("questProgress")).toMatchObject({ have: 5, need: 5 });
    const before = await t.coins();
    await t.quests.turnIn(t.client, { id: "marta_rats" });
    expect(await t.coins()).toBe(before + 30);
    expect(await t.count("bread")).toBeGreaterThanOrEqual(2);
    expect((await t.store.economyLog(t.account.id)).at(-1)).toMatchObject({ coinsDelta: 30, reason: "quest:marta_rats" });
    expect(t.last("questDone")).toMatchObject({ id: "marta_rats", giver: "Marta" });
    expect(t.active()).toEqual([]);
    await t.quests.turnIn(t.client, { id: "marta_rats" });
    expect(t.rejected.at(-1)).toBe("unknown quest");
    t.quests.accept(t.client, { id: "marta_rats" });
    expect(t.rejected.at(-1)).toBe("already done");
    // The follow-up opens, and Marta remembers.
    expect(t.quests.npcOptions("a", "innkeeper")).toEqual([{ id: "quest:marta_graves", label: "📜 The restless dead" }]);
    const mem = t.quests.recall("a", "innkeeper");
    expect(mem.helped).toEqual(["Rats in the barley"]);
    expect(memoryLine("innkeeper", mem, Date.now())).toContain("Rats in the barley");
  });

  it("a delivery: refused without the goods, then the goods are taken in the same transaction as the pay", async () => {
    const t = await setup();
    t.quests.accept(t.client, { id: "tobin_stew" });
    await t.quests.turnIn(t.client, { id: "tobin_stew" });
    expect(t.rejected).toEqual(["missing"]);
    expect(t.active().length).toBe(1);
    await t.store.grantItems(t.account.id, [{ def: "mushroom", qty: 4 }, { def: "herbs", qty: 1 }], "test");
    const before = await t.coins();
    await t.quests.turnIn(t.client, { id: "tobin_stew" });
    expect(await t.count("mushroom")).toBe(1);
    expect(await t.count("herbs")).toBe(0);
    expect(await t.count("mushroom_stew")).toBe(1);
    expect(await t.coins()).toBe(before + 20);
    expect(t.combat.debugPlayer("a")!.skills.foraging).toBeGreaterThan(0);
    expect((await t.store.itemLog(t.account.id)).filter((l) => l.reason === "quest:tobin_stew").length).toBeGreaterThan(0);
  });

  it("a journey: standing in the grove counts; being near isn't enough", async () => {
    const t = await setup();
    t.quests.accept(t.client, { id: "lark_grove" });
    t.p.x = grove.x + 200;
    t.p.y = grove.y;
    t.quests.update();
    expect(t.active()[0]!.progress).toEqual([0]);
    t.p.x = grove.x + 10;
    t.quests.update();
    expect(t.active()[0]!.progress).toEqual([1]);
    expect(t.last("quests")).toMatchObject({ ready: ["bard"] });
    await t.quests.turnIn(t.client, { id: "lark_grove" });
    expect(t.last("questDone")).toMatchObject({ id: "lark_grove" });
  });

  it("abuse: you can't carry endless quests, hand in twice at once, or take made-up ones", async () => {
    const t = await setup();
    t.quests.accept(t.client, { id: "dragon_slayer" });
    expect(t.rejected).toEqual(["gone"]);
    // Two hand-ins racing: paid once.
    t.quests.accept(t.client, { id: "lark_grove" });
    t.p.x = grove.x;
    t.p.y = grove.y;
    t.quests.update();
    const before = await t.coins();
    await Promise.all([t.quests.turnIn(t.client, { id: "lark_grove" }), t.quests.turnIn(t.client, { id: "lark_grove" })]);
    expect(await t.coins()).toBe(before + 25);
    expect(t.sent.filter((m) => m.type === "questDone").length).toBe(1);
    // Fill the journal (story quests + bounties), then one more is refused.
    t.p.x = board.x;
    t.p.y = board.y + 20;
    for (const id of ["marta_rats", "tobin_stew", "bram_iron", "bounty_troll", "bounty_stag"]) t.quests.accept(t.client, { id });
    expect(t.active().length).toBe(MAX_ACTIVE_QUESTS);
    t.quests.accept(t.client, { id: "bounty_bandits" });
    expect(t.rejected.at(-1)).toBe("too many quests");
    t.quests.abandon(t.client, { id: "bram_iron" });
    t.quests.abandon(t.client, { id: "bram_iron" });
    expect(t.rejected.at(-1)).toBe("unknown quest");
    expect(t.active().length).toBe(MAX_ACTIVE_QUESTS - 1);
  });
});

describe("the board and bounties", () => {
  it("you must stand at the board; jobs come from it and are handed in there", async () => {
    const t = await setup();
    t.p.x += 300;
    t.quests.openBoard(t.client);
    expect(t.rejected).toEqual(["too far"]);
    t.p.x -= 300;
    t.quests.openBoard(t.client);
    const b = t.last("board") as { jobs: { id: string; objectives: { def?: string; need: number }[] }[]; bounties: { id: string }[] };
    expect(b.bounties.map((x) => x.id)).toEqual(BOUNTIES.map((x) => x.id));
    const delivery = b.jobs.find((j) => j.objectives[0]!.def)!;
    expect(delivery).toBeTruthy();
    t.quests.accept(t.client, { id: delivery.id });
    const { def, need } = delivery.objectives[0]!;
    await t.store.grantItems(t.account.id, [{ def: def!, qty: need }], "test");
    t.p.x += 300;
    await t.quests.turnIn(t.client, { id: delivery.id });
    expect(t.rejected.at(-1)).toBe("too far");
    t.p.x -= 300;
    const before = await t.coins();
    await t.quests.turnIn(t.client, { id: delivery.id });
    expect(await t.count(def!)).toBe(0);
    expect(await t.coins()).toBeGreaterThan(before);
  });

  it("a bounty pays once, then waits before you can take it again", async () => {
    const t = await setup();
    t.quests.accept(t.client, { id: "bounty_troll" });
    t.quests.onKill("forest_troll", ["a"]);
    const before = await t.coins();
    await t.quests.turnIn(t.client, { id: "bounty_troll" });
    expect(await t.coins()).toBe(before + 120);
    t.quests.accept(t.client, { id: "bounty_troll" });
    expect(t.rejected.at(-1)).toBe("not yet");
    t.quests.openBoard(t.client);
    const b = t.last("board") as { bounties: { id: string; waitUntil?: number }[] };
    expect(b.bounties.find((x) => x.id === "bounty_troll")!.waitUntil).toBeGreaterThan(Date.now());
  });
});

describe("NPC memory", () => {
  it("big events are kept, small ones fade; meeting is remembered once", () => {
    const now = 10_000_000_000;
    let m = remember([], { npc: "trader", event: "traded", note: "", weight: 1, at: now }, now);
    m = remember(m, { npc: "trader", event: "met", note: "", weight: 3, at: now }, now);
    m = remember(m, { npc: "trader", event: "met", note: "", weight: 3, at: now + 1 }, now + 1);
    m = remember(m, { npc: "trader", event: "traded", note: "", weight: 1, at: now + 2 }, now + 2);
    expect(m.length).toBe(2);
    expect(recall(m, "trader", now).traded).toBe(true);
    const later = now + FADE_MS[1]! + 10;
    expect(forget(m, later).map((x) => x.event)).toEqual(["met"]);
    expect(recall(m, "trader", later)).toMatchObject({ met: true, traded: false });
    expect(recall(m, "bard", now).met).toBe(false);
    expect(memoryLine("bard", recall(m, "bard", now), now)).toBe("");
    expect(memoryLine("trader", recall(m, "trader", now), now)).not.toBe("");
  });
});

describe.each([["memory"], ["pglite"]] as const)("quest journal is saved: %s", (engine) => {
  it("survives leaving and coming back; a broken save starts fresh", async () => {
    const t = await setup(engine);
    t.quests.accept(t.client, { id: "marta_rats" });
    t.quests.onKill("field_rat", ["a"]);
    t.quests.remember("a", "bard", "met", 3);
    const json = t.quests.leave("a")!;
    await t.store.saveJournal(t.account.id, json);
    await t.quests.join("a");
    expect(t.active()[0]).toMatchObject({ id: "marta_rats", progress: [1] });
    expect(t.quests.recall("a", "bard").met).toBe(true);
    expect(parseJournal("{not json")).toEqual(emptyJournal());
    expect(parseJournal(JSON.stringify({ active: [{ id: 1 }], done: [], wait: {}, memory: [] }))).toEqual(emptyJournal());
    await flush();
  });
});
