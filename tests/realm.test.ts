import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, type Room } from "@colyseus/sdk";
import type { Server } from "@colyseus/core";
import { matchMaker } from "@colyseus/core";
import {
  CLAIM_FEE, DAY_MS, DEFAULT_APPEARANCE, POLICIES, WORLD_ROOM,
  officeTitle, parseClientMessage, policy, rankWord, resetPolicies, sellerGets, setPolicies, territoryOf,
} from "@talesreach/shared";
import { createGameServer } from "../server/src/app.js";
import { openStore, publicId, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import { parseRealm } from "../server/src/rooms/realm.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";

// Task 4.1: the Kingdom of the Vale — titles, territories, offices with real powers.

describe("realm rules", () => {
  it("titles and territories", () => {
    expect(officeTitle("monarch", 1)).toBe("Queen of the Vale");
    expect(officeTitle("lord_millbrook", 0)).toBe("Lord of Millbrook");
    expect(officeTitle("commander")).toBe("Commander of the Watch");
    expect(rankWord("knight", 1)).toBe("Dame");
    expect(territoryOf("ward")).toBe("crossroads");
    expect(territoryOf("millbrook_inn")).toBe("millbrook");
    expect(territoryOf("nowhere")).toBeNull();
  });

  it("policies stay inside the law's bounds and the market follows the tax", () => {
    setPolicies({ salesTax: 50, waystoneFee: 1, watchReward: 22, roomPrice: 4.5, plotRent: "x" });
    expect(policy.salesTax).toBe(POLICIES.salesTax.max);
    expect(policy.waystoneFee).toBe(POLICIES.waystoneFee.min);
    expect(policy.watchReward).toBe(22);
    expect(policy.roomPrice).toBe(POLICIES.roomPrice.def);
    setPolicies({ salesTax: 5 });
    expect(sellerGets(100)).toBe(95);
    resetPolicies();
    expect(sellerGets(100)).toBe(92);
  });

  it("a saved realm is checked on load: one office each, laws within bounds", () => {
    const r = parseRealm(JSON.stringify({
      offices: { monarch: { accountId: "a1", name: "Ana", since: 1, style: 9, seen: 1 }, commander: { accountId: "a1", name: "Ana" }, lord_millbrook: { accountId: "b2", name: "Ben" } },
      policies: { salesTax: { value: 99, at: 1 }, waystoneFee: { value: 7, at: 1 } },
      knights: [{ accountId: "c3", name: "Cal" }, { accountId: "c3", name: "Cal" }],
    }));
    expect(Object.keys(r.offices).sort()).toEqual(["lord_millbrook", "monarch"]);
    expect(r.offices.monarch!.style).toBe(2);
    expect(r.policies).toEqual({ waystoneFee: { value: 7, at: 1 } });
    expect(r.knights.length).toBe(1);
    expect(parseRealm("{oops").offices).toEqual({});
  });

  it("abuse: realm messages carry only choices, never results", () => {
    const pid = "0123456789ab";
    expect(parseClientMessage("claimThrone", {}).ok).toBe(true);
    expect(parseClientMessage("claimThrone", { fee: 0 }).ok).toBe(false);
    expect(parseClientMessage("appoint", { office: "commander", pid }).ok).toBe(true);
    expect(parseClientMessage("appoint", { office: "monarch", pid }).ok).toBe(false);
    expect(parseClientMessage("dismiss", { office: "lord_crossroads" }).ok).toBe(true);
    expect(parseClientMessage("setPolicy", { id: "salesTax", value: 6 }).ok).toBe(true);
    expect(parseClientMessage("setPolicy", { id: "goldTax", value: 6 }).ok).toBe(false);
    expect(parseClientMessage("setPolicy", { id: "salesTax", value: -1 }).ok).toBe(false);
    expect(parseClientMessage("setPolicy", { id: "salesTax", value: 6.5 }).ok).toBe(false);
    expect(parseClientMessage("knight", { pid }).ok).toBe(false);
    expect(parseClientMessage("setStyle", { style: 3 }).ok).toBe(false);
    expect(parseClientMessage("proclaim", { text: "x".repeat(141) }).ok).toBe(false);
    expect(parseClientMessage("abdicate", {}).ok).toBe(true);
  });
});

// ------------------------------------------------------------------ through a real server
const PORT = 2627;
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
  await post("/profile", { name: `Reg${"abcdefghijklmnopqrstuvwxyz"[n++]}`, appearance: DEFAULT_APPEARANCE }, token);
  const id = (await liveStore.byToken(token))!.id;
  await liveStore.reward(id, 1000, "test");
  return { token, id, pid: publicId(id) };
}
interface RealmInternals {
  state: { offices: Record<string, { seen: number } | undefined> };
  load(): Promise<void>;
  tick(): Promise<void>;
  holder(o: string): string | undefined;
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
    room, wr, me, inbox,
    realm: () => (wr as unknown as { realm: RealmInternals }).realm,
    toOrla: () => {
      const p = npcs.position("captain");
      Object.assign(me(), { map: npcs.mapOfNpc("captain"), x: p.x, y: p.y + 10 });
    },
    fame: (fame: number, infamy = 0) => reps.set(room.sessionId, { standing: {}, fame, infamy }),
    last: (type: string) => [...inbox].reverse().find((m) => m.type === type)?.msg,
    rejected: () => inbox.filter((m) => m.type === "rejected").map((m) => (m.msg as { reason: string }).reason),
  };
}

