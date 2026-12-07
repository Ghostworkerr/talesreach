import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client as SdkClient, type Room } from "@colyseus/sdk";
import type { Server } from "@colyseus/core";
import { matchMaker } from "@colyseus/core";
import { DEFAULT_APPEARANCE, REPORT_REASONS, VOICE_SIGNAL_MAX, WORLD_ROOM, parseClientMessage } from "@talesreach/shared";
import { openStore, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import { createGameServer } from "../server/src/app.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";

// Task 5.4: opt-in party voice chat, adults only, with moderation tools.

describe("voice messages", () => {
  it("abuse: only the documented shapes get through", () => {
    expect(parseClientMessage("voiceJoin", {}).ok).toBe(true);
    expect(parseClientMessage("voiceJoin", { party: 3 }).ok).toBe(false);
    expect(parseClientMessage("voiceLeave", {}).ok).toBe(true);
    const ok = { to: "abcdef012345", kind: "offer", data: "{}" };
    expect(parseClientMessage("voiceSignal", ok).ok).toBe(true);
    // No pretending to be someone else, no unknown kinds, no huge blobs, no bad ids.
    expect(parseClientMessage("voiceSignal", { ...ok, from: "000000000000" }).ok).toBe(false);
    expect(parseClientMessage("voiceSignal", { ...ok, kind: "audio" }).ok).toBe(false);
    expect(parseClientMessage("voiceSignal", { ...ok, data: "x".repeat(VOICE_SIGNAL_MAX + 1) }).ok).toBe(false);
    expect(parseClientMessage("voiceSignal", { ...ok, data: "" }).ok).toBe(false);
    expect(parseClientMessage("voiceSignal", { ...ok, to: "everyone" }).ok).toBe(false);
    expect(REPORT_REASONS).toContain("voice");
    expect(parseClientMessage("report", { pid: "abcdef012345", reason: "voice" }).ok).toBe(true);
  });
});

// ------------------------------------------------------------------ through a real server
const PORT = 2634;
const ADMIN = "voice-test-admin-token-0123456789";
let server: Server;
let liveStore: AccountStore;
let savedAdmin: string | undefined;
beforeAll(async () => {
  savedAdmin = process.env.ADMIN_TOKEN;
  process.env.ADMIN_TOKEN = ADMIN;
  liveStore = (await openStore("")).store;
  server = createGameServer({ store: liveStore, rateLimits: { general: 10_000, login: 10_000 }, newsSink: null });
  await server.listen(PORT, "127.0.0.1");
});
afterAll(async () => {
  if (savedAdmin === undefined) delete process.env.ADMIN_TOKEN;
  else process.env.ADMIN_TOKEN = savedAdmin;
  await server.gracefullyShutdown(false);
});
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function post(path: string, body: unknown, token?: string) {
  const res = await fetch(`http://127.0.0.1:${PORT}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as { token: string } };
}
let n = 0;
async function join(dob = "1988-08-08") {
  setAccountStore(liveStore);
  const { token } = (await post("/api/guest", { dob })).body;
  await post("/api/profile", { name: `Vox${"abcdefghijklmn"[n++]}`, appearance: DEFAULT_APPEARANCE }, token);
  const id = (await liveStore.byToken(token))!.id;
  const room: Room = await new SdkClient(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
  const inbox: { type: string; msg: Record<string, unknown> | null }[] = [];
  room.onMessage("*", (type, msg) => inbox.push({ type: String(type), msg: (msg ?? null) as Record<string, unknown> | null }));
  await wait(250);
  const wr = matchMaker.getLocalRoomById(room.roomId) as unknown as WorldRoom;
  const pid = wr.state.players.get(room.sessionId)!.pid;
  return {
    id, pid, room, wr, inbox,
    last: (type: string) => [...inbox].reverse().find((m) => m.type === type)?.msg,
    all: (type: string) => inbox.filter((m) => m.type === type).map((m) => m.msg),
    rejected: () => inbox.filter((m) => m.type === "rejected").map((m) => (m.msg as { reason: string }).reason),
  };
}
type P = Awaited<ReturnType<typeof join>>;
async function party(leader: P, ...others: P[]) {
  for (const o of others) {
    leader.room.send("partyInvite", { pid: o.pid });
    await wait(150);
    o.room.send("partyRespond", { accept: true });
    await wait(200);
  }
}

describe("party voice through the server (task 5.4)", () => {
  it("adults in a party who joined voice can pass set-up notes; nobody else can", async () => {
    const a = await join();
    const b = await join();
    const c = await join(); // an adult outside the party
    // Not in a party yet.
    a.room.send("voiceJoin", {});
    await wait(200);
    expect(a.rejected()).toContain("not in a party");

    await party(a, b);
    expect(a.last("voice")).toMatchObject({ allowed: true, on: false });
    await wait(1100);
    a.room.send("voiceJoin", {});
    await wait(250);
    expect(a.last("voice")).toMatchObject({ on: true, members: expect.arrayContaining([{ pid: a.pid, name: expect.any(String), on: true }, { pid: b.pid, name: expect.any(String), on: false }]) });

    // b hasn't joined voice: notes to b are refused.
    a.room.send("voiceSignal", { to: b.pid, kind: "offer", data: '{"sdp":"x"}' });
    await wait(200);
    expect(a.rejected()).toContain("not in voice");
    expect(b.all("voiceSignal")).toHaveLength(0);

    b.room.send("voiceJoin", {});
    await wait(250);
    a.room.send("voiceSignal", { to: b.pid, kind: "offer", data: '{"sdp":"x"}' });
    await wait(200);
    // The server stamps who it's from; the sender can't choose.
    expect(b.last("voiceSignal")).toEqual({ from: a.pid, kind: "offer", data: '{"sdp":"x"}' });

    // c is outside the party (and not in voice): nothing reaches them, and they can't reach in.
    a.room.send("voiceSignal", { to: c.pid, kind: "offer", data: "{}" });
    c.room.send("voiceSignal", { to: a.pid, kind: "offer", data: "{}" });
    await wait(200);
    expect(c.all("voiceSignal")).toHaveLength(0);
    expect(a.all("voiceSignal")).toHaveLength(0);
    expect(c.rejected()).toContain("not in voice");

    // Flooding is cut off.
    // (Paced under the room's general 30-a-second cap, so the voice limit itself is what stops it.)
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 20; i++) a.room.send("voiceSignal", { to: b.pid, kind: "ice", data: "{}" });
      await wait(1050);
    }
    expect(a.rejected()).toContain("slow down");
    expect(b.all("voiceSignal").length).toBeLessThan(55);

    // Reports carry the voice session, captured by the server.
    b.room.send("report", { pid: a.pid, reason: "voice", note: "" });
    await wait(300);
    const reports = await liveStore.listReports("open");
    const r = reports.find((x) => x.reportedId === a.id)!;
    expect(r.reason).toBe("voice");
    expect(r.evidence).toContain("joined party voice");

    // Blocking ends the party, and with it voice.
    b.room.send("block", { pid: a.pid });
    await wait(300);
    expect(b.last("voice")).toMatchObject({ on: false, members: [] });
    expect(a.last("voice")).toMatchObject({ on: false });
    const before = b.all("voiceSignal").length;
    a.room.send("voiceSignal", { to: b.pid, kind: "offer", data: "{}" });
    await wait(200);
    expect(b.all("voiceSignal").length).toBe(before);
    await Promise.all([a.room.leave(), b.room.leave(), c.room.leave()]);
  }, 30_000);

  it("minors never get voice, even in a party with adults", async () => {
    const adult = await join();
    const kid = await join(`${new Date().getFullYear() - 16}-02-02`);
    await party(adult, kid);
    expect(kid.last("voice")).toMatchObject({ allowed: false, on: false });
    kid.room.send("voiceJoin", {});
    await wait(250);
    expect(kid.rejected()).toContain("voice adults only");
    adult.room.send("voiceJoin", {});
    await wait(250);
    adult.room.send("voiceSignal", { to: kid.pid, kind: "offer", data: "{}" });
    await wait(200);
    expect(kid.all("voiceSignal")).toHaveLength(0);
    await Promise.all([adult.room.leave(), kid.room.leave()]);
  }, 20_000);

  it("the admin can bar an account from voice (and lift it)", async () => {
    const a = await join();
    const b = await join();
    // Without the admin password: refused.
    expect((await post("/api/admin/voice", { accountId: a.id, barred: true })).status).toBe(401);
    expect((await post("/api/admin/voice", { accountId: "../x", barred: true }, ADMIN)).status).toBe(400);
    expect((await post("/api/admin/voice", { accountId: a.id, barred: true }, ADMIN)).status).toBe(200);
    await party(a, b);
    expect(a.last("voice")).toMatchObject({ allowed: false });
    a.room.send("voiceJoin", {});
    await wait(250);
    expect(a.rejected()).toContain("voice barred");
    expect((await post("/api/admin/voice", { accountId: a.id, barred: false }, ADMIN)).status).toBe(200);
    await wait(1100);
    a.room.send("voiceJoin", {});
    await wait(250);
    expect(a.last("voice")).toMatchObject({ allowed: true, on: true });
    // Leaving the party ends voice.
    a.room.send("partyLeave", {});
    await wait(250);
    expect(a.last("voice")).toMatchObject({ on: false, members: [] });
    await Promise.all([a.room.leave(), b.room.leave()]);
  }, 20_000);
});
