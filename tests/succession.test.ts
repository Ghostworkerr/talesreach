import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, type Room } from "@colyseus/sdk";
import type { Server } from "@colyseus/core";
import { matchMaker } from "@colyseus/core";
import {
  CHALLENGE_FEE, DAY_MS, DEFAULT_APPEARANCE, DUEL_MAP, POLICIES, REBEL_FAIL_INFAMY, REBEL_FEE, STAND_FEE, WORLD_ROOM,
  canHurtPlayer, parseClientMessage, policy, resetPolicies,
} from "@talesreach/shared";
import { createGameServer } from "../server/src/app.js";
import { openStore, publicId, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import { parseRealm } from "../server/src/rooms/realm.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";

// Task 4.2: NPC regents for empty seats; succession by election, rebellion and trial of arms.

describe("succession rules", () => {
  it("abuse: succession messages carry only choices", () => {
    const pid = "0123456789ab";
    expect(parseClientMessage("standForCrown", {}).ok).toBe(true);
    expect(parseClientMessage("standForCrown", { fee: 0 }).ok).toBe(false);
    expect(parseClientMessage("vote", { pid }).ok).toBe(true);
    expect(parseClientMessage("vote", { pid, votes: 50 }).ok).toBe(false);
    expect(parseClientMessage("vote", { pid: "x".repeat(200) }).ok).toBe(false);
    expect(parseClientMessage("rebel", { rebels: 99 }).ok).toBe(false);
    expect(parseClientMessage("pledge", { side: "rebel" }).ok).toBe(true);
    expect(parseClientMessage("pledge", { side: "both" }).ok).toBe(false);
    expect(parseClientMessage("challenge", {}).ok).toBe(true);
    expect(parseClientMessage("answerChallenge", { fight: true, champion: pid }).ok).toBe(true);
    expect(parseClientMessage("answerChallenge", { fight: "yes" }).ok).toBe(false);
    expect(parseClientMessage("answerChallenge", { fight: true, winner: pid }).ok).toBe(false);
  });

  it("a trial of arms lets the two fighters hurt each other even on safe ground", () => {
    expect(canHurtPlayer("safe", "safe", { targetWanted: false, shielded: false })).toBe(false);
    expect(canHurtPlayer("safe", "safe", { targetWanted: false, shielded: false, duel: true })).toBe(true);
  });

  it("saved succession is checked on load", () => {
    const r = parseRealm(JSON.stringify({
      termEndsAt: 5,
      election: { closesAt: 9, candidates: [{ accountId: "a1", name: "Ana" }, { name: "nobody" }], votes: { v1: "a1", v2: 7 } },
      rebellion: { leaderId: "b2", leaderName: "Ben", endsAt: 3, pledges: { x: "rebel", y: "maybe" } },
      challenge: { challengerName: "no id" },
      barred: { c3: 100, d4: "soon" },
    }));
    expect(r.termEndsAt).toBe(5);
    expect(r.election!.candidates).toEqual([{ accountId: "a1", name: "Ana" }]);
    expect(r.election!.votes).toEqual({ v1: "a1" });
    expect(r.rebellion!.pledges).toEqual({ x: "rebel" });
    expect(r.challenge).toBeNull();
    expect(r.barred).toEqual({ c3: 100 });
  });
});

// ------------------------------------------------------------------ through a real server
const PORT = 2628;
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
  await post("/profile", { name: `Suc${"abcdefghijklmnopqrstuvwxyz"[n++]}`, appearance: DEFAULT_APPEARANCE }, token);
  const id = (await liveStore.byToken(token))!.id;
  await liveStore.reward(id, 1000, "test");
  return { token, id, pid: publicId(id) };
}
interface Succ {
  termEndsAt: number;
  election: { closesAt: number; candidates: { accountId: string }[]; votes: Record<string, string> } | null;
  rebellion: { endsAt: number; pledges: Record<string, string> } | null;
  challenge: { expiresAt: number; duelUntil: number; fighterId: string } | null;
  barred: Record<string, number>;
  regentAt: number;
  policies: Record<string, { value: number; at: number } | undefined>;
  lastRebellionAt: number;
}
interface RealmInternals {
  state: Succ;
  tick(): Promise<void>;
  holder(o: string): string | undefined;
  duelling(a: string, b: string): boolean;
  downed(victim: string, killer: string | null): Promise<void>;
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
  const accounts = (wr as unknown as { accountBySession: Map<string, { createdAt: unknown }> }).accountBySession;
  return {
    room, wr, me, inbox, sid: room.sessionId,
    realm: () => (wr as unknown as { realm: RealmInternals }).realm,
    toOrla: () => {
      const p = npcs.position("captain");
      Object.assign(me(), { map: npcs.mapOfNpc("captain"), x: p.x, y: p.y + 10 });
    },
    fame: (fame: number, infamy = 0) => reps.set(room.sessionId, { standing: {}, fame, infamy }),
    rep: () => reps.get(room.sessionId)!,
    /** Make the account old enough to vote and pledge. */
    age: () => {
      accounts.get(room.sessionId)!.createdAt = new Date(Date.now() - 4 * DAY_MS);
    },
    last: (type: string) => [...inbox].reverse().find((m) => m.type === type)?.msg,
    rejected: () => inbox.filter((m) => m.type === "rejected").map((m) => (m.msg as { reason: string }).reason),
    view: () => [...inbox].reverse().find((m) => m.type === "realm")?.msg as unknown as { succession: { election: { candidates: { pid: string; votes: number }[]; myVote: string } | null; canRebel: string }; regents: Record<string, string> },
  };
}

