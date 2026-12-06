import { z } from "zod";
import { PlayerId } from "./chat.js";

/**
 * Crime and the law (task 3.4).
 *
 * - **Crimes** happen only where the game allows them: picking an NPC's pocket in town. Get
 *   caught (or seen by the Watch) and you become **Wanted** (1–5 ★), the town likes you less and
 *   a bounty goes up on the board.
 * - **Guards** of the Watch patrol the Crossroads. They chase Wanted players and arrest them on
 *   contact: pay the **fine**, or go to **jail** (a short sentence you can shorten by breaking
 *   rocks). Wanted stars also fade slowly if you lie low.
 * - **Criminals** (Wanted) can be attacked by anyone anywhere outside safe ground, can't use inn
 *   beds or the chest, and lose a bigger share of their purse when they fall. Whoever downs one
 *   collects the bounties and the criminal wakes up in jail.
 * - **Player bounties**: put coins on a criminal's head at the board (never on an innocent).
 * - **Pardon**: when you're no longer Wanted, pay the Watch to wipe away some Infamy.
 * - **Lawless land** (the marsh, the bandit hideout) has no law: fights between players are fair
 *   game there, but every kill adds Infamy — and killing the same person again spikes it.
 * - **Anti-grief**: new characters are protected from (and can't start) player fights for their
 *   first hours; robbery takes a share of a purse, never all of it.
 * - The **Thieves' Den** — a fence at the bandit hideout — deals only with the infamous.
 *
 * The client only asks; the server decides whether a crime worked, who saw it and what follows.
 */

export const MAX_WANTED = 5;
/** Coins per Wanted star: the fine, and the town's own bounty. */
export const FINE_PER_STAR = 25;
export const TOWN_BOUNTY_PER_STAR = 15;
/** Jail time per Wanted star; each rock broken takes some off. */
export const JAIL_MS_PER_STAR = 45_000;
export const JAIL_ROCK_MS = 5_000;
/** You can break a rock this often (it's a tapping job, not a macro). */
export const JAIL_ROCK_GAP_MS = 900;
/** Lie low this long and one Wanted star fades. */
export const WANTED_FADE_MS = 5 * 60_000;
/** After an arrest you have this long to choose: fine or jail (then it's jail). */
export const ARREST_CHOICE_MS = 20_000;
/** Pickpocketing: stand this close; try the same person only this often. */
export const PICKPOCKET_RANGE = 28;
export const PICKPOCKET_COOLDOWN_MS = 60_000;
/** Guards: how far they spot a Wanted player, and how close an arrest is. */
export const GUARD_SIGHT = 180;
export const GUARD_ARREST_RANGE = 14;
/** New characters can't be hurt by (or hurt) other players for this long. */
export const NEW_PLAYER_SHIELD_MS = 2 * 3_600_000;
/** Infamy for downing a player in lawless land; more if it's the same victim again soon. */
export const PVP_INFAMY = 5;
export const REPEAT_KILL_INFAMY = 20;
export const REPEAT_KILL_WINDOW_MS = 3_600_000;
/** Player bounties. */
export const MIN_BOUNTY = 5;
export const MAX_BOUNTY = 5_000;
/** Before a player may put a bounty on someone, the target must be Wanted or this infamous. */
export const BOUNTY_MIN_INFAMY = 25;
/** Pardon: coins per point of Infamy wiped away, and the most in one go. */
export const PARDON_COINS_PER_INFAMY = 4;
export const PARDON_MAX = 50;
/** The fence at the Thieves' Den deals only with players at least this infamous. */
export const FENCE_MIN_INFAMY = 50;

/** Chance a pickpocket attempt works (Stealth helps; never certain, never hopeless). */
export function pickpocketChance(stealthLevel: number): number {
  return Math.max(0.25, Math.min(0.85, 0.35 + stealthLevel * 0.006));
}

export const fineFor = (stars: number) => Math.max(0, stars) * FINE_PER_STAR;
export const jailMsFor = (stars: number) => Math.max(1, stars) * JAIL_MS_PER_STAR;
export const pardonCost = (points: number) => Math.max(0, points) * PARDON_COINS_PER_INFAMY;

/** One line on the Most Wanted list (also the public page in task 3.8). */
export interface WantedEntry {
  pid: string;
  name: string;
  stars: number;
  infamy: number;
  /** Coins waiting for whoever brings them down (town + players). */
  bounty: number;
}

/** "pickpocket": try to lift a few coins from an NPC you're standing next to. */
/** The chapel's blessing (task 3.6a): health and stamina back, at most once per this long. */
export const BLESSING_COOLDOWN_MS = 10 * 60_000;

export const PickpocketMessage = z.object({ npc: z.string().regex(/^[a-z0-9_]{2,24}$/) }).strict();
/** "arrestChoice": after an arrest, pay the fine or go quietly to jail. */
export const ArrestChoiceMessage = z.object({ choice: z.enum(["fine", "jail"]) }).strict();
/** "breakRock": the jail job — each rock takes a few seconds off your sentence. */
export const BreakRockMessage = z.object({}).strict();
/** "bountyPost": put coins on a criminal's head (at the quest board). */
export const BountyPostMessage = z.object({ pid: PlayerId, coins: z.number().int().min(MIN_BOUNTY).max(MAX_BOUNTY) }).strict();
/** "mostWanted": show the Most Wanted list (at the quest board). */
export const MostWantedMessage = z.object({}).strict();
/** "pardon": pay the Watch to wipe away some Infamy (at the quest board, not while Wanted). */
export const PardonMessage = z.object({ points: z.number().int().min(1).max(PARDON_MAX) }).strict();
