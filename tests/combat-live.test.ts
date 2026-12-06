import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, type Room } from "@colyseus/sdk";
import { WORLD_ROOM, dangerAt, feetBlocked, parseTiledMap } from "@talesreach/shared";
import { matchMaker, type Server } from "@colyseus/core";
import { createGameServer } from "../server/src/app.js";
import { openStore } from "../server/src/db/store.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";

// Task 2.3 against the real server: every combat message is checked by its schema,
// and cheating or spamming clients get nothing.
const PORT = 2603;
let server: Server;
const crossroads = parseTiledMap(JSON.parse(readFileSync(new URL("../assets/maps/crossroads.tmj", import.meta.url), "utf8")));

beforeAll(async () => {
  const { store } = await openStore("");
  server = createGameServer({ store, rateLimits: { general: 10_000, login: 10_000 } });
  await server.listen(PORT, "127.0.0.1");
});
afterAll(async () => {
  await server.gracefullyShutdown(false);
});

interface P {
  token: string;
  room: Room;
  rejected: string[];
  hits: { id: string; amount: number; mob: boolean }[];
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function newPlayer(existingToken?: string): Promise<P> {
  const res = existingToken ? null : await fetch(`http://127.0.0.1:${PORT}/api/guest`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ dob: "1990-05-17" }),
  });
  const token = existingToken ?? ((await res!.json()) as { token: string }).token;
  const room = await new Client(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
  const p: P = { token, room, rejected: [], hits: [] };
  room.onMessage("rejected", (m: { reason: string }) => p.rejected.push(m.reason));
  room.onMessage("hit", (m: P["hits"][number]) => p.hits.push(m));
  for (const t of ["wallet", "sound", "notice", "dialog", "chat", "travel", "swing", "dodged", "parry", "downed", "revived", "weapon", "shot", "shotEnd", "levelUp", "skills", "milestone"]) room.onMessage(t, () => undefined);
  await wait(150);
  return p;
}

const serverRoom = (p: P) => matchMaker.getLocalRoomById(p.room.roomId) as unknown as WorldRoom;
const serverPlayer = (p: P) => serverRoom(p).state.players.get(p.room.sessionId)!;

/** Put a player somewhere outdoors (tests only: the real game moves you through doors). */
function placeOutside(p: P, x: number, y: number) {
  const sp = serverPlayer(p);
  sp.map = "crossroads";
  sp.x = x;
  sp.y = y;
  serverRoom(p).combat?.onTravel(p.room.sessionId);
}

