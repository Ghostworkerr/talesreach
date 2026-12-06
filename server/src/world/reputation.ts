/**
 * What each good (or bad) deed does to your reputation (task 3.3). Kept on the server.
 * `standing` changes points with towns/factions; `fame` / `infamy` add to the public scores.
 */
import type { FactionId } from "@talesreach/shared";

export interface DeedEffect {
  standing?: Partial<Record<FactionId, number>>;
  fame?: number;
  infamy?: number;
}

export const DEEDS = {
  /** Finished a story quest for someone in town. */
  "quest:story": { standing: { crossroads: 60 }, fame: 10 },
  /** A job from the board. */
  "quest:job": { standing: { crossroads: 20 }, fame: 2 },
  /** A bounty from the board (monsters put down). */
  "quest:bounty": { standing: { adventurers: 40, crossroads: 10 }, fame: 5 },
  /** A paid shift for an NPC. */
  "job:inn_server": { standing: { crossroads: 8 } },
  "job:stablehand": { standing: { farmers: 6, crossroads: 2 } },
  "job:scribe": { standing: { merchants: 8 } },
  /** A monster put down in the wilds. */
  kill: { standing: { adventurers: 2 } },
  /** An honest deal at the Trading Post (buying a listing or filling an order). */
  sale: { standing: { merchants: 3 } },
  /** A Masterwork piece made. */
  masterwork: { fame: 3, standing: { merchants: 5 } },
  /** A harvest brought in. */
  harvest: { standing: { farmers: 3 } },
  /** A prayer at the chapel (task 3.6a). */
  prayer: { standing: { church: 2 } },
} satisfies Record<string, DeedEffect>;

export type Deed = keyof typeof DEEDS;

/** Which town or guild each shopkeeper answers to (their prices follow your standing there). */
export const VENDOR_FACTION: Record<string, FactionId> = {
  innkeeper: "crossroads",
  trader: "merchants",
  fence: "thieves",
  smith: "crossroads",
  grocer: "merchants",
  miller: "farmers",
  host: "farmers",
};
