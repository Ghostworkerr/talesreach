import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, type Room } from "@colyseus/sdk";
import { DEFAULT_APPEARANCE, WORLD_ROOM, listingFee } from "@talesreach/shared";
import { matchMaker, type Server } from "@colyseus/core";
import { createGameServer } from "../server/src/app.js";
import { openStore, type AccountStore } from "../server/src/db/store.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";

// Task 3.1, through a real server: the trade window between two players and the Trading Post,
// with fake clients trying to cheat.
const PORT = 2611;
let server: Server;
let store: AccountStore;

beforeAll(async () => {
  store = (await openStore("")).store;
  server = createGameServer({ store, rateLimits: { general: 10_000, login: 10_000 } });
  await server.listen(PORT, "127.0.0.1");
});
afterAll(async () => {
  await server.gracefullyShutdown(false);
});

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let n = 0;
const NAMES = ["Ann", "Bea", "Cal", "Dov", "Eli", "Fay", "Gil", "Hal", "Ivy", "Jon"];

interface P {
  room: Room;
  pid: string;
  name: string;
  accountId: string;
  inbox: { type: string; msg: Record<string, unknown> }[];
}

async function post(path: string, body: unknown, token?: string) {
  const res = await fetch(`http://127.0.0.1:${PORT}/api${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return (await res.json()) as { token: string };
}

async function player(): Promise<P> {
  const { token } = await post("/guest", { dob: "1990-01-01" });
  await post("/profile", { name: `${NAMES[n % NAMES.length]}${"abcdefghij"[Math.floor(n / NAMES.length)]}`, appearance: DEFAULT_APPEARANCE }, token);
  n++;
  const room = await new Client(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
  const inbox: P["inbox"] = [];
  room.onMessage("*", (type, msg) => inbox.push({ type: String(type), msg: (msg ?? {}) as Record<string, unknown> }));
  await wait(200);
  const me = (room.state as { players: { get(id: string): { pid: string; name: string } } }).players.get(room.sessionId)!;
  const account = (await store.byToken(token))!;
  return { room, pid: me.pid, name: me.name, accountId: account.id, inbox };
}

const serverRoom = (p: P) => matchMaker.getLocalRoomById(p.room.roomId) as unknown as WorldRoom;
/** Put a player at a spot on the Crossroads (tests only: the real game walks you there). */
function place(p: P, x: number, y: number) {
  const sp = serverRoom(p).state.players.get(p.room.sessionId)!;
  sp.map = "crossroads";
  sp.x = x;
  sp.y = y;
}
const POST = { x: 59 * 16 + 8, y: 80 * 16 + 8 };
const last = (p: P, type: string) => [...p.inbox].reverse().find((m) => m.type === type)?.msg;
const rejected = (p: P) => p.inbox.filter((m) => m.type === "rejected").map((m) => m.msg.reason as string);

describe("trading through the server (task 3.1)", () => {
  it("two players trade: invite, offer, both accept — the swap happens once", async () => {
    const a = await player();
    const b = await player();
    await store.grantItems(a.accountId, [{ def: "iron_ore", qty: 4 }], "test");
    await store.grantItems(b.accountId, [{ def: "apple", qty: 2 }], "test");
    place(a, 1000, 1300);
    place(b, 1020, 1300);
    a.room.send("tradeInvite", { pid: b.pid });
    await wait(150);
    expect(last(b, "tradeAsk")).toMatchObject({ name: a.name });
    b.room.send("tradeRespond", { accept: true });
    await wait(150);
    expect(last(a, "trade")).toBeTruthy();
    const ore = (await store.inventory(a.accountId)).find((i) => i.def === "iron_ore")!;
    const apples = (await store.inventory(b.accountId)).find((i) => i.def === "apple")!;
    a.room.send("tradeOffer", { items: [ore.id], coins: 5 });
    b.room.send("tradeOffer", { items: [apples.id], coins: 0 });
    await wait(200);
    expect((last(b, "trade") as { them: { items: unknown[]; coins: number } }).them).toMatchObject({ coins: 5 });
    a.room.send("tradeAccept", {});
    await wait(100);
    // a changes the offer after accepting: both acceptances are cleared.
    a.room.send("tradeOffer", { items: [ore.id], coins: 1 });
    await wait(200);
    expect((last(b, "trade") as { me: { accepted: boolean }; them: { accepted: boolean } }).them.accepted).toBe(false);
    a.room.send("tradeAccept", {});
    b.room.send("tradeAccept", {});
    await wait(300);
    expect(last(a, "tradeDone")).toBeTruthy();
    expect((await store.inventory(b.accountId)).find((i) => i.id === ore.id)?.qty).toBe(4);
    expect((await store.inventory(a.accountId)).find((i) => i.id === apples.id)?.qty).toBe(apples.qty);
    // The window is closed: accepting again does nothing more.
    a.room.send("tradeAccept", {});
    await wait(100);
    expect(rejected(a)).toContain("not trading");
    await a.room.leave();
    await b.room.leave();
  });

  it("abuse: offering someone else's things, trading from afar, or with yourself is refused", async () => {
    const a = await player();
    const b = await player();
    const c = await player();
    await store.grantItems(c.accountId, [{ def: "iron_sword", qty: 1 }], "test");
    const cSword = (await store.inventory(c.accountId)).find((i) => i.def === "iron_sword")!;
    place(a, 1000, 1300);
    place(b, 1600, 1300);
    a.room.send("tradeInvite", { pid: b.pid });
    a.room.send("tradeInvite", { pid: a.pid });
    a.room.send("tradeInvite", { pid: "0123456789ab" });
    a.room.send("tradeOffer", { items: [], coins: 0 });
    await wait(200);
    expect(rejected(a)).toEqual(expect.arrayContaining(["too far", "player not found", "not trading"]));
    expect(last(b, "tradeAsk")).toBeUndefined();
    // Answering an invitation nobody sent.
    b.room.send("tradeRespond", { accept: true });
    await wait(100);
    expect(rejected(b)).toContain("no invitation");
    // Now close: open a window, then try to put c's sword on the table.
    place(b, 1020, 1300);
    a.room.send("tradeInvite", { pid: b.pid });
    await wait(100);
    b.room.send("tradeRespond", { accept: true });
    await wait(150);
    a.room.send("tradeOffer", { items: [cSword.id], coins: 0 });
    a.room.send("tradeOffer", { items: [], coins: 999_999 });
    await wait(200);
    expect(rejected(a)).toEqual(expect.arrayContaining(["not yours"]));
    a.room.send("tradeOffer", { items: [], coins: 40_000 });
    await wait(200);
    expect(rejected(a)).toContain("not enough coins");
    // Walking apart closes the window.
    place(b, 1600, 1300);
    await wait(1300);
    expect(last(a, "tradeClosed")).toBeTruthy();
    expect((await store.inventory(c.accountId)).find((i) => i.id === cSword.id)).toBeTruthy();
    for (const p of [a, b, c]) await p.room.leave();
  });

  it("the Trading Post: list, buy, order and collect — only when standing at it", async () => {
    const a = await player();
    const b = await player();
    await store.reward(b.accountId, 300, "test");
    await store.grantItems(a.accountId, [{ def: "wolf_pelt", qty: 1 }, { def: "iron_ore", qty: 3 }], "test");
    const pelt = (await store.inventory(a.accountId)).find((i) => i.def === "wolf_pelt")!;
    // From the other side of the map: refused.
    place(a, 300, 300);
    a.room.send("marketOpen", {});
    a.room.send("marketList", { id: pelt.id, price: 30 });
    await wait(200);
    expect(rejected(a).filter((r) => r === "too far").length).toBe(2);
    place(a, POST.x, POST.y + 20);
    place(b, POST.x + 16, POST.y + 20);
    const before = (await store.wallet(a.accountId)).coins;
    a.room.send("marketList", { id: pelt.id, price: 30 });
    await wait(300);
    expect((await store.wallet(a.accountId)).coins).toBe(before - listingFee(30));
    b.room.send("marketOpen", {});
    await wait(200);
    const view = last(b, "market") as { listings: { id: number; price: number; def: string }[] };
    const listing = view.listings.find((l) => l.def === "wolf_pelt")!;
    // A buyer can't name their own price.
    b.room.send("marketBuy", { listing: listing.id, price: 1 });
    await wait(200);
    expect(rejected(b)).toContain("the price changed");
    b.room.send("marketBuy", { listing: listing.id, price: 30 });
    await wait(300);
    expect((await store.inventory(b.accountId)).find((i) => i.id === pelt.id)).toBeTruthy();
    // b posts an order for ore; a fills it; b collects the parcel.
    b.room.send("orderPost", { def: "iron_ore", qty: 3, price: 5 });
    await wait(300);
    const order = (await store.marketView(a.accountId, Date.now())).orders.find((o) => o.def === "iron_ore")!;
    a.room.send("orderFill", { order: order.id, qty: 3 });
    await wait(300);
    expect((last(a, "marketDone") as { kind: string }).kind).toBe("filled");
    b.room.send("parcelCollect", {});
    await wait(300);
    expect((await store.inventory(b.accountId)).find((i) => i.def === "iron_ore" && /^b\d+$/.test(i.place))?.qty).toBe(3);
    await a.room.leave();
    await b.room.leave();
  });
});
