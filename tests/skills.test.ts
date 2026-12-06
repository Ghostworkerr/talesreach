import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import {
  MILESTONES,
  WEAPONS,
  earnedTitles,
  milestoneCrossed,
  parseClientMessage,
  parseTiledMap,
  skillDamageBonus,
  titleText,
  xpForLevel,
  levelFromXp,
  type GameMap,
} from "@talesreach/shared";
import type { Client } from "@colyseus/core";
import { Combat } from "../server/src/rooms/combat.js";
import { PlayerState, WorldState } from "../server/src/rooms/WorldState.js";
import { openStore, type AccountStore } from "../server/src/db/store.js";
import { setAccountStore } from "../server/src/services.js";

// Task 2.5: skills that rise with use, are saved, have milestones and titles, and can be lowered.
describe("skill rules (shared)", () => {
  it("milestones at 25/50/75/100 give titles", () => {
    expect(MILESTONES).toEqual([25, 50, 75, 100]);
    expect(titleText("bows:0")).toBe("Apprentice Archer");
    expect(titleText("smithing:3")).toBe("Master Smith");
    expect(titleText("nonsense:1")).toBe("");
    expect(earnedTitles({ bows: xpForLevel(50), fire: xpForLevel(24) })).toEqual(["bows:0", "bows:1"]);
    expect(milestoneCrossed(24, 25)).toBe(0);
    expect(milestoneCrossed(49, 51)).toBe(1);
    expect(milestoneCrossed(25, 26)).toBe(-1);
  });

  it("skill beats gear: higher skill hits harder", () => {
    expect(skillDamageBonus(1)).toBe(1);
    expect(skillDamageBonus(100)).toBeCloseTo(1.99); // owner request: level 100 hits about twice as hard
    expect(skillDamageBonus(50)).toBeGreaterThan(skillDamageBonus(10));
  });

  it("abuse: skill messages only accept real skills and title ids", () => {
    const bad: [string, unknown][] = [
      ["setTitle", { title: "King of Everything" }],
      ["setTitle", { title: "bows:9" }],
      ["setTitle", { title: "bows:1", extra: 1 }],
      ["lowerSkill", { skill: "godmode" }],
      ["lowerSkill", { skill: "bows", levels: 50 }],
      ["skills", { xp: { swords: 99999 } }],
    ];
    for (const [type, payload] of bad) expect(parseClientMessage(type, payload), JSON.stringify(payload)).toMatchObject({ ok: false });
    expect(parseClientMessage("setTitle", { title: "" }).ok).toBe(true);
    expect(parseClientMessage("setTitle", { title: "bows:1" }).ok).toBe(true);
    expect(parseClientMessage("lowerSkill", { skill: "farming" }).ok).toBe(true);
    expect(parseClientMessage("skills", {}).ok).toBe(true);
  });
});

const read = (name: string) => parseTiledMap(JSON.parse(readFileSync(new URL(`../assets/maps/${name}.tmj`, import.meta.url), "utf8")));
const maps: Record<string, GameMap> = { inn: read("inn"), crossroads: read("crossroads") };
interface FakeClient {
  sessionId: string;
  sent: { type: string; msg: Record<string, unknown> }[];
  send(type: string, msg: unknown): void;
}
let store: AccountStore;
let state: WorldState;
let combat: Combat;
let rejections: string[];
let events: { type: string; msg: Record<string, unknown> }[];
let changed: string[];
let titles: string[];
let T: number;
let client: FakeClient;

beforeEach(async () => {
  store = (await openStore("")).store;
  setAccountStore(store);
  state = new WorldState();
  rejections = [];
  events = [];
  changed = [];
  titles = [];
  T = 1_000_000;
  client = { sessionId: "a", sent: [], send(type, msg) { this.sent.push({ type, msg: msg as Record<string, unknown> }); } };
  combat = new Combat(
    {
      state,
      maps,
      account: () => undefined,
      client: () => client as unknown as Client,
      reject: (_c, reason) => rejections.push(reason),
      weatherFire: () => 1,
      notifyNear: (_m, _x, _y, type, msg) => events.push({ type, msg: msg as Record<string, unknown> }),
      wake: async () => undefined,
      sendWallet: async () => undefined,
      skillsChanged: (sid) => changed.push(sid),
      titleChanged: (_sid, t) => titles.push(t),
    },
    () => 0.5,
  );
  const p = new PlayerState();
  const d = state.mobs.get("dummy_1")!;
  Object.assign(p, { map: "crossroads", x: d.x - 16, y: d.y, faceX: 100, faceY: 0, pid: "a00000000000" });
  state.players.set("a", p);
  combat.addPlayer("a", p);
});
const c = () => client as unknown as Client;
const lastSheet = () => [...client.sent].reverse().find((m) => m.type === "skills")!.msg as { xp: Record<string, number>; title: string; titles: string[] };

