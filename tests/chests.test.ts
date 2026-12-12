import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, type Room } from "@colyseus/sdk";
import type { Server } from "@colyseus/core";
import { matchMaker } from "@colyseus/core";
import { DEFAULT_APPEARANCE, WORLD_ROOM, parseClientMessage } from "@talesreach/shared";
import { createGameServer } from "../server/src/app.js";
import { openStore, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";

// Seeded worlds: treasure chests in generated regions and dungeons (loot decided by the server).

const PORT = 2657;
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

describe("treasure chests", () => {
  it("abuse: a chest is only ever a name; the client can't say what's inside", () => {
    expect(parseClientMessage("interact", { target: "chest_1" }).ok).toBe(true);
    expect(parseClientMessage("interact", { target: "chest_1", coins: 999 }).ok).toBe(false);
    expect(parseClientMessage("interact", { target: "../chest" }).ok).toBe(false);
  });

  it("opening one gives server-decided, logged loot once a day; not from afar, not twice", async () => {
    setAccountStore(liveStore);
    const { token } = await post("/guest", { dob: "1990-01-01" });
    await post("/profile", { name: "Looter", appearance: DEFAULT_APPEARANCE }, token);
    const room: Room = await new Client(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
    const inbox: { type: string; msg: unknown }[] = [];
    room.onMessage("*", (type, msg) => inbox.push({ type: String(type), msg }));
    await wait(300);
    const wr = matchMaker.getLocalRoomById(room.roomId) as unknown as WorldRoom;
    const me = () => wr.state.players.get(room.sessionId)!;
    const accountId = (wr as unknown as { accountBySession: Map<string, { id: string }> }).accountBySession.get(room.sessionId)!.id;
    const rejected = () => inbox.filter((m) => m.type === "rejected").map((m) => (m.msg as { reason: string }).reason);
    const map = wr.ensureMap("r_-2_0")!;
    const chest = map.points.find((p) => p.name === "chest_1")!;
    Object.assign(me(), { map: "r_-2_0", x: chest.x + 120, y: chest.y });
    room.send("interact", { target: "chest_1" });
    await wait(200);
    expect(rejected()).toContain("too far");
    const before = (await liveStore.wallet(accountId)).coins;
    Object.assign(me(), { x: chest.x, y: chest.y + 10 });
    room.send("interact", { target: "chest_1" });
    room.send("interact", { target: "chest_1" });
    await wait(400);
    const loot = inbox.find((m) => m.type === "chestLoot")?.msg as { coins: number };
    expect(loot?.coins).toBeGreaterThan(0);
    expect((await liveStore.wallet(accountId)).coins).toBe(before + loot.coins);
    expect((await liveStore.economyLog(accountId)).filter((e) => e.reason === "chest:r_-2_0:chest_1")).toHaveLength(1);
    room.send("interact", { target: "chest_1" });
    await wait(200);
    expect(rejected().some((r) => r === "chest empty" || r === "busy")).toBe(true);
    expect(inbox.filter((m) => m.type === "chestLoot")).toHaveLength(1);
    room.leave();
  });
});