describe("succession through the server (task 4.2)", () => {
  it("regents, an election, a rebellion and a trial of arms", async () => {
    const kidA = await account("2011-02-02");
    const A = await account();
    const B = await account();
    const C = await account();
    const D = await account();
    const kid = await join(kidA.token);
    const a = await join(A.token);
    const b = await join(B.token);
    const c = await join(C.token);
    const d = await join(D.token);
    const realm = a.realm();

    // ---- regents: empty seats are held by villagers, who ease the laws back toward custom
    a.room.send("realmInfo", {});
    await wait(200);
    expect(a.view().regents).toMatchObject({ monarch: "the Council of Elders", lord_crossroads: "Hedda", lord_millbrook: "Rowan", commander: "Captain Orla" });
    realm.state.policies.salesTax = { value: 11, at: 0 };
    realm.state.policies.plotRent = { value: POLICIES.plotRent.def - 1, at: 0 };
    realm.state.regentAt = 0;
    await realm.tick();
    expect(policy.salesTax).toBe(10);
    expect(policy.plotRent).toBe(POLICIES.plotRent.def);
    expect(realm.state.policies.plotRent).toBeUndefined();
    await realm.tick(); // only once a day
    expect(policy.salesTax).toBe(10);

    // ---- A is crowned; nothing to rebel against before that
    a.fame(80);
    a.room.send("rebel", {});
    await wait(150);
    expect(a.rejected()).toContain("no monarch");
    a.toOrla();
    a.room.send("claimThrone", {});
    await wait(300);
    expect(realm.holder("monarch")).toBe(A.id);
    expect(realm.state.termEndsAt).toBeGreaterThan(Date.now() + 13 * DAY_MS);

    // ---- no election until the term ends
    b.fame(80);
    b.toOrla();
    b.room.send("standForCrown", {});
    b.room.send("vote", { pid: A.pid });
    await wait(200);
    expect(b.rejected()).toEqual(expect.arrayContaining(["no election"]));
    realm.state.termEndsAt = Date.now() - 1;
    await realm.tick();
    expect(realm.state.election?.candidates.map((x) => x.accountId)).toEqual([A.id]);
    await wait(150);
    expect(c.last("realmBanner")).toMatchObject({ kind: "election" });

    // standing: near Orla, an adult, well known, pays the fee, once
    kid.fame(500);
    kid.toOrla();
    kid.room.send("standForCrown", {});
    c.room.send("standForCrown", {});
    await wait(200);
    expect(kid.rejected()).toContain("adults only");
    expect(c.rejected()).toContain("too far");
    const coins = (await liveStore.wallet(B.id)).coins;
    b.room.send("standForCrown", {});
    await wait(250);
    b.room.send("standForCrown", {});
    await wait(200);
    expect(b.rejected()).toContain("already standing");
    expect((await liveStore.wallet(B.id)).coins).toBe(coins - STAND_FEE);
    expect(realm.state.election!.candidates.map((x) => x.accountId)).toEqual([A.id, B.id]);

    // voting: new accounts can't (no throwaway-account stuffing); one vote each; any age may vote
    c.room.send("vote", { pid: B.pid });
    await wait(150);
    expect(c.rejected()).toContain("too new");
    for (const p of [kid, c, d, b]) p.age();
    await wait(400); // votes are throttled to one every half second
    c.room.send("vote", { pid: D.pid });
    await wait(550);
    expect(c.rejected()).toContain("not a candidate");
    kid.room.send("vote", { pid: B.pid });
    c.room.send("vote", { pid: A.pid });
    d.room.send("vote", { pid: A.pid });
    await wait(550);
    c.room.send("vote", { pid: B.pid }); // changes their mind
    await wait(300);
    expect(Object.keys(realm.state.election!.votes).length).toBe(3);
    c.room.send("realmInfo", {});
    await wait(200);
    expect(c.view().succession.election!.myVote).toBe(B.pid);
    expect(c.view().succession.election!.candidates.find((x) => x.pid === B.pid)!.votes).toBe(2);
    realm.state.election!.closesAt = Date.now() - 1;
    await realm.tick();
    expect(realm.holder("monarch")).toBe(B.id);
    expect(realm.state.election).toBeNull();
    await wait(150);
    expect(b.me().office).toBe("monarch");
    expect(a.me().office).toBe("");

    // ---- a failed rebellion: too few rebels — the leader gains Infamy and is barred
    c.fame(80);
    c.room.send("rebel", {});
    b.room.send("rebel", {});
    await wait(250);
    expect(b.rejected()).toContain("you are the monarch");
    expect(realm.state.rebellion).not.toBeNull();
    d.room.send("rebel", {});
    kid.room.send("pledge", { side: "rebel" });
    b.room.send("pledge", { side: "rebel" });
    await wait(200);
    expect(d.rejected()).toContain("rebellion under way");
    expect(kid.rejected()).toContain("adults only");
    expect(b.rejected()).toContain("you are the monarch");
    await wait(400);
    d.room.send("pledge", { side: "crown" });
    await wait(200);
    realm.state.rebellion!.endsAt = Date.now() - 1;
    await realm.tick();
    expect(realm.holder("monarch")).toBe(B.id);
    expect(realm.state.barred[C.id]).toBeGreaterThan(Date.now());
    expect(c.rep().infamy).toBeGreaterThanOrEqual(REBEL_FAIL_INFAMY);
    c.fame(80);
    c.toOrla();
    c.room.send("challenge", {});
    await wait(150);
    expect(c.rejected()).toContain("barred");

    // ---- a successful rebellion: more rebels than loyal (the monarch counts as one)
    realm.state.lastRebellionAt = 0;
    const E = await account();
    const F = await account();
    const e = await join(E.token);
    const f = await join(F.token);
    for (const p of [e, f]) p.age();
    a.fame(80);
    const before = (await liveStore.wallet(A.id)).coins;
    a.room.send("rebel", {});
    await wait(250);
    expect((await liveStore.wallet(A.id)).coins).toBe(before - REBEL_FEE);
    for (const p of [e, f, d]) p.room.send("pledge", { side: "rebel" });
    await wait(250);
    realm.state.rebellion!.endsAt = Date.now() - 1;
    await realm.tick();
    expect(realm.holder("monarch")).toBe(A.id);

    // ---- a trial of arms: declined costs the monarch Fame…
    d.fame(80);
    d.toOrla();
    const dCoins = (await liveStore.wallet(D.id)).coins;
    d.room.send("challenge", {});
    await wait(250);
    expect((await liveStore.wallet(D.id)).coins).toBe(dCoins - CHALLENGE_FEE);
    await wait(100);
    expect(a.last("realmBanner")).toMatchObject({ kind: "challenged" });
    b.room.send("answerChallenge", { fight: false });
    await wait(150);
    expect(b.rejected()).toContain("not the monarch");
    a.fame(100);
    a.room.send("answerChallenge", { fight: false });
    await wait(250);
    expect(a.rep().fame).toBeLessThan(100);
    expect(realm.state.challenge).toBeNull();

    // …accepted, the fighters may duel only in the watch house, and the winner takes the throne
    d.room.send("challenge", {});
    await wait(250);
    a.room.send("answerChallenge", { fight: true, champion: D.pid }); // D is no knight
    await wait(150);
    expect(a.rejected()).toContain("champion not found");
    a.room.send("answerChallenge", { fight: true });
    await wait(250);
    expect(realm.state.challenge!.duelUntil).toBeGreaterThan(Date.now());
    Object.assign(a.me(), { map: "crossroads" });
    expect(realm.duelling(d.sid, a.sid)).toBe(false); // not both in the watch house
    Object.assign(a.me(), { map: DUEL_MAP });
    Object.assign(d.me(), { map: DUEL_MAP });
    Object.assign(e.me(), { map: DUEL_MAP });
    expect(realm.duelling(d.sid, a.sid)).toBe(true);
    expect(realm.duelling(e.sid, a.sid)).toBe(false); // bystanders can't join in
    await realm.downed(a.sid, e.sid); // downed by someone else: no effect
    expect(realm.holder("monarch")).toBe(A.id);
    await realm.downed(a.sid, d.sid);
    expect(realm.holder("monarch")).toBe(D.id);
    expect(realm.state.challenge).toBeNull();
    await wait(200);
    expect(d.me().office).toBe("monarch");
    expect(f.last("crowned")).toMatchObject({ id: d.sid });

    for (const p of [kid, a, b, c, d, e, f]) await p.room.leave();
  }, 30_000);
});
