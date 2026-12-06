import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, type Room } from "@colyseus/sdk";
import type { Server } from "@colyseus/core";
import { matchMaker } from "@colyseus/core";
import {
  DAY_MS,
  DEFAULT_APPEARANCE,
  MARRY_FRIEND_DAYS,
  PLAYER_WEDDING_FEE,
  SPOUSE_BONUS,
  WORLD_ROOM,
  bondAllowed,
  chestPlace,
  longEnough,
  parseClientMessage,
} from "@talesreach/shared";
import { loadMap } from "../server/src/world/maps.js";
import { createGameServer } from "../server/src/app.js";
import { openStore, publicId, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";

// Task 3.7b: friends and bonds between players, and player marriage (both 18+ only).

const PID = "0123456789ab";

describe("bond rules", () => {
  it("safety: marriage only between two adults; other bonds within one age group; never for children", () => {
    expect(bondAllowed("married", "adult", "adult")).toBe(true);
    expect(bondAllowed("married", "adult", "minor")).toBe(false);
    expect(bondAllowed("married", "minor", "adult")).toBe(false);
    expect(bondAllowed("married", "minor", "minor")).toBe(false);
    expect(bondAllowed("best", "minor", "minor")).toBe(true);
    expect(bondAllowed("sibling", "adult", "adult")).toBe(true);
    expect(bondAllowed("best", "adult", "minor")).toBe(false);
    expect(bondAllowed("sibling", "minor", "adult")).toBe(false);
    expect(bondAllowed("best", "child", "child")).toBe(false);
    const now = Date.now();
    expect(longEnough(now - MARRY_FRIEND_DAYS * DAY_MS, now)).toBe(true);
    expect(longEnough(now - MARRY_FRIEND_DAYS * DAY_MS + 60_000, now)).toBe(false);
  });

  it("abuse: every friend and bond message takes only a player id (and a known bond)", () => {
    expect(parseClientMessage("friendRequest", { pid: PID }).ok).toBe(true);
    expect(parseClientMessage("friendRequest", { pid: "me" }).ok).toBe(false);
    expect(parseClientMessage("friendRequest", { pid: PID, since: 0 }).ok).toBe(false);
    expect(parseClientMessage("friendRespond", { pid: PID, accept: true }).ok).toBe(true);
    expect(parseClientMessage("friendRespond", { pid: PID, accept: "yes" }).ok).toBe(false);
    expect(parseClientMessage("friendRemove", { pid: PID }).ok).toBe(true);
    expect(parseClientMessage("bondRequest", { pid: PID, kind: "married" }).ok).toBe(true);
    expect(parseClientMessage("bondRequest", { pid: PID, kind: "dating" }).ok).toBe(false);
    expect(parseClientMessage("bondRequest", { pid: PID, kind: "married", fee: 0 }).ok).toBe(false);
    expect(parseClientMessage("bondRespond", { pid: PID, accept: true }).ok).toBe(true);
    expect(parseClientMessage("bondRespond", { pid: PID, accept: true, kind: "married" }).ok).toBe(false);
    expect(parseClientMessage("bondEnd", { pid: PID }).ok).toBe(true);
    expect(parseClientMessage("bondEnd", {}).ok).toBe(false);
    expect(parseClientMessage("friendsInfo", {}).ok).toBe(true);
    expect(parseClientMessage("friendsInfo", { all: true }).ok).toBe(false);
  });
});

for (const engine of ["memory", "pglite"] as const) {
  describe(`bonds in the store (${engine})`, () => {
    it("friends, one marriage each, the shared barrel, and an even split on divorce", async () => {
      const store = (await openStore("", { engine })).store;
      const mk = async (name: string) => {
        const { account } = await store.createGuest("1990-01-01");
        await store.setProfile(account.id, name, "{}");
        await store.reward(account.id, 1000, "test");
        return account.id;
      };
      const a = await mk("Ana");
      const b = await mk("Ben");
      const c = await mk("Cal");
      const now = Date.now();
      expect(await store.addFriend(a, b, 50, now)).toBe("ok");
      expect(await store.addFriend(b, a, 50, now)).toBe("already");
      expect(await store.addFriend(a, a, 50, now)).toBe("missing");
      expect(await store.addFriend(a, c, 1, now)).toBe("full");
      expect(await store.addFriend(b, c, 50, now)).toBe("ok");
      expect((await store.bondsOf(a)).map((x) => [x.otherName, x.kind])).toEqual([["Ben", ""]]);

      // Marriage takes the fee from the proposer; nobody marries twice.
      expect(await store.setBond(a, c, "married", now)).toBe("missing"); // not friends
      const before = (await store.wallet(a)).coins;
      expect(await store.setBond(a, b, "married", now, { payer: a, coins: PLAYER_WEDDING_FEE })).toBe("ok");
      expect((await store.wallet(a)).coins).toBe(before - PLAYER_WEDDING_FEE);
      expect(await store.setBond(a, b, "best", now)).toBe("has bond");
      expect(await store.setBond(b, c, "married", now)).toBe("taken");
      expect(await store.setBond(b, c, "best", now)).toBe("ok");
      expect(await store.spouseOf(a)).toBe(b);
      expect(await store.spouseOf(b)).toBe(a);
      expect(await store.removeFriend(a, b)).toBe("married");

      // The shared barrel: Ben uses Ana's; Cal can't.
      expect(await store.buyHouse(a, 2, 0, now + DAY_MS)).toBe("ok");
      await store.strongbox(a, 101, 10_000);
      await store.grantItems(b, [{ def: "apple", qty: 1 }, { def: "carrot", qty: 1 }, { def: "logs", qty: 1 }, { def: "stone", qty: 1 }], "test");
      const bens = (await store.inventory(b)).filter((i) => ["apple", "carrot", "logs", "stone"].includes(i.def));
      for (const it of bens) expect(await store.householdChestMove(a, b, it.id, true)).toBe("ok");
      const barrel = (await store.inventory(a)).filter((i) => /^hchest:/.test(i.place));
      expect(barrel.length).toBe(4);
      expect(barrel.map((i) => i.place).sort()).toEqual([0, 1, 2, 3].map(chestPlace).sort());
      expect(await store.householdChestMove(a, c, barrel[0]!.id, false)).toBe("not married");
      expect(await store.householdChestMove(a, b, barrel[0]!.id, false)).toBe("ok");
      expect(await store.householdChestMove(a, b, barrel[0]!.id, false)).toBe("missing");
      expect((await store.itemLog(b)).some((l) => l.reason.startsWith("household_"))).toBe(true);

      // Divorce: the cottage stays with Ana; half the barrel goes to Ben's parcels; half the strongbox to Ben.
      const benCoins = (await store.wallet(b)).coins;
      const r = await store.endBond(a, b);
      expect(r).toMatchObject({ result: "ok", items: 1, coins: 50 });
      expect((await store.wallet(b)).coins).toBe(benCoins + 50);
      expect((await store.inventory(a)).filter((i) => /^hchest:/.test(i.place)).length).toBe(2);
      expect((await store.inventory(b)).filter((i) => i.place === "parcel").length).toBe(1);
      expect(await store.spouseOf(a)).toBeNull();
      expect(await store.householdChestMove(a, b, barrel[1]!.id, false)).toBe("not married");
      expect(await store.endBond(a, b)).toMatchObject({ result: "missing" });
      expect(await store.removeFriend(a, b)).toBe("ok");
    });
  });
}

// ------------------------------------------------------------------ through a real server
const PORT = 2624;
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
async function account(dob = "1990-01-01") {
  setAccountStore(liveStore);
  const { token } = await post("/guest", { dob });
  await post("/profile", { name: `Pal${"abcdefghijklmnopqrstuvwxyz"[n++]}`, appearance: DEFAULT_APPEARANCE }, token);
  const id = (await liveStore.byToken(token))!.id;
  await liveStore.reward(id, 500, "test");
  return { token, id, pid: publicId(id) };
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
  return {
    room, inbox, wr, me,
    goTo: (npc: string, dx = 0) => {
      const p = npcs.position(npc);
      Object.assign(me(), { map: npcs.mapOfNpc(npc), x: p.x + dx, y: p.y + 10 });
    },
    last: (type: string) => [...inbox].reverse().find((m) => m.type === type)?.msg,
    rejected: () => inbox.filter((m) => m.type === "rejected").map((m) => (m.msg as { reason: string }).reason),
  };
}
type P = Awaited<ReturnType<typeof join>>;
const ward = loadMap("ward");
async function knock(p: P, plot: number) {
  const door = ward.zones.find((z) => z.name === `plot_door_${plot}`)!;
  Object.assign(p.me(), { map: "ward", x: door.x + door.width / 2, y: door.y + door.height + 2 });
  for (let i = 0; i < 6 && p.me().map === "ward" && p.me().y > door.y; i++) {
    p.room.send("input", { seq: p.me().ack + 1, x: 0, y: -1 });
    await wait(80);
  }
  await wait(200);
}

describe("friends and marriage through the server (task 3.7b)", () => {
  it("ask, accept, remove; no invite, no friendship; blocked players can't ask", async () => {
    const A = await account();
    const B = await account();
    const C = await account();
    const a = await join(A.token);
    const b = await join(B.token);
    const c = await join(C.token);
    // Answering an invitation that was never sent does nothing.
    b.room.send("friendRespond", { pid: A.pid, accept: true });
    await wait(150);
    expect(b.rejected()).toContain("no invite");
    a.room.send("friendRequest", { pid: B.pid });
    await wait(150);
    expect(b.last("friendInvite")).toMatchObject({ pid: A.pid });
    b.room.send("friendRespond", { pid: A.pid, accept: true });
    await wait(250);
    expect((a.last("friends") as { friends: { pid: string; online: boolean }[] }).friends).toEqual([expect.objectContaining({ pid: B.pid, online: true })]);
    a.room.send("friendRequest", { pid: B.pid });
    await wait(150);
    expect(a.rejected()).toContain("already friends");
    // Blocked: invisible to each other.
    c.room.send("block", { pid: A.pid });
    await wait(150);
    a.room.send("friendRequest", { pid: C.pid });
    await wait(150);
    expect(a.rejected()).toContain("player not found");
    expect(c.last("friendInvite")).toBeUndefined();
    b.room.send("friendRemove", { pid: A.pid });
    await wait(200);
    expect(await liveStore.bondsOf(A.id)).toEqual([]);
    for (const p of [a, b, c]) await p.room.leave();
  });

  it("safety: an adult and a minor are friends at most; two minors can be best friends but never marry", async () => {
    const adult = await account();
    const kid = await account("2011-05-05");
    const kid2 = await account("2012-05-05");
    const old = Date.now() - 30 * DAY_MS; // friends long enough, so only age can stop it
    await liveStore.addFriend(adult.id, kid.id, 50, old);
    await liveStore.addFriend(kid.id, kid2.id, 50, old);
    const a = await join(adult.token);
    const k = await join(kid.token);
    const k2 = await join(kid2.token);
    for (const p of [a, k, k2]) p.goTo("priestess");
    k2.goTo("priestess", 12);
    a.room.send("bondRequest", { pid: kid.pid, kind: "married" });
    a.room.send("bondRequest", { pid: kid.pid, kind: "best" });
    k.room.send("bondRequest", { pid: adult.pid, kind: "sibling" });
    k.room.send("bondRequest", { pid: kid2.pid, kind: "married" });
    await wait(300);
    expect(a.rejected()).toEqual(expect.arrayContaining(["adults only", "age groups"]));
    expect(k.rejected()).toEqual(expect.arrayContaining(["age groups", "adults only"]));
    expect(k.last("bondInvite")).toBeUndefined();
    expect(k2.last("bondInvite")).toBeUndefined();
    // The friends sheet never offers marriage to a minor.
    a.room.send("friendsInfo", {});
    await wait(150);
    expect((a.last("friends") as { friends: { pid: string; can: string[] }[] }).friends.find((f) => f.pid === kid.pid)?.can).toEqual([]);
    // Two minors: best friends, yes.
    k.room.send("bondRequest", { pid: kid2.pid, kind: "best" });
    await wait(150);
    k2.room.send("bondRespond", { pid: kid.pid, accept: true });
    await wait(250);
    expect((await liveStore.bondsOf(kid.id)).find((x) => x.otherId === kid2.id)?.kind).toBe("best");
    expect(k.me().spouse).toBe("");
    for (const p of [a, k, k2]) await p.room.leave();
  });

  it("two adults, friends 7+ days, marry beside Sister Ama; they share the cottage and practise faster together; divorce ends it", async () => {
    const A = await account();
    const B = await account();
    const C = await account();
    await liveStore.addFriend(A.id, B.id, 50, Date.now() - 8 * DAY_MS);
    await liveStore.addFriend(A.id, C.id, 50, Date.now() - 2 * DAY_MS);
    const a = await join(A.token);
    const b = await join(B.token);
    const c = await join(C.token);
    // Too soon with Cal; not at the chapel with Ben.
    a.room.send("bondRequest", { pid: C.pid, kind: "married" });
    a.room.send("bondRequest", { pid: B.pid, kind: "married" });
    await wait(250);
    expect(a.rejected()).toEqual(expect.arrayContaining(["too soon", "go to the chapel"]));
    a.goTo("priestess");
    b.goTo("priestess", 14);
    a.room.send("bondRequest", { pid: B.pid, kind: "married" });
    await wait(200);
    expect(b.last("bondInvite")).toMatchObject({ pid: A.pid, kind: "married" });
    // Ben walks away before answering: the rules are checked again.
    Object.assign(b.me(), { x: b.me().x + 400 });
    b.room.send("bondRespond", { pid: A.pid, accept: true });
    await wait(250);
    expect(b.rejected()).toContain("go to the chapel");
    expect(await liveStore.spouseOf(A.id)).toBeNull();
    // Properly this time.
    a.goTo("priestess");
    b.goTo("priestess", 14);
    a.room.send("bondRequest", { pid: B.pid, kind: "married" });
    await wait(200);
    const coins = (await liveStore.wallet(A.id)).coins;
    b.room.send("bondRespond", { pid: A.pid, accept: true });
    await wait(300);
    expect(await liveStore.spouseOf(A.id)).toBe(B.id);
    expect((await liveStore.wallet(A.id)).coins).toBe(coins - PLAYER_WEDDING_FEE);
    expect(b.last("weddingScene")).toMatchObject({ id: a.room.sessionId, partner: b.room.sessionId, players: true });
    expect(a.me().spouse).toBe(b.me().name);
    expect(b.me().spouse).toBe(a.me().name);
    // Already married: no second wedding, and no villager romance either.
    await liveStore.addFriend(B.id, C.id, 50, Date.now() - 9 * DAY_MS);
    b.room.send("friendsInfo", {});
    c.goTo("priestess", -14);
    b.room.send("bondRequest", { pid: C.pid, kind: "married" });
    b.room.send("romance", { npc: "bard", act: "court" });
    await wait(250);
    expect(b.rejected().filter((r) => r === "already married").length).toBeGreaterThanOrEqual(1);

    // Together: a little faster practice when near each other.
    (b.wr as unknown as { bonds: { update(): void } }).bonds.update();
    expect(a.last("together") ?? b.last("together")).toBeDefined();
    expect((a.wr as unknown as { bonds: { bonus(s: string): number } }).bonds.bonus(a.room.sessionId)).toBe(SPOUSE_BONUS);

    // Ben may walk into Ana's private cottage; Cal may not.
    expect(await liveStore.buyHouse(A.id, 3, 0, Date.now() + DAY_MS)).toBe("ok");
    await (a.wr as unknown as { housing: { load(): Promise<void> } }).housing.load();
    await knock(b, 3);
    expect(b.me().map).toBe("house");
    await knock(c, 3);
    expect(c.me().map).toBe("ward");

    // Divorce: Ben is walked back out, the 💍 goes.
    a.room.send("bondEnd", { pid: B.pid });
    await wait(1500);
    expect(await liveStore.spouseOf(A.id)).toBeNull();
    expect(a.me().spouse).toBe("");
    expect(b.last("bondEvent")).toMatchObject({ kind: "end:married" });
    await knock(b, 3);
    expect(b.me().map).not.toBe("house");
    for (const p of [a, b, c]) await p.room.leave();
  });
});
