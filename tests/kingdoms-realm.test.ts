import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, type Room } from "@colyseus/sdk";
import type { Server } from "@colyseus/core";
import { matchMaker } from "@colyseus/core";
import {
  CLAIM_FEE, DAY_MS, DEFAULT_APPEARANCE, KINGDOM_LAWS, POLICIES, WAR_CHEST, WORLD_ROOM,
  capitalMapOf, crownKingdomOf, crownNpcOf, duelMapOf, kingdomPolicyIds, officeTitle, officesOf, parseClientMessage, policy, policyFor,
  rankWord, resetPolicies, setKingdomPolicies, treasuryCut,
  type KingdomId, type RealmView,
} from "@talesreach/shared";
import { createGameServer } from "../server/src/app.js";
import { openStore, publicId, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import { parseRealm } from "../server/src/rooms/realm.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";

// Seven kingdoms (docs/WORLDS_AND_KINGDOMS.md): every kingdom runs the realm rules on its own.

describe("seven kingdoms: rules", () => {
  it("titles, offices, crown keepers and arenas per kingdom (the Vale's unchanged)", () => {
    expect(officeTitle("monarch", 1)).toBe("Queen of the Vale");
    expect(officeTitle("monarch", 1, "sunreach")).toBe("Sultana of Sunreach");
    expect(officeTitle("commander", 0, "frosthold")).toBe("Commander of the Frosthold Guard");
    expect(rankWord("monarch", 0, "frosthold")).toBe("High Jarl");
    expect(rankWord("knight", 1, "emberfall")).toBe("Dame");
    expect(officesOf("vale")).toEqual(["monarch", "lord_crossroads", "lord_millbrook", "commander"]);
    expect(officesOf("verdance")).toEqual(["monarch", "commander"]);
    expect(crownNpcOf("vale")).toBe("captain");
    expect(crownNpcOf("frosthold")).toBe("cap_frosthold_regent");
    expect(crownKingdomOf("cap_saltmere_regent")).toBe("saltmere");
    expect(crownKingdomOf("cap_vale_regent")).toBeNull();
    expect(crownKingdomOf("cap_atlantis_regent")).toBeNull();
    expect(duelMapOf("vale")).toBe("watchhouse");
    expect(duelMapOf("frosthold")).toBe("r_0_-5");
    expect(kingdomPolicyIds("thornmarch")).toEqual(["salesTax", "waystoneFee", "huntBounty"]);
  });

  it("each kingdom's laws stay in bounds and never leak into another's", () => {
    resetPolicies();
    setKingdomPolicies("thornmarch", { huntBounty: 999, salesTax: 4, plotRent: 33 });
    expect(policyFor("thornmarch", "huntBounty")).toBe(KINGDOM_LAWS.huntBounty.max);
    expect(policyFor("thornmarch", "salesTax")).toBe(4);
    expect(policy.salesTax).toBe(POLICIES.salesTax.def); // the Vale's tax is untouched
    expect(policyFor("vale", "salesTax")).toBe(POLICIES.salesTax.def);
    expect(policyFor("frosthold", "salesTax")).toBe(POLICIES.salesTax.def);
    expect(policyFor("thornmarch", "plotRent")).toBe(POLICIES.plotRent.def); // plot rent stays the Vale's
    expect(policyFor("vale", "huntBounty")).toBe(0); // no hunter's bounty outside Thornmarch
    expect(policyFor(null, "waystoneFee")).toBe(POLICIES.waystoneFee.def);
    expect(policyFor("sunreach", "caravanToll")).toBe(KINGDOM_LAWS.caravanToll.def);
    resetPolicies();
    expect(policyFor("thornmarch", "huntBounty")).toBe(KINGDOM_LAWS.huntBounty.def);
  });

  it("a saved kingdom realm keeps only its own offices and laws, within bounds", () => {
    const r = parseRealm(JSON.stringify({
      offices: { monarch: { accountId: "a1", name: "Ana" }, lord_millbrook: { accountId: "b2", name: "Ben" }, commander: { accountId: "c3", name: "Cal" } },
      policies: { forgeTithe: { value: 25, at: 1 }, huntBounty: { value: 5, at: 1 }, plotRent: { value: 20, at: 1 }, salesTax: { value: 99, at: 1 } },
      war: { foe: "saltmere", endsAt: 5, score: 0 },
    }), "frosthold");
    expect(Object.keys(r.offices).sort()).toEqual(["commander", "monarch"]);
    expect(r.policies).toEqual({ forgeTithe: { value: 25, at: 1 } });
    expect(r.war!.foe).toBe("emberfall"); // not its rival: the saved foe falls back to its old rival
  });

  it("abuse: kingdom ids in messages are checked by the schema", () => {
    const pid = "0123456789ab";
    expect(parseClientMessage("claimThrone", { kingdom: "frosthold" }).ok).toBe(true);
    expect(parseClientMessage("claimThrone", { kingdom: "atlantis" }).ok).toBe(false);
    expect(parseClientMessage("setPolicy", { id: "huntBounty", value: 5, kingdom: "thornmarch" }).ok).toBe(true);
    expect(parseClientMessage("setPolicy", { id: "huntBounty", value: 5000 }).ok).toBe(false);
    expect(parseClientMessage("setPolicy", { id: "dragonTax", value: 5 }).ok).toBe(false);
    expect(parseClientMessage("declareWar", { foe: "saltmere" }).ok).toBe(true);
    expect(parseClientMessage("declareWar", { foe: "the Vale" }).ok).toBe(false);
    expect(parseClientMessage("appoint", { office: "commander", pid, kingdom: "verdance" }).ok).toBe(true);
    expect(parseClientMessage("realmInfo", { kingdom: "emberfall" }).ok).toBe(true);
    expect(parseClientMessage("realmInfo", { kingdom: "emberfall", all: true }).ok).toBe(false);
  });
});

// ------------------------------------------------------------------ through a real server
const PORT = 2671;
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
  await post("/profile", { name: `Kin${"abcdefghijklmnopqrstuvwxyz"[n++]}`, appearance: DEFAULT_APPEARANCE }, token);
  const id = (await liveStore.byToken(token))!.id;
  await liveStore.reward(id, 2000, "test");
  return { token, id, pid: publicId(id) };
}
interface KingdomInternals {
  state: { war: { foe: string; endsAt: number } | null; offices: Record<string, { accountId: string } | undefined> };
  atWar(): boolean;
}
interface RealmInternals {
  of(k: KingdomId): KingdomInternals;
  holder(o: string, k?: KingdomId): string | undefined;
  load(): Promise<void>;
  tick(): Promise<void>;
}
async function join(token: string) {
  setAccountStore(liveStore);
  const room: Room = await new Client(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
  const inbox: { type: string; msg: Record<string, unknown> | null }[] = [];
  room.onMessage("*", (type, msg) => inbox.push({ type: String(type), msg: (msg ?? null) as Record<string, unknown> | null }));
  await wait(250);
  const wr = matchMaker.getLocalRoomById(room.roomId) as unknown as WorldRoom;
  const me = () => wr.state.players.get(room.sessionId)!;
  const npcs = (wr as unknown as { npcs: { position(id: string): { x: number; y: number } | undefined; mapOfNpc(id: string): string | undefined } }).npcs;
  const reps = (wr as unknown as { reps: { reps: Map<string, { standing: object; fame: number; infamy: number }> } }).reps.reps;
  const to = (npc: string, dy = 10) => {
    const p = npcs.position(npc)!;
    Object.assign(me(), { map: npcs.mapOfNpc(npc), x: p.x, y: p.y + dy });
  };
  return {
    room, wr, me, inbox, sid: room.sessionId,
    realm: () => (wr as unknown as { realm: RealmInternals }).realm,
    /** Stand before a kingdom's crown keeper (its capital is built the first time anyone goes there). */
    toCrown: (k: KingdomId, dy = 10) => {
      wr.ensureMap(capitalMapOf(k));
      to(crownNpcOf(k), dy);
    },
    fame: (fame: number, infamy = 0) => reps.set(room.sessionId, { standing: {}, fame, infamy }),
    last: (type: string) => [...inbox].reverse().find((m) => m.type === type)?.msg,
    view: () => [...inbox].reverse().find((m) => m.type === "realm")?.msg as unknown as RealmView,
    rejected: () => inbox.filter((m) => m.type === "rejected").map((m) => (m.msg as { reason: string }).reason),
  };
}

describe("seven kingdoms through the server", () => {
  it("a crown claimed at a capital's Steward, one office each, a kingdom's own law, saved per kingdom, and every abuse refused", async () => {
    const kidA = await account("2011-02-02");
    const A = await account();
    const B = await account();
    const C = await account();
    const kid = await join(kidA.token);
    const a = await join(A.token);
    const b = await join(B.token);
    const c = await join(C.token);
    const realm = a.realm();

    // ---- the Steward isn't there until the capital is first visited; then they stand before the throne hall
    const fh = capitalMapOf("frosthold");
    expect(a.wr.ensureMap(fh)).toBeTruthy();
    const npcs = (a.wr as unknown as { npcs: { mapOfNpc(id: string): string | undefined } }).npcs;
    expect(npcs.mapOfNpc("cap_frosthold_regent")).toBe(fh);

    // ---- claiming from the wrong place, naming another kingdom, as a minor
    a.fame(80);
    b.fame(80);
    kid.fame(500);
    a.toCrown("vale");
    a.room.send("claimThrone", { kingdom: "frosthold" }); // at Orla's, but asking for Frosthold's crown
    b.toCrown("frosthold", 200); // in Hammerfast, but nowhere near the Steward
    b.room.send("claimThrone", {});
    kid.toCrown("sunreach");
    kid.room.send("claimThrone", {});
    await wait(250);
    expect(a.rejected()).toContain("wrong kingdom");
    expect(b.rejected()).toContain("too far");
    expect(kid.rejected()).toContain("adults only");
    expect(realm.holder("monarch")).toBeUndefined();
    expect(realm.holder("monarch", "frosthold")).toBeUndefined();
    expect(realm.holder("monarch", "sunreach")).toBeUndefined();

    // ---- claiming Frosthold's crown at its Steward: the fee goes to Frosthold's own treasury
    a.toCrown("frosthold");
    const coins = (await liveStore.wallet(A.id)).coins;
    const valeVault = (await liveStore.treasury("vale", 5)).coins;
    a.room.send("claimThrone", { kingdom: "frosthold" });
    await wait(400);
    expect(realm.holder("monarch", "frosthold")).toBe(A.id);
    expect(realm.holder("monarch")).toBeUndefined();
    expect((await liveStore.wallet(A.id)).coins).toBe(coins - CLAIM_FEE);
    expect((await liveStore.treasury("frosthold", 5)).coins).toBe(treasuryCut(CLAIM_FEE));
    expect((await liveStore.treasury("vale", 5)).coins).toBe(valeVault);
    expect(a.me().noble).toBe("High Jarl");
    expect(a.me().office).toBe("monarch");
    expect(c.last("crowned")).toMatchObject({ kingdom: "frosthold", title: "High Jarl of Frosthold" });
    b.toCrown("frosthold");
    b.room.send("claimThrone", {});
    await wait(200);
    expect(b.rejected()).toContain("throne taken");

    // ---- the sheet shows the kingdom you serve: its two offices and its own law
    a.toCrown("vale"); // even standing in the Vale, a High Jarl acts for Frosthold
    a.room.send("realmInfo", {});
    await wait(200);
    expect(a.view().kingdom).toBe("frosthold");
    expect(a.view().here).toBe("vale");
    expect(a.view().offices.map((o) => o.id)).toEqual(["monarch", "commander"]);
    expect(a.view().policies.map((p) => p.id)).toEqual(["salesTax", "waystoneFee", "forgeTithe"]);
    c.room.send("realmInfo", {});
    await wait(200);
    expect(c.view().kingdom).toBe("vale");
    expect(c.view().regents).toMatchObject({ monarch: "the Council of Elders" });
    await wait(400);
    c.room.send("realmInfo", { kingdom: "frosthold" }); // anyone may look at another kingdom's sheet
    await wait(600);
    expect(c.view().kingdom).toBe("frosthold");
    expect(c.view().offices[0]!.holder?.pid).toBe(A.pid);

    // ---- one office per player across all kingdoms
    a.room.send("claimThrone", {}); // at Orla's now: the Vale's throne
    await wait(200);
    expect(a.rejected()).toContain("has office");
    expect(realm.holder("monarch")).toBeUndefined();
    c.fame(80);
    c.toCrown("vale");
    c.room.send("claimThrone", {});
    await wait(400);
    expect(realm.holder("monarch")).toBe(C.id);
    expect(c.me().noble).toBe("King");
    c.room.send("appoint", { office: "commander", pid: A.pid }); // the High Jarl can't also command the Vale's Watch
    a.room.send("appoint", { office: "commander", pid: C.pid }); // nor the Vale's King Frosthold's guard
    a.room.send("appoint", { office: "lord_millbrook", pid: B.pid }); // Frosthold has no Lords
    await wait(300);
    expect(c.rejected()).toContain("has office");
    expect(a.rejected()).toEqual(expect.arrayContaining(["has office", "no such office"]));
    a.room.send("appoint", { office: "commander", pid: B.pid });
    await wait(300);
    expect(realm.holder("commander", "frosthold")).toBe(B.id);
    expect(b.me().noble).toBe("Commander");

    // ---- Frosthold's monarch sets Frosthold's own law, within bounds; nothing leaks
    a.room.send("setPolicy", { id: "forgeTithe", value: KINGDOM_LAWS.forgeTithe.max + 1 });
    a.room.send("setPolicy", { id: "plotRent", value: 25 }); // the Vale's law
    a.room.send("setPolicy", { id: "huntBounty", value: 5 }); // Thornmarch's law
    a.room.send("setPolicy", { id: "salesTax", value: 4, kingdom: "vale" }); // acting for another kingdom
    b.room.send("setPolicy", { id: "forgeTithe", value: 20 }); // the Commander has no say over it
    await wait(400);
    expect(a.rejected()).toEqual(expect.arrayContaining(["out of bounds", "not your power", "wrong kingdom"]));
    expect(a.rejected().filter((r) => r === "not your power").length).toBe(2);
    expect(b.rejected()).toContain("not your power");
    expect(policyFor("frosthold", "forgeTithe")).toBe(KINGDOM_LAWS.forgeTithe.def);
    a.room.send("setPolicy", { id: "forgeTithe", value: 25, kingdom: "frosthold" });
    await wait(300);
    a.room.send("setPolicy", { id: "salesTax", value: 4 });
    await wait(300);
    expect(policyFor("frosthold", "forgeTithe")).toBe(25);
    expect(policyFor("frosthold", "salesTax")).toBe(4);
    expect(policy.salesTax).toBe(POLICIES.salesTax.def); // the Vale's market tax is unchanged
    expect(policyFor("sunreach", "salesTax")).toBe(POLICIES.salesTax.def);
    expect(policyFor("sunreach", "forgeTithe")).toBe(0);
    expect(kid.last("kingdomPolicies")).toMatchObject({ frosthold: { forgeTithe: 25, salesTax: 4 } });
    a.room.send("setPolicy", { id: "forgeTithe", value: 20 });
    await wait(200);
    expect(a.rejected()).toContain("too soon");
    // The Vale's King sets the Vale's tax; Frosthold's stays its own.
    c.room.send("setPolicy", { id: "salesTax", value: 10 });
    await wait(300);
    expect(policy.salesTax).toBe(10);
    expect(policyFor("frosthold", "salesTax")).toBe(4);

    // ---- wars: only on the kingdom's rivals; no raiders yet, so a war that runs out is a stalemate
    a.room.send("declareWar", { foe: "saltmere" });
    a.room.send("declareWar", {}); // the treasury holds only the claim fee's share
    await wait(300);
    expect(a.rejected()).toEqual(expect.arrayContaining(["not a rival", "treasury too poor"]));
    await liveStore.treasuryAdd("frosthold", 1000, "test");
    const before = (await liveStore.treasury("frosthold", 5)).coins;
    a.room.send("declareWar", { foe: "emberfall" });
    await wait(400);
    expect(realm.of("frosthold").atWar()).toBe(true);
    expect(realm.of("frosthold").state.war!.foe).toBe("emberfall");
    expect(realm.of("vale").atWar()).toBe(false); // no Thornmarch raiders on the Vale's roads
    expect((await liveStore.treasury("frosthold", 5)).coins).toBe(before - WAR_CHEST);
    b.room.send("realmInfo", { kingdom: "emberfall" });
    await wait(600);
    expect(b.view().war.against.map((x) => x.id)).toEqual(["frosthold"]);
    realm.of("frosthold").state.war!.endsAt = Date.now() - 1;
    await realm.tick();
    expect(realm.of("frosthold").state.war).toBeNull();
    expect((await liveStore.treasury("frosthold", 5)).coins).toBe(before - WAR_CHEST); // no reparations

    // ---- saved and restored per kingdom (the Vale under its old key)
    expect(JSON.parse(await liveStore.meta("realm:frosthold")).offices.monarch.accountId).toBe(A.id);
    expect(JSON.parse(await liveStore.meta("realm")).offices.monarch.accountId).toBe(C.id);
    // A saved realm that breaks the one-office rule: the earlier kingdom keeps the seat.
    await liveStore.saveMeta("realm:sunreach", JSON.stringify({ offices: { monarch: { accountId: A.id, name: "Dup", since: 1, seen: Date.now() } } }));
    resetPolicies();
    await realm.load();
    expect(realm.holder("monarch", "frosthold")).toBe(A.id);
    expect(realm.holder("commander", "frosthold")).toBe(B.id);
    expect(realm.holder("monarch")).toBe(C.id);
    expect(realm.holder("monarch", "sunreach")).toBeUndefined();
    expect(policyFor("frosthold", "forgeTithe")).toBe(25);
    expect(policyFor("frosthold", "salesTax")).toBe(4);
    expect(policy.salesTax).toBe(10);

    // ---- acting from the Wildlands, and stepping down from the right kingdom only
    Object.assign(kid.me(), { map: "r_40_40" });
    kid.room.send("vote", { pid: A.pid });
    await wait(600);
    expect(kid.rejected()).toContain("no realm");
    a.room.send("abdicate", { kingdom: "vale" });
    await wait(200);
    expect(a.rejected()).toContain("wrong kingdom");
    expect(realm.holder("monarch", "frosthold")).toBe(A.id);
    // Seats in other kingdoms fall empty too when their holder is long gone.
    await b.room.leave();
    await wait(200);
    (realm.of("frosthold").state.offices.commander as unknown as { seen: number }).seen = Date.now() - 8 * DAY_MS;
    await realm.tick();
    expect(realm.holder("commander", "frosthold")).toBeUndefined();
    a.room.send("abdicate", {});
    await wait(300);
    expect(realm.holder("monarch", "frosthold")).toBeUndefined();
    expect(a.me().noble).toBe("");
    for (const p of [kid, a, c]) await p.room.leave();
  }, 30_000);
});
