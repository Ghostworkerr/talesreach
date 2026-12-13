import { describe, expect, it } from "vitest";
import { KINGDOM_IDS, WORLD_EPOCH_MS, containsBlockedWord, isVillager, type KingdomId } from "@talesreach/shared";
import { HOUR_MS, MAX_CATCHUP_HOURS, Society, hourAt, traitsOf, type SocietyHooks } from "../server/src/world/society.js";
import { NPC_DEFS } from "../server/src/world/npcs.js";

// The living society: villagers with needs, moods, opinions and memories who keep living while
// nobody is online (no language model).

/** A moment well into the world (day 270, 09:00; no festival). */
const NOW = WORLD_EPOCH_MS + 269 * 24 * HOUR_MS + 9 * HOUR_MS;
const NAMES = ["Sigrun", "Bjarne", "Hilde", "Amira", "Darius", "Marina", "Finn", "Cinder", "Fern", "Rowan", "Briar", "Wren"];
const TRADES = ["Baker", "Weaver", "Fisher", "Mason", "Herbalist", "Potter", "Brewer", "Guard", "Farmer", "Scribe"];

/** A society with the hand-made villagers plus ~24 townsfolk in each of the six capitals (~180 minds). */
function bigSociety(hooks: SocietyHooks = {}) {
  const s = new Society({ now: () => NOW, ...hooks });
  for (const k of KINGDOM_IDS.filter((x) => x !== "vale")) {
    for (let i = 0; i < 24; i++) s.register({ id: `cap_${k}_t${i}`, name: NAMES[(i * 7 + k.length) % NAMES.length]!, title: TRADES[(i + k.length) % TRADES.length]!, start: `townsfolk_${i}` }, k);
  }
  return s;
}

/** A store stand-in (meta rows in memory). */
function memoryStore(rows: Record<string, string> = {}) {
  return { rows, load: async (k: string) => rows[k] ?? "", save: async (k: string, v: string) => void (rows[k] = v) };
}