describe("the Kingdom of the Vale through the server (task 4.1)", () => {
  it("the crown, appointments, laws, knights, proclamations — and every rule", async () => {
    const kidA = await account("2011-02-02");
    const A = await account();
    const B = await account();
    const C = await account();
    const kid = await join(kidA.token);
    const a = await join(A.token);
    const b = await join(B.token);
    const c = await join(C.token);

    // ---- claiming the crown
    kid.fame(500);
    kid.toOrla();
    kid.room.send("claimThrone", {});
    a.room.send("claimThrone", {});
    await wait(200);
    expect(kid.rejected()).toContain("adults only");
    expect(a.rejected()).toContain("too far");
    a.toOrla();
    a.room.send("claimThrone", {});
    await wait(150);
    expect(a.rejected()).toContain("not famous");
    a.fame(80, 40);
    a.room.send("claimThrone", {});
    await wait(150);
    expect(a.rejected()).toContain("infamous");
    a.fame(80);
    const coins = (await liveStore.wallet(A.id)).coins;
    a.room.send("claimThrone", {});
    await wait(300);
    expect(a.realm().holder("monarch")).toBe(A.id);
    expect((await liveStore.wallet(A.id)).coins).toBe(coins - CLAIM_FEE);
    expect(a.me().noble).toBe("King");
    expect(a.me().office).toBe("monarch");
    expect(b.last("crowned")).toMatchObject({ id: a.room.sessionId });
    b.fame(80);
    b.toOrla();
    b.room.send("claimThrone", {});
    await wait(150);
    expect(b.rejected()).toContain("throne taken");

    // ---- appointments (Monarch only; adults only; one office each)
    b.room.send("appoint", { office: "commander", pid: C.pid });
    a.room.send("appoint", { office: "commander", pid: kidA.pid });
    a.room.send("appoint", { office: "commander", pid: A.pid });
    await wait(250);
    expect(b.rejected()).toContain("not the monarch");
    expect(a.rejected()).toEqual(expect.arrayContaining(["adults only", "player not found"]));
    a.room.send("appoint", { office: "commander", pid: B.pid });
    await wait(250);
    expect(a.realm().holder("commander")).toBe(B.id);
    expect(b.me().noble).toBe("Commander");
    a.room.send("appoint", { office: "commander", pid: C.pid });
    a.room.send("appoint", { office: "lord_millbrook", pid: B.pid });
    await wait(250);
    expect(a.rejected()).toEqual(expect.arrayContaining(["seat taken", "has office"]));

    // ---- laws: each office only its own powers, within bounds, once a day
    b.room.send("setPolicy", { id: "salesTax", value: 5 });
    b.room.send("setPolicy", { id: "watchReward", value: 99 });
    await wait(200);
    expect(b.rejected()).toEqual(expect.arrayContaining(["not your power", "out of bounds"]));
    b.room.send("setPolicy", { id: "watchReward", value: 25 });
    await wait(250);
    expect(policy.watchReward).toBe(25);
    expect(c.last("policies")).toMatchObject({ watchReward: 25 });
    b.room.send("setPolicy", { id: "watchReward", value: 20 });
    await wait(200);
    expect(b.rejected()).toContain("too soon");
    expect(policy.watchReward).toBe(25);
    a.room.send("setPolicy", { id: "salesTax", value: 5 });
    await wait(250);
    expect(policy.salesTax).toBe(5);
    expect(sellerGets(200)).toBe(190);
    // Laws apply to the game: the Watch now pays 25 a star.
    Object.assign((c.wr as unknown as { law: { recs: Map<string, object> } }).law.recs.get(c.room.sessionId)!, { stars: 2, lastCrimeAt: Date.now() });
    const wanted = (c.wr as unknown as { law: { publicWanted(): { name: string; bounty: number }[] } }).law.publicWanted();
    expect(wanted.find((w) => w.name === c.me().name)?.bounty).toBe(50);

    // ---- knights and forms of address
    a.room.send("knight", { pid: kidA.pid, on: true });
    a.room.send("knight", { pid: C.pid, on: true });
    await wait(250);
    expect(a.rejected()).toContain("adults only");
    expect(c.me().noble).toBe("Sir");
    expect(c.me().office).toBe("knight");
    c.room.send("setStyle", { style: 1 });
    a.room.send("setStyle", { style: 1 });
    await wait(200);
    expect(c.me().noble).toBe("Dame");
    expect(a.me().noble).toBe("Queen");
    kid.room.send("setStyle", { style: 1 });
    await wait(150);
    expect(kid.rejected()).toContain("no office");

    // ---- a proclamation everyone hears — filtered as strictly as a minor's chat
    a.room.send("proclaim", { text: "Feast tonight! Visit www.example.com or call 555 123 4567" });
    await wait(250);
    const heard = kid.last("proclamation") as { text: string; title: string };
    expect(heard.title).toBe("Queen of the Vale");
    expect(heard.text).toContain("Feast tonight!");
    expect(heard.text).not.toMatch(/example\.com|555/);
    a.room.send("proclaim", { text: "Again!" });
    await wait(150);
    expect(a.rejected()).toContain("too soon");

    // ---- saved: a fresh load keeps the realm and its laws
    await a.realm().load();
    expect(a.realm().holder("monarch")).toBe(A.id);
    expect(policy.salesTax).toBe(5);

    // ---- dismissal, and seats of the long-gone fall empty
    a.room.send("dismiss", { office: "commander" });
    await wait(250);
    expect(a.realm().holder("commander")).toBeUndefined();
    expect(b.me().noble).toBe("");
    a.room.send("appoint", { office: "lord_crossroads", pid: B.pid });
    await wait(250);
    expect(a.realm().holder("lord_crossroads")).toBe(B.id);
    await b.room.leave();
    await wait(200);
    a.realm().state.offices.lord_crossroads!.seen = Date.now() - 8 * DAY_MS;
    await a.realm().tick();
    expect(a.realm().holder("lord_crossroads")).toBeUndefined();

    // ---- stepping down
    a.room.send("abdicate", {});
    await wait(250);
    expect(a.realm().holder("monarch")).toBeUndefined();
    expect(a.me().noble).toBe("");
    for (const p of [kid, a, c]) await p.room.leave();
  });
});
