import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, type Room } from "@colyseus/sdk";
import type { Server } from "@colyseus/core";
import { matchMaker } from "@colyseus/core";
import {
  CLAIM_FEE, DEFAULT_APPEARANCE, GRANT_DAY_MAX, RIVAL, STALLS, WAR_CHEST, WAR_PLUNDER, WAR_REPARATIONS, WAR_TARGET, WORLD_ROOM,
  parseClientMessage, resetPolicies, salesTax, sellerGets, stallAt, treasuryCut,
} from "@talesreach/shared";
import { createGameServer } from "../server/src/app.js";
import { openStore, publicId, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import { parseLeases } from "../server/src/rooms/stalls.js";
import { REALM_ID } from "../server/src/treasury.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";

// Task 4.3: player-owned stalls and the inn, the kingdom treasury, war with the Thornmarch.

describe("commerce rules", () => {
  it("abuse: stall, grant and war messages carry only choices", () => {
    const pid = "0123456789ab";
    const id = "6f1c2c7e-7a59-4d4a-9a0b-3f1b2c3d4e5f";
    expect(parseClientMessage("stallRent", { stall: "cross_1", weeks: 2 }).ok).toBe(true);
    expect(parseClientMessage("stallRent", { stall: "cross_1", weeks: 9 }).ok).toBe(false);
    expect(parseClientMessage("stallRent", { stall: "castle_vault", weeks: 1 }).ok).toBe(false);
    expect(parseClientMessage("stallRent", { stall: "cross_1", weeks: 1, rent: 0 }).ok).toBe(false);
    expect(parseClientMessage("stallStock", { stall: "cross_1", id, price: 5 }).ok).toBe(true);
    expect(parseClientMessage("stallStock", { stall: "cross_1", id: "x", price: 5 }).ok).toBe(false);
    expect(parseClientMessage("stallStock", { stall: "cross_1", id, price: 0 }).ok).toBe(false);
    expect(parseClientMessage("stallBuy", { stall: "cross_1", listing: 3, price: 5 }).ok).toBe(true);
    expect(parseClientMessage("stallBuy", { stall: "cross_1", listing: -3, price: 5 }).ok).toBe(false);
    expect(parseClientMessage("stallBuy", { stall: "cross_1", listing: 3, price: 5, seller: pid }).ok).toBe(false);
    expect(parseClientMessage("stallName", { stall: "cross_1", name: "x".repeat(40) }).ok).toBe(false);
    expect(parseClientMessage("grant", { pid, coins: 50, note: "" }).ok).toBe(true);
    expect(parseClientMessage("grant", { pid, coins: 5000, note: "" }).ok).toBe(false);
    expect(parseClientMessage("grant", { pid, coins: 50, note: "", from: "treasury" }).ok).toBe(false);
    expect(parseClientMessage("declareWar", {}).ok).toBe(true);
    expect(parseClientMessage("declareWar", { foe: "the Vale" }).ok).toBe(false);
    expect(parseClientMessage("suePeace", { cost: 0 }).ok).toBe(false);
  });

  it("half of a tax goes to the treasury; saved leases are checked on load", () => {
    expect(treasuryCut(9)).toBe(4);
    expect(treasuryCut(-5)).toBe(0);
    const l = parseLeases(JSON.stringify({
      cross_1: { accountId: "a1", owner: "Ana", name: "Ana's", until: 99 },
      cross_2: { accountId: "a1", owner: "Ana", name: "Twice", until: 99 },
      vault: { accountId: "b2", until: 99 },
      mill_1: { accountId: "c3", until: "soon" },
    }));
    expect(Object.keys(l)).toEqual(["cross_1"]);
    expect(parseLeases("{bad").cross_1).toBeUndefined();
  });
});

// ------------------------------------------------------------------ through a real server
const PORT = 2629;
let server: Server;
let liveStore: AccountStore;
beforeAll(async () => {
  liveStore = (await openStore("")).store;
  server = createGameServer({ store: liveStore, rateLimits: { general: 10_000, login: 10_000 }, newsSink: null });
  await server.listen(PORT, "127.0.0.1");
});
afterAll(async () => {
  resetPolicies();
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
async function account(dob = "1985-05-05") {
  setAccountStore(liveStore);
  const { token } = await post("/guest", { dob });
  await post("/profile", { name: `Com${"abcdefghijklmnopqrstuvwxyz"[n++]}`, appearance: DEFAULT_APPEARANCE }, token);
  const id = (await liveStore.byToken(token))!.id;
  await liveStore.reward(id, 1000, "test");
  return { token, id, pid: publicId(id) };
}
interface RealmInternals {
  state: { war: { endsAt: number; score: number } | null; lastWarAt: number };
  tick(): Promise<void>;
  holder(o: string): string | undefined;
  atWar(): boolean;
  warKill(sids: string[]): Promise<void>;
}
async function join(token: string) {
  setAccountStore(liveStore);
  const room: Room = await new Client(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
  const inbox: { type: string; msg: Record<string, unknown> | null }[] = [];
  room.onMessage("*", (type, msg) => inbox.push({ type: String(type), msg: (msg ?? null) as Record<string, unknown> | null }));
  await wait(250);
  const wr = matchMaker.getLocalRoomById(room.roomId) as unknown as WorldRoom;
  const me = () => wr.state.players.get(room.sessionId)!;
  const npcs = (wr as unknown as { npcs: { position(id: string): { x: number; y: number }; mapOfNpc(id: string): string } }).npcs;
  const reps = (wr as unknown as { reps: { reps: Map<string, { standing: object; fame: number; infamy: number }> } }).reps.reps;
  return {
    room, wr, me, inbox, sid: room.sessionId,
    realm: () => (wr as unknown as { realm: RealmInternals }).realm,
    stalls: () => (wr as unknown as { stalls: { keeper(id: string): string | undefined } }).stalls,
    toOrla: () => {
      const p = npcs.position("captain");
      Object.assign(me(), { map: npcs.mapOfNpc("captain"), x: p.x, y: p.y + 10 });
    },
    toStall: (id: string) => {
      const s = STALLS.find((x) => x.id === id)!;
      const at = stallAt(s);
      Object.assign(me(), { map: s.map, x: at.x, y: at.y + 14 });
    },
    fame: (fame: number, infamy = 0) => reps.set(room.sessionId, { standing: {}, fame, infamy }),
    rep: () => reps.get(room.sessionId)!,
    last: (type: string) => [...inbox].reverse().find((m) => m.type === type)?.msg,
    rejected: () => inbox.filter((m) => m.type === "rejected").map((m) => (m.msg as { reason: string }).reason),
  };
}
const coins = async (id: string) => (await liveStore.wallet(id)).coins;
const vault = async () => (await liveStore.treasury(REALM_ID, 50)).coins;

describe("stalls, the treasury and war through the server (task 4.3)", () => {
  it("a player rents a stall, stocks it, and sells to a shopper at the stall only", async () => {
    const kidA = await account("2011-02-02");
    const A = await account();
    const B = await account();
    const kid = await join(kidA.token);
    const a = await join(A.token);
    const b = await join(B.token);

    // Renting: you must stand at the stall; the rent pays the treasury its share.
    a.room.send("stallRent", { stall: "cross_1", weeks: 1 });
    await wait(200);
    expect(a.rejected()).toContain("too far");
    a.toStall("cross_1");
    const before = await coins(A.id);
    const t0 = await vault();
    a.room.send("stallRent", { stall: "cross_1", weeks: 1 });
    await wait(300);
    expect(a.stalls().keeper("cross_1")).toBe(A.id);
    expect(await coins(A.id)).toBe(before - 40);
    expect(await vault()).toBe(t0 + treasuryCut(40));
    expect(b.last("stallSigns")).toEqual(expect.arrayContaining([{ id: "cross_1", name: expect.stringContaining("stall"), open: true }]));
    // One stall each; someone else's stall is taken; the inn is for adults.
    a.toStall("cross_2");
    a.room.send("stallRent", { stall: "cross_2", weeks: 1 });
    b.toStall("cross_1");
    b.room.send("stallRent", { stall: "cross_1", weeks: 1 });
    kid.toStall("mill_inn");
    kid.room.send("stallRent", { stall: "mill_inn", weeks: 1 });
    await wait(300);
    expect(a.rejected()).toContain("one stall");
    expect(b.rejected()).toContain("stall taken");
    expect(kid.rejected()).toContain("adults only");

    // The sign is filtered like chat.
    a.toStall("cross_1");
    a.room.send("stallName", { stall: "cross_1", name: "Ana www.shop.com" });
    await wait(200);
    expect((a.last("stallSigns") as unknown as { id: string; name: string }[]).find((s) => s.id === "cross_1")!.name).not.toMatch(/shop\.com/);

    // Stocking from your bags (no listing fee); only the keeper can.
    await liveStore.exchange(A.id, { give: [{ def: "iron_ore", qty: 3 }], reason: "test" });
    const ore = (await liveStore.inventory(A.id)).find((i) => i.def === "iron_ore")!;
    b.room.send("stallStock", { stall: "cross_1", id: ore.id, price: 30 });
    await wait(200);
    expect(b.rejected()).toContain("not your stall");
    const c0 = await coins(A.id);
    a.room.send("stallStock", { stall: "cross_1", id: ore.id, price: 30 });
    await wait(300);
    expect(await coins(A.id)).toBe(c0);
    const goods = (await liveStore.stallListings("cross_1"));
    expect(goods.length).toBe(1);
    // Not on the Trading Post for others, and it can't be bought there.
    expect((await liveStore.marketView(B.id, Date.now())).listings.some((l) => l.id === goods[0]!.id)).toBe(false);
    expect(await liveStore.buyListing(B.id, goods[0]!.id, 30, Date.now())).toBe("gone");

    // Buying at the stall: the price must match; the seller gets it less tax; the tax feeds the treasury.
    b.room.send("stallOpen", { stall: "cross_1" });
    await wait(200);
    expect((b.last("stall") as unknown as { goods: unknown[] }).goods.length).toBe(1);
    b.room.send("stallBuy", { stall: "cross_1", listing: goods[0]!.id, price: 1 });
    await wait(300);
    expect(b.rejected()).toContain("the price changed");
    const [bc, ac, tv] = [await coins(B.id), await coins(A.id), await vault()];
    b.room.send("stallBuy", { stall: "cross_1", listing: goods[0]!.id, price: 30 });
    await wait(400);
    expect(await coins(B.id)).toBe(bc - 30);
    expect(await coins(A.id)).toBe(ac + sellerGets(30));
    expect(await vault()).toBe(tv + treasuryCut(salesTax(30)));
    expect((await liveStore.inventory(B.id)).some((i) => i.id === ore.id)).toBe(true);
    b.room.send("stallBuy", { stall: "cross_1", listing: goods[0]!.id, price: 30 });
    await wait(300);
    expect(b.rejected()).toContain("already sold");

    // Giving it up: unsold goods wait at the Trading Post for the keeper.
    await liveStore.exchange(A.id, { give: [{ def: "iron_ore", qty: 2 }], reason: "test" });
    const more = (await liveStore.inventory(A.id)).find((i) => i.def === "iron_ore")!;
    a.room.send("stallStock", { stall: "cross_1", id: more.id, price: 20 });
    await wait(300);
    a.room.send("stallLeave", { stall: "cross_1" });
    await wait(300);
    expect(a.stalls().keeper("cross_1")).toBeUndefined();
    const mv = await liveStore.marketView(A.id, Date.now());
    expect(mv.listings.find((l) => l.mine && l.def === "iron_ore")!.expires).toBeLessThanOrEqual(Date.now());
    for (const p of [kid, a, b]) await p.room.leave();
  }, 30_000);

  it("the Monarch grants from the treasury and wages war on the Thornmarch", async () => {
    const A = await account();
    const B = await account();
    const C = await account();
    const a = await join(A.token);
    const b = await join(B.token);
    const c = await join(C.token);
    const realm = a.realm();

    a.fame(80);
    a.toOrla();
    const t0 = await vault();
    a.room.send("claimThrone", {});
    await wait(400);
    expect(realm.holder("monarch")).toBe(A.id);
    expect(await vault()).toBe(t0 + treasuryCut(CLAIM_FEE));

    // Grants: Monarch only, never to themself, within the daily cap, only what the treasury holds.
    b.room.send("grant", { pid: C.pid, coins: 10, note: "" });
    a.room.send("grant", { pid: A.pid, coins: 10, note: "" });
    await wait(600);
    expect(b.rejected()).toContain("not the monarch");
    expect(a.rejected()).toContain("not yourself");
    await liveStore.treasuryAdd(REALM_ID, 5000, "test");
    const cc = await coins(C.id);
    a.room.send("grant", { pid: C.pid, coins: 100, note: "For bravery! call 555 123 4567" });
    await wait(400);
    expect(await coins(C.id)).toBe(cc + 100);
    expect((c.last("realmBanner") as { text: string }).text).not.toMatch(/555/);
    await wait(500);
    a.room.send("grant", { pid: C.pid, coins: 500, note: "" });
    await wait(600);
    a.room.send("grant", { pid: C.pid, coins: 500, note: "" });
    await wait(400);
    expect(a.rejected()).toContain("grant limit");
    expect(await coins(C.id)).toBe(cc + 600);
    expect(GRANT_DAY_MAX).toBe(1000);

    // War: costs a war chest; raiders appear; downing enough wins plunder.
    const tv = await vault();
    a.room.send("declareWar", {});
    await wait(400);
    expect(realm.atWar()).toBe(true);
    expect(await vault()).toBe(tv - WAR_CHEST);
    expect(b.last("realmBanner")).toMatchObject({ kind: "war" });
    await wait(1500);
    expect([...a.wr.state.mobs.values()].some((m) => m.name === "Thornmarch raider")).toBe(true);
    a.room.send("declareWar", {});
    await wait(300);
    expect(a.rejected()).toContain("at war");
    const bc = await coins(B.id);
    const fame = b.rep().fame;
    for (let i = 0; i < WAR_TARGET - 1; i++) await realm.warKill([b.sid]);
    expect(realm.state.war!.score).toBe(WAR_TARGET - 1);
    expect(await coins(B.id)).toBeGreaterThan(bc);
    expect(b.rep().fame).toBeGreaterThan(fame);
    const beforeWin = await vault();
    await realm.warKill([b.sid]);
    expect(realm.atWar()).toBe(false);
    expect(await vault()).toBeGreaterThanOrEqual(beforeWin + WAR_PLUNDER - 10);
    await wait(200);
    expect(c.last("realmBanner")).toMatchObject({ kind: "victory" });

    // Not again for a week; a war that runs out is lost and the treasury pays reparations.
    a.room.send("declareWar", {});
    await wait(300);
    expect(a.rejected()).toContain("too soon");
    realm.state.lastWarAt = 0;
    a.room.send("declareWar", {});
    await wait(400);
    expect(realm.atWar()).toBe(true);
    const beforeLoss = await vault();
    realm.state.war!.endsAt = Date.now() - 1;
    await realm.tick();
    expect(realm.state.war).toBeNull();
    expect(await vault()).toBe(beforeLoss - WAR_REPARATIONS);
    expect(RIVAL.name).toBe("the Thornmarch");
    // Every coin in or out is in the treasury log.
    const log = (await liveStore.treasury(REALM_ID, 100)).log.map((l) => l.reason);
    expect(log).toEqual(expect.arrayContaining(["war:chest", "plunder", "reparations", "bounty:raider"]));
    for (const p of [a, b, c]) await p.room.leave();
  }, 30_000);
});
