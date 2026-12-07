import { describe, expect, it } from "vitest";
import { QUESTS, QUEST_SCENES, questScene } from "@talesreach/shared";

describe("quest cutscenes", () => {
  it("are only written for real quests", () => {
    const ids = new Set(QUESTS.map((q) => q.id));
    for (const id of Object.keys(QUEST_SCENES)) expect(ids.has(id), id).toBe(true);
  });

  it("every hand-written quest has a hand-in scene where the giver says their thanks", () => {
    for (const q of QUESTS) {
      const s = questScene(q.id, "done")!;
      expect(s[0]).toEqual({ look: "giver", ms: 900 });
      expect(s).toContainEqual({ say: q.thanks });
      expect(s.at(-1)).toEqual({ look: "you", ms: 700 });
      // Only one glide to the giver.
      expect(s.filter((x) => "look" in x && x.look === "giver")).toHaveLength(1);
    }
  });

  it("'ready' scenes are only for quests finished out in the world (one kill or visit task)", () => {
    for (const [id, scenes] of Object.entries(QUEST_SCENES)) {
      if (!scenes.ready) continue;
      const q = QUESTS.find((x) => x.id === id)!;
      expect(q.objectives).toHaveLength(1);
      expect(q.objectives[0]!.type).not.toBe("bring");
      // Out in the world the giver isn't there to look at.
      expect(scenes.ready.some((s) => "look" in s || "say" in s)).toBe(false);
    }
  });

  it("lines are short enough for a phone screen", () => {
    for (const scenes of Object.values(QUEST_SCENES))
      for (const steps of Object.values(scenes))
        for (const s of steps!) {
          if ("say" in s) expect(s.say.length).toBeLessThanOrEqual(120);
          if ("narrate" in s) expect(s.narrate.length).toBeLessThanOrEqual(120);
        }
  });

  it("unknown quests and bounties have no scene", () => {
    expect(questScene("bounty_123", "done")).toBeNull();
    expect(questScene("bram_iron", "ready")).toBeNull();
  });
});
