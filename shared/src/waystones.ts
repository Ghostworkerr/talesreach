import { z } from "zod";

/**
 * Waystones (owner request: "way points in key places"). Standing stones at the important places.
 * Walk near one to find it (it remembers you). Standing at any waystone, you can travel to any
 * other one you've found, for a small fee. Not while Wanted, held, downed or mid-fight.
 */
export interface Waystone {
  id: string;
  name: string;
  map: string;
  /** Map point of the stone (placed by tools/maps/add-waystones.mjs); arrivals at `${point}_arrive`. */
  point: string;
}

export const WAYSTONES: readonly Waystone[] = [
  { id: "crossroads", name: "Crossroads Square", map: "crossroads", point: "waystone_crossroads" },
  { id: "oldoak", name: "Old Oak Clearing", map: "crossroads", point: "waystone_oldoak" },
  { id: "millbrook", name: "Millbrook Green", map: "millbrook", point: "waystone_millbrook" },
  { id: "ward", name: "Hearthside Ward", map: "ward", point: "waystone_ward" },
  // Task 5.1: the wild regions.
  { id: "greyspire", name: "Greyspire Foothills", map: "highpass", point: "waystone_greyspire" },
  { id: "saltcove", name: "Saltcove Heath", map: "saltcove", point: "waystone_saltcove" },
  // The six kingdoms' capitals (docs/WORLDS_AND_KINGDOMS.md): generated towns, keep in step with
  // KINGDOMS capitals in kingdoms.ts and the town generator's `waystone_<kingdom>` points.
  { id: "thornmarch", name: "Briarhold (Thornmarch)", map: "r_-5_0", point: "waystone_thornmarch" },
  { id: "frosthold", name: "Hammerfast (Frosthold)", map: "r_0_-5", point: "waystone_frosthold" },
  { id: "sunreach", name: "Qasr Amber (Sunreach)", map: "r_0_5", point: "waystone_sunreach" },
  { id: "saltmere", name: "Gullhaven (Saltmere)", map: "r_5_0", point: "waystone_saltmere" },
  { id: "emberfall", name: "Cinderspire (Emberfall)", map: "r_5_-5", point: "waystone_emberfall" },
  { id: "verdance", name: "Mossheart (Verdance)", map: "r_-5_5", point: "waystone_verdance" },
];
export const WAYSTONE_IDS = WAYSTONES.map((w) => w.id) as [string, ...string[]];
/** How close you must be to find a waystone or use it. */
export const WAYSTONE_RANGE = 40;
export const WAYSTONE_FEE = 5;
/** The short glow before you vanish (can't move). */
export const WAYSTONE_CAST_MS = 1500;

export const WaystoneTravelMessage = z.object({ to: z.enum(WAYSTONE_IDS) }).strict();
