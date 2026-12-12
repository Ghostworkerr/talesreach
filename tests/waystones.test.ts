import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { Client, type Room } from "@colyseus/sdk";
import type { Server } from "@colyseus/core";
import { matchMaker } from "@colyseus/core";
import { DEFAULT_APPEARANCE, WAYSTONES, WAYSTONE_FEE, WORLD_MAPS, WORLD_ROOM, nextDoor, parseClientMessage } from "@talesreach/shared";
import { loadMap } from "../server/src/world/maps.js";
import { SPAWNS } from "../server/src/world/monsters.js";
import { createGameServer } from "../server/src/app.js";
import { openStore, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";

// Owner request: a map you can open (with a legend), waystones in key places, and an optional
// quest arrow.

const maps = Object.fromEntries(WORLD_MAPS.map((m) => [m, loadMap(m)]));

describe("map pictures, waystones and routes", () => {
  it("every map has a colour picture for the big map, the right size", () => {
    for (const name of WORLD_MAPS) {
      const file = new URL(`../assets/maps/${name}/minimap.json`, import.meta.url);
      expect(existsSync(file), name).toBe(true);
      const m = JSON.parse(readFileSync(file, "utf8")) as { w: number; h: number; px: string };
      expect(m.px.length, name).toBe(m.w * m.h * 3);
      expect(m.w * 16, name).toBe(maps[name]!.pixelWidth);
    }
  });

  it("every waystone stands on its map with a walkable arrival spot", () => {
    for (const w of WAYSTONES) {
      // The capitals' stones stand in generated towns (docs/WORLDS_AND_KINGDOMS.md).
      const m = maps[w.map] ?? loadMap(w.map);
      expect(m.points.find((p) => p.name === w.point && p.type === "waystone"), w.id).toBeDefined();
      expect(m.points.find((p) => p.name === `${w.point}_arrive`), w.id).toBeDefined();
    }
  });

  it("the arrow finds the door to take: inn → crossroads → millbrook, and none into houses", () => {
    expect(nextDoor(maps, "inn", "inn")).toBeNull();
    expect(nextDoor(maps, "inn", "crossroads")?.props.to).toBe("crossroads");
    expect(nextDoor(maps, "inn", "millbrook")?.props.to).toBe("crossroads");
    expect(nextDoor(maps, "millbrook_inn", "smithy")?.props.to).toBe("millbrook");
    expect(nextDoor(maps, "crossroads", "house")).toBeNull();
  });

  it("abuse: travel and track messages only take a known name", () => {
    expect(parseClientMessage("waystoneTravel", { to: "millbrook" }).ok).toBe(true);
    expect(parseClientMessage("waystoneTravel", { to: "dragon_lair" }).ok).toBe(false);
    expect(parseClientMessage("waystoneTravel", { to: "millbrook", x: 0, y: 0 }).ok).toBe(false);
    expect(parseClientMessage("waystoneTravel", { to: "millbrook", fee: 0 }).ok).toBe(false);
    expect(parseClientMessage("questTrack", { id: "marta_rats" }).ok).toBe(true);
    expect(parseClientMessage("questTrack", { id: null }).ok).toBe(true);
    expect(parseClientMessage("questTrack", { id: "marta_rats", x: 5, y: 5 }).ok).toBe(false);
    expect(parseClientMessage("questTrack", { id: "<script>" }).ok).toBe(false);
  });
});

const PORT = 2619;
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
  await post("/profile", { name: `Rover${"abcdefgh"[n++]}`, appearance: DEFAULT_APPEARANCE }, token);
  const room: Room = await new Client(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
  const inbox: { type: string; msg: Record<string, unknown> | null }[] = [];
  room.onMessage("*", (type, msg) => inbox.push({ type: String(type), msg: (msg ?? null) as Record<string, unknown> | null }));
  await wait(200);
  const wr = matchMaker.getLocalRoomById(room.roomId) as unknown as WorldRoom;
  const me = () => wr.state.players.get(room.sessionId)!;
  const accountId = (wr as unknown as { accountBySession: Map<string, { id: string }> }).accountBySession.get(room.sessionId)!.id;
  const last = (type: string) => [...inbox].reverse().find((m) => m.type === type);
  return { room, inbox, wr, me, accountId, last, rejected: () => inbox.filter((m) => m.type === "rejected").map((m) => (m.msg as { reason: string }).reason) };
}
const stone = (id: string) => {
  const w = WAYSTONES.find((s) => s.id === id)!;
  const pt = maps[w.map]!.points.find((p) => p.name === w.point)!;
  return { map: w.map, x: pt.x, y: pt.y + 20 };
};

describe("waystones through the server", () => {
  it("you find a stone by walking up to it; it's saved; travel costs a logged fee and moves you", async () => {
    const a = await player();
    expect(a.last("waystones")?.msg).toEqual({ found: [] });
    // Not at a stone: no travel.
    a.room.send("waystoneTravel", { to: "millbrook" });
    await wait(150);
    expect(a.rejected()).toContain("no waystone here");
    // Walk up to the Millbrook stone, then the Crossroads one.
    Object.assign(a.me(), stone("millbrook"));
    await wait(1300);
    expect(a.last("waystoneFound")?.msg).toMatchObject({ id: "millbrook" });
    expect(await liveStore.waystones(a.accountId)).toContain("millbrook");
    Object.assign(a.me(), stone("crossroads"));
    await wait(1300);
    expect(a.last("waystoneFound")?.msg).toMatchObject({ id: "crossroads" });
    // A stone you haven't found yet, and the one you're at, are refused.
    a.room.send("waystoneTravel", { to: "ward" });
    a.room.send("waystoneTravel", { to: "crossroads" });
    await wait(200);
    expect(a.rejected()).toEqual(expect.arrayContaining(["waystone unknown", "already here"]));
    // No coins: refused, nothing moves.
    const start = (await liveStore.wallet(a.accountId)).coins;
    if (start > 0) await liveStore.spend(a.accountId, start, "test");
    a.room.send("waystoneTravel", { to: "millbrook" });
    await wait(300);
    expect(a.rejected()).toContain("not enough coins");
    expect(a.me().map).toBe("crossroads");
    await liveStore.reward(a.accountId, 20, "test");
    a.room.send("waystoneTravel", { to: "millbrook" });
    await wait(2000);
    expect(a.me().map).toBe("millbrook");
    expect((await liveStore.wallet(a.accountId)).coins).toBe(20 - WAYSTONE_FEE);
    const log = await liveStore.economyLog(a.accountId);
    expect(log.some((e) => JSON.stringify(e).includes("waystone:millbrook"))).toBe(true);
    a.room.leave();
  });

  it("abuse: the Wanted can't use the stones, and spamming travel only charges once", async () => {
    const a = await player();
    Object.assign(a.me(), stone("millbrook"));
    await wait(1300);
    Object.assign(a.me(), stone("crossroads"));
    await wait(1300);
    await liveStore.reward(a.accountId, 50, "test");
    const purse = (await liveStore.wallet(a.accountId)).coins;
    const law = a.wr.law as unknown as { wanted: (sid: string) => number };
    const real = law.wanted.bind(a.wr.law);
    law.wanted = (sid) => (sid === a.room.sessionId ? 2 : real(sid));
    a.room.send("waystoneTravel", { to: "millbrook" });
    await wait(300);
    expect(a.rejected()).toContain("wanted");
    law.wanted = real;
    for (let i = 0; i < 5; i++) a.room.send("waystoneTravel", { to: "millbrook" });
    await wait(2000);
    expect(a.me().map).toBe("millbrook");
    expect((await liveStore.wallet(a.accountId)).coins).toBe(purse - WAYSTONE_FEE);
    a.room.leave();
  });
});

describe("quest arrow for things to bring", () => {
  it("leads to ore, then to the anvil once you carry it, then back to the giver", async () => {
    const a = await player();
    const q = {
      id: "bram_iron", kind: "story" as const, title: "Iron for the stall", giver: "trader", text: "",
      objectives: [{ type: "bring" as const, def: "iron_ingot", count: 2 }], progress: [0], reward: { coins: 45 }, takenAt: Date.now(),
    };
    a.wr.quests.journalOf(a.room.sessionId)!.active.push(q);
    Object.assign(a.me(), { map: "crossroads", x: 600, y: 900 });
    a.room.send("questTrack", { id: "bram_iron" });
    await wait(500);
    expect((a.last("questTarget")!.msg as { label: string }).label).toBe("Mine iron ore");
    // Ore in the bags: now the anvil.
    const counts = (a.wr.inventory as unknown as { counts: Map<string, Map<string, number>> }).counts;
    counts.set(a.room.sessionId, new Map([["iron_ore", 2]]));
    await wait(1300);
    expect((a.last("questTarget")!.msg as { label: string }).label).toBe("Smelt iron bars at the anvil");
    // Bars made: back to Bram.
    counts.set(a.room.sessionId, new Map([["iron_ingot", 2]]));
    await wait(1300);
    expect((a.last("questTarget")!.msg as { label: string }).label).toContain("Return to");
    a.room.leave();
  });
});

describe("quest arrow through the server", () => {
  it("points at the hunting ground, through the right door from indoors, back to the giver when done, and off when asked", async () => {
    const a = await player();
    const q = {
      id: "marta_rats", kind: "story" as const, title: "Rats in the barley", giver: "innkeeper", text: "",
      objectives: [{ type: "kill" as const, monster: "field_rat" as const, count: 5 }], progress: [0], reward: { coins: 30 }, takenAt: Date.now(),
    };
    // Someone else's quest (not in your journal) can't be followed.
    a.room.send("questTrack", { id: "marta_rats" });
    await wait(200);
    expect(a.rejected()).toContain("quest not active");
    a.wr.quests.journalOf(a.room.sessionId)!.active.push(q);
    // In the inn: the arrow points at the inn's way out.
    Object.assign(a.me(), { map: "inn" });
    a.room.send("questTrack", { id: "marta_rats" });
    await wait(400);
    const indoors = a.last("questTarget")!.msg as { door: boolean; label: string; x: number; y: number };
    expect(indoors.door).toBe(true);
    expect(indoors.label).toContain("The Crossroads");
    // Outside: at the middle of the rats' field (not at any single rat).
    Object.assign(a.me(), { map: "crossroads", x: 600, y: 900 });
    await wait(1300);
    const field = SPAWNS.find((s) => s.id === "rats_fields")!;
    const out = a.last("questTarget")!.msg as { door: boolean; x: number; y: number };
    expect(out.door).toBe(false);
    expect(out.x).toBe(Math.round(((field.area.x0 + field.area.x1 + 1) / 2) * 16));
    // All five down: back to Marta (through the inn door).
    q.progress[0] = 5;
    await wait(1300);
    expect((a.last("questTarget")!.msg as { label: string }).label).toContain("Return to");
    // Arrow off.
    a.room.send("questTrack", { id: null });
    await wait(300);
    expect(a.last("questTarget")?.msg).toBeNull();
    a.room.leave();
  });
});