describe("skills on the server", () => {
  it("saved skills load (cleaned of anything strange), with a title only if it was earned", () => {
    combat.loadSkills("a", { bows: xpForLevel(30), wizardry: 999, swords: -3, fire: Number.POSITIVE_INFINITY }, "bows:0");
    expect(combat.skillsOf("a")).toEqual({ bows: xpForLevel(30) });
    expect(state.players.get("a")!.title).toBe("Apprentice Archer");
    combat.loadSkills("a", { bows: xpForLevel(10) }, "bows:3"); // not earned: ignored
    expect(state.players.get("a")!.title).toBe("");
  });

  it("you can wear only titles you've earned", () => {
    combat.loadSkills("a", { swords: xpForLevel(51) }, "");
    combat.setTitle(c(), { title: "bows:0" });
    expect(rejections).toEqual(["not earned"]);
    combat.setTitle(c(), { title: "swords:1" });
    expect(state.players.get("a")!.title).toBe("Journeyman Swordfighter");
    expect(titles).toEqual(["swords:1"]);
    expect(lastSheet().titles).toEqual(["swords:0", "swords:1"]);
    combat.setTitle(c(), { title: "" });
    expect(state.players.get("a")!.title).toBe("");
  });

  it("lowering a skill drops one level, and takes off a title you no longer have", () => {
    combat.loadSkills("a", { swords: xpForLevel(25) }, "swords:0");
    combat.lowerSkill(c(), { skill: "swords" });
    expect(levelFromXp(combat.skillsOf("a")!.swords!)).toBe(24);
    expect(state.players.get("a")!.title).toBe("");
    expect(changed).toContain("a");
    combat.lowerSkill(c(), { skill: "farming" });
    expect(rejections).toEqual(["already lowest"]);
  });

  it("practice marks skills for saving; level-ups and new moves are announced", () => {
    combat.loadSkills("a", { unarmed: xpForLevel(5) - 1 }, "");
    combat.attack(c(), { aim: { x: 1, y: 0 } }, T);
    for (let i = 0; i < 10; i++) {
      T += 50;
      combat.update(T, 0.05);
    }
    expect(changed).toContain("a");
    expect(events.some((e) => e.type === "levelUp" && e.msg.level === 5)).toBe(true);
    expect(client.sent.some((m) => m.type === "notice" && String(m.msg.text).includes("Leg Sweep"))).toBe(true);
  });

  it("reaching a milestone (in a real fight, not on straw) is announced with its title", () => {
    // Two players in lawless land: a real fight, so practice isn't capped like on straw dummies.
    const g = maps.crossroads!.grid;
    let spot = { x: 0, y: 0 };
    for (let ty = 100; ty < 126 && !spot.x; ty++) {
      for (let tx = 4; tx < 40; tx++) {
        if ([0, 1, 2].every((d) => g.blocked[ty * g.width + tx + d] === 0)) {
          spot = { x: tx * 16 + 8, y: ty * 16 + 8 };
          break;
        }
      }
    }
    const b = new PlayerState();
    Object.assign(b, { map: "crossroads", x: spot.x + 14, y: spot.y, pid: "b00000000000" });
    state.players.set("b", b);
    combat.addPlayer("b", b);
    Object.assign(state.players.get("a")!, { x: spot.x, y: spot.y });
    combat.loadSkills("a", { unarmed: xpForLevel(25) - 1 }, "");
    combat.attack(c(), { aim: { x: 1, y: 0 } }, T);
    for (let i = 0; i < 10; i++) {
      T += 50;
      combat.update(T, 0.05);
    }
    expect(events.find((e) => e.type === "milestone")?.msg).toMatchObject({ id: "a", skill: "unarmed", title: "Apprentice Brawler" });
    expect(client.sent.some((m) => m.type === "notice" && String(m.msg.text).includes("Milestone"))).toBe(true);
  });

  it("a higher weapon skill hits harder", () => {
    const hit = (xp: number) => {
      combat.loadSkills("a", { unarmed: xp }, "");
      events = [];
      combat.debugPlayer("a")!.stamina = 100;
      combat.attack(c(), { aim: { x: 1, y: 0 } }, T);
      for (let i = 0; i < 20; i++) {
        T += 50;
        combat.update(T, 0.05);
      }
      T += 2000;
      combat.update(T, 0.05);
      return Number(events.find((e) => e.type === "hit")!.msg.amount);
    };
    const novice = hit(0);
    const master = hit(xpForLevel(100));
    expect(master).toBeGreaterThan(novice);
    expect(master).toBe(Math.round(WEAPONS.unarmed.combo[0]!.damage * skillDamageBonus(100) * 0.9));
  });
});
