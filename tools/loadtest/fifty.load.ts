import { monitorEventLoopDelay } from "node:perf_hooks";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, type Room } from "@colyseus/sdk";
import { TICK_RATE, WORLD_ROOM } from "@talesreach/shared";
import { matchMaker, type Server } from "@colyseus/core";
import { createGameServer } from "../../server/src/app.js";
import { openStore } from "../../server/src/db/store.js";
import type { WorldRoom } from "../../server/src/rooms/WorldRoom.js";

/**
 * Task 2.12 load test: 50 bot players join one world, walk about (one input per tick, like a
 * real client), chat now and then, and stay for 20 seconds. Most of them stand in the same
 * inn, which is the worst case: everyone can see everyone, so every move goes to every bot.
 * Passes if the server keeps up: each tick well inside its 50 ms budget, the event loop not
 * stalling, and no bot dropped.
 */
const PORT = 2690;
const BOTS = 50;
const RUN_MS = 20_000;
const TICK_MS = 1000 / TICK_RATE;
let server: Server;

beforeAll(async () => {
  const { store } = await openStore("");
  server = createGameServer({ store, rateLimits: { general: 100_000, login: 100_000 } });
  await server.listen(PORT, "127.0.0.1");
});
afterAll(async () => {
  await server.gracefullyShutdown(false);
});

interface Bot {
  room: Room;
  seq: number;
  dir: { x: number; y: number };
  updates: number;
  left: boolean;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function newBot(i: number): Promise<Bot> {
  const res = await fetch(`http://127.0.0.1:${PORT}/api/guest`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ dob: "1990-05-17" }),
  });
  const { token } = (await res.json()) as { token: string };
  const room = await new Client(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
  const bot: Bot = { room, seq: 0, dir: { x: 0, y: 0 }, updates: 0, left: false };
  room.onStateChange(() => (bot.updates += 1));
  room.onLeave(() => (bot.left = true));
  // Bots ignore every event message (the real client shows them).
  room.onMessage("*", () => undefined);
  void i;
  return bot;
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? 0;
}

describe("load: 50 players in one world", () => {
  it("keeps every tick inside its budget", async () => {
    const bots: Bot[] = [];
    for (let i = 0; i < BOTS; i++) bots.push(await newBot(i));
    await wait(500);
    const room = matchMaker.getLocalRoomById(bots[0]!.room.roomId) as unknown as WorldRoom;
    expect(room.state.players.size).toBe(BOTS);

    // Time the server's tick.
    const tickTimes: number[] = [];
    const tick = room.tick.bind(room);
    room.tick = () => {
      const t0 = performance.now();
      tick();
      tickTimes.push(performance.now() - t0);
    };
    const lag = monitorEventLoopDelay({ resolution: 10 });
    lag.enable();

    // Walk: change direction now and then, send one input per tick, chat sometimes.
    const start = Date.now();
    const walker = setInterval(() => {
      for (const b of bots) {
        if (Math.random() < 0.05) b.dir = { x: Math.round(Math.random() * 2 - 1), y: Math.round(Math.random() * 2 - 1) };
        b.seq += 1;
        b.room.send("input", { seq: b.seq, ...b.dir });
        if (Math.random() < 0.002) b.room.send("chat", { text: "Fine weather at the crossroads." });
      }
    }, TICK_MS);
    await wait(RUN_MS);
    clearInterval(walker);
    lag.disable();
    const secs = (Date.now() - start) / 1000;

    const report = {
      bots: BOTS,
      ticks: tickTimes.length,
      tickAvgMs: +(tickTimes.reduce((a, b) => a + b, 0) / tickTimes.length).toFixed(3),
      tickP95Ms: +percentile(tickTimes, 95).toFixed(3),
      tickMaxMs: +Math.max(...tickTimes).toFixed(3),
      loopLagP99Ms: +(lag.percentile(99) / 1e6).toFixed(1),
      updatesPerBotPerSec: +(bots.reduce((a, b) => a + b.updates, 0) / bots.length / secs).toFixed(1),
      dropped: bots.filter((b) => b.left).length,
      maps: [...new Set([...room.state.players.values()].map((p) => p.map))].join(","),
    };
    console.log("LOAD TEST", JSON.stringify(report, null, 2));

    expect(report.dropped).toBe(0);
    expect(report.ticks).toBeGreaterThan(RUN_MS / TICK_MS / 2);
    expect(report.tickP95Ms).toBeLessThan(TICK_MS / 2);
    expect(report.loopLagP99Ms).toBeLessThan(TICK_MS * 2);
    for (const b of bots) await b.room.leave();
  });
});
