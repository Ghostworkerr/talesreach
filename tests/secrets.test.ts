import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, type Room } from "@colyseus/sdk";
import type { Server } from "@colyseus/core";
import { matchMaker } from "@colyseus/core";
import { DEFAULT_APPEARANCE, ITEMS, QUESTS, WORLD_MAPS, WORLD_ROOM, isBagPlace, parseClientMessage } from "@talesreach/shared";
import { loadMap } from "../server/src/world/maps.js";
import { NPC_DEFS } from "../server/src/world/npcs.js";
import { SPAWNS } from "../server/src/world/monsters.js";
import { CLUE_SPOTS, RUMOURS } from "../server/src/world/secrets.js";
import { TOWNSFOLK_IDS } from "../server/src/world/dialogue.js";
import { JournalSchema } from "../server/src/rooms/quests.js";
import { createGameServer } from "../server/src/app.js";
import { openStore, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";

// Owner request: "a multitude of places to enter and people to talk to and hidden quests".

const maps = Object.fromEntries(WORLD_MAPS.map((m) => [m, loadMap(m)]));
const NPC_IDS = NPC_DEFS.map((d) => d.id);

describe("people and quests: the data", () => {
  it("the world has plenty of people, in towns and indoors, and everyone has something to say", () => {
    expect(NPC_DEFS.length).toBeGreaterThanOrEqual(35);
    const maps = new Set(NPC_DEFS.map((d) => d.map ?? "inn"));
    for (const m of ["crossroads", "millbrook", "saltcove", "highpass", "bakery", "mill", "gull_tavern"]) expect(maps, m).toContain(m);
    for (const id of ["baker", "herbalist", "scribe", "barkeep", "sailor", "hermit", "storyteller"]) expect(TOWNSFOLK_IDS).toContain(id);
  });

  it("every quest's giver, foe, item and place is real", () => {
    expect(QUESTS.length).toBeGreaterThanOrEqual(18);
    for (const q of QUESTS) {
      expect(NPC_IDS, `${q.id} giver`).toContain(q.giver);
      for (const o of q.objectives) {
        if (o.type === "kill") expect(SPAWNS.some((s) => s.kind === o.monster || s.mix?.kind === o.monster), `${q.id} ${o.monster}`).toBe(true);
        if (o.type === "bring") expect(ITEMS[o.def], `${q.id} ${o.def}`).toBeDefined();
        if (o.type === "visit") expect(Object.values(maps).some((m) => m.points.some((p) => p.name === o.place)), `${q.id} ${o.place}`).toBe(true);
      }
      for (const it of q.reward.items ?? []) expect(ITEMS[it.def], `${q.id} reward ${it.def}`).toBeDefined();
    }
  });

  it("every hidden quest can be found: its clue is told by someone or lies somewhere", () => {
    const hidden = QUESTS.filter((q) => q.secret);
    expect(hidden.length).toBeGreaterThanOrEqual(5);
    for (const q of hidden) {
      const clue = q.secret!.clue;
      if (!clue) {
        expect(q.secret!.night, `${q.id} is at least night-only`).toBe(true);
        continue;
      }
      const told = Object.entries(RUMOURS).filter(([, r]) => r.clue === clue).map(([npc]) => npc);
      const lying = Object.entries(CLUE_SPOTS).filter(([, c]) => c.clue === clue).map(([spot]) => spot);
      expect(told.length + lying.length, `${q.id}: where is ${clue}?`).toBeGreaterThan(0);
      for (const npc of told) expect(NPC_IDS, `rumour from ${npc}`).toContain(npc);
      for (const spot of lying) expect(Object.values(maps).some((m) => m.points.some((p) => p.name === spot && p.type === "clue")), spot).toBe(true);
    }
  });

  it("abuse: a saved journal can't smuggle in silly clues", () => {
    const base = { active: [], done: [], wait: {}, memory: [] };
    expect(JournalSchema.safeParse({ ...base, clues: ["wreck_glint"] }).success).toBe(true);
    expect(JournalSchema.safeParse({ ...base, clues: ["x".repeat(500)] }).success).toBe(false);
    expect(JournalSchema.safeParse({ ...base, clues: Array.from({ length: 500 }, (_, i) => `c${i}`) }).success).toBe(false);
    // Taking a quest only ever names it; nothing else rides along.
    expect(parseClientMessage("questAccept", { id: "fenwick_bell", clue: "wreck_glint" }).ok).toBe(false);
  });
});

const PORT = 2641;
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
  await post("/profile", { name: `Seeker${"abcdefgh"[n++]}`, appearance: DEFAULT_APPEARANCE }, token);
  const room: Room = await new Client(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
  const inbox: { type: string; msg: Record<string, unknown> | null }[] = [];
  room.onMessage("*", (type, msg) => inbox.push({ type: String(type), msg: (msg ?? null) as Record<string, unknown> | null }));
  await wait(250);
  const wr = matchMaker.getLocalRoomById(room.roomId) as unknown as WorldRoom;
  const me = () => wr.state.players.get(room.sessionId)!;
  const last = (type: string) => [...inbox].reverse().find((m) => m.type === type);
  const options = () => ((last("dialog")?.msg as { options: { id: string }[] } | null)?.options ?? []).map((o) => o.id);
  const goTo = (npc: string) => {
    const s = wr.state.npcs.get(npc)!;
    Object.assign(me(), { map: s.map, x: s.x, y: s.y + 10 });
  };
  return { room, inbox, wr, me, last, options, goTo, rejected: () => inbox.filter((m) => m.type === "rejected").map((m) => (m.msg as { reason: string }).reason) };
}

describe("hidden quests through the server", () => {
  it("abuse: a hidden quest can't be taken before you've found its clue, and shows no '!'", async () => {
    const a = await player();
    a.goTo("hermit");
    a.room.send("interact", { target: "hermit" });
    await wait(200);
    expect(a.options()).not.toContain("quest:ulric_shield");
    a.room.send("questAccept", { id: "ulric_shield" });
    await wait(200);
    expect(a.rejected()).toContain("not yet");
    expect((a.last("quests")?.msg as { offers: string[] }).offers).not.toContain("hermit");
    a.room.leave();
  });

  it("a rumour unlocks it: Hob tells the tale (once introduced), then the hermit offers the quest", async () => {
    const a = await player();
    a.goTo("hob");
    a.room.send("interact", { target: "hob" });
    await wait(150);
    a.room.send("interact", { target: "hob" });
    await wait(200);
    expect((a.last("dialog")!.msg as { text: string }).text).toContain("Ulric");
    a.goTo("hermit");
    a.room.send("interact", { target: "hermit" });
    await wait(200);
    expect(a.options()).toContain("quest:ulric_shield");
    a.room.send("questAccept", { id: "ulric_shield" });
    await wait(200);
    expect(a.rejected()).toEqual([]);
    expect((a.last("quests")?.msg as { active: { id: string }[] }).active.map((q) => q.id)).toContain("ulric_shield");
    a.room.leave();
  });

  it("a clue found in the world: walking up to the wreck on Saltcove beach", async () => {
    const a = await player();
    const wreck = maps.saltcove!.points.find((p) => p.name === "wreck")!;
    Object.assign(a.me(), { map: "saltcove", x: wreck.x, y: wreck.y + 8 });
    await wait(1300);
    expect(a.inbox.some((m) => m.type === "notice" && String((m.msg as { text: string }).text).includes("clapper"))).toBe(true);
    a.goTo("sailor");
    a.room.send("interact", { target: "sailor" });
    await wait(200);
    expect(a.options()).toContain("quest:fenwick_bell");
    a.room.leave();
  });

  it("the new ordinary quests show a '!' over their giver", async () => {
    const a = await player();
    const offers = (a.last("quests")?.msg as { offers: string[] }).offers;
    for (const giver of ["baker", "farmwife", "tinker", "millhand", "barkeep", "netmender"]) expect(offers, giver).toContain(giver);
    a.room.leave();
  });
});

// Owner report: "some of the quests aren't working". Play every hand-written quest from start to
// finish through the real server: take it from its giver, do each goal, hand it in, get paid.
describe("every quest can be finished", () => {
  it("each giver is out in the world, offers it, and pays on hand-in", async () => {
    const a = await player();
    const sid = a.room.sessionId;
    const accountId = (a.wr as unknown as { accountBySession: Map<string, { id: string }> }).accountBySession.get(sid)!.id;
    const j = a.wr.quests.journalOf(sid)!;
    const problems: string[] = [];
    for (const q of QUESTS) {
      // Prerequisites and clues as a real player would have them by now.
      j.done = j.done.filter((d) => d !== q.id);
      if (q.secret?.clue) j.clues = [...(j.clues ?? []), q.secret.clue];
      const giver = a.wr.state.npcs.get(q.giver);
      if (!giver) {
        problems.push(`${q.id}: ${q.giver} isn't in the world`);
        continue;
      }
      a.goTo(q.giver);
      a.inbox.length = 0;
      if (q.secret?.night) {
        // (Night-only: take it as the server would after dark.)
        j.active.push({ id: q.id, kind: "story", title: q.title, giver: q.giver, text: q.intro, objectives: q.objectives, progress: q.objectives.map(() => 0), reward: q.reward, takenAt: Date.now() });
      } else {
        a.room.send("interact", { target: q.giver });
        await wait(120);
        if (!a.options().includes(`quest:${q.id}`)) problems.push(`${q.id}: ${q.giver} doesn't offer it (${a.options().join(",")})`);
        a.room.send("questAccept", { id: q.id });
        await wait(120);
      }
      if (!j.active.some((x) => x.id === q.id)) {
        problems.push(`${q.id}: couldn't take it (${a.rejected().join(",")})`);
        continue;
      }
      const bring: { def: string; qty: number }[] = [];
      for (const o of q.objectives) {
        if (o.type === "kill") for (let i = 0; i < o.count; i++) a.wr.quests.onKill(o.monster, [sid]);
        if (o.type === "bring") bring.push({ def: o.def, qty: o.count });
        if (o.type === "visit") {
          const where = Object.entries(maps).find(([, m]) => m.points.some((p) => p.name === o.place));
          const pt = where![1].points.find((p) => p.name === o.place)!;
          Object.assign(a.me(), { map: where![0], x: pt.x, y: pt.y });
          await wait(1200);
        }
      }
      if (bring.length) await liveStore.exchange(accountId, { give: bring, reason: "test" });
      const before = (await liveStore.wallet(accountId)).coins;
      a.goTo(q.giver);
      a.inbox.length = 0;
      a.room.send("questTurnIn", { id: q.id });
      await wait(250);
      // The quest's own logged payment (other rewards, like a story lesson, can land at the same time).
      const paid = async () => (await liveStore.economyLog(accountId)).some((e) => e.reason === `quest:${q.id}` && e.coinsDelta === q.reward.coins);
      for (let i = 0; i < 20 && j.done.includes(q.id) && !(await paid()); i++) await wait(100);
      if (!j.done.includes(q.id)) problems.push(`${q.id}: hand-in refused (${a.rejected().join(",")})`);
      else if (q.reward.coins > 0 && !(await paid())) problems.push(`${q.id}: not paid`);
      void before;
      // Make room in the bags for the next one.
      const inv = await liveStore.inventory(accountId);
      const gone = inv.filter((s) => isBagPlace(s.place)).map((s) => ({ def: s.def, qty: s.qty }));
      if (gone.length) await liveStore.exchange(accountId, { take: gone, reason: "test" }).catch(() => undefined);
    }
    expect(problems).toEqual([]);
    a.room.leave();
  }, 60_000);
});
