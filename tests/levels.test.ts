import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, type Room } from "@colyseus/sdk";
import type { Server } from "@colyseus/core";
import { matchMaker } from "@colyseus/core";
import {
  DEFAULT_APPEARANCE,
  START_MAP,
  WAYSTONES,
  WEAPONS,
  WORLD_ROOM,
  characterLevel,
  levelBand,
  parseClientMessage,
  skillDamageBonus,
  skillTier,
  xpForLevel,
} from "@talesreach/shared";
import { loadMap } from "../server/src/world/maps.js";
import { createGameServer } from "../server/src/app.js";
import { openStore, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";

// Owner requests: levels you can feel (a stronger damage climb, a character level by your name,
// a third special at 40, tier effects) and coming back where you logged out, still holding your staff.

describe("levels you can feel", () => {
  it("skill tiers, character level and name colours", () => {
    expect([1, 24, 25, 49, 50, 75, 99, 100].map(skillTier)).toEqual([0, 0, 1, 1, 2, 3, 3, 4]);
    expect(characterLevel({})).toBe(1);
    expect(characterLevel({ fire: xpForLevel(13) })).toBe(13);
    expect(characterLevel({ fire: xpForLevel(13), swords: xpForLevel(10) })).toBe(22);
    expect(levelBand(1).name).toBe("");
    expect(levelBand(60).name).toBe("Adventurer");
    expect(levelBand(1000).name).toBe("Legend");
  });

  it("skill matters more: level 100 hits about twice as hard as level 1", () => {
    expect(skillDamageBonus(1)).toBe(1);
    expect(skillDamageBonus(13)).toBeCloseTo(1.12);
    expect(skillDamageBonus(100)).toBeCloseTo(1.99);
  });

  it("every weapon has three specials, unlocking at 5, 15 and 40", () => {
    for (const w of Object.values(WEAPONS)) {
      expect(w.specials.map((m) => m.unlockLevel), w.id).toEqual([5, 15, 40]);
      expect(w.specials[2]!.cooldownMs, w.id).toBeGreaterThan(w.specials[1]!.cooldownMs!);
    }
  });

  it("abuse: the special message only takes slot 1, 2 or 3 and a direction", () => {
    const aim = { x: 1, y: 0 };
    expect(parseClientMessage("special", { slot: 3, aim }).ok).toBe(true);
    expect(parseClientMessage("special", { slot: 4, aim }).ok).toBe(false);
    expect(parseClientMessage("special", { slot: 0, aim }).ok).toBe(false);
    expect(parseClientMessage("special", { slot: "3", aim }).ok).toBe(false);
    expect(parseClientMessage("special", { slot: 3, aim, tier: 4 }).ok).toBe(false);
    expect(parseClientMessage("special", { slot: 3, aim, level: 100 }).ok).toBe(false);
  });
});

const PORT = 2621;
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
async function newToken() {
  setAccountStore(liveStore);
  const { token } = await post("/guest", { dob: "1990-01-01" });
  await post("/profile", { name: `Leveller${"abcdefghij"[n++]}`, appearance: DEFAULT_APPEARANCE }, token);
  return token;
}
interface Combat {
  loadSkills(sid: string, xp: Record<string, number>, title: string): void;
  lendWeapon(sid: string, weapon: string): void;
}
async function join(token: string) {
  setAccountStore(liveStore);
  const room: Room = await new Client(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
  const inbox: { type: string; msg: Record<string, unknown> | null }[] = [];
  room.onMessage("*", (type, msg) => inbox.push({ type: String(type), msg: (msg ?? null) as Record<string, unknown> | null }));
  await wait(250);
  const wr = matchMaker.getLocalRoomById(room.roomId) as unknown as WorldRoom;
  const me = () => wr.state.players.get(room.sessionId)!;
  const combat = (wr as unknown as { combat: Combat }).combat;
  const accountId = (wr as unknown as { accountBySession: Map<string, { id: string }> }).accountBySession.get(room.sessionId)!.id;
  const last = (type: string) => [...inbox].reverse().find((m) => m.type === type);
  return { room, inbox, wr, me, combat, accountId, last, rejected: () => inbox.filter((m) => m.type === "rejected").map((m) => (m.msg as { reason: string }).reason) };
}
const millbrook = () => {
  const w = WAYSTONES.find((s) => s.id === "millbrook")!;
  const pt = loadMap(w.map).points.find((p) => p.name === `${w.point}_arrive`)!;
  return { map: w.map, x: pt.x, y: pt.y };
};

describe("levels through the server", () => {
  it("your character level is on your name for everyone, and rises with your skills", async () => {
    const a = await join(await newToken());
    expect(a.me().level).toBe(1);
    a.combat.loadSkills(a.room.sessionId, { fire: xpForLevel(13), swords: xpForLevel(10) }, "");
    expect(a.me().level).toBe(22);
    a.room.leave();
  });

  it("the third special waits for level 40; a skilled swing tells everyone its tier", async () => {
    const a = await join(await newToken());
    const sid = a.room.sessionId;
    a.combat.lendWeapon(sid, "staff");
    a.combat.loadSkills(sid, { fire: xpForLevel(39) }, "");
    a.room.send("special", { slot: 3, aim: { x: 1, y: 0 } });
    await wait(200);
    expect(a.rejected()).toContain("locked");
    a.combat.loadSkills(sid, { fire: xpForLevel(60) }, "");
    a.room.send("special", { slot: 3, aim: { x: 1, y: 0 } });
    await wait(1200);
    const swing = a.inbox.find((m) => m.type === "swing" && m.msg?.move === "meteor");
    expect(swing?.msg).toMatchObject({ id: sid, tier: 2 });
    const shot = a.inbox.find((m) => m.type === "shot");
    expect(shot?.msg).toMatchObject({ look: "fireball", tier: 2 });
    a.room.leave();
  });
});

describe("logging out and back in (owner report)", () => {
  it("you come back where you logged out, still holding the practice staff", async () => {
    const token = await newToken();
    const a = await join(token);
    const spot = millbrook();
    a.combat.lendWeapon(a.room.sessionId, "staff");
    Object.assign(a.me(), spot);
    a.room.leave();
    await wait(400);
    const saved = JSON.parse(await liveStore.lastPlace(a.accountId)) as { map: string; weapon: string };
    expect(saved).toMatchObject({ map: "millbrook", weapon: "staff" });
    const b = await join(token);
    await wait(200);
    expect(b.me().map).toBe("millbrook");
    expect(Math.abs(b.me().x - spot.x)).toBeLessThan(2);
    expect(b.me().weapon).toBe("staff");
    expect(b.last("travel")?.msg).toMatchObject({ map: "millbrook" });
    b.room.leave();
  });

  it("abuse: a bad saved place (a wall, off the map, a house, junk) starts you at the inn, bare-handed", async () => {
    const bad = [
      JSON.stringify({ map: "millbrook", x: 1, y: 1, weapon: "dragonslayer" }),
      JSON.stringify({ map: "millbrook", x: 999999, y: 5, weapon: "" }),
      JSON.stringify({ map: "house", x: 100, y: 100, weapon: "" }),
      JSON.stringify({ map: "../secret", x: 100, y: 100 }),
      "{not json",
    ];
    for (const place of bad) {
      const token = await newToken();
      const a = await join(token);
      a.room.leave();
      await wait(300);
      await liveStore.saveLastPlace(a.accountId, place);
      const b = await join(token);
      expect(b.me().map, place).toBe(START_MAP);
      expect(b.me().weapon, place).toBe("unarmed");
      b.room.leave();
    }
  });
});
