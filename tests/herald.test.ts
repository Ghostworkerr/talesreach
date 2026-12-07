import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, type Room } from "@colyseus/sdk";
import type { Server } from "@colyseus/core";
import { matchMaker } from "@colyseus/core";
import { DAY_MS, DEFAULT_APPEARANCE, TOWN_BOUNTY_PER_STAR, WORLD_ROOM } from "@talesreach/shared";
import { createGameServer } from "../server/src/app.js";
import { openStore, publicId, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import { DiscordSink, Herald, isWebhookUrl } from "../server/src/herald.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";

// Task 3.8: the Herald (world news), the public Most Wanted list, and Discord posts.

const HOOK = "https://discord.com/api/webhooks/123456789/abcDEF-123_xyz";

describe("the Herald and Discord", () => {
  it("safety: a minor is never named in public news", () => {
    expect(Herald.publicName({ name: "Tobin", dob: "1990-01-01" })).toBe("Tobin");
    expect(Herald.publicName({ name: "Tobin", dob: "2011-01-01" })).toBe("a young adventurer");
  });

  it("only real Discord webhook addresses are used", () => {
    expect(isWebhookUrl(HOOK)).toBe(true);
    expect(isWebhookUrl("http://discord.com/api/webhooks/1/abc")).toBe(false);
    expect(isWebhookUrl("https://discord.com.evil.example/api/webhooks/1/abc")).toBe(false);
    expect(isWebhookUrl("https://evil.example/?u=https://discord.com/api/webhooks/1/abc")).toBe(false);
    expect(isWebhookUrl("https://discord.com/api/webhooks/1/abc/../../users")).toBe(false);
    expect(DiscordSink.fromEnv({ DISCORD_WEBHOOK_URL: "https://example.com/hook" })).toBeNull();
    expect(DiscordSink.fromEnv({})).toBeNull();
    expect(DiscordSink.fromEnv({ DISCORD_WEBHOOK_URL: HOOK })).toBeInstanceOf(DiscordSink);
  });

  it("Discord posts are batched, a few lines at a time, and can't ping anyone", async () => {
    const posts: { url: string; body: { content: string; allowed_mentions: unknown } }[] = [];
    const sink = new DiscordSink(HOOK, 20, async (url, body) => void posts.push({ url, body: body as never }));
    for (let i = 0; i < 7; i++) sink.send(`line ${i} @everyone`);
    // Wait for both batches (a busy machine may run the 20 ms timer late), then a little longer
    // to be sure no third post follows.
    for (let t = 0; t < 100 && posts.length < 2; t++) await new Promise((r) => setTimeout(r, 20));
    await new Promise((r) => setTimeout(r, 60));
    expect(posts.length).toBe(2);
    expect(posts[0]!.url).toBe(HOOK);
    expect(posts[0]!.body.content.split("\n").length).toBe(5);
    expect(posts[1]!.body.content.split("\n").length).toBe(2);
    expect(posts[0]!.body.allowed_mentions).toEqual({ parse: [] });
  });

  for (const engine of ["memory", "pglite"] as const) {
    it(`news is kept newest first; a "first" happens once; top bounties add up (${engine})`, async () => {
      const store = (await openStore("", { engine })).store;
      const lines: string[] = [];
      const herald = new Herald(store, { send: (l) => lines.push(l) });
      await herald.post("guild", [{ name: "Ana", dob: "1990-01-01" }], (a) => `⚔️ ${a} founded a guild.`);
      await herald.first("skill:smithing:1", [{ name: "Kid", dob: "2012-01-01" }], (a) => `🏅 ${a} was first.`);
      await herald.first("skill:smithing:1", [{ name: "Ben", dob: "1990-01-01" }], (a) => `🏅 ${a} was first.`);
      expect((await store.news(10)).map((n) => n.text)).toEqual(["🏅 a young adventurer was first.", "⚔️ Ana founded a guild."]);
      expect(lines).toEqual(["⚔️ Ana founded a guild.", "🏅 a young adventurer was first."]);
      const mk = async (name: string) => {
        const { account } = await store.createGuest("1990-01-01");
        await store.setProfile(account.id, name, "{}");
        await store.reward(account.id, 1000, "test");
        return account.id;
      };
      const [a, b, c] = [await mk("Ana"), await mk("Ben"), await mk("Cal")];
      expect(await store.postBounty(a, b, 50)).toBe("ok");
      expect(await store.postBounty(c, b, 70)).toBe("ok");
      expect(await store.postBounty(a, c, 100)).toBe("ok");
      expect(await store.topBounties(5)).toEqual([
        expect.objectContaining({ accountId: b, name: "Ben", coins: 120 }),
        expect.objectContaining({ accountId: c, name: "Cal", coins: 100 }),
      ]);
    });
  }
});

// ------------------------------------------------------------------ through a real server
const PORT = 2626;
let server: Server;
let liveStore: AccountStore;
const sent: string[] = [];
beforeAll(async () => {
  liveStore = (await openStore("")).store;
  server = createGameServer({ store: liveStore, rateLimits: { general: 10_000, login: 10_000 }, newsSink: { send: (l) => sent.push(l) } });
  await server.listen(PORT, "127.0.0.1");
});
afterAll(async () => {
  await server.gracefullyShutdown(false);
});
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const api = `http://127.0.0.1:${PORT}/api`;
async function post(path: string, body: unknown, token?: string) {
  const res = await fetch(`${api}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return (await res.json()) as { token: string };
}
async function account(name: string, dob = "1990-01-01") {
  setAccountStore(liveStore);
  const { token } = await post("/guest", { dob });
  await post("/profile", { name, appearance: DEFAULT_APPEARANCE }, token);
  const id = (await liveStore.byToken(token))!.id;
  await liveStore.reward(id, 800, "test");
  return { token, id, pid: publicId(id) };
}
async function join(token: string) {
  setAccountStore(liveStore);
  const room: Room = await new Client(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
  room.onMessage("*", () => undefined);
  await wait(250);
  const wr = matchMaker.getLocalRoomById(room.roomId) as unknown as WorldRoom;
  const npcs = (wr as unknown as { npcs: { position(id: string): { x: number; y: number }; mapOfNpc(id: string): string } }).npcs;
  const me = () => wr.state.players.get(room.sessionId)!;
  return {
    room, wr, me,
    toAma: (dx = 0) => {
      const p = npcs.position("priestess");
      Object.assign(me(), { map: npcs.mapOfNpc("priestess"), x: p.x + dx, y: p.y + 10 });
    },
    stars: (n: number) => {
      // A fresh crime, so the stars don't fade before the page is read.
      Object.assign((wr as unknown as { law: { recs: Map<string, object> } }).law.recs.get(room.sessionId)!, { stars: n, lastCrimeAt: Date.now() });
    },
  };
}

describe("the Herald and Most Wanted pages through the server (task 3.8)", () => {
  it("weddings, big bounties and family names make the news; minors stay anonymous; outlaws are listed", async () => {
    const ana = await account("Anwen");
    const bran = await account("Bram");
    const kid = await account("Kiri", "2011-04-04");
    const kidOutlaw = await account("Nipper", "2010-06-06");
    const away = await account("Rook");
    await liveStore.addFriend(ana.id, bran.id, 50, Date.now() - 9 * DAY_MS);
    const a = await join(ana.token);
    const b = await join(bran.token);
    const k = await join(kid.token);
    const ko = await join(kidOutlaw.token);
    // A wedding.
    a.toAma();
    b.toAma(14);
    a.room.send("bondRequest", { pid: bran.pid, kind: "married" });
    await wait(200);
    b.room.send("bondRespond", { pid: ana.pid, accept: true });
    await wait(300);
    // A minor founds a family line: told, but not named.
    k.room.send("familyName", { name: "Fairbrook" });
    await wait(300);
    // Bram turns outlaw; Anwen puts a big price on him (at the board).
    b.stars(3);
    ko.stars(2);
    (a.wr as unknown as { law: { h: { nearBoard(s: string): boolean } } }).law.h.nearBoard = () => true;
    a.room.send("bountyPost", { pid: bran.pid, coins: 150 });
    await wait(300);
    // Someone who's away still carries a posted bounty.
    expect(await liveStore.postBounty(ana.id, away.id, 60)).toBe("ok");

    const hr = await fetch(`${api}/public/herald`);
    expect(hr.headers.get("access-control-allow-origin")).toBe("*");
    const { news } = (await hr.json()) as { news: { text: string; kind: string }[] };
    const texts = news.map((n) => n.text);
    expect(texts.some((t) => t.includes("Anwen") && t.includes("Bram") && t.includes("married"))).toBe(true);
    expect(texts.some((t) => t.includes("a young adventurer") && t.includes("Fairbrook"))).toBe(true);
    expect(texts.some((t) => t.includes("150 coins") && t.includes("Bram"))).toBe(true);
    expect(texts.join(" ")).not.toContain("Kiri");
    expect(sent).toEqual(expect.arrayContaining(texts));

    const wr = await fetch(`${api}/public/wanted`);
    expect(wr.headers.get("access-control-allow-origin")).toBe("*");
    const { entries } = (await wr.json()) as { entries: { pid: string; name: string; stars: number; bounty: number; online: boolean }[] };
    expect(entries[0]).toMatchObject({ name: "Bram", stars: 3, bounty: 3 * TOWN_BOUNTY_PER_STAR + 150, online: true });
    expect(entries).toEqual(expect.arrayContaining([expect.objectContaining({ name: "Rook", stars: 0, bounty: 60, online: false })]));
    // Safety: young outlaws never appear on the public posters.
    expect(entries.some((e) => e.name === "Nipper")).toBe(false);
    // Nothing private leaks: no account ids, no birthdays.
    expect(JSON.stringify(entries)).not.toMatch(/dob|accountId|1990-01-01/);
    for (const p of [a, b, k, ko]) await p.room.leave();
  });

  it("abuse: the public lists are read-only", async () => {
    expect((await fetch(`${api}/public/herald`, { method: "POST", body: "{}" })).status).toBe(404);
    expect((await fetch(`${api}/public/wanted`, { method: "DELETE" })).status).toBe(404);
  });
});
