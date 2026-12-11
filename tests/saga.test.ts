import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, type Room } from "@colyseus/sdk";
import type { Server } from "@colyseus/core";
import { matchMaker } from "@colyseus/core";
import { DEFAULT_APPEARANCE, ITEMS, SAGA, SAGA_CHAPTER_ONE, WORLD_MAPS, WORLD_ROOM, parseClientMessage, sagaNeed } from "@talesreach/shared";
import { loadMap } from "../server/src/world/maps.js";
import { SPAWNS } from "../server/src/world/monsters.js";
import { NPC_DEFS } from "../server/src/world/npcs.js";

const NPCS_ALL = NPC_DEFS.map((d) => d.id);
import { createGameServer } from "../server/src/app.js";
import { openStore, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import { JournalSchema as journalSchema } from "../server/src/rooms/quests.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";

// Owner request: a main story every new player meets right after logging in, which first teaches
// every control, always shown at the top of the tracker with side quests under it.

const maps = Object.fromEntries(WORLD_MAPS.map((m) => [m, loadMap(m)]));

describe("the main story's data", () => {
  it("starts with the beginner's lessons, then Chapter One", () => {
    expect(SAGA[0]!.chapter).toBe("Prologue");
    const one = SAGA.findIndex((s) => s.id === SAGA_CHAPTER_ONE);
    expect(one).toBeGreaterThan(0);
    expect(SAGA.slice(0, one).every((s) => s.chapter === "Prologue")).toBe(true);
    expect(new Set(SAGA.map((s) => s.id)).size).toBe(SAGA.length);
  });

  it("the lessons teach every control", () => {
    const deeds = new Set(SAGA.flatMap((s) => s.objectives.flatMap((o) => (o.type === "do" ? [o.deed] : []))));
    for (const d of ["move", "talk:innkeeper", "equip", "hit_dummy", "dodge", "jump", "guard", "special", "gather", "eat", "rest"]) expect(deeds, d).toContain(d);
  });

  it("every place, foe, person and gift in it is real", () => {
    for (const step of SAGA) {
      for (const o of step.objectives) {
        if (o.type === "visit") expect(maps[o.map]?.points.some((p) => p.name === o.place), `${step.id} ${o.place}`).toBe(true);
        if (o.type === "kill") expect(SPAWNS.some((s) => s.kind === o.monster || s.mix?.kind === o.monster), `${step.id} ${o.monster}`).toBe(true);
        if (o.type === "do" && o.deed.startsWith("talk:")) expect(NPCS_ALL.some((n) => n === o.deed.slice(5)), `${step.id} ${o.deed}`).toBe(true);
        if (o.type === "do" && o.at) expect(Object.values(maps).some((m) => m.points.some((p) => p.type === o.at)), `${step.id} ${o.at}`).toBe(true);
        expect(sagaNeed(o)).toBeGreaterThan(0);
      }
      for (const it of step.reward?.items ?? []) expect(ITEMS[it.def], `${step.id} ${it.def}`).toBeDefined();
      if (step.npc) expect(NPCS_ALL).toContain(step.npc);
    }
  });

  it("abuse: skipping takes nothing extra; a saved place in the story must be sane", () => {
    expect(parseClientMessage("sagaSkip", {}).ok).toBe(true);
    expect(parseClientMessage("sagaSkip", { to: "ashmaw_stirs" }).ok).toBe(false);
    expect(parseClientMessage("sagaSkip", { step: 99 }).ok).toBe(false);
    const base = { active: [], done: [], wait: {}, memory: [] };
    expect(journalSchema.safeParse({ ...base, saga: { step: 3, progress: [1, 0] } }).success).toBe(true);
    expect(journalSchema.safeParse({ ...base, saga: { step: -1, progress: [] } }).success).toBe(false);
    expect(journalSchema.safeParse({ ...base, saga: { step: 1, progress: [1e9] } }).success).toBe(false);
  });
});

const PORT = 2631;
let server: Server;
let liveStore: AccountStore;
beforeAll(async () => {
  liveStore = (await openStore("")).store;
  server = createGameServer({ store: liveStore, rateLimits: { general: 10_000, login: 10_000 } });
  await server.listen(PORT, "127.0.0.1");
});
afterAll(async () => {
  await server.gracefullyShutdown(false);
});
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function post(path: string, body: unknown, token?: string) {
  const res = await fetch(`http://127.0.0.1:${PORT}/api${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return (await res.json()) as { token: string };
}
let n = 0;
async function player() {
  setAccountStore(liveStore);
  const { token } = await post("/guest", { dob: "1990-01-01" });
  await post("/profile", { name: `Sagan${"abcdefgh"[n++]}`, appearance: DEFAULT_APPEARANCE }, token);
  const room: Room = await new Client(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
  const inbox: { type: string; msg: Record<string, unknown> | null }[] = [];
  room.onMessage("*", (type, msg) => inbox.push({ type: String(type), msg: (msg ?? null) as Record<string, unknown> | null }));
  await wait(250);
  const wr = matchMaker.getLocalRoomById(room.roomId) as unknown as WorldRoom;
  const me = () => wr.state.players.get(room.sessionId)!;
  const accountId = (wr as unknown as { accountBySession: Map<string, { id: string }> }).accountBySession.get(room.sessionId)!.id;
  const last = (type: string) => [...inbox].reverse().find((m) => m.type === type);
  const saga = () => last("saga")!.msg as unknown as { id: string; chapter: string; objectives: { have: number; need: number }[] };
  return { room, inbox, wr, me, accountId, last, saga, rejected: () => inbox.filter((m) => m.type === "rejected").map((m) => (m.msg as { reason: string }).reason) };
}

describe("the main story through the server", () => {
  it("a new arrival starts the Prologue; real actions count; finished steps pay once and move on", async () => {
    const a = await player();
    expect(a.saga()).toMatchObject({ id: "first_steps", chapter: "Prologue" });
    // Walking counts (the server saw you move).
    const p = a.me();
    p.x += 40;
    await wait(1300);
    expect(a.saga().objectives[0]).toMatchObject({ have: 1, need: 1 });
    // Talking to Marta finishes the step: paid once, on to the training yard.
    const before = (await liveStore.wallet(a.accountId)).coins;
    a.wr.saga.deed(a.room.sessionId, "talk:innkeeper");
    a.wr.saga.deed(a.room.sessionId, "talk:innkeeper");
    await wait(500);
    expect(a.saga().id).toBe("steel_and_straw");
    expect((await liveStore.wallet(a.accountId)).coins).toBe(before + SAGA[0]!.reward!.coins);
    const log = await liveStore.economyLog(a.accountId);
    expect(log.filter((e) => JSON.stringify(e).includes("saga:first_steps")).length).toBe(1);
    // A roll is seen by the server from your action.
    a.room.send("dodge", { dir: { x: 1, y: 0 } });
    await wait(300);
    expect(a.rejected()).toEqual([]);
    expect(a.saga().objectives[2]!.have).toBe(1);
    a.room.leave();
  });

  it("taking a weapon from the rack counts for the lesson (play-test bug)", async () => {
    const a = await player();
    a.wr.saga.deed(a.room.sessionId, "move");
    a.wr.saga.deed(a.room.sessionId, "talk:innkeeper");
    await wait(300);
    expect(a.saga().id).toBe("steel_and_straw");
    const rack = maps.crossroads!.points.find((p) => p.type === "weapon_rack")!;
    Object.assign(a.me(), { map: "crossroads", x: rack.x, y: rack.y + 10 });
    a.room.send("equip", { weapon: "sword" });
    await wait(400);
    expect(a.rejected()).toEqual([]);
    expect(a.saga().objectives[0]).toMatchObject({ have: 1, need: 1 });
    a.room.leave();
  });

  it("the arrow follows the main story when no side quest is picked", async () => {
    const a = await player();
    await wait(1300);
    // The first lesson with a place: Marta.
    expect((a.last("questTarget")?.msg as { label: string } | null)?.label).toContain("Marta");
    a.room.leave();
  });

  it("abuse: you can only skip the lessons, once; nothing is paid for skipping", async () => {
    const a = await player();
    const before = (await liveStore.wallet(a.accountId)).coins;
    a.room.send("sagaSkip", {});
    await wait(300);
    expect(a.saga().id).toBe(SAGA_CHAPTER_ONE);
    expect((await liveStore.wallet(a.accountId)).coins).toBe(before);
    await wait(2100); // (one skip ask per 2 seconds)
    a.room.send("sagaSkip", {});
    await wait(300);
    expect(a.rejected()).toContain("nothing to skip");
    expect(a.saga().id).toBe(SAGA_CHAPTER_ONE);
    // A made-up "skip to the end" is refused before it reaches the story.
    a.room.send("sagaSkip", { to: "ashmaw_stirs" });
    await wait(200);
    expect(a.saga().id).toBe(SAGA_CHAPTER_ONE);
    a.room.leave();
  });
});

// Play-test (young players): while learning the controls, nothing out there should end the game for you.
describe("beginner's protection during the Prologue", () => {
  it("monsters leave a beginner alone until the lessons are over; then they don't", async () => {
    const a = await player();
    expect(a.saga().chapter).toBe("Prologue");
    const wolves = () => [...a.wr.state.mobs.values()].filter((m) => m.kind === "grey_wolf" && m.map === "crossroads" && m.hp > 0);
    const wolf = wolves()[0]!;
    expect(wolf).toBeDefined();
    const near = () => Object.assign(a.me(), { map: "crossroads", x: wolf.x + 30, y: wolf.y });
    near();
    await wait(2500);
    expect(a.me().hp).toBe(100);
    expect(a.inbox.some((m) => m.type === "aggro")).toBe(false);
    // Lessons over (skipped): the same wolf now comes for you.
    a.room.send("sagaSkip", {});
    await wait(200);
    expect(a.saga().chapter).not.toBe("Prologue");
    near();
    await wait(2500);
    expect(a.inbox.some((m) => m.type === "aggro") || a.me().hp < 100).toBe(true);
    a.room.leave();
  });

  it("hunger and thirst never drop below half while learning (but don't refill either)", async () => {
    const a = await player();
    const sid = a.room.sessionId;
    a.wr.survival.setNeeds(sid, { hunger: 55, thirst: 55, warmth: 100 });
    let now = Date.now() + 10_000;
    for (let i = 0; i < 300; i++) a.wr.survival.update((now += 5000));
    expect(a.wr.survival.needsOf(sid)).toMatchObject({ hunger: 50, thirst: 50 });
    // Already below the floor: it doesn't jump back up.
    a.wr.survival.setNeeds(sid, { hunger: 20, thirst: 20, warmth: 100 });
    a.wr.survival.update((now += 5000));
    expect(a.wr.survival.needsOf(sid)!.thirst).toBeLessThanOrEqual(20);
    // Past the lessons, needs run down as normal.
    a.room.send("sagaSkip", {});
    await wait(200);
    a.wr.survival.setNeeds(sid, { hunger: 55, thirst: 55, warmth: 100 });
    for (let i = 0; i < 300; i++) a.wr.survival.update((now += 5000));
    expect(a.wr.survival.needsOf(sid)!.thirst).toBeLessThan(50);
    a.room.leave();
  });
});
