import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, type Room } from "@colyseus/sdk";
import type { Client as ServerClient } from "@colyseus/core";
import { matchMaker, type Server } from "@colyseus/core";
import {
  DEFAULT_APPEARANCE, FACTIONS, PRICE_MULT, REP_MAX, WORLD_ROOM, parseClientMessage, parseReputation, priceFor, reputationTitles,
  reputationView, standingOf, titleText,
} from "@talesreach/shared";
import { createGameServer } from "../server/src/app.js";
import { openStore, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import { Reputations } from "../server/src/rooms/reputation.js";
import { Vendors } from "../server/src/rooms/vendor.js";
import { PlayerState } from "../server/src/rooms/WorldState.js";
import { VENDOR_DEFS } from "../server/src/world/vendors.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";

// Task 3.3: standing per town and faction, public Fame/Infamy, titles from reputation, prices.

describe("reputation rules", () => {
  it("standing names follow the points; prices follow standing", () => {
    expect([-900, -300, 0, 150, 700].map(standingOf)).toEqual(["Hated", "Distrusted", "Neutral", "Liked", "Honoured"]);
    expect(priceFor(20, 0)).toBe(20);
    expect(priceFor(20, 150)).toBe(Math.round(20 * PRICE_MULT[3]));
    expect(priceFor(20, 700)).toBe(18);
    expect(priceFor(20, -300)).toBe(24);
    expect(priceFor(1, 700)).toBe(1); // never free
  });

  it("a saved reputation is read back carefully: junk is dropped, numbers are clamped", () => {
    expect(parseReputation("")).toEqual({ standing: {}, fame: 0, infamy: 0 });
    expect(parseReputation("not json")).toEqual({ standing: {}, fame: 0, infamy: 0 });
    const r = parseReputation(JSON.stringify({ standing: { crossroads: 99999, kings: 50, farmers: "lots", merchants: -20 }, fame: -5, infamy: 1e9 }));
    expect(r.standing).toEqual({ crossroads: REP_MAX, merchants: -20 });
    expect(r.fame).toBe(0);
    expect(r.infamy).toBe(65_000);
  });

  it("titles come from being Honoured, famous or infamous", () => {
    const r = parseReputation(JSON.stringify({ standing: { crossroads: 600, farmers: 499 }, fame: 260, infamy: 10 }));
    expect(reputationTitles(r).sort()).toEqual(["fame:0", "fame:1", "rep:crossroads"]);
    expect(titleText("rep:crossroads")).toBe(FACTIONS.crossroads.honouredTitle);
    expect(titleText("fame:1")).toBe("the Renowned");
    expect(titleText("smithing:3")).toBe("Master Smith");
  });

  it("the Thieves' Den stays hidden until you're infamous", () => {
    const honest = reputationView(parseReputation(""));
    expect(honest.factions.map((f) => f.id)).not.toContain("thieves");
    const rogue = reputationView(parseReputation(JSON.stringify({ infamy: 60 })));
    expect(rogue.factions.map((f) => f.id)).toContain("thieves");
  });

  it("abuse: bad reputation and title messages are refused by their schemas", () => {
    expect(parseClientMessage("reputation", {}).ok).toBe(true);
    expect(parseClientMessage("reputation", { fame: 1000 }).ok).toBe(false);
    expect(parseClientMessage("setTitle", { title: "rep:crossroads" }).ok).toBe(true);
    expect(parseClientMessage("setTitle", { title: "rep:<script>" }).ok).toBe(false);
    expect(parseClientMessage("setTitle", { title: "rep:" + "a".repeat(40) }).ok).toBe(false);
  });
});

async function repSetup(engine: "memory" | "pglite" = "memory") {
  const store: AccountStore = (await openStore("", { engine })).store;
  setAccountStore(store);
  const { account } = await store.createGuest("1990-01-01");
  const sent: { type: string; msg: Record<string, unknown> }[] = [];
  const cheers: string[] = [];
  const client = { sessionId: "a", send: (type: string, msg: unknown) => sent.push({ type, msg: msg as Record<string, unknown> }) } as unknown as ServerClient;
  const player = new PlayerState();
  let titlesChanged = 0;
  const reps = new Reputations({
    account: () => account, client: () => client, player: () => player,
    titlesChanged: () => (titlesChanged += 1), notifyNear: (_s, type) => cheers.push(type),
  });
  await reps.join("a");
  return { store, account, sent, cheers, client, player, reps, titles: () => titlesChanged };
}

describe("reputation on the server", () => {
  it("deeds raise standing and fame; rising a standing cheers; Honoured earns a title", async () => {
    const t = await repSetup();
    t.reps.deed("a", "quest:story");
    expect(t.reps.points("a", "crossroads")).toBe(60);
    expect(t.player.fame).toBe(10); // public, on the character
    const gain = t.sent.find((m) => m.type === "repGain")!.msg as { changes: { id: string; delta: number; rose: boolean }[]; fame: number };
    expect(gain.changes).toEqual([expect.objectContaining({ id: "crossroads", delta: 60, rose: false })]);
    expect(gain.fame).toBe(10);
    t.reps.deed("a", "quest:story"); // 120: Liked
    expect(t.cheers).toContain("repCheer");
    for (let i = 0; i < 7; i++) t.reps.deed("a", "quest:story"); // 540: Honoured
    expect(t.reps.titles("a")).toContain("rep:crossroads");
    expect(t.titles()).toBeGreaterThanOrEqual(1);
    const last = t.sent.filter((m) => m.type === "repGain").map((m) => m.msg as { newTitles: { id: string }[] });
    expect(last.some((g) => g.newTitles.some((n) => n.id === "rep:crossroads"))).toBe(true);
    // Standing never passes the top.
    for (let i = 0; i < 30; i++) t.reps.deed("a", "quest:story");
    expect(t.reps.points("a", "crossroads")).toBe(REP_MAX);
  });

  for (const engine of ["memory", "pglite"] as const) {
    it(`reputation is saved and comes back (${engine})`, async () => {
      const t = await repSetup(engine);
      t.reps.deed("a", "quest:bounty");
      t.reps.deed("a", "harvest");
      const json = t.reps.leave("a")!;
      expect(json).toBeTruthy();
      await t.store.saveReputation(t.account.id, json);
      const back = parseReputation(await t.store.reputation(t.account.id));
      expect(back).toEqual({ standing: { adventurers: 40, crossroads: 10, farmers: 3 }, fame: 5, infamy: 0 });
      // Nothing changed: nothing to save.
      await t.reps.join("a");
      expect(t.reps.leave("a")).toBeNull();
    });
  }

  it("shop prices follow your standing; the Hated aren't served", async () => {
    const t = await repSetup();
    let points = 0;
    const rejected: string[] = [];
    const vendors = new Vendors({
      account: () => t.account, reject: (_c, r) => rejected.push(r), nearNpc: () => true,
      sendWallet: async () => undefined, refreshInventory: async () => [], standing: () => points,
    });
    const stockPrice = () => {
      const shop = [...t.sent].reverse().find((m) => m.type === "shop")!.msg as { stock: { def: string; price: number }[]; standing: string };
      return { price: shop.stock.find((s) => s.def === "rusty_sword")!.price, standing: shop.standing };
    };
    await vendors.open(t.client, { vendor: "trader" });
    expect(stockPrice()).toEqual({ price: VENDOR_DEFS.trader.stock.rusty_sword, standing: "Neutral" });
    points = 600;
    await vendors.open(t.client, { vendor: "trader" });
    expect(stockPrice()).toEqual({ price: priceFor(VENDOR_DEFS.trader.stock.rusty_sword!, 600), standing: "Honoured" });
    const before = (await t.store.wallet(t.account.id)).coins;
    await vendors.buy(t.client, { vendor: "trader", def: "apple", qty: 1 });
    expect((await t.store.wallet(t.account.id)).coins).toBe(before - priceFor(VENDOR_DEFS.trader.stock.apple!, 600));
    points = -900;
    await vendors.buy(t.client, { vendor: "trader", def: "apple", qty: 1 });
    expect(rejected).toContain("won't serve you");
  });
});

// Through a real server: titles from reputation, public fame, and the standing page.
const PORT = 2612;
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
async function player(token?: string) {
  // The unit tests above swap the store in use: put the live server's back first.
  setAccountStore(liveStore);
  if (!token) {
    token = (await post("/guest", { dob: "1990-01-01" })).token;
    await post("/profile", { name: `Rep${"abcdefgh"[n++]}`, appearance: DEFAULT_APPEARANCE }, token);
  }
  const room: Room = await new Client(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
  const inbox: { type: string; msg: Record<string, unknown> }[] = [];
  room.onMessage("*", (type, msg) => inbox.push({ type: String(type), msg: (msg ?? {}) as Record<string, unknown> }));
  await wait(200);
  return { room, token, inbox, rejected: () => inbox.filter((m) => m.type === "rejected").map((m) => m.msg.reason as string) };
}
const serverRoom = (room: Room) => matchMaker.getLocalRoomById(room.roomId) as unknown as WorldRoom;

describe("reputation through the server (task 3.3)", () => {
  it("abuse: you can't wear a reputation title you haven't earned; once Honoured you can, and it's kept", async () => {
    const a = await player();
    a.room.send("setTitle", { title: "rep:crossroads" });
    a.room.send("setTitle", { title: "fame:2" });
    await wait(250);
    expect(a.rejected()).toEqual(["not earned", "not earned"]);
    // The server sees great deeds (here: given directly) → Honoured.
    serverRoom(a.room).reps.apply(a.room.sessionId, { standing: { crossroads: 600 }, fame: 60 }, "test");
    await wait(150);
    expect(a.inbox.some((m) => m.type === "repGain")).toBe(true);
    a.room.send("setTitle", { title: "rep:crossroads" });
    await wait(250);
    const me = serverRoom(a.room).state.players.get(a.room.sessionId)!;
    expect(me.title).toBe(FACTIONS.crossroads.honouredTitle);
    expect(me.fame).toBe(60);
    // The standing page.
    a.room.send("reputation", {});
    await wait(200);
    const view = [...a.inbox].reverse().find((m) => m.type === "reputation")!.msg as { factions: { id: string; standing: string }[]; fame: number };
    expect(view.factions.find((f) => f.id === "crossroads")!.standing).toBe("Honoured");
    expect(view.fame).toBe(60);
    // Leave and come back: standing, fame and the worn title are all still there.
    await a.room.leave();
    await wait(300);
    const again = await player(a.token);
    const back = serverRoom(again.room).state.players.get(again.room.sessionId)!;
    expect(back.fame).toBe(60);
    expect(back.title).toBe(FACTIONS.crossroads.honouredTitle);
    await again.room.leave();
  });

  it("everyone nearby can see another player's fame", async () => {
    const a = await player();
    const b = await player();
    serverRoom(a.room).reps.apply(a.room.sessionId, { fame: 25 }, "test");
    await wait(400);
    const seen = (b.room.state as { players: { get(id: string): { fame: number } | undefined } }).players.get(a.room.sessionId);
    expect(seen?.fame).toBe(25);
    await a.room.leave();
    await b.room.leave();
  });
});
