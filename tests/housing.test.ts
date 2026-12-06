import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, type Room } from "@colyseus/sdk";
import type { Server } from "@colyseus/core";
import { matchMaker } from "@colyseus/core";
import {
  DEFAULT_APPEARANCE, HOUSE_PLOTS, HOUSE_PRICE, HOUSE_UPKEEP, HOUSE_WEEK_MS, STRONGBOX_MAX, WORLD_ROOM, doorAt, houseLets, parseClientMessage, upkeepWeeks,
} from "@talesreach/shared";
import { loadMap } from "../server/src/world/maps.js";
import { createGameServer } from "../server/src/app.js";
import { openStore, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";

// Task 3.6b: houses in the Hearthside Ward — buying, private interiors, visitors, the strongbox and upkeep.

const ward = loadMap("ward");
const house = loadMap("house");

describe("housing rules and the ward map", () => {
  it("the ward has a door, a front step and a name sign for every plot, and a gate back to Millbrook", () => {
    for (let n = 1; n <= HOUSE_PLOTS; n++) {
      const door = ward.zones.find((z) => z.name === `plot_door_${n}`);
      expect(door?.props.to, `plot ${n}`).toBe("house");
      const front = ward.points.find((p) => p.name === `plot_${n}_front`)!;
      expect(front, `plot ${n} front`).toBeDefined();
      expect(doorAt(ward, front.x, front.y)).toBeUndefined();
      expect(ward.points.some((p) => p.name === `plot_${n}_sign`)).toBe(true);
    }
    expect(ward.zones.some((z) => z.type === "door" && z.props.to === "millbrook")).toBe(true);
    expect(house.points.some((p) => p.name === "house_entry")).toBe(true);
    expect(house.points.some((p) => p.type === "strongbox")).toBe(true);
    expect(loadMap("millbrook").zones.some((z) => z.type === "door" && z.props.to === "ward")).toBe(true);
  });

  it("who may walk in", () => {
    expect(houseLets("private", { owner: true, sameGuild: false })).toBe(true);
    expect(houseLets("private", { owner: false, sameGuild: true })).toBe(false);
    expect(houseLets("guild", { owner: false, sameGuild: true })).toBe(true);
    expect(houseLets("guild", { owner: false, sameGuild: false })).toBe(false);
    expect(houseLets("everyone", { owner: false, sameGuild: false })).toBe(true);
    expect(upkeepWeeks(HOUSE_UPKEEP * 3 + 1)).toBe(3);
  });

  it("abuse: house messages reject bad plots, amounts and extra fields", () => {
    for (const plot of [0, HOUSE_PLOTS + 1, 1.5, "1", -3]) expect(parseClientMessage("houseBuy", { plot }).ok).toBe(false);
    expect(parseClientMessage("houseBuy", { plot: 3 }).ok).toBe(true);
    expect(parseClientMessage("houseBuy", { plot: 3, price: 1 }).ok).toBe(false);
    for (const coins of [0, -5, STRONGBOX_MAX + 1, 2.5, "10"]) expect(parseClientMessage("houseDeposit", { coins }).ok).toBe(false);
    expect(parseClientMessage("houseWithdraw", { coins: 10 }).ok).toBe(true);
    expect(parseClientMessage("houseAccess", { access: "anyone" }).ok).toBe(false);
    expect(parseClientMessage("houseAdmit", { pid: "<script>" }).ok).toBe(false);
    expect(parseClientMessage("houseWake", { free: true }).ok).toBe(false);
    expect(parseClientMessage("houseAbandon", {}).ok).toBe(true);
  });
});

describe("the house ledger (store)", () => {
  it("buying, the strongbox, upkeep, going dormant, waking and giving up — every coin logged, nothing duplicated", async () => {
    const store = (await openStore("")).store;
    const a = await store.createGuest("1990-01-01");
    const b = await store.createGuest("1990-01-01");
    const id = a.account.id;
    expect(await store.buyHouse(id, 1, HOUSE_PRICE, 0)).toBe("poor");
    await store.reward(id, 1000, "test");
    await store.reward(b.account.id, 1000, "test");
    const start = (await store.wallet(id))!.coins;
    expect(await store.buyHouse(id, 1, HOUSE_PRICE, Date.now() + HOUSE_WEEK_MS)).toBe("ok");
    expect(await store.buyHouse(id, 2, HOUSE_PRICE, 0)).toBe("has one");
    expect(await store.buyHouse(b.account.id, 1, HOUSE_PRICE, 0)).toBe("taken");
    expect((await store.wallet(id))!.coins).toBe(start - HOUSE_PRICE);
    // Strongbox: in and out, never more than you have or it holds.
    expect(await store.strongbox(id, 100, STRONGBOX_MAX)).toBe("ok");
    expect(await store.strongbox(id, -101, STRONGBOX_MAX)).toBe("empty");
    expect(await store.strongbox(id, 10_000, STRONGBOX_MAX)).toBe("poor");
    expect(await store.strongbox(id, -40, STRONGBOX_MAX)).toBe("ok");
    expect(await store.strongbox(b.account.id, 5, STRONGBOX_MAX)).toBe("none");
    expect((await store.houses())[0]!.strongbox).toBe(60);
    expect((await store.wallet(id))!.coins).toBe(start - HOUSE_PRICE - 60);
    // Not due yet; then due: paid from the strongbox, twice; then dry: dormant.
    const now = Date.now();
    expect(await store.chargeUpkeep(1, HOUSE_UPKEEP, now, HOUSE_WEEK_MS)).toBe("not due");
    const later = now + HOUSE_WEEK_MS + 1;
    expect(await store.chargeUpkeep(1, HOUSE_UPKEEP, later, HOUSE_WEEK_MS)).toBe("paid");
    expect(await store.chargeUpkeep(1, HOUSE_UPKEEP, later + HOUSE_WEEK_MS, HOUSE_WEEK_MS)).toBe("paid");
    expect(await store.chargeUpkeep(1, HOUSE_UPKEEP, later + 2 * HOUSE_WEEK_MS, HOUSE_WEEK_MS)).toBe("dormant");
    expect((await store.houses())[0]).toMatchObject({ dormant: true, strongbox: 10 });
    // Wake it from the purse.
    expect(await store.wakeHouse(id, HOUSE_UPKEEP, now, HOUSE_WEEK_MS)).toBe("ok");
    expect(await store.wakeHouse(id, HOUSE_UPKEEP, now, HOUSE_WEEK_MS)).toBe("awake");
    // Give it up: the refund plus the strongbox comes back; the plot is free again.
    const before = (await store.wallet(id))!.coins;
    expect(await store.abandonHouse(id, 200)).toBe(210);
    expect((await store.wallet(id))!.coins).toBe(before + 210);
    expect(await store.houses()).toEqual([]);
    expect(await store.abandonHouse(id, 200)).toBeNull();
    const reasons = (await store.economyLog(id)).map((e) => e.reason);
    for (const r of ["house_buy:1", "strongbox_in", "strongbox_out", "house_wake", "house_abandon:1"]) expect(reasons).toContain(r);
    const log = (await store.houseLog(1)).map((e) => e.reason);
    expect(log).toEqual(["bought", "deposit", "withdraw", "upkeep", "upkeep", "dormant", "woken", "abandoned"]);
    // Coins in = coins out: purse + strongbox only ever changed by logged amounts.
    const total = (await store.economyLog(id)).reduce((s, e) => s + e.coinsDelta, 0);
    expect(total).toBe((await store.wallet(id))!.coins);
  });

  it("a house dormant for a long time is freed, and its strongbox goes back to the owner", async () => {
    const store = (await openStore("")).store;
    const a = await store.createGuest("1990-01-01");
    await store.reward(a.account.id, 1000, "test");
    await store.buyHouse(a.account.id, 4, HOUSE_PRICE, 1000);
    await store.strongbox(a.account.id, 10, STRONGBOX_MAX);
    expect(await store.chargeUpkeep(4, HOUSE_UPKEEP, 2000, HOUSE_WEEK_MS)).toBe("dormant");
    expect(await store.releaseDormant(500)).toEqual([]);
    const coins = (await store.wallet(a.account.id))!.coins;
    expect(await store.releaseDormant(5000)).toEqual([4]);
    expect((await store.wallet(a.account.id))!.coins).toBe(coins + 10);
    expect(await store.houses()).toEqual([]);
  });
});

// Through a real server.
const PORT = 2616;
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
  await post("/profile", { name: `Hearth${"abcdefgh"[n++]}`, appearance: DEFAULT_APPEARANCE }, token);
  const room: Room = await new Client(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
  const inbox: { type: string; msg: Record<string, unknown> }[] = [];
  room.onMessage("*", (type, msg) => inbox.push({ type: String(type), msg: (msg ?? {}) as Record<string, unknown> }));
  await wait(200);
  const wr = matchMaker.getLocalRoomById(room.roomId) as unknown as WorldRoom;
  const me = () => wr.state.players.get(room.sessionId)!;
  const accountId = (wr as unknown as { accountBySession: Map<string, { id: string }> }).accountBySession.get(room.sessionId)!.id;
  return {
    room, inbox, wr, me, accountId,
    rejected: () => inbox.filter((m) => m.type === "rejected").map((m) => m.msg.reason as string),
    got: (type: string) => inbox.filter((m) => m.type === type).map((m) => m.msg),
  };
}
type P = Awaited<ReturnType<typeof player>>;
const front = (plot: number) => ward.points.find((p) => p.name === `plot_${plot}_front`)!;
/** Stand on the street below a cottage and step north into its door. */
async function knock(p: P, plot: number) {
  const door = ward.zones.find((z) => z.name === `plot_door_${plot}`)!;
  Object.assign(p.me(), { map: "ward", x: door.x + door.width / 2, y: door.y + door.height + 2 });
  for (let i = 0; i < 6 && p.me().map === "ward" && p.me().y > door.y; i++) {
    p.room.send("input", { seq: p.me().ack + 1, x: 0, y: -1 });
    await wait(80);
  }
  await wait(200);
}
async function leaveHouse(p: P) {
  const exit = house.zones.find((z) => z.type === "door")!;
  Object.assign(p.me(), { x: exit.x + exit.width / 2, y: exit.y - 2 });
  for (let i = 0; i < 6 && p.me().map === "house"; i++) {
    p.room.send("input", { seq: p.me().ack + 1, x: 0, y: 1 });
    await wait(80);
  }
  await wait(150);
}

describe("houses through the server (task 3.6b)", () => {
  it("buy a house at its door; walk in; strongbox at home only; visitors knock and are let in; private homes stay private", async () => {
    const owner = await player();
    const guest = await player();
    const stranger = await player();
    // Buying from the other side of the world is refused.
    owner.room.send("houseBuy", { plot: 3 });
    await wait(150);
    expect(owner.rejected()).toContain("too far");
    // The door of a house for sale says so.
    await knock(owner, 3);
    expect(owner.me().map).toBe("ward");
    expect(owner.got("houseDoor").at(-1)).toMatchObject({ plot: 3, status: "for sale", price: HOUSE_PRICE });
    // Too poor first, then with coins.
    owner.room.send("houseBuy", { plot: 3 });
    await wait(200);
    expect(owner.rejected()).toContain("not enough coins");
    await liveStore.reward(owner.accountId, 1000, "test");
    owner.room.send("houseBuy", { plot: 3 });
    await wait(300);
    expect(owner.got("houseBought").at(-1)).toMatchObject({ plot: 3 });
    expect((owner.got("house").at(-1)!.mine as { plot: number }).plot).toBe(3);
    // A second one is refused, and so is someone else buying this one.
    Object.assign(owner.me(), { x: front(4).x, y: front(4).y });
    owner.room.send("houseBuy", { plot: 4 });
    await liveStore.reward(guest.accountId, 1000, "test");
    Object.assign(guest.me(), { map: "ward", x: front(3).x, y: front(3).y });
    guest.room.send("houseBuy", { plot: 3 });
    await wait(300);
    expect(owner.rejected()).toContain("already own a house");
    expect(guest.rejected()).toContain("already sold");
    // The strongbox only works at home.
    owner.room.send("houseDeposit", { coins: 100 });
    await wait(200);
    expect(owner.rejected()).toContain("not at home");
    await knock(owner, 3);
    expect(owner.me().map).toBe("house");
    expect(owner.wr.housing.instance(owner.room.sessionId)).toBe(3);
    owner.room.send("houseDeposit", { coins: 100 });
    await wait(250);
    owner.room.send("houseWithdraw", { coins: 500 });
    await wait(250);
    expect(owner.rejected()).toContain("strongbox short");
    expect((owner.got("house").at(-1)!.mine as { strongbox: number }).strongbox).toBe(100);
    // A guest walks into the door: locked, they stay outside; the owner hears the knock.
    await knock(guest, 3);
    expect(guest.me().map).toBe("ward");
    expect(guest.got("houseDoor").at(-1)).toMatchObject({ status: "locked" });
    const heard = owner.got("knock").at(-1);
    expect(heard).toMatchObject({ pid: guest.me().pid, plot: 3 });
    // Only the owner can let people in; a stranger trying is refused.
    stranger.room.send("houseAdmit", { pid: guest.me().pid });
    await wait(150);
    expect(stranger.rejected()).toContain("no house");
    owner.room.send("houseAdmit", { pid: guest.me().pid });
    await wait(300);
    expect(guest.me().map).toBe("house");
    expect(guest.wr.housing.instance(guest.room.sessionId)).toBe(3);
    // The stranger can't get in while the house is private.
    await knock(stranger, 3);
    expect(stranger.me().map).toBe("ward");
    // Open to everyone: they walk straight in. Back to private: the stranger is shown out, the invited guest stays.
    owner.room.send("houseAccess", { access: "everyone" });
    await wait(200);
    await knock(stranger, 3);
    expect(stranger.me().map).toBe("house");
    owner.room.send("houseAccess", { access: "private" });
    await wait(300);
    expect(stranger.me().map).toBe("ward");
    expect(guest.me().map).toBe("house");
    // Leaving the house puts you on its own front step.
    await leaveHouse(guest);
    expect(guest.me().map).toBe("ward");
    expect(Math.hypot(guest.me().x - front(3).x, guest.me().y - front(3).y)).toBeLessThan(20);
    for (const p of [owner, guest, stranger]) await p.room.leave();
  });

  it("homes are private copies: people in different houses at the same spot never see or hear each other", async () => {
    const a = await player();
    const b = await player();
    for (const [p, plot] of [[a, 5], [b, 6]] as const) {
      await liveStore.reward(p.accountId, 1000, "test");
      Object.assign(p.me(), { map: "ward", x: front(plot).x, y: front(plot).y });
      p.room.send("houseBuy", { plot });
      await wait(300);
      await knock(p, plot);
      expect(p.me().map).toBe("house");
    }
    // Same room layout, same spot — different houses.
    Object.assign(a.me(), { x: 120, y: 90 });
    Object.assign(b.me(), { x: 124, y: 90 });
    await wait(600);
    const bSees = b.room.state.players as unknown as Map<string, unknown>;
    expect(bSees.has(a.room.sessionId)).toBe(false);
    a.room.send("chat", { channel: "local", text: "hello neighbour" });
    await wait(250);
    expect(b.got("chat").some((m) => m.text === "hello neighbour")).toBe(false);
    // Giving a house up: everyone goes outside and the refund comes back.
    a.room.send("houseAbandon", {});
    await wait(300);
    expect(a.me().map).toBe("ward");
    expect(a.got("houseGone").at(-1)).toMatchObject({ plot: 5 });
    expect((await liveStore.houses()).map((h) => h.plot).sort((x, y) => x - y)).toEqual([3, 6]);
    await a.room.leave();
    await b.room.leave();
  });

  it("abuse: a forged door or a dormant house never lets anyone in", async () => {
    const p = await player();
    // Standing on the house map without having come through a door: alone in an empty instance.
    Object.assign(p.me(), { map: "house", x: 120, y: 90 });
    expect(p.wr.housing.where(p.room.sessionId, "house")).toBe("house#0");
    p.room.send("houseDeposit", { coins: 10 });
    await wait(150);
    expect(p.rejected()).toContain("no house");
    // House 6's owner (previous test) let it go dormant: nobody gets in, the owner is offered to wake it.
    const plot6 = (await liveStore.houses()).find((h) => h.plot === 6)!;
    await liveStore.chargeUpkeep(6, HOUSE_UPKEEP, plot6.paidUntil + 1, HOUSE_WEEK_MS);
    await p.wr.housing.load();
    await knock(p, 6);
    expect(p.me().map).toBe("ward");
    expect(p.got("houseDoor").at(-1)).toMatchObject({ plot: 6, status: "dormant" });
    await p.room.leave();
  });
});
