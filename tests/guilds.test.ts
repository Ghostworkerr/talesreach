import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, type Room } from "@colyseus/sdk";
import type { Server } from "@colyseus/core";
import { matchMaker } from "@colyseus/core";
import {
  DEFAULT_APPEARANCE, GUILD_FOUND_COST, WORLD_ROOM, canInvite, canKick, cleanGuildName, cleanGuildTag, parseClientMessage,
} from "@talesreach/shared";
import { createGameServer } from "../server/src/app.js";
import { openStore, publicId, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";

// Task 3.5: guilds and guild chat.

describe("guild rules", () => {
  it("names and tags are tidied, polite and the right shape", () => {
    expect(cleanGuildName("  The   Oak  Wardens ")).toBe("The Oak Wardens");
    expect(cleanGuildName("Hunter's Lodge")).toBe("Hunter's Lodge");
    expect(cleanGuildName("ab")).toBeNull();
    expect(cleanGuildName("x".repeat(25))).toBeNull();
    expect(cleanGuildName("<script>")).toBeNull();
    expect(cleanGuildName("Guild 42")).toBeNull();
    expect(cleanGuildName("Fuck Squad")).toBeNull();
    expect(cleanGuildTag("oak")).toBe("OAK");
    expect(cleanGuildTag("A")).toBeNull();
    expect(cleanGuildTag("TOOLONG")).toBeNull();
    expect(cleanGuildTag("O K")).toBeNull();
  });

  it("ranks: Officers invite and remove Members; only the Leader handles Officers", () => {
    expect(canInvite("leader") && canInvite("officer")).toBe(true);
    expect(canInvite("member")).toBe(false);
    expect(canKick("leader", "officer")).toBe(true);
    expect(canKick("officer", "member")).toBe(true);
    expect(canKick("officer", "officer")).toBe(false);
    expect(canKick("member", "member")).toBe(false);
    expect(canKick("leader", "leader")).toBe(false);
  });

  it("abuse: guild messages with bad or extra fields are refused by their schemas", () => {
    expect(parseClientMessage("guildCreate", { name: "The Oaks", tag: "OAK" }).ok).toBe(true);
    expect(parseClientMessage("guildCreate", { name: "The Oaks", tag: "OAKSS" }).ok).toBe(false);
    expect(parseClientMessage("guildCreate", { name: "x".repeat(200), tag: "OAK" }).ok).toBe(false);
    expect(parseClientMessage("guildCreate", { name: "The Oaks", tag: "OAK", coins: 0 }).ok).toBe(false);
    expect(parseClientMessage("guildInvite", { pid: "nope" }).ok).toBe(false);
    expect(parseClientMessage("guildRank", { pid: "abcdefabcdef", rank: "king" }).ok).toBe(false);
    expect(parseClientMessage("guildMotd", { text: "x".repeat(500) }).ok).toBe(false);
    expect(parseClientMessage("chat", { channel: "guild", text: "hi" }).ok).toBe(true);
    expect(parseClientMessage("chat", { channel: "world", text: "hi" }).ok).toBe(false);
  });
});

for (const engine of ["memory", "pglite"] as const) {
  describe(`guild store (${engine})`, () => {
    it("founding pays the fee (logged); names and tags are unique; one guild per account; the guild never overfills", async () => {
      const store = (await openStore("", { engine })).store;
      const mk = async (name: string, coins = 400) => {
        const { account } = await store.createGuest("1990-01-01");
        await store.setProfile(account.id, name, "{}");
        await store.reward(account.id, coins, "test");
        return account.id;
      };
      const a = await mk("Ana");
      const b = await mk("Ben");
      const c = await mk("Cal");
      const poor = await mk("Pip", 0);
      const before = (await store.wallet(a)).coins;
      const made = await store.createGuild(a, "The Oaks", "OAK", GUILD_FOUND_COST);
      expect(made.ok).toBe(true);
      expect((await store.wallet(a)).coins).toBe(before - GUILD_FOUND_COST);
      expect((await store.economyLog(a)).at(-1)?.reason).toBe("guild_found");
      expect(await store.createGuild(b, "the oaks", "XYZ", GUILD_FOUND_COST)).toEqual({ ok: false, why: "name taken" });
      expect(await store.createGuild(b, "Elms", "oak", GUILD_FOUND_COST)).toEqual({ ok: false, why: "tag taken" });
      expect(await store.createGuild(a, "Second", "TWO", GUILD_FOUND_COST)).toEqual({ ok: false, why: "in a guild" });
      expect(await store.createGuild(poor, "Paupers", "PAU", GUILD_FOUND_COST)).toEqual({ ok: false, why: "poor" });
      expect((await store.wallet(b)).coins).toBe(420); // nothing taken for refused tries
      const id = made.ok ? made.guild.id : 0;
      expect(await store.joinGuild(id, b, 2)).toBe("ok");
      expect(await store.joinGuild(id, b, 30)).toBe("in a guild");
      expect(await store.joinGuild(id, c, 2)).toBe("full");
      expect(await store.guildOf(b)).toMatchObject({ guild: { name: "The Oaks", tag: "OAK" }, rank: "member" });
      expect((await store.guildMembers(id)).map((m) => [m.name, m.rank])).toEqual([["Ana", "leader"], ["Ben", "member"]]);
    });

    it("handing over leadership; the leader leaving passes it on; the last one out closes the guild", async () => {
      const store = (await openStore("", { engine })).store;
      const mk = async (name: string) => {
        const { account } = await store.createGuest("1990-01-01");
        await store.setProfile(account.id, name, "{}");
        await store.reward(account.id, 400, "test");
        return account.id;
      };
      const a = await mk("Ana");
      const b = await mk("Ben");
      const c = await mk("Cal");
      const made = await store.createGuild(a, "The Oaks", "OAK", GUILD_FOUND_COST);
      const id = made.ok ? made.guild.id : 0;
      await store.joinGuild(id, b, 30);
      await store.joinGuild(id, c, 30);
      await store.setGuildRank(id, c, "officer");
      // The longest-serving Officer takes over (Cal, not Ben who is only a Member).
      expect(await store.leaveGuild(a)).toEqual({ guildId: id, disbanded: false, newLeader: c });
      expect((await store.guildOf(c))?.rank).toBe("leader");
      expect(await store.setGuildRank(id, b, "leader")).toBe(true);
      expect((await store.guildOf(c))?.rank).toBe("officer");
      expect(await store.setGuildRank(id, a, "officer")).toBe(false); // not a member any more
      expect((await store.leaveGuild(b))?.newLeader).toBe(c);
      expect(await store.leaveGuild(c)).toEqual({ guildId: id, disbanded: true, newLeader: null });
      expect(await store.guildOf(c)).toBeNull();
      // The name is free again.
      await store.reward(a, 400, "test");
      expect((await store.createGuild(a, "The Oaks", "OAK", GUILD_FOUND_COST)).ok).toBe(true);
    });
  });
}

// Through a real server: founding, invites, ranks, guild chat, and cheating clients.
const PORT = 2614;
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
  return (await res.json()) as { token: string; account?: { id: string } };
}
let n = 0;
async function player(dob = "1990-01-01") {
  setAccountStore(liveStore);
  const { token } = await post("/guest", { dob });
  const name = `Guild${"abcdefghijkl"[n++]}`;
  await post("/profile", { name, appearance: DEFAULT_APPEARANCE }, token);
  const room: Room = await new Client(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
  const inbox: { type: string; msg: Record<string, unknown> }[] = [];
  room.onMessage("*", (type, msg) => inbox.push({ type: String(type), msg: (msg ?? {}) as Record<string, unknown> }));
  await wait(200);
  const wr = matchMaker.getLocalRoomById(room.roomId) as unknown as WorldRoom;
  const me = () => wr.state.players.get(room.sessionId)!;
  const accountId = (wr as unknown as { accountBySession: Map<string, { id: string }> }).accountBySession.get(room.sessionId)!.id;
  return {
    room, inbox, name, wr, me, accountId, pid: publicId(accountId),
    rejected: () => inbox.filter((m) => m.type === "rejected").map((m) => m.msg.reason as string),
    last: (type: string) => [...inbox].reverse().find((m) => m.type === type)?.msg,
    toBoard: () => {
      const maps = (wr as unknown as { maps: Record<string, { points: { type: string; x: number; y: number }[] }> }).maps;
      const board = maps.crossroads!.points.find((p) => p.type === "quest_board")!;
      Object.assign(me(), { map: "crossroads", x: board.x, y: board.y + 12 });
    },
  };
}

describe("guilds through the server (task 3.5)", () => {
  it("found, invite, join, chat as a guild, promote, remove — and every cheat along the way is refused", async () => {
    const lead = await player();
    const recruit = await player();
    const outsider = await player();
    // Founding: not from afar, not without coins, not with a rude name.
    lead.room.send("guildCreate", { name: "The Oak Wardens", tag: "OAK" });
    await wait(200);
    expect(lead.rejected()).toContain("too far");
    lead.toBoard();
    lead.room.send("guildCreate", { name: "The Oak Wardens", tag: "OAK" });
    await wait(250);
    expect(lead.rejected()).toContain("not enough coins");
    await liveStore.reward(lead.accountId, 500, "test");
    lead.room.send("guildCreate", { name: "Shit Lords", tag: "OAK" });
    await wait(150);
    expect(lead.rejected()).toContain("bad guild name");
    lead.room.send("guildCreate", { name: "The Oak Wardens", tag: "oak" });
    await wait(300);
    expect(lead.last("guildFounded")).toEqual({ name: "The Oak Wardens", tag: "OAK" });
    expect(lead.me().guildTag).toBe("OAK");
    expect((await liveStore.economyLog(lead.accountId)).at(-1)?.reason).toBe("guild_found");

    // Guild chat with no guild; joining without an invite; a Member can't invite.
    recruit.room.send("chat", { channel: "guild", text: "hello?" });
    recruit.room.send("guildRespond", { accept: true });
    recruit.room.send("guildInvite", { pid: outsider.pid });
    recruit.room.send("guildKick", { pid: lead.pid });
    await wait(250);
    expect(recruit.rejected()).toEqual(["not in a guild", "no invite", "not in a guild", "not in a guild"]);

    lead.room.send("guildInvite", { pid: recruit.pid });
    await wait(200);
    expect(recruit.last("guildInvite")).toMatchObject({ name: "The Oak Wardens", tag: "OAK", from: lead.name });
    recruit.room.send("guildRespond", { accept: true });
    await wait(300);
    expect(recruit.me().guildTag).toBe("OAK");
    expect((recruit.last("guild") as { guild: { members: unknown[]; myRank: string } }).guild).toMatchObject({ myRank: "member" });
    expect((lead.last("guild") as { guild: { members: unknown[] } }).guild.members).toHaveLength(2);

    // Accepting the same invite twice does nothing.
    recruit.room.send("guildRespond", { accept: true });
    await wait(150);
    expect(recruit.rejected()).toContain("no invite");

    // Guild chat reaches guild mates wherever they are — not outsiders standing right there.
    Object.assign(outsider.me(), { map: lead.me().map, x: lead.me().x + 4, y: lead.me().y });
    lead.room.send("chat", { channel: "guild", text: "Welcome to the Wardens!" });
    await wait(250);
    expect(recruit.inbox.some((m) => m.type === "chat" && m.msg.channel === "guild" && m.msg.text === "Welcome to the Wardens!")).toBe(true);
    expect(outsider.inbox.some((m) => m.type === "chat" && m.msg.channel === "guild")).toBe(false);

    // A Member can't promote, set the message or remove the Leader.
    recruit.room.send("guildRank", { pid: recruit.pid, rank: "leader" });
    recruit.room.send("guildMotd", { text: "I'm in charge now" });
    recruit.room.send("guildKick", { pid: lead.pid });
    await wait(250);
    expect(recruit.rejected().slice(-3)).toEqual(["not allowed", "not allowed", "not allowed"]);

    // The Leader promotes; the message of the day is cleaned (no contact details or links).
    lead.room.send("guildRank", { pid: recruit.pid, rank: "officer" });
    lead.room.send("guildMotd", { text: "Meet at dusk! add me on snapchat oakboss www.example.com" });
    await wait(300);
    const sheet = (recruit.last("guild") as { guild: { motd: string; myRank: string } }).guild;
    expect(sheet.myRank).toBe("officer");
    expect(sheet.motd).toContain("Meet at dusk!");
    expect(sheet.motd).not.toMatch(/oakboss|example/);

    // Not in your guild; can't rank yourself.
    lead.room.send("guildKick", { pid: outsider.pid });
    lead.room.send("guildRank", { pid: lead.pid, rank: "member" });
    await wait(200);
    expect(lead.rejected().slice(-2)).toEqual(["not in your guild", "not allowed"]);

    // Removing a member clears their tag at once.
    lead.room.send("guildKick", { pid: recruit.pid });
    await wait(300);
    expect(recruit.me().guildTag).toBe("");
    expect(recruit.last("guild")).toEqual({ guild: null });
    for (const p of [lead, recruit, outsider]) await p.room.leave();
  });

  it("blocked players can't invite each other; membership comes back after you log in again", async () => {
    const lead = await player();
    const other = await player();
    await liveStore.reward(lead.accountId, 500, "test");
    lead.toBoard();
    lead.room.send("guildCreate", { name: "Night Owls", tag: "OWL" });
    await wait(300);
    other.room.send("block", { pid: lead.pid });
    await wait(150);
    lead.room.send("guildInvite", { pid: other.pid });
    await wait(150);
    expect(lead.rejected()).toContain("player not found");
    expect(other.last("guildInvite")).toBeUndefined();
    await lead.room.leave();
    await other.room.leave();
    expect((await liveStore.guildOf(lead.accountId))?.guild.tag).toBe("OWL");
  });
});
