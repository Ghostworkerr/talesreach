import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, type Room } from "@colyseus/sdk";
import type { Server } from "@colyseus/core";
import { matchMaker } from "@colyseus/core";
import {
  COURT_HEARTS, DEFAULT_APPEARANCE, FRIEND_GIFTS, FRIEND_GIFTS_PER_DAY, FRIEND_OPINION, HEART, HOSTILE_OPINION, WONT_DEAL, WORLD_ROOM,
  feelingOf, isGiftableId, isSuitorId, parseClientMessage,
} from "@talesreach/shared";
import { createGameServer } from "../server/src/app.js";
import { openStore, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";
import { parseRomance } from "../server/src/rooms/romance.js";
import { Society } from "../server/src/world/society.js";
import { TASTES } from "../server/src/world/romance.js";

// Villagers' feelings about players matter: deeds change them, word spreads, friends give gifts,
// shopkeepers refuse those they dislike, and grown-up townsfolk can be courted (adults only).

const ADULT = { name: "Tobias", dob: "1990-01-01" };
const MINOR = { name: "Pipkin", dob: "2012-05-05" };

/** A little family in a town of its own: Ada and Ben wed, their son Cal, Gran Dot, and single Eve next door. */
function village() {
  const s = new Society();
  const fam = (id: string, name: string, title: string, years: number, child = false, elder = false) =>
    s.register({ id, name, title, start: "" }, "vale", "testvale", { years, family: "Moss", child, elder });
  fam("hh_tv_1_a1", "Ada", "Weaver", 34);
  fam("hh_tv_1_a2", "Ben", "Carpenter", 36);
  fam("hh_tv_1_c1", "Cal", "Village lad", 9, true);
  fam("hh_tv_1_e1", "Dot", "Retired baker", 70, false, true);
  fam("hh_tv_2_a1", "Eve", "Potter", 29);
  s.registerFamily([
    { id: "hh_tv_1_a1", kin: [{ id: "hh_tv_1_a2", rel: "husband" }, { id: "hh_tv_1_c1", rel: "son" }, { id: "hh_tv_1_e1", rel: "mother" }] },
    { id: "hh_tv_1_a2", kin: [{ id: "hh_tv_1_a1", rel: "wife" }, { id: "hh_tv_1_c1", rel: "son" }, { id: "hh_tv_1_e1", rel: "mother-in-law" }] },
    { id: "hh_tv_1_c1", kin: [{ id: "hh_tv_1_a1", rel: "mum" }, { id: "hh_tv_1_a2", rel: "dad" }] },
    { id: "hh_tv_1_e1", kin: [{ id: "hh_tv_1_a1", rel: "daughter" }] },
  ]);
  return s;
}

describe("opinions in the society", () => {
  it("deeds change a villager's opinion, and word reaches their family (good and bad)", () => {
    const s = village();
    s.recordPlayerDeed("hh_tv_1_a1", "good", "helped carry the loom home", { valence: 1, weight: 3, who: ADULT });
    expect(s.opinionOf("hh_tv_1_a1", "good")).toBe(15);
    // Her husband, son and mother hear of it and like the player a bit too; the neighbour doesn't.
    for (const kin of ["hh_tv_1_a2", "hh_tv_1_c1", "hh_tv_1_e1"]) expect(s.opinionOf(kin, "good"), kin).toBeGreaterThan(0);
    expect(s.opinionOf("hh_tv_2_a1", "good")).toBe(0);
    s.recordPlayerDeed("hh_tv_1_a1", "bad", "kicked over the washing", { valence: -1, weight: 4, who: ADULT });
    expect(s.opinionOf("hh_tv_1_a1", "bad")).toBe(-20);
    expect(s.opinionOf("hh_tv_1_a2", "bad")).toBeLessThan(0);
    expect(feelingOf(s.opinionOf("hh_tv_1_a1", "bad"))).toBe("cold");
    expect(s.reasonOf("hh_tv_1_a1", "bad")).toContain("kicked over the washing");
    // The town on the whole.
    expect(s.townOpinion("testvale", "bad")).toBeLessThan(0);
    expect(s.townOpinion("testvale", "nobody")).toBe(0);
  });

  it("grudges and fondness drift back slowly, day by day", () => {
    const s = village();
    s.recordPlayerDeed("hh_tv_2_a1", "p1", "smashed a pot", { valence: -1, weight: 5, who: ADULT });
    s.recordPlayerDeed("hh_tv_1_a1", "p1", "mended the fence", { valence: 1, weight: 4, who: ADULT });
    const bad = s.opinionOf("hh_tv_2_a1", "p1");
    const good = s.opinionOf("hh_tv_1_a1", "p1");
    const newDay = (s as unknown as { newDay(d: number): void }).newDay.bind(s);
    for (let d = 2; d <= 6; d++) newDay(d);
    expect(s.opinionOf("hh_tv_2_a1", "p1")).toBe(bad + 10);
    expect(s.opinionOf("hh_tv_1_a1", "p1")).toBe(good - 5);
  });

  it("a friend of the player stands up for them when bad talk goes round", () => {
    const s = village();
    for (let i = 0; i < 4; i++) s.recordPlayerDeed("hh_tv_1_a1", "pal", `carried the shopping, day ${i}`, { valence: 1, weight: 5, who: ADULT });
    s.recordPlayerDeed("hh_tv_1_a1", "pal", "broke a window", { valence: -1, weight: 3, who: ADULT });
    expect(s.opinionOf("hh_tv_1_a1", "pal")).toBeGreaterThanOrEqual(FRIEND_OPINION);
    const ada = s.mind("hh_tv_1_a1")!;
    const others = ["hh_tv_1_a2", "hh_tv_1_c1", "hh_tv_1_e1", "hh_tv_2_a1"].map((id) => s.mind(id)!);
    const before = new Map(others.map((m) => [m.id, s.opinionOf(m.id, "pal")]));
    const gossip = (s as unknown as { gossip(m: unknown, rng: () => number, day: number): void }).gossip.bind(s);
    gossip(ada, () => 0.01, 1);
    const told = others.find((m) => m.memories.some((x) => x.k === "gossip" && x.a === "p:pal"));
    expect(told).toBeDefined();
    expect(told!.memories.some((x) => x.t.includes("stood up for"))).toBe(true);
    expect(s.opinionOf(told!.id, "pal")).toBeGreaterThan(before.get(told!.id)!);
  });

  it("who can be courted: single grown-ups only — never children, elders, the married or the spoken-for", () => {
    const s = village();
    expect(s.courtable("hh_tv_2_a1", "adult-1")).toBe("ok");
    expect(s.courtable("hh_tv_1_a1", "adult-1")).toBe("spoken for"); // married to Ben
    expect(s.courtable("hh_tv_1_c1", "adult-1")).toBe("not courtable"); // a child
    expect(s.courtable("hh_tv_1_e1", "adult-1")).toBe("not courtable"); // an elder
    expect(s.courtable("innkeeper", "adult-1")).toBe("not courtable"); // the twelve have their own rules
    expect(s.courtable("captain", "adult-1")).toBe("not courtable");
    // Safety: a minor account is never anyone's sweetheart, even if asked directly.
    expect(s.tiePlayer("hh_tv_2_a1", "kid-1", "courting", MINOR)).toBe(false);
    expect(s.playerPartnerOf("hh_tv_2_a1")).toBeUndefined();
    expect(s.tiePlayer("hh_tv_1_c1", "adult-1", "courting", ADULT)).toBe(false);
    // An adult courts Eve: now she's spoken for.
    expect(s.tiePlayer("hh_tv_2_a1", "adult-1", "courting", ADULT)).toBe(true);
    expect(s.playerPartnerOf("hh_tv_2_a1")).toEqual({ accountId: "adult-1", tie: "courting" });
    expect(s.courtable("hh_tv_2_a1", "adult-2")).toBe("spoken for");
    expect(s.courtable("hh_tv_2_a1", "adult-1")).toBe("ok");
    // No villager courtship for her while she's with a player.
    const eve = s.mind("hh_tv_2_a1")!;
    const ben = s.mind("hh_tv_1_a2")!;
    ben.partner = undefined;
    eve.opinions.set(ben.id, 90);
    ben.opinions.set(eve.id, 90);
    (s as unknown as { romance(m: unknown, o: unknown, rng: () => number, d: number, h: number): void }).romance(eve, ben, () => 0, 1, 1);
    expect(eve.partner).toBeUndefined();
    // Saved and restored.
    const t = village();
    t.restore(s.serialize());
    expect(t.playerPartnerOf("hh_tv_2_a1")).toEqual({ accountId: "adult-1", tie: "courting" });
    // Wed, then parted.
    expect(s.tiePlayer("hh_tv_2_a1", "adult-1", "spouse", ADULT)).toBe(true);
    expect(s.persona("hh_tv_2_a1")).toContain("Married to the traveller Tobias");
    s.untiePlayer("hh_tv_2_a1", "adult-1");
    expect(s.playerPartnerOf("hh_tv_2_a1")).toBeUndefined();
    expect(s.courtable("hh_tv_2_a1", "adult-2")).toBe("ok");
  });

  it("villagers gossip about players' weddings and friendships, never naming a minor", () => {
    const s = village();
    s.playerTale("testvale", [{ id: "a1", ...ADULT }, { id: "a2", name: "Rowena", dob: "1988-02-02" }], ([x, y]) => `${x} and ${y} were married at the chapel`, 4);
    s.playerTale("testvale", [{ id: "k1", ...MINOR }, { id: "k2", name: "Wrenna", dob: "2013-01-01" }], ([x, y]) => `${x} and ${y} are best friends now`, 2);
    const all = s.events("testvale", 10).map((e) => e.text).join(" | ");
    expect(all).toContain("Tobias and Rowena were married");
    expect(all).toContain("best friends");
    expect(all).not.toContain("Pipkin");
    expect(all).not.toContain("Wrenna");
    const heard = ["hh_tv_1_a1", "hh_tv_1_a2", "hh_tv_1_e1", "hh_tv_2_a1"].flatMap((id) => s.memories(id, 6).map((m) => m.text)).join(" | ");
    expect(heard).not.toContain("Pipkin");
  });
});

describe("courtable ids (abuse)", () => {
  it("gift and romance messages take only grown-up townsfolk ids — never a child's", () => {
    const UUID = "123e4567-e89b-42d3-a456-426614174000";
    expect(isSuitorId("hh_cr_3_a1")).toBe(true);
    expect(isSuitorId("cap_frosthold_t2")).toBe(true);
    for (const bad of ["hh_cr_3_c1", "hh_cr_3_e1", "cap_frosthold_regent", "cap_frosthold_merchant", "priestess", "dragon", "hh_cr_3_a1; drop"]) expect(isSuitorId(bad), bad).toBe(false);
    expect(isGiftableId("hh_cr_3_e1")).toBe(true);
    expect(isGiftableId("cap_frosthold_merchant")).toBe(true);
    expect(isGiftableId("hh_cr_3_c1")).toBe(false);
    expect(parseClientMessage("romance", { npc: "hh_cr_3_a1", act: "court" }).ok).toBe(true);
    for (const npc of ["hh_cr_3_c1", "hh_cr_3_e1", "cap_saltmere_regent", "x".repeat(60)]) expect(parseClientMessage("romance", { npc, act: "court" }).ok, npc).toBe(false);
    expect(parseClientMessage("npcGift", { npc: "hh_cr_3_e1", item: UUID }).ok).toBe(true);
    expect(parseClientMessage("npcGift", { npc: "hh_cr_3_c1", item: UUID }).ok).toBe(false);
    // Saved romance data keeps townsfolk friends, never a child or a stranger.
    const d = parseRomance(JSON.stringify({ f: { hh_cr_3_a1: 200, hh_cr_3_c1: 300, dragon: 5 }, court: "hh_cr_3_c1" }));
    expect(d.f).toEqual({ hh_cr_3_a1: 200 });
    expect(d.court).toBe("");
  });
});

// ------------------------------------------------------------------ through a real server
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
async function account(dob = "1990-01-01") {
  setAccountStore(liveStore);
  const { token } = await post("/guest", { dob });
  const name = `Feel${"abcdefghijklmnop"[n++]}`;
  await post("/profile", { name, appearance: DEFAULT_APPEARANCE }, token);
  return { token, id: (await liveStore.byToken(token))!.id, name, dob };
}
interface Internals {
  society: Society;
  opinions: { h: { random?: () => number } };
  romance: { data: Map<string, { f: Record<string, number>; court: string }> };
  npcs: {
    position(id: string): { x: number; y: number };
    mapOfNpc(id: string): string;
    hold(id: string, ms: number): void;
    brains: Map<string, { activity: string }>;
  };
  populations: Map<string, { villagers: { def: { id: string }; role: string }[] }>;
}
async function join(token: string) {
  setAccountStore(liveStore);
  const room: Room = await new Client(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
  const inbox: { type: string; msg: Record<string, unknown> | null }[] = [];
  room.onMessage("*", (type, msg) => inbox.push({ type: String(type), msg: (msg ?? null) as Record<string, unknown> | null }));
  await wait(250);
  const wr = matchMaker.getLocalRoomById(room.roomId) as unknown as WorldRoom;
  const x = wr as unknown as Internals;
  const me = () => wr.state.players.get(room.sessionId)!;
  return {
    room, inbox, wr, x, me,
    /** Stand right beside a villager (held still and out of doors, so they can be talked to). */
    goTo: (npc: string) => {
      x.npcs.hold(npc, 60_000);
      const b = x.npcs.brains.get(npc)!;
      if (b.activity === "home") b.activity = "wandering";
      const p = x.npcs.position(npc);
      Object.assign(me(), { map: x.npcs.mapOfNpc(npc), x: p.x, y: p.y + 10 });
    },
    last: (type: string) => [...inbox].reverse().find((m) => m.type === type)?.msg,
    all: (type: string) => inbox.filter((m) => m.type === type).map((m) => m.msg),
    rejected: () => inbox.filter((m) => m.type === "rejected").map((m) => (m.msg as { reason: string }).reason),
    dialog: () => [...inbox].reverse().find((m) => m.type === "dialog")?.msg as { options: { id: string }[]; text: string; feel?: string } | undefined,
  };
}
const who = (a: { name: string; dob: string }) => ({ name: a.name, dob: a.dob });

describe("feelings at work (through the server)", () => {
  it("friends greet you warmly and sometimes give a small gift — once a day each, a few a day in all, logged", async () => {
    const a = await account();
    const p = await join(a.token);
    p.x.opinions.h.random = () => 0; // always has something for you (when allowed)
    const friends = ["innkeeper", "server", "grocer", "trader", "smith"];
    for (const f of friends) p.x.society.recordPlayerDeed(f, a.id, "saved my bacon", { valence: 1, weight: 5, who: who(a) });
    for (const f of friends) p.x.society.recordPlayerDeed(f, a.id, "saved my bacon again", { valence: 1, weight: 5, who: who(a) });
    expect(p.x.society.opinionOf("innkeeper", a.id)).toBeGreaterThanOrEqual(FRIEND_OPINION);
    p.goTo("innkeeper");
    p.room.send("interact", { target: "innkeeper" });
    await wait(300);
    expect(p.dialog()?.feel).toBe("warm");
    expect(p.last("friendGift")).toMatchObject({ npc: "innkeeper" });
    expect(FRIEND_GIFTS as readonly string[]).toContain((p.last("friendGift") as { def: string }).def);
    const log = await liveStore.itemLog(a.id);
    expect(log.some((l) => l.reason === "gift:innkeeper" && l.qtyDelta === 1)).toBe(true);
    // Chatting again the same day: no second gift.
    p.goTo("innkeeper");
    p.room.send("interact", { target: "innkeeper" });
    await wait(250);
    expect(p.all("friendGift").length).toBe(1);
    // Other friends: at most FRIEND_GIFTS_PER_DAY in all.
    for (const f of friends.slice(1)) {
      p.goTo(f);
      p.room.send("interact", { target: f });
      await wait(250);
    }
    expect(p.all("friendGift").length).toBe(FRIEND_GIFTS_PER_DAY);
    const gifts = (await liveStore.itemLog(a.id)).filter((l) => l.reason.startsWith("gift:") && l.qtyDelta > 0);
    expect(gifts.length).toBe(FRIEND_GIFTS_PER_DAY);
    await p.room.leave();
  });

  it("a shopkeeper who dislikes you won't deal with you — until you make amends", async () => {
    const a = await account();
    const p = await join(a.token);
    p.x.society.recordPlayerDeed("trader", a.id, "was caught nicking from the stall", { valence: -1, weight: 5, who: who(a) });
    p.x.society.recordPlayerDeed("trader", a.id, "was caught nicking from the stall again", { valence: -1, weight: 5, who: who(a) });
    expect(p.x.society.opinionOf("trader", a.id)).toBeLessThanOrEqual(HOSTILE_OPINION);
    p.goTo("trader");
    p.room.send("interact", { target: "trader" });
    await wait(250);
    expect(p.dialog()?.feel).toBe("hostile");
    // Abuse: opening the shop, buying or selling — all refused.
    p.room.send("shopOpen", { vendor: "trader" });
    p.room.send("buy", { vendor: "trader", def: "bread", qty: 1 });
    await wait(300);
    expect(p.rejected().filter((r) => r === WONT_DEAL).length).toBe(2);
    expect(p.last("shop")).toBeUndefined();
    // Amends: a gift they love.
    const loved = TASTES.trader.loves[0]!;
    await liveStore.grantItems(a.id, [{ def: loved, qty: 1 }], "test");
    const item = (await liveStore.inventory(a.id)).find((i) => i.def === loved)!;
    p.goTo("trader");
    p.room.send("npcGift", { npc: "trader", item: item.id });
    await wait(300);
    expect(p.last("giftReaction")).toMatchObject({ npc: "trader", taste: "loved" });
    expect(p.x.society.opinionOf("trader", a.id)).toBeGreaterThan(HOSTILE_OPINION);
    p.goTo("trader");
    p.room.send("shopOpen", { vendor: "trader" });
    await wait(250);
    expect(p.last("shop")).toMatchObject({ vendor: "trader" });
    await p.room.leave();
  });

  it("the Watch keep an eye on someone the town has turned against", async () => {
    const a = await account();
    const p = await join(a.token);
    const town = p.x.society.townOf("guard_1")!;
    p.x.society.recordPlayerDeed("guard_1", a.id, "started a brawl", { valence: -1, weight: 5, who: who(a) });
    p.x.society.recordPlayerDeed(town, a.id, "started a brawl in the square", { valence: -1, weight: 5, who: who(a) });
    p.goTo("guard_1");
    p.room.send("interact", { target: "guard_1" });
    await wait(250);
    expect(p.dialog()?.text).toContain("keeping an eye on you");
    await p.room.leave();
  });
});

describe("courting the townsfolk (adults only)", () => {
  const folkOf = (p: Awaited<ReturnType<typeof join>>) => p.x.populations.get("crossroads")!.villagers;

  it("abuse: a minor can't court or propose to any of the new villagers, whatever they send or saved", async () => {
    const kid = await account("2012-04-04");
    const probe = await join(kid.token);
    const adult = folkOf(probe).find((v) => v.role === "parent")!.def.id;
    await probe.room.leave();
    await liveStore.saveRomance(kid.id, JSON.stringify({ f: { [adult]: 10 * HEART }, court: adult }));
    const p = await join(kid.token);
    expect(p.x.romance.data.get(p.room.sessionId)!.court).toBe("");
    expect(p.x.society.playerPartnerOf(adult)?.accountId).not.toBe(kid.id);
    p.goTo(adult);
    for (const act of ["court", "propose", "wed"] as const) p.room.send("romance", { npc: adult, act });
    await wait(300);
    expect(p.rejected().filter((r) => r === "adults only").length).toBe(3);
    p.goTo(adult);
    p.room.send("interact", { target: adult });
    await wait(250);
    const ids = p.dialog()?.options.map((o) => o.id) ?? [];
    expect(ids.some((i) => i.startsWith("romance:"))).toBe(false);
    expect(p.x.society.playerPartnerOf(adult)?.accountId).not.toBe(kid.id);
    await p.room.leave();
  });

  it("an adult courts a single villager; the society knows they're spoken for; the married and children can't be courted", async () => {
    const a = await account();
    const p = await join(a.token);
    const s = p.x.society;
    const folk = folkOf(p);
    // Someone already wed (in the society).
    const wed = folk.find((v) => v.role === "parent" && s.courtable(v.def.id, a.id) === "spoken for")!.def.id;
    // Someone single (or, if every grown-up is wed, make one a widow for the test).
    let single = folk.find((v) => v.role === "parent" && s.courtable(v.def.id, a.id) === "ok")?.def.id;
    if (!single) {
      const m = s.mind(folk.find((v) => v.role === "parent" && v.def.id !== wed)!.def.id)!;
      const o = s.mind(m.partner!)!;
      m.partner = o.partner = undefined;
      m.tie = o.tie = undefined;
      single = m.id;
    }
    const child = folk.find((v) => v.role === "child")!.def.id;
    const data = p.x.romance.data.get(p.room.sessionId)!;
    data.f[wed] = COURT_HEARTS * HEART;
    data.f[single] = COURT_HEARTS * HEART;
    // The married one: no courting option, and asking is refused.
    p.goTo(wed);
    p.room.send("interact", { target: wed });
    await wait(250);
    expect(p.dialog()?.options.some((o) => o.id.startsWith("romance:court"))).toBe(false);
    p.goTo(wed);
    p.room.send("romance", { npc: wed, act: "court" });
    await wait(250);
    expect(p.rejected()).toContain("spoken for");
    // A child: refused before it even reaches the room (schema), and never offered.
    expect(parseClientMessage("romance", { npc: child, act: "court" }).ok).toBe(false);
    p.goTo(child);
    p.room.send("interact", { target: child });
    await wait(250);
    expect(p.dialog()?.options.some((o) => /^(romance|gift)/.test(o.id))).toBe(false);
    // The single one: courting works, and the society records it.
    p.goTo(single);
    p.room.send("interact", { target: single });
    await wait(250);
    expect(p.dialog()?.options.some((o) => o.id === `romance:court:${single}`)).toBe(true);
    p.goTo(single);
    p.room.send("romance", { npc: single, act: "court" });
    await wait(300);
    expect(p.last("romanceEvent")).toMatchObject({ kind: "court", npc: single });
    expect(s.playerPartnerOf(single)).toEqual({ accountId: a.id, tie: "courting" });
    // Another adult can't court them now.
    const b = await account();
    const q = await join(b.token);
    q.x.romance.data.get(q.room.sessionId)!.f[single] = COURT_HEARTS * HEART;
    q.goTo(single);
    q.room.send("romance", { npc: single, act: "court" });
    await wait(300);
    expect(q.rejected()).toContain("spoken for");
    expect(s.playerPartnerOf(single)?.accountId).toBe(a.id);
    // The hearts sheet lists them.
    p.room.send("heartsInfo", {});
    await wait(200);
    const view = p.last("hearts") as { villagers: { id: string; status: string }[] };
    expect(view.villagers.find((v) => v.id === single)).toMatchObject({ status: "courting" });
    await p.room.leave();
    await q.room.leave();
  });
});
