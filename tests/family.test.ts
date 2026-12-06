import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, type Room } from "@colyseus/sdk";
import type { Server } from "@colyseus/core";
import { matchMaker } from "@colyseus/core";
import {
  ADOPT_FEE, DAY_MS, DEFAULT_APPEARANCE, FAMILY_NAME_FEE, MAX_CHILDREN, WORLD_ROOM,
  checkName, childStage, crestCode, parseClientMessage, parseCrest,
} from "@talesreach/shared";
import { loadMap } from "../server/src/world/maps.js";
import { createGameServer } from "../server/src/app.js";
import { openStore, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import { parseFamily } from "../server/src/rooms/family.js";
import { orphansOn } from "../server/src/world/family.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";

// Task 3.7c: adoption, children who grow and help, family names and crests — and every age rule.

describe("family rules", () => {
  it("children grow by real days: little, child, youth, grown", () => {
    const t = 1_000 * DAY_MS;
    expect(childStage(t, t)).toBe("little");
    expect(childStage(t, t + 6.9 * DAY_MS)).toBe("little");
    expect(childStage(t, t + 7 * DAY_MS)).toBe("child");
    expect(childStage(t, t + 14 * DAY_MS)).toBe("youth");
    expect(childStage(t, t + 40 * DAY_MS)).toBe("grown");
  });

  it("crests round-trip; family and child names pass the same filter as character names", () => {
    const c = { shape: "kite", field: 2, stripe: 7, emblem: "wolf" } as const;
    expect(parseCrest(crestCode(c))).toEqual(c);
    expect(parseCrest("kite.9.0.wolf")).toBeNull();
    expect(parseCrest("")).toBeNull();
    expect(checkName("Ashford").problem).toBeNull();
    // Safety: no numbers, links or handles can hide in a name (minors see these).
    expect(checkName("Call 5551234").problem).not.toBeNull();
    expect(checkName("www.x.com").problem).not.toBeNull();
    expect(checkName("@snap").problem).not.toBeNull();
  });

  it("the orphanage shows the same children to everyone on a day, without beards", () => {
    const a = orphansOn(20_000, 3);
    expect(a).toEqual(orphansOn(20_000, 3));
    expect(new Set(a.map((o) => o.name)).size).toBe(3);
    for (const o of a) expect(o.look.beard).toBe(0);
  });

  it("saved families are checked on load: bad names, extra children, a crest without a name are dropped", () => {
    const look = DEFAULT_APPEARANCE;
    const kid = (id: string, name: string) => ({ id, name, look, adopted: 1, help: 1 });
    const f = parseFamily(JSON.stringify({
      name: "x", crest: { shape: "round", field: 0, stripe: 1, emblem: "sun" },
      children: [kid("cabcde", "Pip"), kid("bad id", "Wren"), kid("cbcdef", "a1"), kid("ccdefg", "Mira"), kid("cdefgh", "Hob"), kid("cefghi", "Ned")],
    }));
    expect(f.name).toBe("");
    expect(f.crest).toBeNull();
    expect(f.children.map((c) => c.name)).toEqual(["Pip", "Mira", "Hob"]);
    expect(f.children.length).toBeLessThanOrEqual(MAX_CHILDREN);
    expect(parseFamily("{not json").children).toEqual([]);
  });

  it("abuse: family messages only carry what they should", () => {
    expect(parseClientMessage("adopt", { orphan: 0 }).ok).toBe(true);
    expect(parseClientMessage("adopt", { orphan: 2, name: "Pippa" }).ok).toBe(true);
    expect(parseClientMessage("adopt", { orphan: 3 }).ok).toBe(false);
    expect(parseClientMessage("adopt", { orphan: 0, look: DEFAULT_APPEARANCE }).ok).toBe(false);
    expect(parseClientMessage("adopt", { orphan: 0, name: "x".repeat(30) }).ok).toBe(false);
    expect(parseClientMessage("familyName", { name: "Ashford" }).ok).toBe(true);
    expect(parseClientMessage("familyName", { name: "Ashford", fee: 0 }).ok).toBe(false);
    expect(parseClientMessage("familyCrest", { shape: "round", field: 0, stripe: 1, emblem: "sun" }).ok).toBe(true);
    expect(parseClientMessage("familyCrest", { shape: "round", field: 8, stripe: 1, emblem: "sun" }).ok).toBe(false);
    expect(parseClientMessage("familyCrest", { shape: "skull", field: 0, stripe: 1, emblem: "sun" }).ok).toBe(false);
    expect(parseClientMessage("familyCrest", { shape: "round", field: 0, stripe: 1, emblem: "<img>" }).ok).toBe(false);
    expect(parseClientMessage("childPlay", { child: "cabcde" }).ok).toBe(true);
    expect(parseClientMessage("childPlay", { child: "../x" }).ok).toBe(false);
    expect(parseClientMessage("orphanage", {}).ok).toBe(true);
    expect(parseClientMessage("familyInfo", { id: 1 }).ok).toBe(false);
  });
});

// ------------------------------------------------------------------ through a real server
const PORT = 2625;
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
async function account(dob = "1990-01-01", coins = 500) {
  setAccountStore(liveStore);
  const { token } = await post("/guest", { dob });
  await post("/profile", { name: `Kin${"abcdefghijklmnopqrstuvwxyz"[n++]}`, appearance: DEFAULT_APPEARANCE }, token);
  const id = (await liveStore.byToken(token))!.id;
  await liveStore.reward(id, coins, "test");
  return { token, id };
}
interface Fam {
  children: { id: string; name: string; adopted: number; help: number }[];
  played: Record<string, number>;
}
async function join(token: string) {
  setAccountStore(liveStore);
  const room: Room = await new Client(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
  const inbox: { type: string; msg: Record<string, unknown> | null }[] = [];
  room.onMessage("*", (type, msg) => inbox.push({ type: String(type), msg: (msg ?? null) as Record<string, unknown> | null }));
  await wait(250);
  const wr = matchMaker.getLocalRoomById(room.roomId) as unknown as WorldRoom;
  const me = () => wr.state.players.get(room.sessionId)!;
  const npcs = (wr as unknown as { npcs: { position(id: string): { x: number; y: number }; mapOfNpc(id: string): string } }).npcs;
  const family = (wr as unknown as { family: { data: Map<string, Fam>; dailyHelp(sid: string): Promise<void> } }).family;
  return {
    room, inbox, wr, me,
    fam: () => family.data.get(room.sessionId)!,
    help: () => family.dailyHelp(room.sessionId),
    toAma: () => {
      const p = npcs.position("priestess");
      Object.assign(me(), { map: npcs.mapOfNpc("priestess"), x: p.x, y: p.y + 10 });
    },
    last: (type: string) => [...inbox].reverse().find((m) => m.type === type)?.msg,
    all: (type: string) => inbox.filter((m) => m.type === type).map((m) => m.msg),
    rejected: () => inbox.filter((m) => m.type === "rejected").map((m) => (m.msg as { reason: string }).reason),
  };
}
type P = Awaited<ReturnType<typeof join>>;
const ward = loadMap("ward");
async function goIn(p: P, plot: number) {
  const door = ward.zones.find((z) => z.name === `plot_door_${plot}`)!;
  Object.assign(p.me(), { map: "ward", x: door.x + door.width / 2, y: door.y + door.height + 2 });
  for (let i = 0; i < 6 && p.me().map === "ward" && p.me().y > door.y; i++) {
    p.room.send("input", { seq: p.me().ack + 1, x: 0, y: -1 });
    await wait(80);
  }
  await wait(200);
}
async function buy(p: P, accountId: string, plot: number) {
  expect(await liveStore.buyHouse(accountId, plot, 0, Date.now() + 30 * DAY_MS)).toBe("ok");
  await (p.wr as unknown as { housing: { load(): Promise<void> } }).housing.load();
}

describe("families through the server (task 3.7c)", () => {
  it("safety: a minor can't adopt (even with a home) but may take a filtered family name", async () => {
    const kid = await account("2011-03-03");
    const k = await join(kid.token);
    await buy(k, kid.id, 5);
    k.toAma();
    k.room.send("orphanage", {});
    await wait(200);
    expect(k.last("orphans")).toMatchObject({ refusal: "adults only" });
    k.room.send("adopt", { orphan: 0 });
    await wait(200);
    expect(k.rejected()).toContain("adults only");
    expect(k.fam().children).toEqual([]);
    k.room.send("familyName", { name: "Call 5551234" });
    k.room.send("familyName", { name: "www.snap.com" });
    await wait(200);
    expect(k.rejected().filter((r) => r === "bad name").length).toBe(2);
    const before = (await liveStore.wallet(kid.id)).coins;
    k.room.send("familyName", { name: "Ashford" });
    await wait(250);
    expect(k.me().family).toBe("Ashford");
    expect((await liveStore.wallet(kid.id)).coins).toBe(before - FAMILY_NAME_FEE);
    expect(k.last("family")).toMatchObject({ adult: false, name: "Ashford" });
    await k.room.leave();
  });

  it("adults adopt beside Sister Ama with a home; names are filtered; a family holds three", async () => {
    const A = await account("1988-08-08", 1000);
    const a = await join(A.token);
    a.room.send("orphanage", {});
    await wait(150);
    expect(a.rejected()).toContain("too far");
    a.toAma();
    a.room.send("adopt", { orphan: 0 });
    await wait(200);
    expect(a.rejected()).toContain("no home for a child");
    await buy(a, A.id, 6);
    a.room.send("adopt", { orphan: 0, name: "Sh1t" });
    await wait(200);
    expect(a.rejected()).toContain("bad name");
    const coins = (await liveStore.wallet(A.id)).coins;
    a.room.send("adopt", { orphan: 1, name: "Pippa" });
    await wait(250);
    expect(a.last("familyEvent")).toMatchObject({ kind: "adopted", name: "Pippa" });
    expect((await liveStore.wallet(A.id)).coins).toBe(coins - ADOPT_FEE);
    expect(a.all("adoptScene").length).toBe(1);
    a.room.send("adopt", { orphan: 0 });
    await wait(200);
    a.room.send("adopt", { orphan: 2 });
    await wait(200);
    a.room.send("adopt", { orphan: 1 });
    await wait(200);
    expect(a.rejected()).toContain("family full");
    expect(a.fam().children.map((c) => c.name)[0]).toBe("Pippa");
    expect(a.fam().children.length).toBe(MAX_CHILDREN);

    // Spending time: only at home, once a day each.
    const pippa = a.fam().children[0]!.id;
    a.room.send("childPlay", { child: pippa });
    await wait(150);
    expect(a.rejected()).toContain("not at home");
    a.room.send("childPlay", { child: "czzzzz" });
    await wait(150);
    expect(a.rejected()).toContain("missing");
    a.fam().played[pippa] = 0;
    await goIn(a, 6);
    expect(a.me().map).toBe("house");
    a.room.send("childPlay", { child: pippa });
    await wait(200);
    expect(a.last("familyEvent")).toMatchObject({ kind: "play", name: "Pippa" });
    a.room.send("childPlay", { child: pippa });
    await wait(150);
    expect(a.rejected()).toContain("played today");
    // The cottage shows its children to anyone inside.
    await wait(2300);
    expect((a.last("household") as { children: unknown[] }).children.length).toBe(MAX_CHILDREN);

    // Family name and crest: a crest needs a name; renaming waits a week.
    a.room.send("familyCrest", { shape: "round", field: 0, stripe: 3, emblem: "stag" });
    await wait(150);
    expect(a.rejected()).toContain("no family name");
    a.room.send("familyName", { name: "Oakheart" });
    await wait(200);
    a.room.send("familyCrest", { shape: "round", field: 0, stripe: 3, emblem: "stag" });
    await wait(200);
    expect(a.me().family).toBe("Oakheart");
    expect(a.me().crest).toBe("round.0.3.stag");
    a.room.send("familyName", { name: "Stonebrook" });
    await wait(200);
    expect(a.rejected()).toContain("renamed lately");
    await a.room.leave();
  });

  it("children help once a day from 'child' on, only if loved lately; it's all logged", async () => {
    const A = await account("1985-01-01", 600);
    const a = await join(A.token);
    await buy(a, A.id, 7);
    a.toAma();
    a.room.send("adopt", { orphan: 0 });
    a.room.send("adopt", { orphan: 1 });
    await wait(400);
    const [kid1, kid2] = a.fam().children;
    expect(kid1 && kid2).toBeTruthy();
    // A little one: no help yet.
    await a.help();
    expect(a.all("childNote")).toEqual([]);
    // Fifteen days on (a youth), help due, played with yesterday: chores and 5 coins.
    const now = Date.now();
    Object.assign(kid1!, { adopted: now - 15 * DAY_MS, help: now - 2 * DAY_MS });
    a.fam().played[kid1!.id] = now - DAY_MS;
    // Eight days on (a child), but nobody has spent time with them for a week: no help.
    Object.assign(kid2!, { adopted: now - 8 * DAY_MS, help: now - 2 * DAY_MS });
    a.fam().played[kid2!.id] = now - 7 * DAY_MS;
    const coins = (await liveStore.wallet(A.id)).coins;
    await a.help();
    await wait(150);
    const notes = a.all("childNote") as { child: string; coins: number }[];
    expect(notes.map((x) => x.child)).toEqual([kid1!.id]);
    expect((await liveStore.wallet(A.id)).coins).toBe(coins + 5);
    expect((await liveStore.itemLog(A.id)).some((l) => l.reason === `child_help:${kid1!.id}`)).toBe(true);
    // Not twice a day.
    await a.help();
    expect(a.all("childNote").length).toBe(1);
    await a.room.leave();
  });

  it("a married couple share one family: the spouse adopts into the cottage and shares the name", async () => {
    const A = await account("1980-01-01", 800);
    const B = await account("1982-02-02", 800);
    await liveStore.addFriend(A.id, B.id, 50, Date.now() - 10 * DAY_MS);
    expect(await liveStore.setBond(A.id, B.id, "married", Date.now())).toBe("ok");
    const a = await join(A.token);
    const b = await join(B.token);
    await buy(a, A.id, 8);
    a.room.send("familyName", { name: "Fairweather" });
    await wait(300);
    expect(b.me().family).toBe("Fairweather");
    // Ben owns no cottage, but lives in Ana's: he may adopt.
    b.toAma();
    b.room.send("adopt", { orphan: 2 });
    await wait(300);
    expect(b.last("familyEvent")).toMatchObject({ kind: "adopted" });
    a.room.send("familyInfo", {});
    await wait(200);
    const view = a.last("family") as { children: { spouses: boolean }[]; name: string };
    expect(view.name).toBe("Fairweather");
    expect(view.children).toEqual([expect.objectContaining({ spouses: true })]);
    // Divorce: Ben keeps his own name (none) — the shared name goes with the marriage.
    expect((await liveStore.endBond(A.id, B.id)).result).toBe("ok");
    b.room.send("bondEnd", { pid: "000000000000" }); // nothing to end now: harmless
    await (b.wr as unknown as { bonds: { load(s: string): Promise<void> } }).bonds.load(b.room.sessionId);
    await (b.wr as unknown as { family: { bondsChanged(s: string): Promise<void> } }).family.bondsChanged(b.room.sessionId);
    expect(b.me().family).toBe("");
    for (const p of [a, b]) await p.room.leave();
  });
});
