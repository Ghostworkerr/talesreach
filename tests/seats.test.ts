import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, type Room } from "@colyseus/sdk";
import type { Server } from "@colyseus/core";
import { matchMaker } from "@colyseus/core";
import { DEFAULT_APPEARANCE, SEAT_TYPES, WORLD_ROOM, parseClientMessage } from "@talesreach/shared";
import { loadMap } from "../server/src/world/maps.js";
import { createGameServer } from "../server/src/app.js";
import { openStore, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";

// Owner request: chairs, pews, beds and campfires you can really sit on / lie in.

const inn = loadMap("inn");
const seats = inn.points.filter((p) => (SEAT_TYPES as readonly string[]).includes(p.type));

describe("seats on the maps", () => {
  it("the inn, chapel and cottages have chairs and beds marked as seats", () => {
    expect(seats.filter((p) => p.type !== "bed").length).toBeGreaterThan(10);
    expect(seats.some((p) => p.type === "bed")).toBe(true);
    expect(loadMap("chapel").points.filter((p) => p.type === "seat_n").length).toBeGreaterThan(10);
    expect(loadMap("house").points.some((p) => p.type === "bed")).toBe(true);
  });

  it("abuse: the sit message only takes a seat name", () => {
    expect(parseClientMessage("sit", { target: "seat_3_4" }).ok).toBe(true);
    expect(parseClientMessage("sit", { target: "seat_3_4", x: 5, y: 5 }).ok).toBe(false);
    expect(parseClientMessage("sit", { target: "../../etc" }).ok).toBe(false);
    expect(parseClientMessage("sit", { target: "x".repeat(41) }).ok).toBe(false);
    expect(parseClientMessage("stand", { now: true }).ok).toBe(false);
  });
});

const PORT = 2617;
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
  await post("/profile", { name: `Sitter${"abcdefgh"[n++]}`, appearance: DEFAULT_APPEARANCE }, token);
  const room: Room = await new Client(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
  const inbox: { type: string; msg: Record<string, unknown> }[] = [];
  room.onMessage("*", (type, msg) => inbox.push({ type: String(type), msg: (msg ?? {}) as Record<string, unknown> }));
  await wait(200);
  const wr = matchMaker.getLocalRoomById(room.roomId) as unknown as WorldRoom;
  const me = () => wr.state.players.get(room.sessionId)!;
  return { room, wr, me, rejected: () => inbox.filter((m) => m.type === "rejected").map((m) => m.msg.reason as string) };
}

describe("sitting through the server", () => {
  it("sit on a chair (only when close, one per chair), stand by stepping; lie in bed; sit by a fire; resting mends", async () => {
    const a = await player();
    const b = await player();
    const chair = seats.find((p) => p.type === "seat_s")!;
    // From across the room: refused. A made-up seat: refused.
    Object.assign(a.me(), { map: "inn", x: chair.x + 60, y: chair.y });
    a.room.send("sit", { target: chair.name });
    a.room.send("sit", { target: "seat_999_999" });
    await wait(200);
    expect(a.rejected()).toEqual(["too far", "no seat"]);
    // Close by: you're moved onto the chair and sit.
    Object.assign(a.me(), { x: chair.x + 12, y: chair.y + 12 });
    a.wr.combat!.debugPlayer(a.room.sessionId)!.stamina = 10;
    a.room.send("sit", { target: chair.name });
    await wait(200);
    expect(a.me().action).toBe("sitting");
    expect(Math.abs(a.me().x - chair.x)).toBeLessThan(2);
    // Someone else can't sit on your lap.
    Object.assign(b.me(), { map: "inn", x: chair.x + 10, y: chair.y + 10 });
    b.room.send("sit", { target: chair.name });
    await wait(200);
    expect(b.rejected()).toContain("seat taken");
    // Resting gives stamina back faster than standing about.
    await wait(1300);
    expect(a.wr.combat!.debugPlayer(a.room.sessionId)!.stamina).toBeGreaterThan(14);
    // A step stands you up.
    a.room.send("input", { seq: a.me().ack + 1, x: 1, y: 0 });
    await wait(200);
    expect(a.me().action).toBe("");
    // Now the chair is free for b.
    b.room.send("sit", { target: chair.name });
    await wait(200);
    expect(b.me().action).toBe("sitting");
    // A bed: lie down.
    const bed = seats.find((p) => p.type === "bed")!;
    Object.assign(a.me(), { x: bed.x + 14, y: bed.y + 10 });
    a.room.send("sit", { target: bed.name });
    await wait(200);
    expect(a.me().action).toBe("lying");
    // Getting hit gets you up.
    a.wr.combat!.debugPlayer(a.room.sessionId)!.hp -= 10;
    a.me().hp -= 10;
    await wait(1200);
    expect(a.me().action).toBe("");
    await a.room.leave();
    await b.room.leave();
  });

  it("sit by a campfire out in the Crossroads", async () => {
    const p = await player();
    const fire = loadMap("crossroads").points.find((pt) => pt.type === "campfire")!;
    Object.assign(p.me(), { map: "crossroads", x: fire.x + 20, y: fire.y + 4 });
    p.room.send("sit", { target: fire.name });
    await wait(200);
    expect(p.me().action, JSON.stringify(p.rejected())).toBe("sittingFire");
    expect(p.me().faceX).toBeLessThan(0); // facing the fire, to the west
    await p.room.leave();
  });
});
