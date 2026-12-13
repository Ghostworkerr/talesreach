/**
 * Talking freely with villagers (owner request 2026-12-12: NPCs that "think for themselves").
 * A language model writes the villager's reply in their own words, from who they are and what
 * they remember (the society simulation). It only ever produces words: it can't give items,
 * change prices or move anyone. Off unless the server has a model configured.
 *
 * Safety (CLAUDE.md): adults may type a question; under-18 accounts pick from these questions only.
 * Everything going in and coming out is filtered; replies are short and wholesome.
 */
import { z } from "zod";

/** The questions anyone can ask (the only ones under-18 accounts can). */
export const AI_PRESETS = [
  "What's new around here?",
  "Tell me about yourself.",
  "What do you think of the ruler?",
  "Is there any work or adventure nearby?",
  "What's this place like?",
  "Any advice for a traveller?",
] as const;

/** Longest question a player can type. */
export const AI_ASK_MAX = 160;
/** Questions per account per real day (a language model costs money per question). */
export const AI_DAILY_LIMIT = 40;
/** Seconds between questions. */
export const AI_ASK_GAP_MS = 4000;

/** "npcAsk": ask the villager you're standing by (their NPC id) a question. */
export const NpcAskMessage = z
  .object({
    npc: z.string().regex(/^[a-z][a-z0-9_]{0,23}$/),
    text: z.string().trim().min(1).max(AI_ASK_MAX),
  })
  .strict();
