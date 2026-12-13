import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client as SdkClient, type Room } from "@colyseus/sdk";
import type { Client, Server } from "@colyseus/core";
import { matchMaker } from "@colyseus/core";
import {
  DEFAULT_APPEARANCE, FESTIVALS, FESTIVAL_MS, RARE_EVENTS, RARE_EVENT_IDS, SEASON_MS, WORLD_EPOCH_MS, WORLD_ROOM,
  festivalAt, parseClientMessage, parseTiledMap, pickRareEvent, upcomingFestivals, worldTime, type GameMap,
} from "@talesreach/shared";
import { Combat } from "../server/src/rooms/combat.js";
import { WorldState } from "../server/src/rooms/WorldState.js";
import { WorldEvents, parseEvents, type EventsHooks } from "../server/src/rooms/events.js";
import { openStore, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import { createGameServer } from "../server/src/app.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";

// Task 5.2: festivals and rare world events.

const firstFestival = WORLD_EPOCH_MS + 3 * 24 * 3_600_000;

describe("the calendar", () => {
  it("abuse: calendar and festivalGift carry nothing", () => {
    expect(parseClientMessage("calendar", {}).ok).toBe(true);
    expect(parseClientMessage("festivalGift", {}).ok).toBe(true);
    expect(parseClientMessage("festivalGift", { def: "dragon_heart" }).ok).toBe(false);
    expect(parseClientMessage("festivalGift", { qty: 999 }).ok).toBe(false);
    expect(parseClientMessage("calendar", { now: 0 }).ok).toBe(false);
  });

  it("each season has its festival on its fourth day, for one day", () => {
    for (let n = 0; n < 8; n++) {
      const start = firstFestival + n * SEASON_MS;
      const f = festivalAt(start + 1000)!;
      expect(f.startsAt).toBe(start);
      expect(f.endsAt).toBe(start + FESTIVAL_MS);
      expect(FESTIVALS[f.id].season).toBe(worldTime(start + 1000).season);
      expect(festivalAt(start - 1)).toBeNull();
      expect(festivalAt(start + FESTIVAL_MS)).toBeNull();
    }
    const up = upcomingFestivals(firstFestival - 1000, 4);
    expect(up.map((u) => u.id)).toEqual(["planting_fair", "summer_tournament", "harvest_festival", "winter_feast"]);
    // The running festival comes first.
    expect(upcomingFestivals(firstFestival + 5000, 2)[0]!.startsAt).toBe(firstFestival);
  });

  it("rare events are picked by weight, and every gift is a real item", () => {
    const counts: Record<string, number> = {};
    for (let i = 0; i < 1000; i++) {
      const id = pickRareEvent(i / 1000);
      counts[id] = (counts[id] ?? 0) + 1;
    }
    const total = RARE_EVENT_IDS.reduce((n, id) => n + RARE_EVENTS[id].weight, 0);
    for (const id of RARE_EVENT_IDS) expect(Math.abs(counts[id]! / 1000 - RARE_EVENTS[id].weight / total)).toBeLessThan(0.01);
    expect(pickRareEvent(-5)).toBe(RARE_EVENT_IDS[0]);
    expect(RARE_EVENT_IDS).toContain(pickRareEvent(7));
    expect(RARE_EVENTS.dragon_sighting.weight).toBeLessThan(RARE_EVENTS.rat_plague.weight);
  });

  it("saved state is cleaned when read back", () => {
    expect(parseEvents("not json")).toEqual({ rare: null, lastRoll: 0, festival: "", gifts: [] });
    expect(parseEvents(JSON.stringify({ rare: { id: "free_gold", until: 5 }, gifts: ["a", 3, null], festival: "x".repeat(500) }))).toEqual({ rare: null, lastRoll: 0, festival: "", gifts: ["a"] });
    expect(parseEvents(JSON.stringify({ rare: { id: "comet_day", until: 99 }, lastRoll: 7 })).rare).toEqual({ id: "comet_day", until: 99 });
  });
});

// ------------------------------------------------------------------ the events object on its own
interface Fake {
  ev: WorldEvents;
  sent: { type: string; msg: Record<string, unknown> }[];
  setNow(t: number): void;
  woke: () => number;
}
let unitStore: AccountStore;
async function fake(roll = 0.99): Promise<Fake> {
  unitStore = (await openStore("")).store;
  setAccountStore(unitStore);
  let now = firstFestival - 10_000;
  let woke = 0;
  const sent: Fake["sent"] = [];
  const hooks: EventsHooks = {
    broadcast: (type, msg) => sent.push({ type, msg: msg as Record<string, unknown> }),
    client: () => undefined,
    account: () => undefined,
    reject: () => undefined,
    nearBoard: () => true,
    refreshInventory: async () => undefined,
    wakeBoss: () => woke++,
    now: () => now,
    random: () => roll,
  };
  const ev = new WorldEvents(hooks);
  await ev.load();
  return { ev, sent, setNow: (t) => (now = t), woke: () => woke };
}

describe("festival bonuses and rare events", () => {
  it("bonuses apply only while their festival runs", async () => {
    const f = await fake();
    expect(f.ev.growthMult()).toBe(1);
    expect(f.ev.xpMult("farming")).toBe(1);
    f.setNow(firstFestival + 1000); // the Planting Fair
    expect(f.ev.growthMult()).toBe(1.5);
    expect(f.ev.xpMult("farming")).toBe(1.5);
    expect(f.ev.xpMult("swords")).toBe(1);
    expect(f.ev.sellMult("bread")).toBe(1);
    f.setNow(firstFestival + 2 * SEASON_MS + 1000); // the Harvest Festival
    expect(f.ev.sellMult("bread")).toBe(1.25);
    expect(f.ev.sellMult("iron_sword")).toBe(1);
    expect(f.ev.growthMult()).toBe(1);
    f.setNow(firstFestival + SEASON_MS + 1000); // the Summer Tournament
    expect(f.ev.xpMult("swords")).toBe(1.5);
  });

  it("tick announces a festival once, and rolls rare events that end on time", async () => {
    const f = await fake(0.99); // a roll above the chance: nothing starts
    f.setNow(firstFestival + 1000);
    await f.ev.tick();
    await f.ev.tick();
    expect(f.sent.filter((s) => s.type === "worldEvent" && s.msg.kind === "festival")).toHaveLength(1);
    expect(f.ev.rare()).toBeNull();

    f.ev.startRare("comet_day");
    expect(f.ev.active("comet_day")).toBe(true);
    expect(f.ev.xpMult("swords")).toBe(1.5);
    expect(f.ev.xpMult("farming")).toBe(1.5 * 1.5);
    f.setNow(firstFestival + 1000 + RARE_EVENTS.comet_day.ms + 1);
    await f.ev.tick();
    expect(f.ev.rare()).toBeNull();
    expect(f.sent.some((s) => s.msg.kind === "rareEnd" && s.msg.id === "comet_day")).toBe(true);

    // A dragon sighting wakes Ashmaw.
    f.ev.startRare("dragon_sighting");
    expect(f.woke()).toBe(1);
    // It survives a restart.
    await new Promise((r) => setTimeout(r, 20));
    const again = new WorldEvents({ ...(f.ev as unknown as { h: EventsHooks }).h });
    await again.load();
    expect(again.rare()).toBe("dragon_sighting");
  });

  it("a low roll starts a rare event; only once per roll window", async () => {
    const f = await fake(0.01);
    await f.ev.tick();
    expect(f.ev.rare()).not.toBeNull();
    expect(f.sent.filter((s) => s.msg.kind === "rare")).toHaveLength(1);
  });
});

// ------------------------------------------------------------------ the rat plague, in the fight code
describe("the rat plague", () => {
  it("plague rats only come while the plague runs", async () => {
    const read = (name: string) => parseTiledMap(JSON.parse(readFileSync(new URL(`../assets/maps/${name}.tmj`, import.meta.url), "utf8")));
    const maps: Record<string, GameMap> = { crossroads: read("crossroads"), millbrook: read("millbrook") };
    let plague = false;
    const combat = new Combat({
      state: new WorldState(),
      maps,
      account: () => undefined,
      client: () => undefined as unknown as Client,
      reject: () => undefined,
      weatherFire: () => 1,
      notifyNear: () => undefined,
      wake: async () => undefined,
      sendWallet: async () => undefined,
      isNight: () => false,
      eventActive: (id) => plague && id === "rat_plague",
    });
    const areas = (combat as unknown as { areas: { def: { id: string }; alive: Set<string> }[] }).areas;
    const plagueRats = () => areas.filter((a) => a.def.id.startsWith("plague_")).reduce((n, a) => n + a.alive.size, 0);
    let T = 1_000_000;
    const run = (ms: number) => {
      for (let t = 0; t < ms; t += 100) combat.update((T += 100), 0.1);
    };
    run(3000);
    expect(plagueRats()).toBe(0);
    plague = true;
    run(3000);
    expect(plagueRats()).toBeGreaterThan(5);
  });
});

// ------------------------------------------------------------------ through a real server
const PORT = 2632;
let server: Server;
let liveStore: AccountStore;
beforeAll(async () => {
  liveStore = (await openStore("")).store;
  server = createGameServer({ store: liveStore, rateLimits: { general: 10_000, login: 10_000 }, newsSink: null });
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
async function join() {
  setAccountStore(liveStore);
  const { token } = await post("/guest", { dob: "1990-02-02" });
  await post("/profile", { name: `Fest${"abcdefghij"[n++]}`, appearance: DEFAULT_APPEARANCE }, token);
  const id = (await liveStore.byToken(token))!.id;
  const room: Room = await new SdkClient(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
  const inbox: { type: string; msg: Record<string, unknown> | null }[] = [];
  room.onMessage("*", (type, msg) => inbox.push({ type: String(type), msg: (msg ?? null) as Record<string, unknown> | null }));
  await wait(250);
  const wr = matchMaker.getLocalRoomById(room.roomId) as unknown as WorldRoom;
  return {
    id, room, wr, inbox,
    last: (type: string) => [...inbox].reverse().find((m) => m.type === type)?.msg,
    rejected: () => inbox.filter((m) => m.type === "rejected").map((m) => (m.msg as { reason: string }).reason),
  };
}

describe("festivals through the server (task 5.2)", () => {
  it("the calendar arrives on join; gifts only during a festival, near a board, and once", async () => {
    const a = await join();
    expect(a.last("calendar")).toMatchObject({ upcoming: expect.any(Array) });
    const ev = a.wr.events as unknown as { h: EventsHooks; tick(): Promise<void>; startRare(id: "rat_plague"): void };
    // Outside a festival.
    // (One that has not begun yet: if a festival is on right now, the room may already have announced it.)
    const next = upcomingFestivals(Date.now(), 3).find((f) => f.startsAt > Date.now())!;
    ev.h.now = () => next.startsAt - 60_000;
    a.room.send("festivalGift", {});
    await wait(200);
    expect(a.rejected()).toContain("no festival");

    // The festival begins: everyone hears it.
    ev.h.now = () => next.startsAt + 1000;
    ev.h.random = () => 0.99;
    await ev.tick();
    await wait(200);
    expect(a.inbox.some((m) => m.type === "worldEvent" && m.msg?.kind === "festival" && m.msg.id === next.id)).toBe(true);

    // Too far from any board.
    const me = a.wr.state.players.get(a.room.sessionId)!;
    Object.assign(me, { map: "crossroads", x: 5, y: 5 });
    await wait(1100); // the gift button is throttled to once a second
    a.room.send("festivalGift", {});
    await wait(200);
    expect(a.rejected()).toContain("too far");

    // At the board: two quick taps, one gift.
    const nearBoard = ev.h.nearBoard;
    ev.h.nearBoard = () => true;
    await wait(1100);
    a.room.send("festivalGift", {});
    a.room.send("festivalGift", {});
    await wait(1500);
    a.room.send("festivalGift", {});
    await wait(300);
    ev.h.nearBoard = nearBoard;
    expect(a.inbox.filter((m) => m.type === "festivalGift")).toHaveLength(1);
    expect(a.rejected()).toContain("gift taken");
    const log = await liveStore.itemLog(a.id);
    const gifts = log.filter((e) => e.reason === `festival:${next.id}`);
    expect(gifts.length).toBe(FESTIVALS[next.id].gift.length);
    expect((a.last("calendar") as { festival: { giftTaken: boolean } }).festival.giftTaken).toBe(true);

    // A rare event reaches everyone.
    ev.startRare("rat_plague");
    await wait(200);
    expect(a.last("worldEvent")).toMatchObject({ kind: "rare", id: "rat_plague" });
    await a.room.leave();
  }, 15_000);
});
