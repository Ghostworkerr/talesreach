import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, type Room } from "@colyseus/sdk";
import type { Server } from "@colyseus/core";
import { matchMaker } from "@colyseus/core";
import { DEFAULT_APPEARANCE, FURNITURE, HOUSE_PRICE, HOUSE_WEEK_MS, ITEMS, RECIPES, RESTED_BONUS, WORLD_ROOM, parseClientMessage, type ItemView } from "@talesreach/shared";
import { loadMap } from "../server/src/world/maps.js";
import { VENDOR_DEFS as VENDORS } from "../server/src/world/vendors.js";
import { planChestPut, planChestTake, planMoveOut, planPickup, planPlace } from "../server/src/db/home.js";
import { createGameServer } from "../server/src/app.js";
import { openStore, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";

// Task 3.6c: build mode, furniture, the house chest, Rested and the Homeward charm.

const house = loadMap("house");
const item = (id: string, def: string, place: string, qty = 1): ItemView => ({ id, def, qty, dur: 0, place });
const A = "acc";
const U = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

describe("furniture rules", () => {
  it("every piece is a furniture item you can make or buy, and its art fits its size", () => {
    const sold = new Set(Object.values(VENDORS).flatMap((v) => Object.keys(v.stock)));
    for (const [def, piece] of Object.entries(FURNITURE)) {
      expect(ITEMS[def]?.kind, def).toBe("furniture");
      expect(piece.frames.length, def).toBe(piece.w * piece.h);
      expect(RECIPES.some((r) => r.output.def === def) || sold.has(def), def).toBe(true);
    }
    expect(sold.has("homeward_charm")).toBe(true);
  });

  it("the cottage has room to build: a big bare floor", () => {
    let open = 0;
    for (let i = 0; i < house.grid.blocked.length; i++) if (!house.grid.blocked[i]) open++;
    expect(open).toBeGreaterThan(100);
  });

  it("placing moves the item (a stack is split, both halves logged); nothing appears from nowhere", () => {
    const have = [item(U(1), "wooden_chair", "b0", 3), item(U(2), "apple", "b1", 4)];
    const r = planPlace(A, have, U(1), 5, 6, () => true);
    expect(r.result).toBe("ok");
    if (r.result !== "ok") return;
    expect(r.plan.ops).toEqual(expect.arrayContaining([{ k: "qty", id: U(1), qty: 2 }, expect.objectContaining({ k: "create", def: "wooden_chair", qty: 1, place: "home:5,6" })]));
    expect(r.plan.itemLog.reduce((s, l) => s + l.qtyDelta, 0)).toBe(0);
    expect(planPlace(A, have, U(2), 5, 6, () => true).result).toBe("not furniture");
    expect(planPlace(A, have, U(1), 5, 6, () => false).result).toBe("blocked");
    expect(planPlace(A, [item(U(1), "wooden_chair", "home:1,1")], U(1), 5, 6, () => true).result).toBe("missing");
  });

  it("pick up, the chest, and moving out", () => {
    const have = [item(U(1), "storage_chest", "home:4,4"), item(U(2), "apple", "hchest:0", 4), item(U(3), "wooden_chair", "home:6,6")];
    expect(planPickup(A, have, U(1)).result).toBe("chest not empty");
    expect(planPickup(A, have, U(3)).result).toBe("ok");
    expect(planChestTake(A, have, U(2)).result).toBe("ok");
    expect(planChestTake(A, have, U(3)).result).toBe("missing");
    expect(planChestPut(A, [item(U(4), "apple", "b0")], U(4)).result).toBe("ok");
    const full = Array.from({ length: 30 }, (_, n) => item(`x${n}`, "apple", `hchest:${n}`));
    expect(planChestPut(A, [...full, item(U(4), "apple", "b0")], U(4)).result).toBe("chest full");
    const out = planMoveOut(A, have, "parcel");
    expect(out.result === "ok" && out.plan.ops.length).toBe(3);
  });

  it("abuse: build and chest messages only take your item and a tile", () => {
    expect(parseClientMessage("furniturePlace", { item: U(1), x: 5, y: 6 }).ok).toBe(true);
    expect(parseClientMessage("furniturePlace", { item: U(1), x: -1, y: 6 }).ok).toBe(false);
    expect(parseClientMessage("furniturePlace", { item: U(1), x: 5.5, y: 6 }).ok).toBe(false);
    expect(parseClientMessage("furniturePlace", { item: U(1), x: 5, y: 6, plot: 3 }).ok).toBe(false);
    expect(parseClientMessage("furniturePlace", { item: "chair", x: 5, y: 6 }).ok).toBe(false);
    expect(parseClientMessage("furniturePickup", { id: "fu_12" }).ok).toBe(true);
    expect(parseClientMessage("furniturePickup", { id: U(1) }).ok).toBe(false);
    expect(parseClientMessage("chestPut", { item: U(1), qty: 99 }).ok).toBe(false);
    expect(parseClientMessage("chestOpen", { plot: 1 }).ok).toBe(false);
  });
});

const PORT = 2620;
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
  await post("/profile", { name: `Homer${"abcdefgh"[n++]}`, appearance: DEFAULT_APPEARANCE }, token);
  const room: Room = await new Client(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
  const inbox: { type: string; msg: Record<string, unknown> }[] = [];
  room.onMessage("*", (type, msg) => inbox.push({ type: String(type), msg: (msg ?? {}) as Record<string, unknown> }));
  await wait(200);
  const wr = matchMaker.getLocalRoomById(room.roomId) as unknown as WorldRoom;
  const me = () => wr.state.players.get(room.sessionId)!;
  const accountId = (wr as unknown as { accountBySession: Map<string, { id: string }> }).accountBySession.get(room.sessionId)!.id;
  const bag = async () => (await liveStore.inventory(accountId)).filter((i) => /^b\d+$/.test(i.place));
  const find = async (def: string) => (await liveStore.inventory(accountId)).find((i) => i.def === def && /^b\d+$/.test(i.place))!;
  return {
    room, inbox, wr, me, accountId, bag, find,
    rejected: () => inbox.filter((m) => m.type === "rejected").map((m) => m.msg.reason as string),
    got: (type: string) => inbox.filter((m) => m.type === type).map((m) => m.msg),
  };
}
const furnitureIn = (wr: WorldRoom, plot: number) => {
  const out: { key: string; def: string; x: number; y: number }[] = [];
  wr.state.furniture.forEach((f, key) => f.inst === plot && out.push({ key, def: f.def, x: f.x / 16, y: f.y / 16 }));
  return out;
};

describe("a home through the server (task 3.6c)", () => {
  it("the charm takes you home; place, sit, chest, trophies, Rested; others can't build; moving out keeps everything", async () => {
    const owner = await player();
    const other = await player();
    await liveStore.reward(owner.accountId, HOUSE_PRICE, "test");
    expect(await liveStore.buyHouse(owner.accountId, 3, HOUSE_PRICE, Date.now() + HOUSE_WEEK_MS)).toBe("ok");
    await owner.wr.housing.load();
    await liveStore.grantItems(owner.accountId, [
      { def: "homeward_charm", qty: 1 }, { def: "wooden_chair", qty: 2 }, { def: "wooden_table", qty: 1 },
      { def: "storage_chest", qty: 1 }, { def: "troll_club", qty: 1 }, { def: "apple", qty: 3 },
    ], "test");
    await liveStore.grantItems(other.accountId, [{ def: "homeward_charm", qty: 1 }, { def: "wooden_chair", qty: 1 }], "test");

    // No house: the charm does nothing. With one: a glow, then home.
    other.room.send("useItem", { id: (await other.find("homeward_charm")).id });
    await wait(200);
    expect(other.rejected()).toContain("no house");
    Object.assign(owner.me(), { map: "crossroads", x: 1000, y: 1100 });
    owner.room.send("useItem", { id: (await owner.find("homeward_charm")).id });
    await wait(3500);
    expect(owner.me().map).toBe("house");
    expect(owner.wr.housing.atHome(owner.room.sessionId)).toBe(3);
    // The "you're home" note comes with the next once-a-second update (slower when every test runs at once).
    for (let i = 0; i < 30 && owner.got("atHome").at(-1)?.home !== true; i++) await wait(100);
    expect(owner.got("atHome").at(-1)).toEqual({ home: true, shared: false });
    // Straight away again: it needs a rest.
    owner.room.send("useItem", { id: (await owner.find("homeward_charm")).id });
    await wait(200);
    expect(owner.got("homewardWait").length).toBe(1);

    // Place a chair (one of the stack of two).
    const chairs = await owner.find("wooden_chair");
    owner.room.send("furniturePlace", { item: chairs.id, x: 6, y: 7 });
    await wait(300);
    expect(furnitureIn(owner.wr, 3)).toEqual([expect.objectContaining({ def: "wooden_chair", x: 6, y: 7 })]);
    expect((await owner.find("wooden_chair")).qty).toBe(1);
    expect((await liveStore.itemLog(owner.accountId)).some((l) => l.reason === "placed:home:6,7")).toBe(true);
    // Not on walls, not on the chair, not in the doorway.
    for (const [x, y] of [[0, 0], [6, 7], [11, 10], [11, 9]]) {
      owner.room.send("furniturePlace", { item: (await owner.find("wooden_chair")).id, x, y });
      await wait(150);
    }
    expect(owner.rejected().filter((r) => r === "can't place there").length).toBe(4);
    // A table blocks walking in this house only.
    owner.room.send("furniturePlace", { item: (await owner.find("wooden_table")).id, x: 9, y: 7 });
    await wait(300);
    const grid = owner.wr.home.gridFor(owner.room.sessionId, "house")!;
    expect(grid.blocked[7 * grid.width + 10]).toBe(1);
    expect(house.grid.blocked[7 * grid.width + 10]).toBe(0);
    // A trophy on the wall face.
    owner.room.send("furniturePlace", { item: (await owner.find("troll_club")).id, x: 6, y: 3 });
    await wait(300);
    expect(furnitureIn(owner.wr, 3).some((f) => f.def === "troll_club" && f.y === 3)).toBe(true);

    // Sit on the placed chair.
    const chair = furnitureIn(owner.wr, 3).find((f) => f.def === "wooden_chair")!;
    Object.assign(owner.me(), { x: chair.x * 16 + 8, y: chair.y * 16 + 26 });
    owner.room.send("sit", { target: chair.key });
    await wait(200);
    expect(owner.me().action).toBe("sitting");
    owner.room.send("input", { seq: owner.me().ack + 1, x: 0, y: 1 });
    await wait(150);

    // The chest: needs a storage barrel, and you by it.
    owner.room.send("chestOpen", {});
    await wait(150);
    expect(owner.rejected()).toContain("no chest here");
    owner.room.send("furniturePlace", { item: (await owner.find("storage_chest")).id, x: 14, y: 6 });
    await wait(300);
    Object.assign(owner.me(), { x: 14 * 16 + 8, y: 8 * 16 });
    const apple = await owner.find("apple");
    owner.room.send("chestPut", { item: apple.id });
    await wait(300);
    expect((await liveStore.inventory(owner.accountId)).find((i) => i.id === apple.id)?.place).toBe("hchest:0");
    expect(owner.got("houseChest").at(-1)).toMatchObject({ items: [expect.objectContaining({ def: "apple" })] });
    // The barrel won't be picked up while full.
    const barrel = furnitureIn(owner.wr, 3).find((f) => f.def === "storage_chest")!;
    owner.room.send("furniturePickup", { id: barrel.key });
    await wait(300);
    expect(owner.rejected()).toContain("chest not empty");
    owner.room.send("chestTake", { item: apple.id });
    await wait(300);
    expect((await liveStore.inventory(owner.accountId)).find((i) => i.id === apple.id)?.place).toMatch(/^b\d+$/);

    // Abuse: someone else can't build here, use the barrel, or pick things up.
    Object.assign(other.me(), { map: "house" });
    (other.wr.housing as unknown as { inside: Map<string, number> }).inside.set(other.room.sessionId, 3);
    other.room.send("furniturePlace", { item: (await other.find("wooden_chair")).id, x: 7, y: 9 });
    other.room.send("furniturePickup", { id: chair.key });
    other.room.send("chestOpen", {});
    await wait(300);
    expect(other.rejected().filter((r) => r === "not your home").length).toBe(3);
    // Spamming one item's placement places it once.
    const last = await owner.find("wooden_chair");
    for (let i = 0; i < 5; i++) owner.room.send("furniturePlace", { item: last.id, x: 4 + i, y: 9 });
    await wait(600);
    expect(furnitureIn(owner.wr, 3).filter((f) => f.def === "wooden_chair").length).toBe(2);

    // Rested: lie in your own bed long enough.
    const bed = house.points.find((p) => p.type === "bed")!;
    Object.assign(owner.me(), { x: bed.x - 10, y: bed.y + 10 });
    owner.room.send("sit", { target: bed.name });
    await wait(200);
    expect(owner.me().action).toBe("lying");
    (owner.wr.home as unknown as { sleeping: Map<string, number> }).sleeping.set(owner.room.sessionId, Date.now() - 60_000);
    await wait(1200);
    expect(owner.got("rested").length).toBe(1);
    expect(owner.wr.home.bonus(owner.room.sessionId)).toBe(RESTED_BONUS);
    expect(other.wr.home.bonus(other.room.sessionId)).toBe(1);

    // Lying in your own bed made home your wake-up spot: falling elsewhere brings you back here.
    expect((await liveStore.wallet(owner.accountId)).restPoint).toBe("home");
    expect(owner.got("notice").some((m) => String(m.text).includes("wake up here at home"))).toBe(true);
    Object.assign(owner.me(), { map: "crossroads", x: 1000, y: 1100 });
    owner.wr.housing.arrived(owner.room.sessionId, "crossroads");
    await (owner.wr as unknown as { wakeUp(sid: string): Promise<void> }).wakeUp(owner.room.sessionId);
    await wait(200);
    expect(owner.me().map).toBe("house");
    expect(owner.wr.housing.atHome(owner.room.sessionId)).toBe(3);

    // Pick a chair up.
    owner.room.send("input", { seq: owner.me().ack + 1, x: 0, y: 1 });
    await wait(150);
    owner.room.send("furniturePickup", { id: chair.key });
    await wait(300);
    expect(furnitureIn(owner.wr, 3).some((f) => f.key === chair.key)).toBe(false);

    // Give the house up: what was placed (and in the barrel) waits as parcels — nothing is lost.
    const placedBefore = (await liveStore.inventory(owner.accountId)).filter((i) => i.place.startsWith("home:")).length;
    owner.room.send("houseAbandon", {});
    await wait(500);
    const after = await liveStore.inventory(owner.accountId);
    expect(after.filter((i) => i.place.startsWith("home:")).length).toBe(0);
    expect(after.filter((i) => i.place === "parcel").length).toBe(placedBefore);
    owner.room.leave();
    other.room.leave();
  });
});
