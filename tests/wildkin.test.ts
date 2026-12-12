import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Client, type Room } from "@colyseus/sdk";
import type { Server } from "@colyseus/core";
import { matchMaker } from "@colyseus/core";
import {
  DEFAULT_APPEARANCE, KIN, KIN_SPECIES, MOUNT_LEVEL, WORLD_ROOM, befriendChance, kinXpToNext, parseClientMessage, parseStable, traitPower,
} from "@talesreach/shared";
import { createGameServer } from "../server/src/app.js";
import { openStore, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";
import { KIN_SPAWNS } from "../server/src/world/kin.js";

// Owner request (2026-12-12): creature collecting. docs/MOUNTS_AND_KIN.md

describe("Wildkin rules", () => {
  it("24 original species, each with a real favourite food, and every one lives somewhere", () => {
    expect(KIN_SPECIES).toHaveLength(24);
    const spawned = new Set(KIN_SPAWNS.flatMap((s) => s.kinds.map(([k]) => k)));
    for (const k of KIN_SPECIES) expect(spawned.has(k), k).toBe(true);
  });

  it("befriending: favourite food helps, a startled creature barely listens, never certain", () => {
    expect(befriendChance("common", true, 1, 1)).toBeGreaterThan(befriendChance("common", false, 1, 1));
    expect(befriendChance("rare", false, 1, 0)).toBeLessThan(befriendChance("rare", false, 1, 1) / 2);
    expect(befriendChance("mythic", false, 1, 1)).toBeLessThan(befriendChance("common", false, 1, 1));
    expect(befriendChance("common", true, 100, 1)).toBeLessThanOrEqual(0.95);
    expect(befriendChance("common", true, Number.NaN, Number.NaN)).toBeGreaterThanOrEqual(0);
    expect(traitPower("guard", 20)).toBeLessThan(traitPower("guard", 1));
    expect(kinXpToNext(5)).toBeGreaterThan(kinXpToNext(1));
  });

  it("abuse: Wildkin messages only take well-formed ids, real names and nothing extra", () => {
    const item = "6f1c2a3e-1111-4222-8333-444455556666";
    expect(parseClientMessage("befriend", { wild: "w12", item }).ok).toBe(true);
    expect(parseClientMessage("befriend", { wild: "w12", item, chance: 1 }).ok).toBe(false);
    expect(parseClientMessage("befriend", { wild: "emberFox", item }).ok).toBe(false);
    expect(parseClientMessage("befriend", { wild: "w12", item: "carrot" }).ok).toBe(false);
    expect(parseClientMessage("kinCompanion", { id: "" }).ok).toBe(true);
    expect(parseClientMessage("kinCompanion", { id: "kabcdef12" }).ok).toBe(true);
    expect(parseClientMessage("kinCompanion", { id: "kabcdef12", level: 20 }).ok).toBe(false);
    expect(parseClientMessage("kinRename", { id: "kabcdef12", name: "Pip" }).ok).toBe(true);
    expect(parseClientMessage("kinRename", { id: "kabcdef12", name: "<script>" }).ok).toBe(false);
    expect(parseClientMessage("kinRename", { id: "kabcdef12", name: "x".repeat(40) }).ok).toBe(false);
    expect(parseClientMessage("kinRelease", { id: "../../etc" }).ok).toBe(false);
    expect(parseClientMessage("kinJournal", { all: true }).ok).toBe(false);
  });
});

const PORT = 2653;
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
afterEach(() => {
  vi.restoreAllMocks();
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
  const { token } = await post("/guest", { dob: "2011-01-01" });
  await post("/profile", { name: `Kinny${"abcdefghij"[n++]}`, appearance: DEFAULT_APPEARANCE }, token);
  const room: Room = await new Client(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
  const inbox: { type: string; msg: Record<string, unknown> | null }[] = [];
  room.onMessage("*", (type, msg) => inbox.push({ type: String(type), msg: (msg ?? null) as Record<string, unknown> | null }));
  await wait(400);
  const wr = matchMaker.getLocalRoomById(room.roomId) as unknown as WorldRoom;
  const me = () => wr.state.players.get(room.sessionId)!;
  const accountId = (wr as unknown as { accountBySession: Map<string, { id: string }> }).accountBySession.get(room.sessionId)!.id;
  const last = (type: string) => [...inbox].reverse().find((m) => m.type === type);
  return { room, inbox, wr, me, accountId, last, rejected: () => inbox.filter((m) => m.type === "rejected").map((m) => (m.msg as { reason: string }).reason) };
}
type P = Awaited<ReturnType<typeof player>>;
async function give(a: P, def: string, qty: number) {
  await liveStore.exchange(a.accountId, { give: [{ def, qty }], reason: "test" });
  return (await liveStore.inventory(a.accountId)).find((i) => i.def === def)!;
}
/** Stand right by a wild one on the Crossroads (waits for the spawner to make some). */
async function besideWild(a: P) {
  for (let i = 0; i < 20 && a.wr.state.wildkin.size === 0; i++) await wait(100);
  let found: [string, { species: string; map: string; x: number; y: number }] | undefined;
  a.wr.state.wildkin.forEach((k, id) => {
    if (!found && k.map === "crossroads") found = [id, k];
  });
  const [id, k] = found!;
  a.wr.wildkin.setCalm(id, 1);
  Object.assign(a.me(), { map: k.map, x: k.x + 6, y: k.y });
  return { id, species: k.species as keyof typeof KIN };
}

describe("Wildkin through the server", () => {
  it("wild ones roam the Crossroads; a treat wins one over (food used up, logged) and it follows you", async () => {
    const a = await player();
    const carrot = await give(a, "carrot", 3);
    const w = await besideWild(a);
    vi.spyOn(Math, "random").mockReturnValue(0);
    a.room.send("befriend", { wild: w.id, item: carrot.id });
    await wait(400);
    vi.restoreAllMocks();
    expect(a.last("kinBefriended")?.msg).toMatchObject({ kin: { species: w.species, level: 1 } });
    const st = parseStable(await liveStore.stable(a.accountId));
    expect(st.kin).toHaveLength(1);
    expect(a.me().companion).toBe(w.species);
    expect((await liveStore.inventory(a.accountId)).find((i) => i.def === "carrot")?.qty).toBe(2);
    expect((await liveStore.itemLog(a.accountId)).some((l) => l.reason === `kin_treat:${w.species}` && l.qtyDelta === -1)).toBe(true);
    // Renaming goes through the name check; a bad name is refused.
    const id = st.kin[0]!.id;
    a.room.send("kinRename", { id, name: "Biscuit" });
    await wait(150);
    expect(a.me().companionName).toBe("Biscuit");
    a.room.send("kinRename", { id, name: "Ab" });
    await wait(150);
    expect(a.rejected()).toContain("bad name");
    // Play-test (minor account): social-app names over a pet are contact bait. Refused for everyone.
    for (const bad of ["Snapchat", "Discord", "Insta", "Call Me"]) a.room.send("kinRename", { id, name: bad });
    await wait(250);
    expect(a.me().companionName).toBe("Biscuit");
    // Released: back to the wild, nobody follows.
    a.room.send("kinRelease", { id });
    await wait(200);
    expect(a.me().companion).toBe("");
    expect(parseStable(await liveStore.stable(a.accountId)).kin).toHaveLength(0);
    a.room.leave();
  });

  it("a treat that doesn't work is still eaten (logged), and the creature stays wild", async () => {
    const a = await player();
    const berries = await give(a, "berries", 2);
    const w = await besideWild(a);
    vi.spyOn(Math, "random").mockReturnValue(0.999);
    a.room.send("befriend", { wild: w.id, item: berries.id });
    await wait(400);
    vi.restoreAllMocks();
    expect(a.last("kinRefused")).toBeDefined();
    expect(parseStable(await liveStore.stable(a.accountId)).kin).toHaveLength(0);
    expect((await liveStore.inventory(a.accountId)).find((i) => i.def === "berries")?.qty).toBe(1);
    a.room.leave();
  });

  it("abuse: no befriending from afar, with a made-up creature, with a non-food or someone else's item", async () => {
    const a = await player();
    const b = await player();
    const theirs = await give(b, "apple", 1);
    const theirQty = theirs.qty;
    const tool = (await liveStore.inventory(a.accountId)).find((i) => !i.def.includes("bread") && !["apple", "carrot", "berries", "raw_meat", "cooked_meat", "raw_fish", "cooked_fish", "mushroom", "cabbage", "potato", "baked_potato", "ale", "healing_draught", "stamina_tonic", "mushroom_stew"].includes(i.def));
    const mine = await give(a, "apple", 1);
    const w = await besideWild(a);
    a.room.send("befriend", { wild: "w99999", item: mine.id });
    a.room.send("befriend", { wild: w.id, item: theirs.id });
    if (tool) a.room.send("befriend", { wild: w.id, item: tool.id });
    await wait(300);
    expect(a.rejected()).toContain("gone");
    expect(a.rejected()).toContain("not a treat");
    Object.assign(a.me(), { x: a.me().x + 300 });
    a.room.send("befriend", { wild: w.id, item: mine.id });
    await wait(200);
    expect(a.rejected()).toContain("too far");
    expect((await liveStore.inventory(b.accountId)).find((i) => i.def === "apple")?.qty).toBe(theirQty);
    expect(parseStable(await liveStore.stable(a.accountId)).kin).toHaveLength(0);
    // Not your kin: can't call, rename or release one you don't have.
    a.room.send("kinCompanion", { id: "kdeadbeef00" });
    a.room.send("kinRelease", { id: "kdeadbeef00" });
    await wait(150);
    expect(a.rejected().filter((r) => r === "not your kin").length).toBeGreaterThanOrEqual(2);
    a.room.leave();
    b.room.leave();
  });

  it("a companion grows with you; a Mossback Fawn at level 10 becomes a stag you can ride", async () => {
    const a = await player();
    const st = a.wr.mounts.stableOf(a.room.sessionId)!;
    st.kin.push({ id: "kfawn000001", species: "mossbackFawn", name: "Fern", level: MOUNT_LEVEL - 1, xp: 0, at: Date.now() });
    st.companion = "kfawn000001";
    a.wr.wildkin.gainXp(a.room.sessionId, kinXpToNext(MOUNT_LEVEL - 1));
    await wait(200);
    expect(a.last("kinGrew")?.msg).toMatchObject({ level: MOUNT_LEVEL, rideable: true });
    expect(a.last("mounts")?.msg).toMatchObject({ owned: ["mossbackStag"] });
    expect(a.wr.mounts.owned(a.room.sessionId)).toContain("mossbackStag");
    a.room.leave();
  });
});
