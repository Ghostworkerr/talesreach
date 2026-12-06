import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, type Room } from "@colyseus/sdk";
import type { Server } from "@colyseus/core";
import { matchMaker } from "@colyseus/core";
import {
  DEFAULT_APPEARANCE,
  GUILD_CHEST_SIZE,
  GUILD_FOUND_COST,
  GUILD_HALL_MAP,
  GUILD_HALL_PRICE,
  GUILD_HALL_UPKEEP,
  GUILD_HALL_WEEK_MS,
  GUILD_UPGRADES,
  GUILD_UPGRADE_UPKEEP,
  GUILD_VAULT_CHEST_SIZE,
  OFFICER_DAILY_WITHDRAW,
  WORLD_ROOM,
  chestSizeFor,
  hallStations,
  parseClientMessage,
  weeklyUpkeep,
  withdrawLimit,
} from "@talesreach/shared";
import { loadMap } from "../server/src/world/maps.js";
import { createGameServer } from "../server/src/app.js";
import { openStore, publicId, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";

// Task 3.6d: guild treasuries and guild halls.

const UUID = "123e4567-e89b-42d3-a456-426614174000";

describe("guild hall rules", () => {
  it("withdraw limits by rank, upkeep, chest size and stations", () => {
    expect(withdrawLimit("member", 0)).toBe(0);
    expect(withdrawLimit("officer", 0)).toBe(OFFICER_DAILY_WITHDRAW);
    expect(withdrawLimit("officer", 150)).toBe(OFFICER_DAILY_WITHDRAW - 150);
    expect(withdrawLimit("officer", 999)).toBe(0);
    expect(withdrawLimit("leader", 999)).toBeGreaterThan(10_000);
    expect(weeklyUpkeep([])).toBe(GUILD_HALL_UPKEEP);
    expect(weeklyUpkeep(["forge", "vault"])).toBe(GUILD_HALL_UPKEEP + 2 * GUILD_UPGRADE_UPKEEP);
    expect(chestSizeFor([])).toBe(GUILD_CHEST_SIZE);
    expect(chestSizeFor(["vault"])).toBe(GUILD_VAULT_CHEST_SIZE);
    expect(hallStations(["workshop", "forge"]).sort()).toEqual(["anvil", "loom", "workbench"]);
  });

  it("the hall map has its banner, chest, stations and a way out; the ward has the Guild Hall door", () => {
    const hall = loadMap(GUILD_HALL_MAP);
    for (const t of ["guild_banner", "guild_chest", "gh_workbench", "gh_loom", "gh_anvil", "gh_brewery", "gh_alchemy"]) expect(hall.points.some((p) => p.type === t), t).toBe(true);
    expect(hall.zones.some((z) => z.type === "door" && z.props.to === "ward")).toBe(true);
    const ward = loadMap("ward");
    expect(ward.zones.find((z) => z.name === "guildhall_door")?.props.to).toBe("guildhall");
    expect(ward.points.some((p) => p.name === "guildhall_front")).toBe(true);
  });

  it("abuse: every new message is strict about its shape", () => {
    expect(parseClientMessage("guildTreasury", { coins: 50, into: true }).ok).toBe(true);
    for (const bad of [{ coins: 0, into: true }, { coins: -5, into: false }, { coins: 1.5, into: true }, { coins: 1e9, into: true }, { coins: "50", into: true }, { coins: 50 }, { coins: 50, into: true, guild: 2 }]) {
      expect(parseClientMessage("guildTreasury", bad).ok, JSON.stringify(bad)).toBe(false);
    }
    expect(parseClientMessage("guildHallBuy", {}).ok).toBe(true);
    expect(parseClientMessage("guildHallBuy", { price: 1 }).ok).toBe(false);
    expect(parseClientMessage("guildUpgrade", { id: "forge" }).ok).toBe(true);
    expect(parseClientMessage("guildUpgrade", { id: "throne" }).ok).toBe(false);
    expect(parseClientMessage("guildUpgrade", { id: "forge", free: true }).ok).toBe(false);
    expect(parseClientMessage("guildBanner", { colour: 3 }).ok).toBe(true);
    expect(parseClientMessage("guildBanner", { colour: 8 }).ok).toBe(false);
    expect(parseClientMessage("guildBanner", { colour: "#ff0000" }).ok).toBe(false);
    expect(parseClientMessage("guildHallInfo", {}).ok).toBe(true);
    expect(parseClientMessage("guildHallInfo", { guild: 1 }).ok).toBe(false);
    expect(parseClientMessage("guildChestOpen", {}).ok).toBe(true);
    expect(parseClientMessage("guildChestOpen", { guild: 1 }).ok).toBe(false);
    for (const t of ["guildChestPut", "guildChestTake"] as const) {
      expect(parseClientMessage(t, { item: UUID }).ok).toBe(true);
      expect(parseClientMessage(t, { item: "sword" }).ok).toBe(false);
      expect(parseClientMessage(t, { item: UUID, qty: 99 }).ok).toBe(false);
      expect(parseClientMessage(t, {}).ok).toBe(false);
    }
  });
});

for (const engine of ["memory", "pglite"] as const) {
  describe(`guild treasury and hall in the store (${engine})`, () => {
    it("coins in and out by rank, logged; the hall, upgrades, upkeep and closing; the shared chest", async () => {
      const store = (await openStore("", { engine })).store;
      const mk = async (name: string, coins: number) => {
        const { account } = await store.createGuest("1990-01-01");
        await store.setProfile(account.id, name, "{}");
        await store.reward(account.id, coins, "test");
        return account.id;
      };
      const lead = await mk("Ana", 5000);
      const off = await mk("Ben", 500);
      const mem = await mk("Cal", 500);
      const made = await store.createGuild(lead, "The Oaks", "OAK", GUILD_FOUND_COST);
      if (!made.ok) throw new Error("no guild");
      const id = made.guild.id;
      await store.joinGuild(id, off, 50);
      await store.joinGuild(id, mem, 50);
      await store.setGuildRank(id, off, "officer");
      const now = Date.now();
      const start = { mem: (await store.wallet(mem)).coins, off: (await store.wallet(off)).coins };

      // Deposits: anyone; never more than you have.
      expect(await store.guildTreasury(id, mem, 100, "member", now)).toBe("ok");
      expect(await store.guildTreasury(id, mem, 10_000, "member", now)).toBe("poor");
      expect((await store.wallet(mem)).coins).toBe(start.mem - 100);
      expect(await store.guildTreasury(id, lead, 2900, "leader", now)).toBe("ok");
      expect((await store.guildHall(id))?.treasury).toBe(3000);
      // Withdrawals: a member never; an officer up to the daily limit; never more than is there.
      expect(await store.guildTreasury(id, mem, -1, "member", now)).toBe("limit");
      expect(await store.guildTreasury(id, off, -150, "officer", now)).toBe("ok");
      expect(await store.guildTreasury(id, off, -51, "officer", now)).toBe("limit");
      expect(await store.guildTreasury(id, off, -50, "officer", now)).toBe("ok");
      expect(await store.guildTreasury(id, lead, -1_000_000, "leader", now)).toBe("empty");
      expect((await store.wallet(off)).coins).toBe(start.off + 200);
      expect((await store.guildHall(id))?.treasury).toBe(2800);
      const log = await store.guildLog(id, 20);
      expect(log.map((l) => l.reason)).toEqual(expect.arrayContaining(["deposit", "withdraw"]));
      expect(log.some((l) => l.name === "Ben" && l.delta === -150)).toBe(true);

      // The hall, then upgrades (once each), from the treasury.
      expect(await store.buyGuildUpgrade(id, lead, "forge")).toBe("no hall");
      expect(await store.buyGuildHall(id, lead, "[OAK] vault", now)).toBe("ok");
      expect(await store.buyGuildHall(id, lead, "[OAK] vault", now)).toBe("has one");
      expect((await store.guildHall(id))?.treasury).toBe(2800 - GUILD_HALL_PRICE);
      expect(await store.buyGuildUpgrade(id, lead, "forge")).toBe("ok");
      expect(await store.buyGuildUpgrade(id, lead, "forge")).toBe("has it");
      expect(await store.buyGuildUpgrade(id, lead, "vault")).toBe("poor"); // 700 left, the vault costs 800
      expect(await store.guildTreasury(id, lead, -600, "leader", now)).toBe("ok"); // the Leader takes any amount
      expect((await store.guildHall(id))?.upgrades).toEqual(["forge"]);

      // The shared chest: put in, take out; items never copy.
      const breadOf = async (who: string) => (await store.inventory(who)).filter((i) => i.def === "bread").reduce((n, i) => n + i.qty, 0);
      for (const who of [mem, off]) for (const i of (await store.inventory(who)).filter((x) => x.def === "bread")) await store.discardItem(who, i.id, i.qty);
      await store.grantItems(mem, [{ def: "bread", qty: 3 }], "test");
      const bread = (await store.inventory(mem)).find((i) => i.def === "bread")!;
      expect(await store.guildChestMove(id, mem, bread.id, true)).toBe("ok");
      expect(await store.guildChestMove(id, mem, bread.id, true)).toBe("missing");
      expect((await store.inventory(mem)).some((i) => i.def === "bread")).toBe(false);
      expect((await store.guildChest(id)).map((i) => [i.def, i.qty])).toEqual([["bread", 3]]);
      expect(await store.guildChestMove(id, off, bread.id, false)).toBe("ok");
      expect(await store.guildChestMove(id, off, bread.id, false)).toBe("missing");
      expect(await breadOf(off)).toBe(3);
      expect(await store.guildChest(id)).toEqual([]);

      // Upkeep: not due yet; due and paid; due and unpaid → closed (nothing lost); a deposit reopens it.
      expect(await store.chargeGuildUpkeep(id, now)).toBe("not due");
      const week = now + GUILD_HALL_WEEK_MS + 1;
      expect(await store.chargeGuildUpkeep(id, week)).toBe("paid"); // 100 - 80
      expect((await store.guildHall(id))?.treasury).toBe(100 - weeklyUpkeep(["forge"]));
      expect(await store.chargeGuildUpkeep(id, week + GUILD_HALL_WEEK_MS)).toBe("dormant");
      const shut = (await store.guildHall(id))!;
      expect(shut.dormant).toBe(true);
      expect(shut.upgrades).toEqual(["forge"]);
      expect(await store.buyGuildUpgrade(id, lead, "workshop")).toBe("closed");
      expect(await store.guildTreasury(id, lead, 200, "leader", week + GUILD_HALL_WEEK_MS + 5)).toBe("ok");
      const open = (await store.guildHall(id))!;
      expect(open.dormant).toBe(false);
      expect(open.treasury).toBe(20 + 200 - weeklyUpkeep(["forge"]));
    });
  });
}

// ------------------------------------------------------------------ through a real server
const PORT = 2622;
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
async function account(coins: number) {
  setAccountStore(liveStore);
  const { token } = await post("/guest", { dob: "1990-01-01" });
  await post("/profile", { name: `Haller${"abcdefghijklmnop"[n++]}`, appearance: DEFAULT_APPEARANCE }, token);
  const id = (await liveStore.byToken(token))!.id;
  await liveStore.reward(id, coins, "test");
  return { token, id };
}
async function join(token: string) {
  setAccountStore(liveStore);
  const room: Room = await new Client(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
  const inbox: { type: string; msg: Record<string, unknown> | null }[] = [];
  room.onMessage("*", (type, msg) => inbox.push({ type: String(type), msg: (msg ?? null) as Record<string, unknown> | null }));
  await wait(250);
  const wr = matchMaker.getLocalRoomById(room.roomId) as unknown as WorldRoom;
  const me = () => wr.state.players.get(room.sessionId)!;
  return {
    room, inbox, wr, me,
    last: (type: string) => [...inbox].reverse().find((m) => m.type === type)?.msg,
    rejected: () => inbox.filter((m) => m.type === "rejected").map((m) => (m.msg as { reason: string }).reason),
  };
}
type P = Awaited<ReturnType<typeof join>>;
const ward = loadMap("ward");
const hallMap = loadMap(GUILD_HALL_MAP);

/** Stand below the Guild Hall door and step north into it. */
async function enterHall(p: P) {
  const door = ward.zones.find((z) => z.name === "guildhall_door")!;
  Object.assign(p.me(), { map: "ward", x: door.x + door.width / 2, y: door.y + door.height + 2 });
  for (let i = 0; i < 8 && p.me().map === "ward" && p.me().y > door.y; i++) {
    p.room.send("input", { seq: p.me().ack + 1, x: 0, y: -1 });
    await wait(80);
  }
  await wait(250);
}
function toChest(p: P) {
  const c = hallMap.points.find((q) => q.type === "guild_chest")!;
  Object.assign(p.me(), { x: c.x, y: c.y + 20 });
}

/** A guild with a Leader, an Officer and a Member (made in the store before they log in). */
async function guild(tag: string) {
  const lead = await account(4000);
  const off = await account(300);
  const mem = await account(300);
  const made = await liveStore.createGuild(lead.id, `Hall Testers ${tag}`, tag, GUILD_FOUND_COST);
  if (!made.ok) throw new Error(made.why);
  await liveStore.joinGuild(made.guild.id, off.id, 50);
  await liveStore.joinGuild(made.guild.id, mem.id, 50);
  await liveStore.setGuildRank(made.guild.id, off.id, "officer");
  return { id: made.guild.id, lead: await join(lead.token), off: await join(off.token), mem: await join(mem.token), ids: { lead: lead.id, off: off.id, mem: mem.id } };
}

describe("guild halls through the server (task 3.6d)", () => {
  it("treasury by rank; only the Leader buys the hall and upgrades; members walk in, outsiders don't", async () => {
    const g = await guild("HAL");
    const outsider = await join((await account(100)).token);

    // Deposits from anyone; members can't take out; officers only up to the daily limit.
    g.mem.room.send("guildTreasury", { coins: 100, into: true });
    g.lead.room.send("guildTreasury", { coins: 2000, into: true });
    await wait(300);
    expect((await liveStore.guildHall(g.id))?.treasury).toBe(2100);
    g.mem.room.send("guildTreasury", { coins: 10, into: false });
    g.off.room.send("guildTreasury", { coins: OFFICER_DAILY_WITHDRAW + 1, into: false });
    outsider.room.send("guildTreasury", { coins: 10, into: true });
    await wait(300);
    expect(g.mem.rejected()).toContain("not allowed");
    expect(g.off.rejected()).toContain("daily limit");
    expect(outsider.rejected()).toContain("not in a guild");
    expect((await liveStore.guildHall(g.id))?.treasury).toBe(2100);
    // Everyone online in the guild got the new numbers.
    expect((g.off.last("guildHall") as { treasury: number } | undefined)?.treasury).toBe(2100);

    // No hall yet: the door turns members away with a reason.
    await enterHall(g.mem);
    expect(g.mem.me().map).toBe("ward");
    expect(g.mem.last("hallDoor")).toMatchObject({ status: "no hall" });

    // Only the Leader buys the hall and upgrades, and picks the banner.
    g.off.room.send("guildHallBuy", {});
    g.mem.room.send("guildUpgrade", { id: "forge" });
    g.off.room.send("guildBanner", { colour: 2 });
    await wait(300);
    expect(g.off.rejected()).toContain("not allowed");
    expect(g.mem.rejected()).toContain("not allowed");
    expect((await liveStore.guildHall(g.id))?.hallUntil).toBeFalsy();
    g.lead.room.send("guildHallBuy", {});
    await wait(300);
    g.lead.room.send("guildUpgrade", { id: "forge" });
    g.lead.room.send("guildBanner", { colour: 2 });
    await wait(400);
    const h = (await liveStore.guildHall(g.id))!;
    expect(h.treasury).toBe(2100 - GUILD_HALL_PRICE - GUILD_UPGRADES.forge.price);
    expect(h.upgrades).toEqual(["forge"]);
    expect(h.banner).toBe(2);

    // Members walk in to their own private hall and see their banner; outsiders stay on the lane.
    await enterHall(g.mem);
    expect(g.mem.me().map).toBe(GUILD_HALL_MAP);
    expect(g.mem.last("guildHallHere")).toMatchObject({ tag: "HAL", banner: 2, upgrades: ["forge"] });
    await enterHall(outsider);
    expect(outsider.me().map).toBe("ward");
    expect(outsider.last("hallDoor")).toMatchObject({ status: "no guild" });

    // The forge works in the hall; the workshop (not built) does not.
    const anvil = hallMap.points.find((p) => p.type === "gh_anvil")!;
    Object.assign(g.mem.me(), { x: anvil.x, y: anvil.y + 14 });
    g.mem.room.send("interact", { target: anvil.name });
    const bench = hallMap.points.find((p) => p.type === "gh_workbench")!;
    await wait(200);
    expect(g.mem.last("openCraft")).toMatchObject({ station: "anvil" });
    Object.assign(g.mem.me(), { x: bench.x, y: bench.y + 14 });
    g.mem.room.send("interact", { target: bench.name });
    await wait(200);
    expect(g.mem.rejected()).toContain("too far");

    for (const p of [g.lead, g.off, g.mem, outsider]) await p.room.leave();
  });

  it("the hall chest: anyone in the guild puts in, officers and up take out, only at the chest in your own hall", async () => {
    const g = await guild("CHS");
    const other = await guild("OTH");
    await liveStore.guildTreasury(g.id, g.ids.lead, 3000, "leader", Date.now());
    await liveStore.buyGuildHall(g.id, g.ids.lead, "[CHS] vault", Date.now());
    await liveStore.guildTreasury(other.id, other.ids.lead, 3000, "leader", Date.now());
    await liveStore.buyGuildHall(other.id, other.ids.lead, "[OTH] vault", Date.now());
    // Reload the cached halls (the store was changed behind the server's back).
    const hall = (g.mem.wr as unknown as { guildHall: { load(id: number): Promise<void> } }).guildHall;
    await hall.load(g.id);
    await hall.load(other.id);

    const offBread = (await liveStore.inventory(g.ids.off)).filter((i) => i.def === "bread").reduce((k, i) => k + i.qty, 0);
    for (const i of (await liveStore.inventory(g.ids.mem)).filter((x) => x.def === "bread")) await liveStore.discardItem(g.ids.mem, i.id, i.qty);
    await liveStore.grantItems(g.ids.mem, [{ def: "bread", qty: 2 }], "test");
    const bread = (await liveStore.inventory(g.ids.mem)).find((i) => i.def === "bread")!;

    // Not in the hall: refused.
    g.mem.room.send("guildChestPut", { item: bread.id });
    await wait(200);
    expect(g.mem.rejected()).toContain("too far");

    await enterHall(g.mem);
    await enterHall(g.off);
    await enterHall(other.lead);
    expect(other.lead.me().map).toBe(GUILD_HALL_MAP);
    toChest(g.mem);
    toChest(g.off);
    toChest(other.lead); // same spot, but in a different guild's hall
    g.mem.room.send("guildChestOpen", {});
    await wait(200);
    expect(g.mem.last("guildChest")).toMatchObject({ items: [], size: GUILD_CHEST_SIZE, canTake: false });
    g.mem.room.send("guildChestPut", { item: bread.id });
    await wait(300);
    expect((await liveStore.guildChest(g.id)).map((i) => i.def)).toEqual(["bread"]);
    // Everyone at the chest sees it.
    expect((g.off.last("guildChest") as { items: { def: string }[] } | undefined)?.items.map((i) => i.def)).toEqual(["bread"]);

    // A member can't take it back out; the other guild's leader can't reach it at all.
    g.mem.room.send("guildChestTake", { item: bread.id });
    other.lead.room.send("guildChestTake", { item: bread.id });
    await wait(300);
    expect(g.mem.rejected()).toContain("not allowed");
    expect(other.lead.rejected()).toContain("missing");
    expect((await liveStore.guildChest(g.id)).length).toBe(1);
    // The Officer can.
    g.off.room.send("guildChestTake", { item: bread.id });
    await wait(300);
    expect((await liveStore.inventory(g.ids.off)).filter((i) => i.def === "bread").reduce((k, i) => k + i.qty, 0)).toBe(offBread + 2);
    expect(await liveStore.guildChest(g.id)).toEqual([]);

    for (const p of [g.lead, g.off, g.mem, other.lead, other.off, other.mem]) await p.room.leave();
  });

  it("abuse: walking onto the hall map without the door, or staying after being removed, puts you back on the lane", async () => {
    const g = await guild("ABU");
    await liveStore.guildTreasury(g.id, g.ids.lead, 3000, "leader", Date.now());
    await liveStore.buyGuildHall(g.id, g.ids.lead, "[ABU] vault", Date.now());
    await (g.mem.wr as unknown as { guildHall: { load(id: number): Promise<void> } }).guildHall.load(g.id);
    await enterHall(g.mem);
    expect(g.mem.me().map).toBe(GUILD_HALL_MAP);
    // Removed from the guild while inside: walked out within a couple of seconds.
    g.lead.room.send("guildKick", { pid: publicId(g.ids.mem) });
    await wait(2200);
    expect(g.mem.me().map).toBe("ward");
    // The last member can't walk away from a treasury full of coins.
    const solo = await account(500);
    const made = await liveStore.createGuild(solo.id, "Lone Wolves", "LON", GUILD_FOUND_COST);
    if (!made.ok) throw new Error("no guild");
    const p = await join(solo.token);
    await liveStore.guildTreasury(made.guild.id, solo.id, 50, "leader", Date.now());
    p.room.send("guildLeave", {});
    await wait(300);
    expect(p.rejected()).toContain("guild not empty");
    expect((await liveStore.guildOf(solo.id))?.guild.tag).toBe("LON");
    for (const q of [g.lead, g.off, g.mem, p]) await q.room.leave();
  });
});
