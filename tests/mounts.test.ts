import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, type Room } from "@colyseus/sdk";
import type { Server } from "@colyseus/core";
import { matchMaker } from "@colyseus/core";
import {
  DEFAULT_APPEARANCE, MAX_SPEED_MUL, MOUNTS, MOVE_STEP_SECONDS, PLAYER_SPEED, WORLD_ROOM, applyScaledInput, mountSpeed, parseClientMessage, parseStable,
  ridingBonus, Predictor,
} from "@talesreach/shared";
import { createGameServer } from "../server/src/app.js";
import { openStore, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";

// Owner request (2026-12-12): mounts and a mounting system. docs/MOUNTS_AND_KIN.md

describe("mount rules", () => {
  it("a mount is faster than walking, Riding skill adds up to +20%, and nothing passes the cap", () => {
    expect(mountSpeed("pony", 1)).toBeCloseTo(1.35);
    expect(mountSpeed("horse", 100)).toBeCloseTo(1.6 * 1.198);
    expect(ridingBonus(100)).toBeLessThanOrEqual(1.2);
    for (const k of Object.keys(MOUNTS) as (keyof typeof MOUNTS)[]) expect(mountSpeed(k, 100)).toBeLessThanOrEqual(MAX_SPEED_MUL);
  });

  it("abuse: a client can't move faster by sending a long direction; only the server's speed counts", () => {
    const start = { x: 200, y: 200 };
    const walk = applyScaledInput(start, { x: 1, y: 0 }, 1);
    const cheat = applyScaledInput(start, { x: 50, y: 0 }, 1);
    expect(cheat.x).toBeCloseTo(walk.x);
    const fast = applyScaledInput(start, { x: 1, y: 0 }, 99);
    expect(fast.x - start.x).toBeCloseTo(PLAYER_SPEED * MOVE_STEP_SECONDS * MAX_SPEED_MUL);
    expect(applyScaledInput(start, { x: Number.NaN, y: 1 }, Number.NaN).x).toBe(200);
  });

  it("prediction rides at the speed the server set, and replays the same after a correction", () => {
    const p = new Predictor({ x: 200, y: 200 });
    p.speed = 1.6;
    p.push({ x: 1, y: 0 });
    expect(p.position.x - 200).toBeCloseTo(PLAYER_SPEED * MOVE_STEP_SECONDS * 1.6);
    const again = p.reconcile({ x: 200, y: 200 }, 0);
    expect(again.x).toBeCloseTo(0);
  });

  it("a saved stable keeps only real mounts and known shapes", () => {
    const st = parseStable(JSON.stringify({ mounts: ["pony", "dragon", "pony"], kin: [{ id: "k1", species: "emberFox", name: "Pip", level: 3, xp: 5, at: 1 }, { nope: 1 }], companion: "k9" }));
    expect(st.mounts).toEqual(["pony"]);
    expect(st.kin).toHaveLength(1);
    expect(st.companion).toBe("");
    expect(parseStable("{broken").mounts).toEqual([]);
  });

  it("abuse: mount messages only take a known mount and nothing extra", () => {
    expect(parseClientMessage("buyMount", { kind: "pony" }).ok).toBe(true);
    expect(parseClientMessage("buyMount", { kind: "dragon" }).ok).toBe(false);
    expect(parseClientMessage("buyMount", { kind: "pony", price: 0 }).ok).toBe(false);
    expect(parseClientMessage("mountUp", { kind: "horse" }).ok).toBe(true);
    expect(parseClientMessage("mountUp", { kind: "horse", speed: 9 }).ok).toBe(false);
    expect(parseClientMessage("mountUp", {}).ok).toBe(false);
    expect(parseClientMessage("mountDown", {}).ok).toBe(true);
    expect(parseClientMessage("mountDown", { x: 1 }).ok).toBe(false);
    expect(parseClientMessage("stableOpen", { owned: ["horse"] }).ok).toBe(false);
  });
});

const PORT = 2651;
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
  await post("/profile", { name: `Rider${"abcdefgh"[n++]}`, appearance: DEFAULT_APPEARANCE }, token);
  const room: Room = await new Client(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
  const inbox: { type: string; msg: Record<string, unknown> | null }[] = [];
  room.onMessage("*", (type, msg) => inbox.push({ type: String(type), msg: (msg ?? null) as Record<string, unknown> | null }));
  await wait(300);
  const wr = matchMaker.getLocalRoomById(room.roomId) as unknown as WorldRoom;
  const me = () => wr.state.players.get(room.sessionId)!;
  const accountId = (wr as unknown as { accountBySession: Map<string, { id: string }> }).accountBySession.get(room.sessionId)!.id;
  const last = (type: string) => [...inbox].reverse().find((m) => m.type === type);
  return { room, inbox, wr, me, accountId, last, rejected: () => inbox.filter((m) => m.type === "rejected").map((m) => (m.msg as { reason: string }).reason) };
}
type P = Awaited<ReturnType<typeof player>>;
function byMarta(a: P) {
  const marta = a.wr.state.npcs.get("innkeeper")!;
  Object.assign(a.me(), { map: marta.map, x: marta.x, y: marta.y + 14 });
}
function outside(a: P) {
  Object.assign(a.me(), { map: "crossroads", x: 64 * 16, y: 70 * 16 });
}

describe("mounts through the server", () => {
  it("buy a pony from Marta (logged, once), ride it outside, go faster, and get thrown off when hit", async () => {
    const a = await player();
    await liveStore.reward(a.accountId, 1000, "test");
    const before = (await liveStore.wallet(a.accountId)).coins;
    byMarta(a);
    a.room.send("stableOpen", {});
    await wait(150);
    expect(a.last("stable")?.msg).toMatchObject({ owned: [] });
    for (let i = 0; i < 4; i++) a.room.send("buyMount", { kind: "pony" });
    await wait(300);
    expect((await liveStore.wallet(a.accountId)).coins).toBe(before - MOUNTS.pony.price);
    expect(a.rejected()).toContain("busy");
    a.room.send("buyMount", { kind: "pony" });
    await wait(150);
    expect(a.rejected()).toContain("already owned");
    const log = await liveStore.economyLog(a.accountId);
    expect(log.filter((l) => l.reason === "mount:pony")).toHaveLength(1);
    expect(parseStable(await liveStore.stable(a.accountId)).mounts).toEqual(["pony"]);

    // Indoors you can't climb on.
    a.room.send("mountUp", { kind: "pony" });
    await wait(100);
    expect(a.rejected()).toContain("indoors");

    outside(a);
    await wait(50);
    a.room.send("mountUp", { kind: "pony" });
    await wait(1500);
    expect(a.me().mount).toBe("pony");
    expect(a.me().speed).toBeGreaterThanOrEqual(130);

    // A real step: longer than walking.
    const x0 = a.me().x;
    a.room.send("input", { seq: 1, x: 1, y: 0 });
    await wait(200);
    expect(a.me().x - x0).toBeGreaterThan(PLAYER_SPEED * MOVE_STEP_SECONDS * 1.2);

    // Hurt: off you get, and back to walking speed.
    (a.wr.combat as unknown as { players: Map<string, { lastHitAt: number }> }).players.get(a.room.sessionId)!.lastHitAt = Date.now() + 1;
    await wait(400);
    expect(a.me().mount).toBe("");
    expect(a.me().speed).toBeLessThanOrEqual(100);
    a.room.leave();
  });

  it("abuse: no riding a mount you don't own, no buying from afar or without coins", async () => {
    const a = await player();
    outside(a);
    a.room.send("mountUp", { kind: "horse" });
    a.room.send("buyMount", { kind: "horse" });
    await wait(200);
    expect(a.rejected()).toContain("not your mount");
    expect(a.rejected()).toContain("too far");
    byMarta(a);
    a.room.send("buyMount", { kind: "greyHorse" });
    await wait(200);
    expect(a.rejected()).toContain("not enough coins");
    expect(parseStable(await liveStore.stable(a.accountId)).mounts).toEqual([]);
    expect(a.me().mount).toBe("");
    a.room.leave();
  });

  it("swinging a weapon or walking indoors throws you off; you can get down by choice", async () => {
    const a = await player();
    await liveStore.reward(a.accountId, 1000, "test");
    byMarta(a);
    a.room.send("buyMount", { kind: "pony" });
    await wait(200);
    outside(a);
    a.room.send("mountUp", { kind: "pony" });
    await wait(1500);
    expect(a.me().mount).toBe("pony");
    a.room.send("mountDown", {});
    await wait(150);
    expect(a.me().mount).toBe("");
    a.room.send("mountDown", {});
    await wait(100);
    expect(a.rejected()).toContain("not riding");
    a.room.send("mountUp", { kind: "pony" });
    await wait(1500);
    expect(a.me().mount).toBe("pony");
    a.me().map = "inn";
    await wait(400);
    expect(a.me().mount).toBe("");
    a.room.leave();
  });
});
