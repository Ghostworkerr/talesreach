import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, type Room } from "@colyseus/sdk";
import type { Server } from "@colyseus/core";
import { matchMaker } from "@colyseus/core";
import { DEFAULT_APPEARANCE, ITEMS, TABLE_MENUS, WORLD_ROOM, parseClientMessage } from "@talesreach/shared";
import { loadMap } from "../server/src/world/maps.js";
import { NPC_DEFS } from "../server/src/world/npcs.js";
import { createGameServer } from "../server/src/app.js";
import { openStore, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";

// Owner request: order at an inn table; the waiter brings the dish; everyone sees it; tap to eat.

describe("table service rules", () => {
  it("every menu has a real waiter on that map and only food on it", () => {
    for (const [map, menu] of Object.entries(TABLE_MENUS)) {
      expect(NPC_DEFS.find((d) => d.id === menu.waiter)?.map ?? "inn", map).toBe(map);
      for (const def of Object.keys(menu.dishes)) expect(ITEMS[def]?.food, def).toBeDefined();
      expect(loadMap(map).points.some((p) => p.type === "seat_s" || p.type === "seat_n"), map).toBe(true);
    }
  });

  it("abuse: order and eat messages only take a dish name / dish id", () => {
    expect(parseClientMessage("orderMeal", { dish: "bread" }).ok).toBe(true);
    expect(parseClientMessage("orderMeal", { dish: "bread", price: 0 }).ok).toBe(false);
    expect(parseClientMessage("orderMeal", { dish: "Bread!" }).ok).toBe(false);
    expect(parseClientMessage("eatDish", { id: "dish_4" }).ok).toBe(true);
    expect(parseClientMessage("eatDish", { id: "camp_4" }).ok).toBe(false);
  });
});

const PORT = 2618;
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
  await post("/profile", { name: `Diner${"abcdefgh"[n++]}`, appearance: DEFAULT_APPEARANCE }, token);
  const room: Room = await new Client(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
  const inbox: { type: string; msg: Record<string, unknown> }[] = [];
  room.onMessage("*", (type, msg) => inbox.push({ type: String(type), msg: (msg ?? {}) as Record<string, unknown> }));
  await wait(200);
  const wr = matchMaker.getLocalRoomById(room.roomId) as unknown as WorldRoom;
  const me = () => wr.state.players.get(room.sessionId)!;
  const accountId = (wr as unknown as { accountBySession: Map<string, { id: string }> }).accountBySession.get(room.sessionId)!.id;
  return { room, inbox, wr, me, accountId, rejected: () => inbox.filter((m) => m.type === "rejected").map((m) => m.msg.reason as string) };
}

describe("table service through the server", () => {
  it("sit, order, the waiter brings it to the table, only you can eat it, then an empty plate", async () => {
    const a = await player();
    const b = await player();
    const inn = loadMap("inn");
    const chair = inn.points.find((p) => p.type === "seat_s")!;
    // Standing up: no service.
    a.room.send("orderMeal", { dish: "bread" });
    await wait(200);
    expect(a.rejected()).toContain("sit at a table");
    Object.assign(a.me(), { map: "inn", x: chair.x + 10, y: chair.y + 10 });
    a.room.send("sit", { target: chair.name });
    await wait(200);
    // Tobin is on shift whatever the hour, and standing near the table so the test is quick.
    const brain = (a.wr as unknown as { npcs: { brains: Map<string, { activity: string; x: number; y: number }> } }).npcs.brains.get("server")!;
    Object.assign(brain, { activity: "serving", x: chair.x + 30, y: chair.y + 20 });
    a.wr.state.npcs.get("server")!.activity = "serving";
    a.room.send("orderMeal", { dish: "roast_dragon" });
    await wait(200);
    expect(a.rejected()).toContain("not on the menu");
    await liveStore.reward(a.accountId, 50, "test");
    const before = (await liveStore.wallet(a.accountId)).coins;
    a.room.send("orderMeal", { dish: "mushroom_stew" });
    await wait(300);
    expect(a.inbox.some((m) => m.type === "ordered")).toBe(true);
    expect((await liveStore.wallet(a.accountId)).coins).toBe(before - TABLE_MENUS.inn!.dishes.mushroom_stew!);
    expect((await liveStore.economyLog(a.accountId)).at(-1)?.reason).toBe("meal:mushroom_stew");
    // Wait for the dish to be served.
    let id = "";
    for (let i = 0; i < 60 && !id; i++) {
      await wait(250);
      a.wr.state.dishes.forEach((d, k) => (id = d.owner === a.me().pid ? k : id));
    }
    expect(id).not.toBe("");
    const dish = a.wr.state.dishes.get(id)!;
    expect(dish.def).toBe("mushroom_stew");
    expect(Math.abs(dish.x - chair.x)).toBeLessThan(2);
    expect(dish.y).toBeGreaterThan(chair.y); // on the table in front
    // Someone else can't eat it.
    Object.assign(b.me(), { map: "inn", x: dish.x + 4, y: dish.y + 4 });
    b.room.send("eatDish", { id });
    await wait(200);
    expect(b.rejected()).toContain("not yours");
    // You can: hunger goes up, the plate is left empty.
    const needs = (a.wr as unknown as { survival: { needs: Map<string, { hunger: number }> } }).survival.needs;
    needs.get(a.room.sessionId)!.hunger = 40;
    a.room.send("eatDish", { id });
    await wait(300);
    expect(needs.get(a.room.sessionId)!.hunger).toBeGreaterThan(40);
    expect(a.wr.state.dishes.get(id)?.def).toBe("");
    a.room.send("eatDish", { id });
    await wait(200);
    expect(a.rejected()).toContain("empty plate");
    await a.room.leave();
    await b.room.leave();
  }, 30_000);
});
