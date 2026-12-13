import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, type Room } from "@colyseus/sdk";
import type { Server } from "@colyseus/core";
import { matchMaker } from "@colyseus/core";
import {
  COURT_HEARTS,
  DEFAULT_APPEARANCE,
  DIVORCE_HEARTS,
  GIFT_GAIN,
  HEART,
  ITEMS,
  MAX_FRIENDSHIP,
  TALK_GAIN,
  VILLAGERS,
  WEDDING_FEE,
  WORLD_ROOM,
  hearts,
  parseClientMessage,
} from "@talesreach/shared";
import { createGameServer } from "../server/src/app.js";
import { openStore, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";
import { parseRomance } from "../server/src/rooms/romance.js";
import { TASTES, tasteOf } from "../server/src/world/romance.js";
import { NPC_DEFS } from "../server/src/world/npcs.js";

// Task 3.7a: friendship with villagers, courting, weddings and an NPC spouse.

const UUID = "123e4567-e89b-42d3-a456-426614174000";

describe("friendship rules", () => {
  it("hearts, tastes and gifts all point at real villagers and real items", () => {
    expect(hearts(0)).toBe(0);
    expect(hearts(HEART * 3 + 5)).toBe(3);
    expect(hearts(MAX_FRIENDSHIP * 5)).toBe(10);
    for (const v of VILLAGERS) {
      expect(NPC_DEFS.some((n) => n.id === v), v).toBe(true);
      const t = TASTES[v];
      for (const d of [...t.loves, ...t.likes, ...t.dislikes, t.spouseGift]) expect(ITEMS[d], `${v}: ${d}`).toBeDefined();
    }
    expect(tasteOf("innkeeper", "mushroom_stew")).toBe("loved");
    expect(tasteOf("innkeeper", "rusty_sword")).toBe("neutral");
    expect(tasteOf("smith", "posy")).toBe("disliked");
    expect(ITEMS.silver_ring).toBeDefined();
  });

  it("abuse: saved romance data is checked on load (no strangers, no junk, one romance at a time)", () => {
    expect(parseRomance("{not json")).toMatchObject({ f: {}, spouse: "" });
    const d = parseRomance(JSON.stringify({ f: { innkeeper: 99999, dragon: 500, smith: "lots" }, spouse: "dragon", court: "smith", seen: { bard: { l: ["posy", "<script>"] } } }));
    expect(d.f).toEqual({ innkeeper: MAX_FRIENDSHIP });
    expect(d.spouse).toBe("");
    expect(d.court).toBe("smith");
    expect(d.seen.bard?.l).toEqual(["posy"]);
    expect(parseRomance(JSON.stringify({ spouse: "bard", court: "smith", engaged: "miller" }))).toMatchObject({ spouse: "bard", court: "", engaged: "" });
  });

  it("abuse: gift and romance messages take only a villager, a real item id and a known act", () => {
    expect(parseClientMessage("npcGift", { npc: "innkeeper", item: UUID }).ok).toBe(true);
    for (const bad of [{ npc: "priestess", item: UUID }, { npc: "../x", item: UUID }, { npc: "innkeeper", item: "posy" }, { npc: "innkeeper", item: UUID, qty: 5 }, { npc: "innkeeper" }]) {
      expect(parseClientMessage("npcGift", bad).ok, JSON.stringify(bad)).toBe(false);
    }
    expect(parseClientMessage("romance", { npc: "bard", act: "court" }).ok).toBe(true);
    for (const bad of [{ npc: "bard", act: "elope" }, { npc: "priestess", act: "court" }, { npc: "bard", act: "court", hearts: 10 }, { npc: "bard", act: "wed", partner: "someone" }, { act: "court" }]) {
      expect(parseClientMessage("romance", bad).ok, JSON.stringify(bad)).toBe(false);
    }
    // Grown-up townsfolk beyond the twelve can be courted; a child or an elder never (refused by the schema).
    expect(parseClientMessage("romance", { npc: "hh_cr_2_a1", act: "court" }).ok).toBe(true);
    for (const npc of ["hh_cr_2_c1", "hh_cr_2_e2", "cap_verdance_merchant"]) expect(parseClientMessage("romance", { npc, act: "propose" }).ok, npc).toBe(false);
    expect(parseClientMessage("npcGift", { npc: "hh_cr_2_c1", item: UUID }).ok).toBe(false);
    expect(parseClientMessage("heartsInfo", {}).ok).toBe(true);
    expect(parseClientMessage("heartsInfo", { npc: "bard" }).ok).toBe(false);
  });
});

// ------------------------------------------------------------------ through a real server
const PORT = 2623;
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
async function account(dob = "1990-01-01") {
  setAccountStore(liveStore);
  const { token } = await post("/guest", { dob });
  await post("/profile", { name: `Sweet${"abcdefghijklmnop"[n++]}`, appearance: DEFAULT_APPEARANCE }, token);
  return { token, id: (await liveStore.byToken(token))!.id };
}
interface RomanceInternals {
  data: Map<string, { f: Record<string, number>; note: number; gift: Record<string, number>; talk: Record<string, number> }>;
  dailyNote(sid: string): Promise<void>;
}
async function join(token: string) {
  setAccountStore(liveStore);
  const room: Room = await new Client(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
  const inbox: { type: string; msg: Record<string, unknown> | null }[] = [];
  room.onMessage("*", (type, msg) => inbox.push({ type: String(type), msg: (msg ?? null) as Record<string, unknown> | null }));
  await wait(250);
  const wr = matchMaker.getLocalRoomById(room.roomId) as unknown as WorldRoom;
  const me = () => wr.state.players.get(room.sessionId)!;
  const romance = (wr as unknown as { romance: RomanceInternals }).romance;
  const npcs = (wr as unknown as { npcs: { position(id: string): { x: number; y: number }; mapOfNpc(id: string): string } }).npcs;
  return {
    room, inbox, wr, me, romance,
    mine: () => romance.data.get(room.sessionId)!,
    /** Stand right beside a villager (they wander, so do it just before asking). */
    goTo: (npc: string) => {
      const p = npcs.position(npc);
      Object.assign(me(), { map: npcs.mapOfNpc(npc), x: p.x, y: p.y + 10 });
    },
    last: (type: string) => [...inbox].reverse().find((m) => m.type === type)?.msg,
    rejected: () => inbox.filter((m) => m.type === "rejected").map((m) => (m.msg as { reason: string }).reason),
    dialog: () => [...inbox].reverse().find((m) => m.type === "dialog")?.msg as { options: { id: string }[]; text: string } | undefined,
  };
}

describe("friendship through the server (task 3.7a)", () => {
  it("a chat counts once a day; a gift only beside them, only your own, once a day; tastes are learned", async () => {
    const a = await account();
    const p = await join(a.token);
    p.goTo("innkeeper");
    p.room.send("interact", { target: "innkeeper" });
    await wait(150);
    p.goTo("innkeeper");
    p.room.send("interact", { target: "innkeeper" });
    await wait(150);
    expect(p.mine().f.innkeeper).toBe(TALK_GAIN);
    expect(p.dialog()?.options.some((o) => o.id === "gift:innkeeper")).toBe(true);

    await liveStore.grantItems(a.id, [{ def: "mushroom_stew", qty: 2 }], "test");
    const stew = (await liveStore.inventory(a.id)).find((i) => i.def === "mushroom_stew")!;
    // Too far away: nothing happens.
    Object.assign(p.me(), { x: p.me().x + 300 });
    p.room.send("npcGift", { npc: "innkeeper", item: stew.id });
    await wait(200);
    expect(p.rejected()).toContain("too far");
    // Someone else's item: refused, theirs untouched.
    const other = await account();
    await liveStore.grantItems(other.id, [{ def: "flour", qty: 1 }], "test");
    const flour = (await liveStore.inventory(other.id)).find((i) => i.def === "flour")!;
    p.goTo("innkeeper");
    p.room.send("npcGift", { npc: "innkeeper", item: flour.id });
    await wait(200);
    expect(p.rejected()).toContain("missing");
    expect((await liveStore.inventory(other.id)).some((i) => i.def === "flour")).toBe(true);
    // A loved gift.
    p.goTo("innkeeper");
    p.room.send("npcGift", { npc: "innkeeper", item: stew.id });
    await wait(250);
    expect(p.last("giftReaction")).toMatchObject({ npc: "innkeeper", taste: "loved" });
    expect(p.mine().f.innkeeper).toBe(TALK_GAIN + GIFT_GAIN.loved);
    expect((await liveStore.inventory(a.id)).find((i) => i.def === "mushroom_stew")?.qty).toBe(1);
    expect((await liveStore.itemLog(a.id)).some((l) => l.reason === "gift:innkeeper" && l.qtyDelta === -1)).toBe(true);
    // A second gift the same day: refused, the stew stays.
    p.goTo("innkeeper");
    p.room.send("npcGift", { npc: "innkeeper", item: stew.id });
    await wait(200);
    expect(p.rejected()).toContain("gifted today");
    expect((await liveStore.inventory(a.id)).find((i) => i.def === "mushroom_stew")?.qty).toBe(1);
    // The sheet shows what they loved.
    p.room.send("heartsInfo", {});
    await wait(150);
    const view = p.last("hearts") as { villagers: { id: string; loves: string[]; giftReady: boolean }[] };
    expect(view.villagers.find((v) => v.id === "innkeeper")).toMatchObject({ loves: ["mushroom_stew"], giftReady: false });
    // It's all saved.
    await p.room.leave();
    await wait(200);
    expect(parseRomance(await liveStore.romance(a.id)).f.innkeeper).toBe(TALK_GAIN + GIFT_GAIN.loved);
  });

  it("safety: minor accounts never court, propose or marry — whatever they send, whatever was saved", async () => {
    const kid = await account("2011-03-03");
    await liveStore.saveRomance(kid.id, JSON.stringify({ f: { bard: MAX_FRIENDSHIP }, spouse: "bard", court: "", engaged: "" }));
    const p = await join(kid.token);
    expect(p.mine().f.bard).toBe(MAX_FRIENDSHIP); // friendship stays
    expect(p.me().spouse).toBe(""); // but no marriage
    for (const act of ["court", "propose", "wed", "divorce"] as const) p.room.send("romance", { npc: "bard", act });
    await wait(300);
    expect(p.rejected().filter((r) => r === "adults only").length).toBe(4);
    // Their conversations offer friendship (gifts), never romance.
    p.goTo("bard");
    p.room.send("interact", { target: "bard" });
    await wait(200);
    const ids = p.dialog()?.options.map((o) => o.id) ?? [];
    expect(ids).toContain("gift:bard");
    expect(ids.some((i) => i.startsWith("romance:"))).toBe(false);
    p.room.send("heartsInfo", {});
    await wait(150);
    expect(p.last("hearts")).toMatchObject({ adult: false, spouse: null });
    await p.room.leave();
  });

  it("an adult courts at 6 hearts, proposes at 10 with a home and a ring, weds at the chapel, gets a daily note", async () => {
    const a = await account();
    const p = await join(a.token);
    const d = () => p.mine();
    // Not close enough yet.
    p.goTo("bard");
    p.room.send("romance", { npc: "bard", act: "court" });
    await wait(200);
    expect(p.rejected()).toContain("not close enough");
    d().f.bard = COURT_HEARTS * HEART;
    p.goTo("bard");
    p.room.send("interact", { target: "bard" });
    await wait(150);
    expect(p.dialog()?.options.some((o) => o.id === "romance:court:bard")).toBe(true);
    p.goTo("bard");
    p.room.send("romance", { npc: "bard", act: "court" });
    await wait(200);
    expect(p.last("romanceEvent")).toMatchObject({ kind: "court", npc: "bard" });
    // Courting one at a time.
    d().f.smith = COURT_HEARTS * HEART;
    p.goTo("smith");
    p.room.send("romance", { npc: "smith", act: "court" });
    await wait(200);
    expect(p.rejected()).toContain("already courting");

    // Proposing: 10 hearts, a home, a ring — each missing piece is refused.
    p.goTo("bard");
    p.room.send("romance", { npc: "bard", act: "propose" });
    await wait(200);
    expect(p.rejected()).toContain("not close enough");
    d().f.bard = MAX_FRIENDSHIP;
    p.goTo("bard");
    p.room.send("romance", { npc: "bard", act: "propose" });
    await wait(200);
    expect(p.rejected()).toContain("needs a home");
    await liveStore.reward(a.id, 2000, "test");
    expect(await liveStore.buyHouse(a.id, 1, 0, Date.now() + 86_400_000)).toBe("ok");
    p.goTo("bard");
    p.room.send("romance", { npc: "bard", act: "propose" });
    await wait(200);
    expect(p.rejected()).toContain("needs a ring");
    await liveStore.grantItems(a.id, [{ def: "silver_ring", qty: 1 }], "test");
    p.goTo("bard");
    p.room.send("romance", { npc: "bard", act: "propose" });
    await wait(250);
    expect(p.last("romanceEvent")).toMatchObject({ kind: "propose", npc: "bard" });
    expect((await liveStore.inventory(a.id)).some((i) => i.def === "silver_ring")).toBe(false);

    // The wedding: only beside Sister Ama, only with the fee, only to your betrothed.
    p.goTo("bard");
    p.room.send("romance", { npc: "bard", act: "wed" });
    await wait(200);
    expect(p.rejected()).toContain("too far");
    p.goTo("priestess");
    p.room.send("romance", { npc: "smith", act: "wed" });
    await wait(200);
    expect(p.rejected()).toContain("not engaged");
    p.goTo("priestess");
    p.room.send("interact", { target: "priestess" });
    await wait(150);
    expect(p.dialog()?.options.some((o) => o.id === "romance:wed:bard")).toBe(true);
    const before = (await liveStore.wallet(a.id)).coins;
    p.goTo("priestess");
    p.room.send("romance", { npc: "bard", act: "wed" });
    await wait(300);
    expect(p.last("weddingScene")).toMatchObject({ id: p.room.sessionId, npc: "bard", name: "Lark" });
    expect(p.me().spouse).toBe("Lark");
    expect((await liveStore.wallet(a.id)).coins).toBe(before - WEDDING_FEE);

    // A daily note and a little gift.
    d().note = 0;
    await p.romance.dailyNote(p.room.sessionId);
    await wait(150);
    expect(p.last("spouseNote")).toMatchObject({ name: "Lark", gift: TASTES.bard.spouseGift });
    expect((await liveStore.inventory(a.id)).some((i) => i.def === TASTES.bard.spouseGift)).toBe(true);
    // Not twice in a day.
    const notes = p.inbox.filter((m) => m.type === "spouseNote").length;
    await p.romance.dailyNote(p.room.sessionId);
    expect(p.inbox.filter((m) => m.type === "spouseNote").length).toBe(notes);

    // Still married after logging out and back in.
    await p.room.leave();
    await wait(250);
    const q = await join(a.token);
    expect(q.me().spouse).toBe("Lark");
    // Ending it: friendship cools.
    q.goTo("bard");
    q.room.send("romance", { npc: "bard", act: "divorce" });
    await wait(250);
    expect(q.me().spouse).toBe("");
    expect(hearts(q.mine().f.bard!)).toBeLessThanOrEqual(DIVORCE_HEARTS);
    await q.room.leave();
  });
});
