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

  it("capital shops: Hammerfast's forge tithe, Gullhaven's fish market and harbour fee, Qasr Amber's trading post toll", async () => {
    setAccountStore(liveStore);
    const { token } = await post("/guest", { dob: "1990-01-01" });
    await post("/profile", { name: "Trader", appearance: DEFAULT_APPEARANCE }, token);
    const room: Room = await new Client(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
    const inbox: { type: string; msg: unknown }[] = [];
    room.onMessage("*", (type, msg) => inbox.push({ type: String(type), msg }));
    await wait(300);
    const wr = matchMaker.getLocalRoomById(room.roomId) as unknown as WorldRoom;
    const sid = room.sessionId;
    const me = () => wr.state.players.get(sid)!;
    const accountId = (wr as unknown as { accountBySession: Map<string, { id: string }> }).accountBySession.get(sid)!.id;
    await liveStore.reward(accountId, 500, "test");
    const stand = (k: string) => {
      const c = { frosthold: "r_0_-5", saltmere: "r_5_0", sunreach: "r_0_5" }[k]!;
      wr.ensureMap(c);
      const npc = wr.state.npcs.get(`cap_${k}_merchant`)!;
      Object.assign(me(), { map: c, x: npc.x, y: npc.y + 10 });
    };
    // Abuse: not from afar.
    room.send("buy", { vendor: "cap_frosthold", def: "iron_ore", qty: 1 });
    await wait(200);
    expect(inbox.some((m) => m.type === "rejected" && (m.msg as { reason: string }).reason === "too far")).toBe(true);
    // Hammerfast: ore is cheaper by the forge tithe.
    stand("frosthold");
    room.send("shopOpen", { vendor: "cap_frosthold" });
    await wait(250);
    const shop = [...inbox].reverse().find((m) => m.type === "shop")!.msg as { stock: { def: string; price: number }[] };
    const ore = shop.stock.find((s) => s.def === "iron_ore")!;
    expect(ore.price).toBe(Math.max(1, Math.round(5 * (1 - policyFor("frosthold", "forgeTithe") / 100))));
    // Gullhaven pays more for fish than the Vale's trader; the harbour keeps its fee.
    expect((wr as unknown as { vendors: { buyPrice(v: string, d: string): number } }).vendors.buyPrice("cap_saltmere", "cooked_fish")).toBeGreaterThan((wr as unknown as { vendors: { buyPrice(v: string, d: string): number } }).vendors.buyPrice("trader", "cooked_fish"));
    expect((wr as unknown as { vendors: { harbourShare(v: string, d: string, p: number): number } }).vendors.harbourShare("cap_saltmere", "raw_fish", 30)).toBeGreaterThan(0);
    expect((wr as unknown as { vendors: { harbourShare(v: string, d: string, p: number): number } }).vendors.harbourShare("trader", "raw_fish", 30)).toBe(0);
    // Qasr Amber's trading post is a real post with Sunreach's toll; Frosthold's has none.
    expect(wr.market.isPost("market_sunreach")).toBe(true);
    stand("sunreach");
    expect(wr.market.tollHere(sid)).toBe(policyFor("sunreach", "caravanToll"));
    stand("frosthold");
    expect(wr.market.tollHere(sid)).toBe(0);
    room.leave();
  });
});
