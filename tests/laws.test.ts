import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, type Room } from "@colyseus/sdk";
import type { Server } from "@colyseus/core";
import { matchMaker } from "@colyseus/core";
import { DEFAULT_APPEARANCE, WORLD_ROOM, policyFor } from "@talesreach/shared";
import { createGameServer } from "../server/src/app.js";
import { openStore, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";

// The kingdoms' own laws at work in their lands (docs/WORLDS_AND_KINGDOMS.md).

const PORT = 2659;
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

describe("kingdom laws", () => {
  it("Thornmarch pays hunters, Emberfall pays for fire beasts, Verdance makes befriending easier — only in their own land", async () => {
    setAccountStore(liveStore);
    const { token } = await post("/guest", { dob: "1990-01-01" });
    await post("/profile", { name: "Lawful", appearance: DEFAULT_APPEARANCE }, token);
    const room: Room = await new Client(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
    await wait(300);
    const wr = matchMaker.getLocalRoomById(room.roomId) as unknown as WorldRoom;
    const sid = room.sessionId;
    const me = () => wr.state.players.get(sid)!;
    const accountId = (wr as unknown as { accountBySession: Map<string, { id: string }> }).accountBySession.get(sid)!.id;
    const coins = async () => (await liveStore.wallet(accountId)).coins;

    // In the Vale: no bounty.
    let before = await coins();
    await wr.laws.onKill("wild_boar", [sid]);
    expect(await coins()).toBe(before);

    // In Thornmarch (r_-5_1): the hunter's bounty.
    wr.ensureMap("r_-5_1");
    Object.assign(me(), { map: "r_-5_1" });
    before = await coins();
    await wr.laws.onKill("wild_boar", [sid]);
    expect(await coins()).toBe(before + Math.round((20 * policyFor("thornmarch", "huntBounty")) / 100));

    // In Emberfall (r_5_-4): fire beasts pay, boars don't.
    wr.ensureMap("r_5_-4");
    Object.assign(me(), { map: "r_5_-4" });
    before = await coins();
    await wr.laws.onKill("wild_boar", [sid]);
    expect(await coins()).toBe(before);
    await wr.laws.onKill("harpy", [sid]);
    expect(await coins()).toBe(before + policyFor("emberfall", "dragonWatch"));
    expect((await liveStore.economyLog(accountId)).some((e) => e.reason === "law:emberfall:harpy")).toBe(true);

    // Verdance's sanctuary helps befriending there and nowhere else.
    expect(wr.laws.befriendBonus(sid)).toBe(1);
    wr.ensureMap("r_-5_4");
    Object.assign(me(), { map: "r_-5_4" });
    expect(wr.laws.befriendBonus(sid)).toBeGreaterThan(1);
    room.leave();
  });
});
