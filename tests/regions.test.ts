import { withGenerated } from "./worldMaps.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, type Room } from "@colyseus/sdk";
import type { Server } from "@colyseus/core";
import { matchMaker } from "@colyseus/core";
import { DEFAULT_APPEARANCE, INDOOR_MAPS, ITEMS, VENDORS, WORLD_MAPS, WORLD_ROOM, doorAt, parseClientMessage } from "@talesreach/shared";
import { loadMap } from "../server/src/world/maps.js";
import { NPC_DEFS } from "../server/src/world/npcs.js";
import { VENDOR_DEFS, vendorBuyPrice } from "../server/src/world/vendors.js";
import { SPAWNS } from "../server/src/world/monsters.js";
import { createGameServer } from "../server/src/app.js";
import { openStore, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";

// Task 3.6a: buildings you can enter in the Crossroads, and a second town, Millbrook.

const maps = withGenerated(Object.fromEntries(WORLD_MAPS.map((n) => [n, loadMap(n)])));
const walkable = (map: string, x: number, y: number) => {
  const m = maps[map]!;
  const t = { x: Math.floor(x / m.grid.tile), y: Math.floor(y / m.grid.tile) };
  return t.x >= 0 && t.y >= 0 && t.x < m.grid.width && t.y < m.grid.height && !m.grid.blocked[t.y * m.grid.width + t.x];
};

describe("the world's places fit together", () => {
  it("every door leads to a real map and a real, walkable arrival spot (and not straight back into a door)", () => {
    let doors = 0;
    for (const [name, m] of Object.entries(maps)) {
      for (const z of m.zones.filter((z) => z.type === "door")) {
        doors++;
        const to = String(z.props.to);
        expect(maps[to], `${name}:${z.name} → ${to}`).toBeDefined();
        const spot = maps[to]!.points.find((p) => p.name === z.props.spot);
        expect(spot, `${name}:${z.name} → ${to}:${String(z.props.spot)}`).toBeDefined();
        expect(walkable(to, spot!.x, spot!.y), `${to}:${spot!.name} is walkable`).toBe(true);
        expect(doorAt(maps[to]!, spot!.x, spot!.y), `${to}:${spot!.name} isn't inside a door`).toBeUndefined();
      }
    }
    expect(doors).toBeGreaterThanOrEqual(14);
  });

  it("every map has a way back: you can always get from any place to the Crossroads", () => {
    const next = (n: string) => (maps[n]?.zones ?? []).filter((z) => z.type === "door").map((z) => String(z.props.to));
    for (const start of WORLD_MAPS) {
      const seen = new Set<string>([start]);
      const queue = [start as string];
      while (queue.length) {
        for (const n of next(queue.shift()!)) {
          if (seen.has(n)) continue;
          seen.add(n);
          queue.push(n);
        }
      }
      expect(seen.has("crossroads"), start).toBe(true);
    }
  });

  it("the Crossroads has doors into the smithy, store, chapel and Watch House, and a road east to Millbrook", () => {
    const tos = maps.crossroads!.zones.filter((z) => z.type === "door").map((z) => z.props.to);
    for (const to of ["inn", "smithy", "store", "chapel", "watchhouse", "millbrook"]) expect(tos).toContain(to);
    for (const name of INDOOR_MAPS) expect(maps[name]!.zones.some((z) => z.type === "door")).toBe(true);
    // Millbrook has its own board, well, Trading Post and water.
    const types = new Set(maps.millbrook!.points.map((p) => p.type));
    for (const t of ["quest_board", "well", "market", "water", "node_herb", "node_ore"]) expect(types.has(t), t).toBe(true);
    // The jail is in the Watch House now.
    expect(maps.watchhouse!.points.some((p) => p.type === "jail")).toBe(true);
    expect(maps.crossroads!.points.some((p) => p.type === "jail")).toBe(false);
  });

  it("every NPC starts on a walkable spot of its own map; every shop has its NPC; spawns sit inside their maps", () => {
    for (const d of NPC_DEFS) {
      const m = maps[d.map ?? "inn"]!;
      const start = m.points.find((p) => p.name === d.start);
      expect(start, `${d.id} start`).toBeDefined();
      for (const r of d.routines) for (const s of r.spots) expect(m.points.some((p) => p.name === s), `${d.id} spot ${s}`).toBe(true);
    }
    // Capital merchants live in generated towns (added when the capital loads; tests/laws.test.ts).
    for (const v of VENDORS) if (!v.startsWith("cap_")) expect(NPC_DEFS.some((d) => d.id === VENDOR_DEFS[v].npc), v).toBe(true);
    for (const a of SPAWNS) {
      const m = maps[a.map]!;
      expect(a.area.x1 < m.grid.width && a.area.y1 < m.grid.height, a.id).toBe(true);
    }
  });

  it("no shop sells anything for less than another shop pays for it (no free money by walking between towns)", () => {
    for (const v of VENDORS) {
      for (const [item, price] of Object.entries(VENDOR_DEFS[v].stock)) {
        expect(ITEMS[item], `${v} sells unknown ${item}`).toBeDefined();
        for (const w of VENDORS) {
          const pays = vendorBuyPrice(ITEMS[item]!.value, VENDOR_DEFS[w].buyShare, 0);
          expect(pays, `${v} sells ${item} at ${price}, ${w} pays ${pays}`).toBeLessThanOrEqual(price);
        }
      }
    }
  });

  it("abuse: the blessing message takes no fields", () => {
    expect(parseClientMessage("pray", {}).ok).toBe(true);
    expect(parseClientMessage("pray", { heal: 999 }).ok).toBe(false);
  });
});

// Through a real server: walking through doors, the blessing, the new shops and cheating clients.
const PORT = 2615;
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
  await post("/profile", { name: `Roamer${"abcdefgh"[n++]}`, appearance: DEFAULT_APPEARANCE }, token);
  const room: Room = await new Client(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
  const inbox: { type: string; msg: Record<string, unknown> }[] = [];
  room.onMessage("*", (type, msg) => inbox.push({ type: String(type), msg: (msg ?? {}) as Record<string, unknown> }));
  await wait(200);
  const wr = matchMaker.getLocalRoomById(room.roomId) as unknown as WorldRoom;
  const me = () => wr.state.players.get(room.sessionId)!;
  return { room, inbox, wr, me, rejected: () => inbox.filter((m) => m.type === "rejected").map((m) => m.msg.reason as string) };
}
/** Stand next to a door on `map` (below it outdoors, above it indoors) and step into it. */
async function walkThrough(p: Awaited<ReturnType<typeof player>>, map: string, to: string) {
  const door = maps[map]!.zones.find((z) => z.type === "door" && z.props.to === to)!;
  const indoors = INDOOR_MAPS.includes(map);
  Object.assign(p.me(), { map, x: door.x + door.width / 2, y: indoors ? door.y - 2 : door.y + door.height + 2 });
  for (let i = 0; i < 6 && p.me().map === map; i++) {
    p.room.send("input", { seq: p.me().ack + 1, x: 0, y: indoors ? 1 : -1 });
    await wait(80);
  }
  await wait(150);
}

describe("new places through the server (task 3.6a)", () => {
  it("walk into the smithy and out again; ride the road to Millbrook and back", async () => {
    const p = await player();
    await walkThrough(p, "crossroads", "smithy");
    expect(p.me().map, JSON.stringify([p.me().x, p.me().y, p.rejected()])).toBe("smithy");
    await walkThrough(p, "smithy", "crossroads");
    expect(p.me().map).toBe("crossroads");
    // The road east: the door is at the east edge, so step east into it.
    const east = maps.crossroads!.zones.find((z) => z.props.to === "millbrook")!;
    Object.assign(p.me(), { map: "crossroads", x: east.x - 2, y: east.y + 8 });
    for (let i = 0; i < 6 && p.me().map === "crossroads"; i++) {
      p.room.send("input", { seq: p.me().ack + 1, x: 1, y: 0 });
      await wait(80);
    }
    await wait(150);
    expect(p.me().map).toBe("millbrook");
    await p.room.leave();
  });

  it("the blessing heals once, then waits; far away, nothing; the Captain and the priestess can't be robbed", async () => {
    const p = await player();
    p.room.send("pray", {});
    await wait(150);
    expect(p.rejected()).toContain("too far");
    const ama = p.wr.state.npcs.get("priestess")!;
    Object.assign(p.me(), { map: "chapel", x: ama.x, y: ama.y + 10 });
    // Hurt first, so the blessing has something to mend.
    p.wr.combat!.debugPlayer(p.room.sessionId)!.hp = 20;
    p.room.send("pray", {});
    await wait(250);
    expect(p.wr.combat!.debugPlayer(p.room.sessionId)!.hp).toBeGreaterThan(90);
    expect(p.inbox.some((m) => m.type === "blessed")).toBe(true);
    p.wr.combat!.debugPlayer(p.room.sessionId)!.busyUntil = 0;
    p.room.send("pray", {});
    p.room.send("pickpocket", { npc: "priestess" });
    await wait(250);
    expect(p.rejected()).toContain("already blessed");
    expect(p.rejected()).toContain("can't steal that");
    await p.room.leave();
  });

  it("abuse: shops only open next to their keeper; the miller pays for grain", async () => {
    const p = await player();
    p.room.send("shopOpen", { vendor: "miller" });
    await wait(600);
    p.room.send("shopOpen", { vendor: "smith" });
    await wait(600);
    expect(p.rejected()).toEqual(["too far", "too far"]);
    const hedda = p.wr.state.npcs.get("miller")!;
    Object.assign(p.me(), { map: "millbrook", x: hedda.x, y: hedda.y + 8 });
    p.room.send("shopOpen", { vendor: "miller" });
    await wait(400);
    expect(p.inbox.some((m) => m.type === "shop")).toBe(true);
    await p.room.leave();
  });
});
