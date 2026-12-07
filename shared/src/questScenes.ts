import { QUESTS } from "./quests.js";

/**
 * Quest cutscenes: short letterboxed scenes for the hand-written quests, played by the client
 * in both the 2D and the 3D view. They are only words and camera moves, started by messages
 * the server already sends (quest taken, last objective done, quest handed in), so they never
 * decide anything: rewards and progress stay on the server.
 */
export type QuestSceneStep =
  /** Words across the screen, no speaker. */
  | { narrate: string }
  /** The quest giver speaks. */
  | { say: string }
  /** The camera glides to the quest giver or back to you. */
  | { look: "giver" | "you"; ms: number };

export type QuestMoment = "accept" | "ready" | "done";

export interface QuestScenes {
  /** Just after you take the quest, beside the giver. */
  accept?: QuestSceneStep[];
  /** Out in the world, the moment the last kill or visit is done. */
  ready?: QuestSceneStep[];
  /** Handing it in, beside the giver. */
  done?: QuestSceneStep[];
}

export const QUEST_SCENES: Record<string, QuestScenes> = {
  marta_rats: {
    accept: [
      { look: "giver", ms: 900 },
      { say: "East through the gate, past the mill. You'll hear them before you see them." },
      { look: "you", ms: 700 },
      { narrate: "Brightfield Farms lies to the east. The rats come out at night." },
    ],
    ready: [{ narrate: "The barley stops rustling. Brightfield is quiet — Marta will want to hear." }],
  },
  tobin_stew: {
    accept: [
      { look: "giver", ms: 900 },
      { say: "Brown caps, not the red ones. Marta made me promise. Twice." },
      { look: "you", ms: 700 },
      { narrate: "Mushrooms and herbs grow in the woods to the north." },
    ],
  },
  lark_grove: {
    accept: [
      { look: "giver", ms: 900 },
      { say: "And if you see the stag… don't chase it. Just remember every detail." },
      { look: "you", ms: 700 },
      { narrate: "The Ancient Grove lies to the north-west. Go by day." },
    ],
    ready: [
      { narrate: "The heart of the grove. Moss over old stones, and a silence like held breath." },
      { narrate: "Between the trees, something pale lifts its head — and is gone." },
      { narrate: "Lark will want every word of this." },
    ],
    done: [
      { look: "giver", ms: 900 },
      { say: "A white shape, and then nothing… oh, that's the chorus. Listen!" },
      { narrate: "Lark tries the first verse. The whole inn goes quiet to hear it." },
    ],
  },
  bram_iron: {
    accept: [
      { look: "giver", ms: 900 },
      { say: "Ore from the rocks, then the anvil by the inn. Hot work, but honest." },
      { look: "you", ms: 700 },
    ],
  },
  marta_graves: {
    accept: [
      { look: "giver", ms: 900 },
      { say: "Take a torch. And come back. That part's not a request." },
      { look: "you", ms: 700 },
      { narrate: "The Old Barrow Graveyard lies west of town. The dead walk at night." },
    ],
    ready: [
      { narrate: "The last ghoul crumbles. One by one, the grave lanterns burn steady again." },
      { narrate: "The Old Barrow is at rest. Home to Marta." },
    ],
    done: [
      { look: "giver", ms: 900 },
      { say: "My brother wore this cap every day he worked the roads. It should go on walking." },
    ],
  },
};

/**
 * The scene for one moment of a quest. Every hand-written quest gets a hand-in scene: if none is
 * written, the giver says their thanks.
 */
export function questScene(id: string, moment: QuestMoment): QuestSceneStep[] | null {
  const q = QUESTS.find((x) => x.id === id);
  if (!q) return null;
  const written = QUEST_SCENES[id]?.[moment];
  if (moment !== "done") return written ?? null;
  return [{ look: "giver", ms: 900 }, { say: q.thanks }, ...(written ?? []).filter((s) => !("look" in s && s.look === "giver")), { look: "you", ms: 700 }];
}
