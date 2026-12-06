import type { NodeKind } from "@talesreach/shared";

/**
 * What gathering spots give (server-only — like monster drops, these tables are a secret).
 * Each spot can be picked a few times, then it grows back after a while.
 */
export interface Yield {
  def: string;
  /** Always this many, plus one more now and then with skill. */
  qty: number;
  /** Chance (0..1) this line drops at all. */
  chance: number;
}

export interface NodeDef {
  yields: Yield[];
  /** Times it can be gathered before it's bare. */
  charges: number;
  /** Real ms for one charge to grow back. */
  regrowMs: number;
  /** Foraging practice per gather. */
  xp: number;
}

export const NODES: Record<NodeKind, NodeDef> = {
  herb: { yields: [{ def: "herbs", qty: 1, chance: 1 }, { def: "bog_moss", qty: 1, chance: 0.15 }], charges: 3, regrowMs: 3 * 60_000, xp: 6 },
  berry: { yields: [{ def: "berries", qty: 2, chance: 1 }], charges: 3, regrowMs: 4 * 60_000, xp: 5 },
  mushroom: { yields: [{ def: "mushroom", qty: 1, chance: 1 }, { def: "herbs", qty: 1, chance: 0.1 }], charges: 2, regrowMs: 4 * 60_000, xp: 6 },
  log: { yields: [{ def: "logs", qty: 2, chance: 1 }], charges: 3, regrowMs: 5 * 60_000, xp: 7 },
  ore: { yields: [{ def: "iron_ore", qty: 1, chance: 1 }, { def: "stone", qty: 1, chance: 0.5 }], charges: 3, regrowMs: 6 * 60_000, xp: 9 },
};

/** Fishing at a pond bank: a bite is likelier as you get better. */
export const FISHING = { def: "raw_fish", baseChance: 0.45, perLevel: 0.01, maxChance: 0.9, xp: 8, missXp: 2 };

/** Every 20 levels of the gathering skill adds one more of the main find. */
export const bonusPerLevels = 20;