describe("the living society", () => {
  it("personalities come from the id: the same every time, different between people", () => {
    expect(traitsOf("smith")).toEqual(traitsOf("smith"));
    expect(traitsOf("smith")).not.toEqual(traitsOf("baker"));
    for (const v of Object.values(traitsOf("cap_frosthold_t3"))) expect(v >= 0 && v <= 1).toBe(true);
    const a = new Society();
    const b = new Society();
    expect(a.profile("baker")!.traits).toEqual(b.profile("baker")!.traits);
    expect(a.size).toBe(NPC_DEFS.length);
  });

  it("needs drift each hour: hunger grows by day, sleep restores rest at night", () => {
    const s = new Society();
    const m = s.mind("baker")!;
    m.needs.food = 80;
    m.needs.rest = 20;
    s.step(269 * 24 + 2); // 02:00, asleep
    expect(m.last).toBe("sleep");
    expect(m.needs.rest).toBeGreaterThan(20);
    expect(m.needs.food).toBeLessThan(80);
    const before = m.needs.company;
    m.needs.food = 90;
    m.needs.rest = 90;
    s.step(269 * 24 + 10); // 10:00, awake
    expect(m.last).not.toBe("sleep");
    if (m.last !== "socialise" && m.last !== "gossip" && m.last !== "celebrate") expect(m.needs.company).toBeLessThan(before);
  });

  it("picks sensible actions: the starving eat, the exhausted rest, the broke and idle work", () => {
    const s = new Society();
    const m = s.mind("smith")!;
    const mid = () => 0.5;
    const ctx = { festival: false, concerns: [], day: 300 };
    Object.assign(m.needs, { food: 3, rest: 80, coin: 60, company: 80, purpose: 80 });
    expect(s.choose(m, mid, 13, ctx)).toBe("eat");
    Object.assign(m.needs, { food: 90, rest: 2, coin: 60, company: 80, purpose: 80 });
    expect(s.choose(m, mid, 15, ctx)).toBe("rest");
    Object.assign(m.needs, { food: 90, rest: 90, coin: 10, company: 90, purpose: 10 });
    expect(s.choose(m, mid, 10, ctx)).toBe("work");
    Object.assign(m.needs, { food: 90, rest: 90, coin: 90, company: 0, purpose: 90 });
    expect(["socialise", "gossip"]).toContain(s.choose(m, mid, 19, ctx));
  });

  it("catching up after a sleep is quick, capped at 14 world days, and the world moved on", async () => {
    const store = memoryStore();
    const first = bigSociety({ ...store });
    await first.load(NOW - 2 * 24 * HOUR_MS);
    await first.save();
    expect(first.size).toBeGreaterThan(170);
    // The server slept for 10 world days (20 real hours).
    const woke = bigSociety({ ...store });
    const r = await woke.load(NOW + 8 * 24 * HOUR_MS);
    expect(r.simulated).toBe(10 * 24);
    expect(r.skipped).toBe(0);
    expect(r.ms).toBeLessThan(300);
    expect(woke.hour).toBe(hourAt(NOW + 8 * 24 * HOUR_MS));
    const news = KINGDOM_IDS.flatMap((k) => woke.events(k, 40));
    expect(news.length).toBeGreaterThan(20);
    expect(news.some((e) => e.day > Math.floor(hourAt(NOW) / 24) + 1)).toBe(true);
    // Asleep for months: only the last 14 days are lived; the rest is summarised.
    const long = bigSociety({ ...store });
    const r2 = await long.load(NOW + 90 * 24 * HOUR_MS);
    expect(r2.simulated).toBe(MAX_CATCHUP_HOURS);
    expect(r2.skipped).toBeGreaterThan(0);
    expect(r2.ms).toBeLessThan(500);
  });

  it("saves compactly and loads back exactly (townsfolk added later included)", async () => {
    const store = memoryStore();
    const a = bigSociety({ ...store });
    await a.load(NOW);
    a.recordPlayerDeed("baker", "acct-1", "helped with “The Lost Ring”", { who: { name: "Tobias", dob: "1990-01-01" } });
    await a.save();
    for (const [k, v] of Object.entries(store.rows)) {
      expect(k === "society" || /^society:\w+$/.test(k)).toBe(true);
      expect(v.length).toBeLessThan(50_000);
    }
    // A fresh server (no capitals visited yet) still knows the capitals' townsfolk from the save.
    const b = new Society({ ...store, now: () => NOW });
    b.restore(store.rows);
    expect(b.size).toBe(a.size);
    expect(b.serialize()).toEqual(a.serialize());
    expect(b.opinionOf("baker", "acct-1")).toBe(a.opinionOf("baker", "acct-1"));
    expect(b.memories("baker", 1)[0]!.text).toContain("Tobias");
  });

  it("villagers mention their own lives in talk: short, varied and wholesome", async () => {
    const s = bigSociety();
    await s.load(NOW);
    const lines = new Set<string>();
    let said = 0;
    let asked = 0;
    for (const id of ["baker", "smith", "fisher", "tinker", "cap_sunreach_t2", "cap_frosthold_t5", "kid_pip", "innkeeper"]) {
      for (let talks = 0; talks < 12; talks++) {
        asked++;
        const line = s.talkLine(id, "acct-9", { talks, who: { name: "Aldric", dob: "1985-05-05" }, nowMs: NOW + talks * HOUR_MS });
        if (!line) continue;
        said++;
        lines.add(line);
        expect(line.length).toBeLessThanOrEqual(160);
        expect(containsBlockedWord(line)).toBe(false);
        expect(line).not.toMatch(/\{p\}|undefined|NaN/);
      }
    }
    expect(said).toBeGreaterThan(asked / 2);
    expect(lines.size).toBeGreaterThan(8);
    // What they remember about you comes up.
    s.recordPlayerDeed("smith", "acct-9", "brought back the lost hammer", { valence: 1, weight: 3 });
    const told = Array.from({ length: 8 }, (_, t) => s.talkLine("smith", "acct-9", { talks: t })).filter(Boolean).join(" ");
    expect(told).toContain("you brought back the lost hammer");
    expect(s.opinionOf("smith", "acct-9")).toBeGreaterThan(0);
  });

  it("courtship stays between adult villagers; children and the marriageable villagers are never paired", async () => {
    const s = bigSociety();
    await s.load(NOW);
    s.advanceTo(hourAt(NOW) + 60 * 24, 60 * 24);
    for (const id of [...NPC_DEFS.map((d) => d.id), ...KINGDOM_IDS.flatMap((k) => Array.from({ length: 24 }, (_, i) => `cap_${k}_t${i}`))]) {
      const p = s.profile(id);
      if (!p?.partner) continue;
      if (id === "farmer" || id === "farmwife") continue; // wed long ago
      expect(p.young).toBe(false);
      expect(isVillager(id)).toBe(false);
    }
    for (const k of KINGDOM_IDS) for (const e of s.events(k, 40)) expect(containsBlockedWord(e.text)).toBe(false);
  });

  it("exposes a persona, memories, opinions and events for a later language-model layer", async () => {
    const s = bigSociety();
    await s.load(NOW);
    const p = s.persona("baker")!;
    expect(p).toContain("Hilde");
    expect(p).toContain("the Crossroads");
    expect(p.length).toBeLessThanOrEqual(600);
    expect(s.persona("nobody")).toBeUndefined();
    expect(Array.isArray(s.memories("baker", 3))).toBe(true);
    expect(s.events("vale", 5).length).toBeLessThanOrEqual(5);
    expect(s.events("crossroads", 50).every((e) => e.town === "crossroads")).toBe(true);
  });

  it("the Herald never names a minor, and prints at most one society story a world day", async () => {
    const posted: string[] = [];
    let now = NOW;
    const s = bigSociety({ now: () => now, post: (l) => posted.push(l) });
    await s.load(NOW);
    const minor = { name: "Tobyn", dob: `${new Date().getUTCFullYear() - 14}-03-03` };
    const adult = { name: "Gwendolyn", dob: "1980-03-03" };
    s.recordPlayerDeed("millbrook", "kid-1", "saved a drowning lamb from the brook", { valence: 1, weight: 5, who: minor });
    s.recordPlayerDeed("crossroads", "adult-1", "paid for a feast for the whole square", { valence: 1, weight: 5, who: adult });
    // Even text that slipped a minor's name in is scrubbed.
    s.recordPlayerDeed("baker", "adult-1", "shared bread with Tobyn", { valence: 1, weight: 4, who: adult });
    for (let d = 0; d < 4; d++) {
      now += 24 * HOUR_MS;
      s.tick(now);
    }
    expect(posted.length).toBeGreaterThan(0);
    expect(posted.length).toBeLessThanOrEqual(4);
    const everything = [...posted, ...s.newsworthy(40), ...KINGDOM_IDS.flatMap((k: KingdomId) => s.events(k, 40).map((e) => e.text)), ...s.memories("baker", 6).map((m) => m.text)];
    for (const line of everything) {
      expect(line).not.toContain("Tobyn");
      expect(containsBlockedWord(line)).toBe(false);
    }
    expect(everything.join(" ")).toContain("a young adventurer");
    expect(everything.join(" ")).toContain("Gwendolyn");
  });
});