describe("combat messages (task 2.3)", () => {
  it("abuse: malformed or cheating combat messages are refused and change nothing", async () => {
    const p = await newPlayer();
    const before = { hp: serverPlayer(p).hp, stamina: serverPlayer(p).stamina };
    const bad: [string, unknown][] = [
      ["attack", { aim: { x: 1, y: 0 }, damage: 999 }], // the client never names damage
      ["attack", { aim: { x: 1, y: 0 }, target: "dummy_1" }], // nor a target
      ["attack", { aim: { x: 50, y: 0 } }], // aim is a direction, not a position
      ["attack", { aim: "left" }],
      ["attack", {}],
      ["dodge", { dir: { x: 1, y: 0 }, distance: 500 }],
      ["dodge", { dir: { x: Number.NaN, y: 0 } }],
      ["guard", { on: "yes" }],
      ["guard", { on: true, perfect: true }],
      ["revive", { pid: "../../etc" }],
      ["revive", { pid: "abc", hp: 100 }],
      ["respawn", { at: "castle" }],
    ];
    for (const [type, msg] of bad) p.room.send(type, msg);
    await wait(300);
    expect(p.rejected.filter((r) => r === "invalid payload").length).toBe(bad.length);
    expect(serverPlayer(p).hp).toBe(before.hp);
    expect(serverPlayer(p).stamina).toBe(before.stamina);
    expect(serverPlayer(p).action).toBe("");
    await p.room.leave();
  });

  it("abuse: a client cannot set its own health, stamina or kill anyone by message", async () => {
    const p = await newPlayer();
    for (const type of ["damage", "setHp", "kill", "heal", "down"]) p.room.send(type, { amount: 100 });
    await wait(250);
    expect(p.rejected.filter((r) => r.startsWith("unknown message type")).length).toBe(5);
    expect(serverPlayer(p).hp).toBe(100);
    await p.room.leave();
  });

  it("abuse: spamming attack is refused while you're mid-swing (no faster hits, no free stamina)", async () => {
    const p = await newPlayer();
    for (let i = 0; i < 15; i++) p.room.send("attack", { aim: { x: 1, y: 0 } });
    await wait(300);
    expect(p.rejected.filter((r) => r === "busy").length).toBeGreaterThanOrEqual(13);
    // One swing's worth of stamina at most (the first jab).
    expect(serverPlayer(p).stamina).toBeGreaterThanOrEqual(85);
    await p.room.leave();
  });

  it("abuse: respawning or reviving when nobody is down is refused", async () => {
    const p = await newPlayer();
    const q = await newPlayer();
    p.room.send("respawn", {});
    p.room.send("revive", { pid: "0123456789ab" }); // no such player
    p.room.send("revive", { pid: serverPlayer(q).pid }); // exists, but isn't down
    await wait(300);
    expect(p.rejected).toEqual(expect.arrayContaining(["not downed", "no one to revive"]));
    expect(p.rejected.filter((r) => r === "not downed").length).toBe(2);
    expect(serverPlayer(p).map).toBe("inn");
    await p.room.leave();
    await q.room.leave();
  });

  it("you can punch the training dummy outside, and you see its health drop", async () => {
    const p = await newPlayer();
    const dummy = serverRoom(p).state.mobs.get("dummy_1")!;
    expect(dummy).toBeTruthy();
    placeOutside(p, dummy.x - 14, dummy.y);
    await wait(500); // the interest-management view picks the dummy up
    const mobs = (p.room.state as { mobs: { get(id: string): { hp: number } | undefined } }).mobs;
    expect(mobs.get("dummy_1")).toBeTruthy();
    const hpBefore = dummy.hp;
    p.room.send("attack", { aim: { x: 1, y: 0 } });
    await wait(500);
    expect(dummy.hp).toBeLessThan(hpBefore);
    expect(mobs.get("dummy_1")!.hp).toBe(dummy.hp);
    expect(p.hits.some((h) => h.id === "dummy_1" && h.mob && h.amount > 0)).toBe(true);
    await p.room.leave();
  });

  it("abuse: players can't hurt each other on safe or ordinary ground, however they aim", async () => {
    const a = await newPlayer();
    const b = await newPlayer();
    // Find an open spot in a safe zone (the farms/town) of the region.
    const safe = crossroads.zones.find((z) => z.props.danger === "safe")!;
    let spot = { x: 0, y: 0 };
    for (let ty = Math.floor(safe.y / 16); ty < (safe.y + safe.height) / 16 && !spot.x; ty++) {
      for (let tx = Math.floor(safe.x / 16); tx < (safe.x + safe.width) / 16 - 2; tx++) {
        const open = [0, 1].every((d) => !feetBlocked(crossroads.grid, (tx + d) * 16 + 8, ty * 16 + 8));
        const x = tx * 16 + 8;
        const y = ty * 16 + 8;
        if (open && dangerAt(crossroads, x, y) === "safe" && dangerAt(crossroads, x + 16, y) === "safe") {
          spot = { x, y };
          break;
        }
      }
    }
    expect(spot.x).toBeGreaterThan(0);
    placeOutside(a, spot.x, spot.y);
    placeOutside(b, spot.x + 12, spot.y);
    await wait(300);
    for (let i = 0; i < 3; i++) {
      a.room.send("attack", { aim: { x: 1, y: 0 } });
      await wait(450);
    }
    expect(serverPlayer(b).hp).toBe(100);
    expect(a.hits.filter((h) => h.id === b.room.sessionId)).toHaveLength(0);
    await a.room.leave();
    await b.room.leave();
  }, 20_000);

  it("abuse: weapons can't be summoned from afar, invented, or used before they're learned", async () => {
    const p = await newPlayer();
    p.room.send("equip", { weapon: "sword" }); // standing in the inn, nowhere near a rack
    p.room.send("equip", { weapon: "dragonslayer" });
    p.room.send("equip", { weapon: "bow", level: 100 });
    p.room.send("special", { slot: 1, aim: { x: 1, y: 0 } }); // fists' first special needs Unarmed 5
    p.room.send("special", { slot: 4, aim: { x: 1, y: 0 } });
    await wait(300);
    expect(p.rejected).toEqual(["too far", "invalid payload", "invalid payload", "locked", "invalid payload"]);
    expect(serverPlayer(p).weapon).toBe("unarmed");
    // At the rack it works, and everyone can see the weapon in your hand.
    const rack = crossroads.points.find((pt) => pt.type === "weapon_rack")!;
    placeOutside(p, rack.x + 16, rack.y);
    p.room.send("equip", { weapon: "bow" });
    await wait(300);
    expect(serverPlayer(p).weapon).toBe("bow");
    const mine = (p.room.state as { players: { get(id: string): { weapon: string } | undefined } }).players.get(p.room.sessionId);
    expect(mine?.weapon).toBe("bow");
    await p.room.leave();
  });

  it("skills are saved: practise, leave, come back — still there; fake titles and skills are refused", async () => {
    const p = await newPlayer();
    const dummy = serverRoom(p).state.mobs.get("dummy_2")!;
    placeOutside(p, dummy.x - 14, dummy.y);
    for (let i = 0; i < 3; i++) {
      p.room.send("attack", { aim: { x: 1, y: 0 } });
      await wait(450);
    }
    const practised = serverRoom(p).combat!.skillsOf(p.room.sessionId)!.unarmed!;
    expect(practised).toBeGreaterThan(0);
    p.room.send("setTitle", { title: "unarmed:3" }); // Master Brawler? Not yet.
    p.room.send("setTitle", { title: "Emperor" });
    p.room.send("lowerSkill", { skill: "farming" });
    p.room.send("lowerSkill", { skill: "everything" });
    await wait(300);
    expect(p.rejected).toEqual(["not earned", "invalid payload", "already lowest", "invalid payload"]);
    expect(serverPlayer(p).title).toBe("");
    await p.room.leave();
    await wait(300);
    const again = await newPlayer(p.token);
    const sheet = new Promise<{ xp: Record<string, number> }>((done) => again.room.onMessage("skills", done));
    again.room.send("skills", {});
    expect((await sheet).xp.unarmed).toBe(practised);
    await again.room.leave();
  });

  it("abuse: spamming database-reading requests is folded into a few answers (2.12)", async () => {
    const p = await newPlayer();
    let sheets = 0;
    let bags = 0;
    p.room.onMessage("skills", () => (sheets += 1));
    p.room.onMessage("inventory", () => (bags += 1));
    // 12 of each in a burst (24 messages: under the 30-a-second connection limit).
    for (let i = 0; i < 12; i++) {
      p.room.send("skills", {});
      p.room.send("inventory", {});
    }
    await wait(1500);
    // One answer now and one folded answer at the end of the gap.
    expect(sheets).toBeGreaterThanOrEqual(1);
    expect(sheets).toBeLessThanOrEqual(3);
    expect(bags).toBeGreaterThanOrEqual(1);
    expect(bags).toBeLessThanOrEqual(3);
    await p.room.leave();
  });
});
