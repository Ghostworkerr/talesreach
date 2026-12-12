import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, type Room } from "@colyseus/sdk";
import type { Server } from "@colyseus/core";
import { matchMaker } from "@colyseus/core";
import { DEFAULT_APPEARANCE, KINGDOMS, KINGDOM_IDS, VALE_GATES, WORLD_ROOM, isIndoorMap, kingdomOfMap, mapTitle, parseTiledMap, worldMap } from "@talesreach/shared";
import { createGameServer } from "../server/src/app.js";
import { openStore, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import { loadMap } from "../server/src/world/maps.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";

// Owner request (2026-12-12): seeded worlds with biomes and dungeons, and seven kingdoms.
// docs/WORLDS_AND_KINGDOMS.md

describe("the shared world", () => {
  it("seven kingdoms, none overlapping, each with its own biomes; the Vale's maps are the Vale's", () => {
    expect(KINGDOM_IDS).toHaveLength(7);
    const seen = new Map<string, string>();
    for (const id of KINGDOM_IDS) {
      const a = KINGDOMS[id].area;
      for (let x = a.x0; x <= a.x1; x++) for (let y = a.y0; y <= a.y1; y++) {
        expect(seen.get(`${x},${y}`), `${id} overlaps`).toBeUndefined();
        seen.set(`${x},${y}`, id);
      }
    }
    expect(kingdomOfMap("crossroads")).toBe("vale");
    expect(kingdomOfMap("r_0_-5")).toBe("frosthold");
    expect(kingdomOfMap("r_40_40")).toBeNull();
    for (const id of KINGDOM_IDS) {
      const c = KINGDOMS[id].capital;
      if (id === "vale") continue;
      const g = worldMap(`r_${c.x}_${c.y}`)!;
      expect((KINGDOMS[id].biomes as readonly string[]).includes(g.biome), `${id} capital biome ${g.biome}`).toBe(true);
    }
  });

  it("the gates join the Crossroads and the regions both ways; dungeons are indoors", () => {
    const cr = loadMap("crossroads");
    for (const gate of Object.values(VALE_GATES)) {
      const door = cr.zones.find((z) => z.name === gate.door)!;
      expect(door.props.to).toBe(gate.region);
      expect(door.props.spot).toBe(gate.spot);
      expect(cr.points.find((p) => p.name === gate.arrive)).toBeDefined();
      const region = parseTiledMap(worldMap(gate.region)!.tmj as never);
      expect(region.points.find((p) => p.name === gate.spot)).toBeDefined();
      const back = region.zones.find((z) => z.type === "door" && z.props.to === "crossroads");
      expect(back?.props.spot).toBe(gate.arrive);
    }
    expect(worldMap("r_0_0")).toBeNull();
    expect(isIndoorMap("d_0_1_1_2")).toBe(true);
    expect(isIndoorMap("r_0_1")).toBe(false);
    expect(mapTitle("r_0_1")).not.toBe("r_0_1");
  });

  it("abuse: the server only builds real places from safe names", () => {
    expect(() => loadMap("r_0_0")).toThrow();
    expect(() => loadMap("../secrets")).toThrow();
    expect(() => loadMap("d_0_1_9_1")).toThrow();
  });
});

const PORT = 2655;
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

describe("walking out into the world", () => {
  it("through the south gate into the first region (built on arrival, with monsters, Wildkin and herbs), and back", async () => {
    setAccountStore(liveStore);
    const { token } = await post("/guest", { dob: "1990-01-01" });
    await post("/profile", { name: "Wayfarer", appearance: DEFAULT_APPEARANCE }, token);
    const room: Room = await new Client(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
    const travels: { map: string }[] = [];
    room.onMessage("*", (type, msg) => {
      if (type === "travel") travels.push(msg as { map: string });
    });
    await wait(300);
    const wr = matchMaker.getLocalRoomById(room.roomId) as unknown as WorldRoom;
    const me = () => wr.state.players.get(room.sessionId)!;
    const cr = wr.maps.crossroads!;
    const gate = cr.zones.find((z) => z.name === "gate_south")!;
    Object.assign(me(), { map: "crossroads", x: gate.x + gate.width / 2, y: gate.y - 6 });
    for (let i = 1; i <= 6; i++) {
      room.send("input", { seq: i, x: 0, y: 1 });
      await wait(60);
    }
    await wait(300);
    expect(me().map).toBe("r_0_1");
    expect(travels.at(-1)?.map).toBe("r_0_1");
    expect(wr.maps.r_0_1).toBeDefined();
    let nodes = 0;
    wr.state.nodes.forEach((n) => (nodes += n.map === "r_0_1" ? 1 : 0));
    expect(nodes).toBeGreaterThan(0);
    await wait(1300);
    let mobs = 0;
    wr.state.mobs.forEach((m) => (mobs += m.map === "r_0_1" ? 1 : 0));
    let kin = 0;
    wr.state.wildkin.forEach((k) => (kin += k.map === "r_0_1" ? 1 : 0));
    expect(mobs + kin).toBeGreaterThan(0);
    // And back north through the same road.
    const exit = wr.maps.r_0_1!.zones.find((z) => z.type === "door" && z.props.to === "crossroads")!;
    Object.assign(me(), { x: exit.x + exit.width / 2, y: exit.y + exit.height + 6 });
    for (let i = 7; i <= 12; i++) {
      room.send("input", { seq: i, x: 0, y: -1 });
      await wait(60);
    }
    await wait(300);
    expect(me().map).toBe("crossroads");
    room.leave();
  });
});

describe("the kingdoms' capitals", () => {
  it("each of the six capitals fills with townsfolk, a steward and a merchant when first visited, and they talk", async () => {
    setAccountStore(liveStore);
    const { token } = await post("/guest", { dob: "1990-01-01" });
    await post("/profile", { name: "Envoy", appearance: DEFAULT_APPEARANCE }, token);
    const room: Room = await new Client(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
    const dialogs: { speaker: string; text: string }[] = [];
    room.onMessage("*", (type, msg) => {
      if (type === "dialog") dialogs.push(msg as { speaker: string; text: string });
    });
    await wait(300);
    const wr = matchMaker.getLocalRoomById(room.roomId) as unknown as WorldRoom;
    for (const id of KINGDOM_IDS) {
      if (id === "vale") continue;
      const c = KINGDOMS[id].capital;
      const name = `r_${c.x}_${c.y}`;
      wr.ensureMap(name);
      const here: string[] = [];
      wr.state.npcs.forEach((n, nid) => {
        if (n.map === name) here.push(nid);
      });
      expect(here.length, `${id} townsfolk`).toBeGreaterThanOrEqual(12);
      expect(here).toContain(`cap_${id}_regent`);
    }
    // Talk to the Thornmarch steward.
    const c = KINGDOMS.thornmarch.capital;
    const name = `r_${c.x}_${c.y}`;
    const steward = wr.state.npcs.get("cap_thornmarch_regent")!;
    Object.assign(wr.state.players.get(room.sessionId)!, { map: name, x: steward.x, y: steward.y + 10 });
    await wait(200);
    room.send("interact", { target: "cap_thornmarch_regent" });
    await wait(300);
    expect(dialogs.at(-1)?.text).toContain("Briarhold");
    room.leave();
  });
});

