import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client as SdkClient, type Room } from "@colyseus/sdk";
import type { Server } from "@colyseus/core";
import { matchMaker } from "@colyseus/core";
import {
  AD_REWARDS_PER_DAY, COSMETIC_EMOTES, DEFAULT_APPEARANCE, EMOTE_ICONS, EMOTE_IDS, LANGS, LANG_NAMES, WORLD_ROOM,
  fastestRegion, fillIn, nextCosmetic, parseClientMessage, parseRegions, pickLang, slotsOf,
} from "@talesreach/shared";
import { EN } from "../client/src/lang/en.js";
import { ES } from "../client/src/lang/es.js";
import { FR } from "../client/src/lang/fr.js";
import { PT } from "../client/src/lang/pt.js";
import { DE } from "../client/src/lang/de.js";
import { parseCosmetics } from "../server/src/rooms/cosmetics.js";
import { openStore, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";
import { createGameServer } from "../server/src/app.js";
import type { WorldRoom } from "../server/src/rooms/WorldRoom.js";

// Task 5.3: translations, server regions, and the CrazyGames version's cosmetic rewards.

const FILES: Record<string, Record<string, string>> = { es: ES, fr: FR, pt: PT, de: DE };

describe("languages", () => {
  it("every language file has exactly the English keys, with the same {slots}", () => {
    const keys = Object.keys(EN).sort();
    expect(Object.keys(FILES).sort()).toEqual(LANGS.filter((l) => l !== "en").sort());
    for (const [lang, file] of Object.entries(FILES)) {
      expect(Object.keys(file).sort(), lang).toEqual(keys);
      for (const k of keys) {
        const text = file[k]!;
        expect(text.trim().length, `${lang} ${k}`).toBeGreaterThan(0);
        expect(slotsOf(text), `${lang} ${k}`).toEqual(slotsOf(EN[k as keyof typeof EN]));
      }
      expect(file["gate.months"]!.split(","), lang).toHaveLength(12);
      // Translated, not copied.
      expect(file["set.title"], lang).not.toBe(EN["set.title"]);
    }
    for (const l of LANGS) expect(LANG_NAMES[l]).toBeTruthy();
  });

  it("picks the browser's language and fills in slots", () => {
    expect(pickLang(["pt-BR", "en"])).toBe("pt");
    expect(pickLang(["ja", "de-AT"])).toBe("de");
    expect(pickLang(["ja", "zh"])).toBe("en");
    expect(pickLang([])).toBe("en");
    expect(fillIn("in {left}", { left: "3h" })).toBe("in 3h");
    expect(fillIn("{a} and {b}", { a: 1 })).toBe("1 and {b}");
    expect(slotsOf("{icon} {name} has begun!")).toEqual(["icon", "name"]);
  });
});

describe("server regions", () => {
  it("reads the region list strictly and picks the fastest that answered", () => {
    const r = parseRegions("eu=wss://eu.example.com, us=wss://us.example.com/,bad,xx=http://nope,eu=wss://dupe");
    expect(r).toEqual([{ id: "eu", url: "wss://eu.example.com" }, { id: "us", url: "wss://us.example.com/" }]);
    expect(parseRegions("")).toEqual([]);
    expect(parseRegions(undefined)).toEqual([]);
    expect(fastestRegion({ eu: 120, us: 40 }, r)).toBe("us");
    expect(fastestRegion({ eu: 120, us: Infinity }, r)).toBe("eu");
    expect(fastestRegion({}, r)).toBe("eu");
    expect(fastestRegion({}, [])).toBeNull();
  });
});

describe("emotes and cosmetics", () => {
  it("abuse: messages carry only a known emote id", () => {
    for (const id of EMOTE_IDS) expect(parseClientMessage("emote", { id }).ok).toBe(true);
    expect(parseClientMessage("emote", { id: "nuke" }).ok).toBe(false);
    expect(parseClientMessage("emote", { id: "wave", target: "everyone" }).ok).toBe(false);
    expect(parseClientMessage("adReward", {}).ok).toBe(true);
    expect(parseClientMessage("adReward", { id: "lanterns" }).ok).toBe(false);
    expect(parseClientMessage("adReward", { coins: 1000 }).ok).toBe(false);
    expect(parseClientMessage("cosmetics", { unlocked: COSMETIC_EMOTES }).ok).toBe(false);
    for (const id of EMOTE_IDS) expect(EMOTE_ICONS[id]).toBeTruthy();
  });

  it("unlocks go in order and saved state is cleaned", () => {
    expect(nextCosmetic([])).toBe(COSMETIC_EMOTES[0]);
    expect(nextCosmetic([COSMETIC_EMOTES[0]])).toBe(COSMETIC_EMOTES[1]);
    expect(nextCosmetic([...COSMETIC_EMOTES])).toBeNull();
    expect(parseCosmetics("junk")).toEqual({ unlocked: [], day: "", today: 0 });
    expect(parseCosmetics(JSON.stringify({ unlocked: ["fireworks", "crown", "wave"], day: "nope", today: 99 }))).toEqual({ unlocked: ["fireworks"], day: "", today: AD_REWARDS_PER_DAY });
  });
});

// ------------------------------------------------------------------ through a real server
const PORT = 2633;
let server: Server;
let liveStore: AccountStore;
beforeAll(async () => {
  liveStore = (await openStore("")).store;
  server = createGameServer({ store: liveStore, rateLimits: { general: 10_000, login: 10_000 }, newsSink: null });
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
async function join(dob: string) {
  setAccountStore(liveStore);
  const { token } = await post("/guest", { dob });
  await post("/profile", { name: `Emo${"abcdefghij"[n++]}`, appearance: DEFAULT_APPEARANCE }, token);
  const room: Room = await new SdkClient(`ws://127.0.0.1:${PORT}`).joinOrCreate(WORLD_ROOM, { token });
  const inbox: { type: string; msg: Record<string, unknown> | null }[] = [];
  room.onMessage("*", (type, msg) => inbox.push({ type: String(type), msg: (msg ?? null) as Record<string, unknown> | null }));
  await wait(250);
  const wr = matchMaker.getLocalRoomById(room.roomId) as unknown as WorldRoom;
  return {
    room, wr, inbox,
    last: (type: string) => [...inbox].reverse().find((m) => m.type === type)?.msg,
    all: (type: string) => inbox.filter((m) => m.type === type).map((m) => m.msg),
    rejected: () => inbox.filter((m) => m.type === "rejected").map((m) => (m.msg as { reason: string }).reason),
  };
}

describe("emotes and rewards through the server (task 5.3)", () => {
  it("free emotes show to neighbours; cosmetics need unlocking; rewards are capped and adults only", async () => {
    const a = await join("1990-03-03");
    const b = await join("1991-04-04");
    expect(a.last("cosmetics")).toEqual({ unlocked: [], adsLeft: AD_REWARDS_PER_DAY, adsOk: true });
    // Put them side by side.
    const pa = a.wr.state.players.get(a.room.sessionId)!;
    const pb = a.wr.state.players.get(b.room.sessionId)!;
    Object.assign(pb, { map: pa.map, x: pa.x + 10, y: pa.y });

    a.room.send("emote", { id: "wave" });
    await wait(300);
    expect(b.last("emote")).toEqual({ id: a.room.sessionId, emote: "wave" });

    // A cosmetic nobody unlocked is refused (a cheating client can't just send it).
    await wait(1600);
    a.room.send("emote", { id: "fireworks" });
    await wait(300);
    expect(a.rejected()).toContain("emote locked");
    expect(b.all("emote").some((m) => m?.emote === "fireworks")).toBe(false);

    // Rewards: one at a time, in order, up to the daily cap.
    for (let i = 0; i < AD_REWARDS_PER_DAY + 1; i++) {
      a.room.send("adReward", {});
      await wait(5_100);
    }
    expect(a.all("adReward").map((m) => m?.id)).toEqual(COSMETIC_EMOTES.slice(0, AD_REWARDS_PER_DAY));
    expect(a.rejected()).toContain("ad limit");
    expect(a.last("cosmetics")).toMatchObject({ adsLeft: 0, unlocked: COSMETIC_EMOTES.slice(0, AD_REWARDS_PER_DAY) });
    // No coins or items came with it.
    const acc = (a.wr as unknown as { accountBySession: Map<string, { id: string }> }).accountBySession.get(a.room.sessionId)!;
    expect((await liveStore.itemLog(acc.id)).some((e) => e.reason.includes("ad"))).toBe(false);

    // Now fireworks work.
    a.room.send("emote", { id: "fireworks" });
    await wait(300);
    expect(b.last("emote")).toEqual({ id: a.room.sessionId, emote: "fireworks" });

    // A minor account is never offered videos and can't claim a reward.
    const kid = await join(`${new Date().getFullYear() - 15}-01-01`);
    expect(kid.last("cosmetics")).toEqual({ unlocked: [], adsLeft: 0, adsOk: false });
    kid.room.send("adReward", {});
    await wait(300);
    expect(kid.rejected()).toContain("ads minor");
    expect(kid.all("adReward")).toHaveLength(0);
    await Promise.all([a.room.leave(), b.room.leave(), kid.room.leave()]);
  }, 40_000);

  it("the health check says which region this server is", async () => {
    const res = (await (await fetch(`http://127.0.0.1:${PORT}/health`)).json()) as { region: string };
    expect(res.region).toBe(process.env.REGION ?? "main");
  });
});
