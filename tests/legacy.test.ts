import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, type Room } from "@colyseus/sdk";
import type { Server } from "@colyseus/core";
import { matchMaker } from "@colyseus/core";
import {
  DAY_MS, DEFAULT_APPEARANCE, INHERIT_TAX_PCT, LEGACY_MIN_MS, WORLD_ROOM,
  inheritTax, levelFromXp, parseClientMessage, prestige, resetPolicies, xpForLevel,
} from "@talesreach/shared";
import { createGameServer } from "../server/src/app.js";
import { openStore, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import { planLegacy, type LegacyRow } from "../server/src/db/legacy.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";

// Task 4.4: legacy and dynasties — passing the family on to a grown child.

const look = { ...DEFAULT_APPEARANCE };
const grownChild = (id: string, name: string, now = Date.now()) => ({ id, name, look, adopted: now - 30 * DAY_MS, help: 0 });

describe("legacy rules", () => {
  it("abuse: retire carries only a child id and an optional name", () => {
    expect(parseClientMessage("retire", { child: "cabcd12" }).ok).toBe(true);
    expect(parseClientMessage("retire", { child: "cabcd12", name: "Wren" }).ok).toBe(true);
    expect(parseClientMessage("retire", { child: "x" }).ok).toBe(false);
    expect(parseClientMessage("retire", { child: "cabcd12", name: "x".repeat(40) }).ok).toBe(false);
    expect(parseClientMessage("retire", { child: "cabcd12", coins: 99999 }).ok).toBe(false);
    expect(parseClientMessage("retire", { child: "cabcd12", skills: { swords: 100 } }).ok).toBe(false);
    expect(parseClientMessage("greatHouses", {}).ok).toBe(true);
    expect(parseClientMessage("greatHouses", { limit: 9999 }).ok).toBe(false);
  });

  it("tax and prestige", () => {
    expect(inheritTax(1000)).toBe((1000 * INHERIT_TAX_PCT) / 100);
    expect(inheritTax(-5)).toBe(0);
    expect(prestige([])).toBe(0);
    expect(prestige([{ fame: 100, title: "" }, { fame: 10, title: "Sir" }])).toBe(100 + 20 + 10 + 50 + 20);
  });

  it("planLegacy halves skills, Fame and standing, drops Infamy, taxes purse then chest", () => {
    const now = Date.now();
    const row: LegacyRow = {
      name: "Old Tom",
      appearance: JSON.stringify(look),
      skills: JSON.stringify({ swords: xpForLevel(40), farming: xpForLevel(1), cooking: -5 }),
      reputation: JSON.stringify({ standing: { crossroads: 40, church: -11 }, fame: 81, infamy: 30 }),
      romance: "",
      family: JSON.stringify({ name: "Ashford", crest: null, renamed: 0, children: [grownChild("cabcd1", "Wren", now), grownChild("cabcd2", "Ivy", now)], played: {}, line: [], since: now - 20 * DAY_MS }),
      coins: 50,
      chestCoins: 950,
      createdAt: now - 100 * DAY_MS,
    };
    const input = { childId: "cabcd1", name: "Wren", title: "", now };
    expect(planLegacy(row, { ...input, childId: "cnope1" }, LEGACY_MIN_MS)).toEqual({ ok: false, why: "no heir" });
    expect(planLegacy(row, input, 30 * DAY_MS)).toEqual({ ok: false, why: "too soon" });
    const young = { ...row, family: row.family.replace(String(now - 30 * DAY_MS), String(now - 2 * DAY_MS)) };
    expect(planLegacy(young, input, LEGACY_MIN_MS)).toMatchObject({ ok: false, why: "not grown" });
    const p = planLegacy(row, input, LEGACY_MIN_MS);
    if (!p.ok) throw new Error(p.why);
    const skills = JSON.parse(p.set.skills) as Record<string, number>;
    expect(levelFromXp(skills.swords!)).toBe(20);
    expect(skills.farming).toBeUndefined();
    expect(skills.cooking).toBeUndefined();
    expect(JSON.parse(p.set.reputation)).toEqual({ standing: { crossroads: 20, church: -5 }, fame: 40, infamy: 0 });
    expect(p.tax).toBe(100);
    expect(p.set.coins).toBe(0);
    expect(p.set.chestCoins).toBe(900);
    const fam = JSON.parse(p.set.family) as { children: unknown[]; line: { name: string; kin: string[] }[]; since: number };
    expect(fam.children).toEqual([]);
    expect(fam.line).toMatchObject([{ name: "Old Tom", kin: ["Ivy"] }]);
    expect(fam.since).toBe(now);
    expect(p.set.name).toBe("Wren");
  });
});

// ------------------------------------------------------------------ through a real server
const PORT = 2630;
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
  const name = `Leg${"abcdefghijklmnopqrstuvwxyz"[n++]}`;
  const { token } = await post("/guest", { dob });
  await post("/profile", { name, appearance: DEFAULT_APPEARANCE }, token);
  const id = (await liveStore.byToken(token))!.id;
  await liveStore.reward(id, 1000, "test");
  return { token, id, name };
}
async function join(token: string) {
  setAccountStore(liveStore);
  const room: Room = await new Client(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
  const inbox: { type: string; msg: Record<string, unknown> | null }[] = [];
  let left = 0;
  room.onMessage("*", (type, msg) => inbox.push({ type: String(type), msg: (msg ?? null) as Record<string, unknown> | null }));
  room.onLeave((code) => (left = code));
  await wait(250);
  const wr = matchMaker.getLocalRoomById(room.roomId) as unknown as WorldRoom;
  const me = () => wr.state.players.get(room.sessionId)!;
  const npcs = (wr as unknown as { npcs: { position(id: string): { x: number; y: number }; mapOfNpc(id: string): string } }).npcs;
  const reps = (wr as unknown as { reps: { reps: Map<string, { standing: object; fame: number; infamy: number }> } }).reps.reps;
  return {
    room, wr, me, inbox, left: () => left,
    toAma: () => {
      const p = npcs.position("priestess");
      Object.assign(me(), { map: npcs.mapOfNpc("priestess"), x: p.x, y: p.y + 10 });
    },
    fame: (fame: number, infamy = 0) => reps.set(room.sessionId, { standing: { crossroads: 30 }, fame, infamy }),
    last: (type: string) => [...inbox].reverse().find((m) => m.type === type)?.msg,
    rejected: () => inbox.filter((m) => m.type === "rejected").map((m) => (m.msg as { reason: string }).reason),
  };
}

describe("passing on through the server (task 4.4)", () => {
  it("too soon, too far, no heir — then the heir carries on and the house is listed", async () => {
    const now = Date.now();
    // A young character can't pass on yet.
    const Y = await account();
    await liveStore.saveFamily(Y.id, JSON.stringify({ name: "Brook", crest: null, renamed: 0, children: [grownChild("cyoung1", "Pip", now)], played: {}, line: [], since: now - DAY_MS }));
    const y = await join(Y.token);
    y.toAma();
    y.room.send("familyInfo", {});
    await wait(250);
    expect((y.last("family") as { legacy: { canRetire: string; gen: number } }).legacy).toMatchObject({ canRetire: "too soon", gen: 1 });
    y.room.send("retire", { child: "cyoung1" });
    await wait(250);
    expect(y.rejected()).toContain("too soon");

    // An old character with a grown child.
    const A = await account();
    await liveStore.saveFamily(A.id, JSON.stringify({ name: "Ashford", crest: { shape: "heater", field: 0, stripe: 1, emblem: "oak" }, renamed: 0, children: [grownChild("cheir01", "Wren", now), grownChild("cheir02", "Ivy", now)], played: {}, line: [], since: now - LEGACY_MIN_MS - DAY_MS }));
    await liveStore.saveSkills(A.id, { swords: xpForLevel(30) });
    const a = await join(A.token);
    a.fame(60, 12);
    a.room.send("retire", { child: "cheir01" });
    await wait(250);
    expect(a.rejected()).toContain("too far");
    a.toAma();
    a.room.send("retire", { child: "cnobody" });
    await wait(250);
    expect(a.rejected()).toContain("no heir");
    a.room.send("familyInfo", {});
    await wait(250);
    const legacy = (a.last("family") as { legacy: { canRetire: string; inherit: number } }).legacy;
    expect(legacy.canRetire).toBe("");
    const before = await liveStore.wallet(A.id);
    const total = before.coins + before.chest;
    expect(legacy.inherit).toBe(total - inheritTax(total));

    a.room.send("retire", { child: "cheir01", name: "Wrenna" });
    await wait(400);
    expect(a.last("legacy")).toMatchObject({ from: A.name, to: "Wrenna", family: "Ashford", gen: 2, tax: inheritTax(total) });
    await wait(1600);
    expect(a.left()).toBe(4002);

    // The account now plays as the heir.
    const acc = (await liveStore.byToken(A.token))!;
    expect(acc.name).toBe("Wrenna");
    const after = await liveStore.wallet(A.id);
    expect(after.coins + after.chest).toBe(total - inheritTax(total));
    expect(levelFromXp((await liveStore.skills(A.id)).xp.swords ?? 0)).toBe(15);

    const b = await join(A.token);
    expect(b.me().name).toBe("Wrenna");
    b.room.send("familyInfo", {});
    b.room.send("greatHouses", {});
    await wait(300);
    const v = b.last("family") as { children: unknown[]; legacy: { gen: number; line: { name: string; fame: number }[]; canRetire: string } };
    expect(v.children).toEqual([]);
    expect(v.legacy.gen).toBe(2);
    expect(v.legacy.line).toMatchObject([{ name: A.name, fame: 60 }]);
    expect(v.legacy.canRetire).toBe("too soon");
    expect(b.last("greatHouses")).toEqual(expect.arrayContaining([expect.objectContaining({ family: "Ashford", gens: 2, head: "Wrenna" })]));
    // Infamy is never inherited.
    const reps = (b.wr as unknown as { reps: { reps: Map<string, { fame: number; infamy: number }> } }).reps.reps.get(b.room.sessionId)!;
    expect(reps).toMatchObject({ fame: 30, infamy: 0 });
    await b.room.leave();
    await y.room.leave();
  }, 20_000);
});
