/**
 * NPC memory v1 (task 2.10). Each account keeps a short list of things NPCs remember about it:
 * meeting them, helping them (quests), trading with them. Big things are kept; small things fade
 * after a while. Dialogue picks lines from this — no live AI.
 */
export type MemoryEvent = "met" | "helped" | "traded" | "robbed";

export interface MemoryEntry {
  npc: string;
  event: MemoryEvent;
  /** A few words about it (e.g. the quest's title). */
  note: string;
  /** 1 = small (fades in days), 2 = notable (fades in weeks), 3+ = never forgotten. */
  weight: number;
  at: number;
}

const DAY = 86_400_000;
/** How long a memory of each weight lasts. */
export const FADE_MS: Record<number, number> = { 1: 3 * DAY, 2: 14 * DAY };
export const MAX_MEMORIES = 40;

/** Drop memories that have faded. */
export function forget(list: MemoryEntry[], now: number): MemoryEntry[] {
  return list.filter((m) => {
    const fade = FADE_MS[m.weight];
    return fade === undefined || now - m.at < fade;
  });
}

/** Add a memory. Meeting is only remembered once; trading refreshes the one memory. */
export function remember(list: MemoryEntry[], entry: MemoryEntry, now: number): MemoryEntry[] {
  let out = forget(list, now);
  if (entry.event === "met" && out.some((m) => m.npc === entry.npc && m.event === "met")) return out;
  if (entry.event === "traded") out = out.filter((m) => !(m.npc === entry.npc && m.event === "traded"));
  out.push(entry);
  // Too many: forget the least important, oldest first.
  while (out.length > MAX_MEMORIES) {
    let worst = 0;
    for (let i = 1; i < out.length; i++) {
      const a = out[i]!;
      const b = out[worst]!;
      if (a.weight < b.weight || (a.weight === b.weight && a.at < b.at)) worst = i;
    }
    out.splice(worst, 1);
  }
  return out;
}

export interface Recall {
  met: boolean;
  /** Notes of what you helped with, newest first. */
  helped: string[];
  /** When you last helped them (0 = never). */
  helpedAt: number;
  traded: boolean;
}

/** What an NPC remembers about you right now. */
export function recall(list: MemoryEntry[], npc: string, now: number): Recall {
  const mine = forget(list, now)
    .filter((m) => m.npc === npc)
    .sort((a, b) => b.at - a.at);
  const helped = mine.filter((m) => m.event === "helped");
  return {
    met: mine.some((m) => m.event === "met"),
    helped: helped.map((m) => m.note),
    helpedAt: helped[0]?.at ?? 0,
    traded: mine.some((m) => m.event === "traded"),
  };
}
