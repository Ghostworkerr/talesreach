import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, type Room } from "@colyseus/sdk";
import type { Client as ServerClient, Server } from "@colyseus/core";
import { matchMaker } from "@colyseus/core";
import {
  DEFAULT_APPEARANCE, FINE_PER_STAR, GUARD_ARREST_RANGE, JAIL_MS_PER_STAR, JAIL_ROCK_GAP_MS, JAIL_ROCK_MS, NEW_PLAYER_SHIELD_MS,
  PVP_INFAMY, REPEAT_KILL_INFAMY, TOWN_BOUNTY_PER_STAR, WANTED_FADE_MS, WORLD_ROOM, canHurtPlayer, parseClientMessage, pardonCost,
} from "@talesreach/shared";
import { createGameServer } from "../server/src/app.js";
import { openStore, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import { Law } from "../server/src/rooms/law.js";
import { Reputations } from "../server/src/rooms/reputation.js";
import { PlayerState } from "../server/src/rooms/WorldState.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";

// Task 3.4: crime, Wanted, the Watch, fines, jail, bounties, pardons, lawless-land infamy.

describe("who may fight whom", () => {
  it("lawless land is open; criminals can be hunted outside town; the new-player shield blocks everything", () => {
    expect(canHurtPlayer("lawless", "lawless")).toBe(true);
    expect(canHurtPlayer("dangerous", "dangerous")).toBe(false);
    expect(canHurtPlayer("dangerous", "dangerous", { targetWanted: true })).toBe(true);
    expect(canHurtPlayer("safe", "dangerous", { targetWanted: true })).toBe(false);
    expect(canHurtPlayer("dangerous", "safe", { targetWanted: true })).toBe(false);
    expect(canHurtPlayer("lawless", "lawless", { shielded: true })).toBe(false);
  });

  it("abuse: crime messages with bad or extra fields are refused by their schemas", () => {
    expect(parseClientMessage("pickpocket", { npc: "server" }).ok).toBe(true);
    expect(parseClientMessage("pickpocket", { npc: "<b>" }).ok).toBe(false);
    expect(parseClientMessage("pickpocket", { npc: "server", coins: 999 }).ok).toBe(false);
    expect(parseClientMessage("arrestChoice", { choice: "escape" }).ok).toBe(false);
    expect(parseClientMessage("bountyPost", { pid: "abc", coins: 1 }).ok).toBe(false);
    expect(parseClientMessage("bountyPost", { pid: "abc", coins: 1e9 }).ok).toBe(false);
    expect(parseClientMessage("pardon", { points: 0 }).ok).toBe(false);
    expect(parseClientMessage("pardon", { points: 500 }).ok).toBe(false);
    expect(parseClientMessage("breakRock", { times: 50 }).ok).toBe(false);
  });
});

async function lawSetup(opts: { random?: () => number; engine?: "memory" | "pglite" } = {}) {
  const store: AccountStore = (await openStore("", { engine: opts.engine ?? "memory" })).store;
  setAccountStore(store);
  let now = Date.now();
  const people = new Map<string, { account: Awaited<ReturnType<AccountStore["createGuest"]>>["account"]; player: PlayerState; client: ServerClient; sent: { type: string; msg: Record<string, unknown> }[] }>();
  const rejected: string[] = [];
  const npcPos: Record<string, { x: number; y: number }> = { server: { x: 500, y: 500 }, guard_1: { x: 2000, y: 2000 }, guard_2: { x: 2000, y: 2100 }, fence: { x: 300, y: 1000 } };
  const chases: Record<string, { x: number; y: number } | null> = {};
  let boardNear = true;
  const add = async (sid: string, createdAgoMs = NEW_PLAYER_SHIELD_MS * 2) => {
    const { account } = await store.createGuest("1990-01-01");
    account.createdAt = new Date(now - createdAgoMs);
    const player = new PlayerState();
    Object.assign(player, { map: "crossroads", x: 510, y: 500, name: sid.toUpperCase(), pid: `pid-${sid}-xxxxxxxx` });
    const sent: { type: string; msg: Record<string, unknown> }[] = [];
    const client = { sessionId: sid, send: (type: string, msg: unknown) => sent.push({ type, msg: msg as Record<string, unknown> }) } as unknown as ServerClient;
    people.set(sid, { account, player, client, sent });
    await reps.join(sid);
    await law.join(sid);
    return people.get(sid)!;
  };
  const reps = new Reputations({
    account: (sid) => people.get(sid)?.account, client: (sid) => people.get(sid)?.client, player: (sid) => people.get(sid)?.player, notifyNear: () => undefined,
  });
  const placed: string[] = [];
  const law = new Law({
    maps: { crossroads: { name: "crossroads", grid: { width: 1, height: 1, tile: 16, solid: new Uint8Array(1) }, points: [], zones: [], pixelWidth: 4000, pixelHeight: 4000 } as never },
    account: (sid) => people.get(sid)?.account,
    client: (sid) => people.get(sid)?.client,
    player: (sid) => people.get(sid)?.player,
    sessions: () => [...people.keys()],
    reject: (_c, r) => rejected.push(r),
    sendWallet: async () => undefined,
    reps,
    npcs: () => ({
      has: (id) => id in npcPos,
      isNear: (c, id, range = 28) => {
        const p = people.get(c.sessionId)!.player;
        const n = npcPos[id]!;
        return Math.hypot(p.x - n.x, p.y - n.y) <= range;
      },
      position: (id) => npcPos[id],
      mapOfNpc: () => "crossroads",
      chase: (id, target) => (chases[id] = target),
    }),
    perform: () => true,
    stealth: () => 1,
    practise: () => undefined,
    downed: () => false,
    nearBoard: () => boardNear,
    remember: () => undefined,
    findPeer: (_sid, pid) => {
      const e = [...people.entries()].find(([, v]) => v.player.pid === pid);
      return e ? { sessionId: e[0], name: e[1].player.name, pid } : null;
    },
    notifyNear: () => undefined,
    place: (sid, _map, spot) => placed.push(`${sid}:${spot}`),
    random: opts.random ?? (() => 0.1),
    now: () => now,
  });
  return {
    store, law, reps, people, rejected, npcPos, chases, placed, add,
    tick: (ms: number) => (now += ms),
    away: (on: boolean) => (boardNear = !on),
    last: (sid: string, type: string) => [...people.get(sid)!.sent].reverse().find((m) => m.type === type)?.msg,
  };
}

describe("pickpocketing", () => {
  it("a clean lift pays a few coins (logged), trains Stealth, and stays secret; trying again too soon is refused", async () => {
    const t = await lawSetup({ random: () => 0.1 });
    const a = await t.add("a");
    const before = (await t.store.wallet(a.account.id)).coins;
    await t.law.pickpocket(a.client, { npc: "server" });
    const after = (await t.store.wallet(a.account.id)).coins;
    expect(after).toBeGreaterThan(before);
    expect((await t.store.economyLog(a.account.id)).at(-1)?.reason).toBe("pickpocket:server");
    expect(t.law.wanted("a")).toBe(0);
    expect(t.reps.of("a").infamy).toBe(2);
    await t.law.pickpocket(a.client, { npc: "server" });
    expect(t.rejected).toContain("they're watching you");
  });

  it("caught in the act: Wanted, the town likes you less, Infamy rises", async () => {
    const t = await lawSetup({ random: () => 0.99 });
    const a = await t.add("a");
    await t.law.pickpocket(a.client, { npc: "server" });
    expect(t.law.wanted("a")).toBe(1);
    expect(a.player.wanted).toBe(1); // public
    expect(t.reps.points("a", "crossroads")).toBe(-40);
    expect(t.last("a", "pickpocketed")).toMatchObject({ ok: false });
  });

  it("a guard in sight sees even a clean lift", async () => {
    const t = await lawSetup({ random: () => 0.1 });
    t.npcPos.guard_1 = { x: 560, y: 500 };
    const a = await t.add("a");
    await t.law.pickpocket(a.client, { npc: "server" });
    expect(t.last("a", "pickpocketed")).toMatchObject({ ok: true, seen: true });
    expect(t.law.wanted("a")).toBe(1);
  });

  it("abuse: no stealing from the Watch, the fence, the air, or from across the square", async () => {
    const t = await lawSetup();
    const a = await t.add("a");
    await t.law.pickpocket(a.client, { npc: "guard_1" });
    await t.law.pickpocket(a.client, { npc: "fence" });
    await t.law.pickpocket(a.client, { npc: "nobody" });
    a.player.x = 900;
    await t.law.pickpocket(a.client, { npc: "server" });
    expect(t.rejected).toEqual(["can't steal that", "can't steal that", "can't steal that", "too far"]);
    expect(await t.store.economyLog(a.account.id)).toHaveLength(1); // just the starting purse
  });
});

describe("the Watch", () => {
  it("guards chase a Wanted player in sight and arrest them up close; paying the fine clears your name", async () => {
    const t = await lawSetup({ random: () => 0.99 });
    const a = await t.add("a");
    await t.law.pickpocket(a.client, { npc: "server" }); // 1 star
    t.npcPos.guard_1 = { x: 600, y: 500 };
    t.law.update();
    expect(t.chases.guard_1).toEqual({ x: 510, y: 500 });
    t.npcPos.guard_1 = { x: 510 + GUARD_ARREST_RANGE - 2, y: 500 };
    t.law.update();
    expect(t.last("a", "arrested")).toMatchObject({ stars: 1, fine: FINE_PER_STAR });
    expect(t.law.held("a")).toBe(true);
    await t.store.reward(a.account.id, 50, "test");
    const before = (await t.store.wallet(a.account.id)).coins;
    await t.law.arrestChoice(a.client, { choice: "fine" });
    expect((await t.store.wallet(a.account.id)).coins).toBe(before - FINE_PER_STAR);
    expect((await t.store.economyLog(a.account.id)).at(-1)?.reason).toBe("fine");
    expect(t.law.wanted("a")).toBe(0);
    expect(t.law.held("a")).toBe(false);
  });

  it("jail: an arrest left unanswered becomes jail; breaking rocks shortens it (not too fast); time served clears you", async () => {
    const t = await lawSetup({ random: () => 0.99 });
    const a = await t.add("a");
    await t.law.pickpocket(a.client, { npc: "server" });
    t.npcPos.guard_1 = { x: 512, y: 500 };
    t.law.update();
    t.tick(30_000);
    t.law.update();
    expect(t.placed).toContain("a:jail_cell");
    const until = t.last("a", "jailed")!.until as number;
    t.law.breakRock(a.client);
    t.law.breakRock(a.client); // too quick
    expect(t.rejected).toContain("too fast");
    expect(t.last("a", "jailed")!.until).toBe(until - JAIL_ROCK_MS);
    t.tick(JAIL_ROCK_GAP_MS);
    t.law.breakRock(a.client);
    expect(t.last("a", "jailed")!.until).toBe(until - 2 * JAIL_ROCK_MS);
    // Leaving doesn't end a sentence: it's saved and you're back in the cell on return.
    const saved = t.law.leave("a")!;
    await t.store.saveLaw(a.account.id, saved);
    t.placed.length = 0;
    await t.law.join("a");
    expect(t.placed).toContain("a:jail_cell");
    t.tick(JAIL_MS_PER_STAR);
    t.law.update();
    expect(t.placed).toContain("a:jail_exit");
    expect(t.law.wanted("a")).toBe(0);
    expect(t.last("a", "lawFree")).toMatchObject({ how: "jail" });
  });

  it("abuse: choosing with no arrest, breaking rocks out of jail, and a fine you can't pay are refused", async () => {
    const t = await lawSetup({ random: () => 0.99 });
    const a = await t.add("a");
    await t.law.arrestChoice(a.client, { choice: "fine" });
    t.law.breakRock(a.client);
    expect(t.rejected).toEqual(["not arrested", "not in jail"]);
    await t.law.pickpocket(a.client, { npc: "server" });
    t.npcPos.guard_1 = { x: 512, y: 500 };
    t.law.update();
    await t.store.spend(a.account.id, (await t.store.wallet(a.account.id)).coins, "test");
    await t.law.arrestChoice(a.client, { choice: "fine" });
    expect(t.rejected).toContain("not enough coins");
    expect(t.law.held("a")).toBe(true);
  });

  it("lie low and Wanted stars fade", async () => {
    const t = await lawSetup({ random: () => 0.99 });
    const a = await t.add("a");
    await t.law.pickpocket(a.client, { npc: "server" });
    t.tick(WANTED_FADE_MS + 1);
    t.law.update();
    expect(t.law.wanted("a")).toBe(0);
    expect(t.last("a", "wanted")).toMatchObject({ stars: 0, faded: true });
  });
});

describe("bounties, kills and pardons", () => {
  for (const engine of ["memory", "pglite"] as const) {
    it(`bringing down a criminal pays the town's and players' bounties and sends them to jail (${engine})`, async () => {
      const t = await lawSetup({ random: () => 0.99, engine });
      const crook = await t.add("crook");
      const hunter = await t.add("hunter");
      const poster = await t.add("poster");
      // Only criminals can have a price on their head.
      await t.law.bountyPost(poster.client, { pid: crook.player.pid, coins: 10 });
      expect(t.rejected).toContain("not a criminal");
      await t.law.pickpocket(crook.client, { npc: "server" });
      await t.law.bountyPost(poster.client, { pid: crook.player.pid, coins: 10 });
      await t.law.bountyPost(poster.client, { pid: poster.player.pid, coins: 10 });
      expect(t.rejected).toContain("not a criminal"); // the poster isn't wanted
      expect((await t.store.economyLog(poster.account.id)).at(-1)?.reason).toBe("bounty_post");
      expect(await t.store.bountyTotals([crook.account.id])).toEqual({ [crook.account.id]: 10 });
      const before = (await t.store.wallet(hunter.account.id)).coins;
      await t.law.downed("crook", "hunter", "dangerous");
      expect((await t.store.wallet(hunter.account.id)).coins).toBe(before + TOWN_BOUNTY_PER_STAR + 10);
      expect(await t.store.bountyTotals([crook.account.id])).toEqual({});
      expect(t.placed).toContain("crook:jail_cell");
      // Claimed once only.
      expect(await t.store.claimBounties(crook.account.id, hunter.account.id)).toBe(0);
    });
  }

  it("downing an innocent in lawless land adds Infamy, and much more for the same victim again", async () => {
    const t = await lawSetup();
    await t.add("a");
    await t.add("b");
    await t.law.downed("b", "a", "lawless");
    expect(t.reps.of("a").infamy).toBe(PVP_INFAMY);
    await t.law.downed("b", "a", "lawless");
    expect(t.reps.of("a").infamy).toBe(PVP_INFAMY + REPEAT_KILL_INFAMY);
    // Monsters and accidents outside lawless land: no infamy for anyone.
    await t.law.downed("b", null, "dangerous");
    expect(t.reps.of("a").infamy).toBe(PVP_INFAMY + REPEAT_KILL_INFAMY);
  });

  it("a pardon wipes Infamy for coins — not while Wanted, not from afar, not more than you have", async () => {
    const t = await lawSetup({ random: () => 0.99 });
    const a = await t.add("a");
    t.reps.apply("a", { infamy: 20 });
    await t.law.pardon(a.client, { points: 30 });
    t.away(true);
    await t.law.pardon(a.client, { points: 5 });
    t.away(false);
    expect(t.rejected).toEqual(["not that infamous", "too far"]);
    const before = (await t.store.wallet(a.account.id)).coins;
    await t.law.pardon(a.client, { points: 5 });
    expect(t.reps.of("a").infamy).toBe(15);
    expect((await t.store.wallet(a.account.id)).coins).toBe(before - pardonCost(5));
    await t.law.pickpocket(a.client, { npc: "server" }); // caught: Wanted
    await t.law.pardon(a.client, { points: 5 });
    expect(t.rejected).toContain("wanted");
  });

  it("new characters are shielded from player fights for their first hours", async () => {
    const t = await lawSetup();
    await t.add("fresh", 60_000);
    await t.add("old");
    expect(t.law.shielded("fresh")).toBe(true);
    expect(t.law.shielded("old")).toBe(false);
  });
});

// Through a real server: the fence, inn beds, jail freezing you in place, and cheating clients.
const PORT = 2613;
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
  await post("/profile", { name: `Law${"abcdefgh"[n++]}`, appearance: DEFAULT_APPEARANCE }, token);
  const room: Room = await new Client(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
  const inbox: { type: string; msg: Record<string, unknown> }[] = [];
  room.onMessage("*", (type, msg) => inbox.push({ type: String(type), msg: (msg ?? {}) as Record<string, unknown> }));
  await wait(200);
  return { room, inbox, rejected: () => inbox.filter((m) => m.type === "rejected").map((m) => m.msg.reason as string) };
}
const serverRoom = (room: Room) => matchMaker.getLocalRoomById(room.roomId) as unknown as WorldRoom;

describe("the law through the server (task 3.4)", () => {
  it("abuse: fake arrests, rock-breaking and pardons from afar are refused; the fence ignores honest folk", async () => {
    const p = await player();
    p.room.send("arrestChoice", { choice: "fine" });
    p.room.send("breakRock", {});
    p.room.send("pardon", { points: 5 });
    p.room.send("pickpocket", { npc: "guard_1" });
    p.room.send("shopOpen", { vendor: "fence" });
    await wait(300);
    expect(p.rejected(), JSON.stringify(p.rejected())).toEqual(["not arrested", "not in jail", "too far", "can't steal that", "too far"]);
    // Next to the fence, still honest: no deal.
    const fence = serverRoom(p.room).state.npcs.get("fence")!;
    const me = serverRoom(p.room).state.players.get(p.room.sessionId)!;
    Object.assign(me, { map: "crossroads", x: fence.x + 6, y: fence.y });
    p.room.send("shopOpen", { vendor: "fence" });
    await wait(250);
    expect(p.rejected()).toContain("doesn't know you");
    await p.room.leave();
  });

  it("a jailed player can't walk, fight or rent a bed; Wanted shows on the character", async () => {
    const p = await player();
    const room = serverRoom(p.room);
    const sid = p.room.sessionId;
    room.law.crime(sid, 2, { infamy: 1 });
    await wait(150);
    expect(room.state.players.get(sid)!.wanted).toBe(2);
    // Criminals get no beds.
    p.room.send("rentRoom", {});
    await wait(200);
    expect(p.rejected()).toContain("wanted");
    // Off to jail: inputs are ignored there.
    (room.law as unknown as { jail(s: string): void }).jail(sid);
    await wait(200);
    const me = room.state.players.get(sid)!;
    expect(me.jailed).toBe(true);
    const x = me.x;
    for (let i = 1; i <= 5; i++) p.room.send("input", { seq: me.ack + i, x: 1, y: 0 });
    p.room.send("attack", { aim: { x: 1, y: 0 } });
    await wait(400);
    expect(me.x).toBe(x);
    expect(p.rejected()).toContain("held");
    await p.room.leave();
  });
});
