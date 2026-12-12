/**
 * The seven kingdoms (docs/WORLDS_AND_KINGDOMS.md). The world is a grid of regions; the Vale's
 * hand-made maps sit at its heart, and each kingdom holds a block of regions around it. Outside
 * the seven, the Wildlands go on forever (no crown, no law).
 *
 * Every kingdom runs on the same realm rules (offices, policies, elections, rebellion, trials of
 * arms, regents, a treasury, wars); each has its own theme, land, banner and one law of its own.
 */

export interface KingdomDef {
  name: string;
  /** "the Kingdom of Sunreach", "the Vale". */
  long: string;
  theme: string;
  motto: string;
  /** Banner colours (0xRRGGBB) and a sign. */
  banner: [number, number];
  sigil: string;
  /** The block of regions it holds (inclusive, region grid coordinates). */
  area: { x0: number; y0: number; x1: number; y1: number };
  /** Its capital's region. */
  capital: { x: number; y: number; name: string };
  /** Which biomes its land is made of (the world generator picks among these). */
  biomes: string[];
  /** Who sits the empty throne. */
  regent: string;
  /** The ruler's styles (King/Queen/…) — some kingdoms have their own words. */
  rulerStyles: [string, string, string];
  /** The law only this kingdom has. */
  law: { id: string; name: string; blurb: string };
  /** Old rivals (wars start most easily between these). */
  rivals: KingdomId[];
}

export const KINGDOMS = {
  vale: {
    name: "the Vale", long: "the Vale", theme: "hearth and harvest", motto: "Every road leads home.",
    banner: [0x3f7a3a, 0xe8c46a], sigil: "🌾",
    area: { x0: -2, y0: -2, x1: 2, y1: 2 }, capital: { x: 0, y: 0, name: "the Crossroads" },
    biomes: ["meadow", "forest", "meadow", "savanna"], regent: "the Council of Elders", rulerStyles: ["King", "Queen", "Monarch"],
    law: { id: "plotRent", name: "Farm plot rent", blurb: "What a farm plot costs (the Vale feeds the realm)." },
    rivals: ["thornmarch"],
  },
  thornmarch: {
    name: "Thornmarch", long: "the Thornmarch", theme: "hunters and outlaws", motto: "The forest remembers.",
    banner: [0x2a3a22, 0x9a2a2a], sigil: "🌿",
    area: { x0: -7, y0: -2, x1: -3, y1: 2 }, capital: { x: -5, y: 0, name: "Briarhold" },
    biomes: ["deepForest", "forest", "swamp"], regent: "the Huntmaster's Lodge", rulerStyles: ["Thorn-King", "Thorn-Queen", "Warden"],
    law: { id: "huntBounty", name: "Hunter's bounty", blurb: "A share of coin paid for every beast brought down in Thornmarch." },
    rivals: ["vale", "verdance"],
  },
  frosthold: {
    name: "Frosthold", long: "the Kingdom of Frosthold", theme: "clans and the forge", motto: "Iron bends. We do not.",
    banner: [0xdfe8ee, 0x3a5a8a], sigil: "❄️",
    area: { x0: -2, y0: -7, x1: 2, y1: -3 }, capital: { x: 0, y: -5, name: "Hammerfast" },
    biomes: ["tundra", "snowfields", "highlands"], regent: "the Clanmoot", rulerStyles: ["High Jarl", "High Jarl", "Jarl"],
    law: { id: "forgeTithe", name: "Forge tithe", blurb: "Frosthold's smiths pay less for ore and bars at its forges." },
    rivals: ["emberfall"],
  },
  sunreach: {
    name: "Sunreach", long: "the Sultanate of Sunreach", theme: "caravans and trade", motto: "Water is wealth.",
    banner: [0xe0b040, 0xb0502a], sigil: "☀️",
    area: { x0: -2, y0: 3, x1: 2, y1: 7 }, capital: { x: 0, y: 5, name: "Qasr Amber" },
    biomes: ["desert", "badlands", "savanna"], regent: "the Caravan Council", rulerStyles: ["Sultan", "Sultana", "Sovereign"],
    law: { id: "caravanToll", name: "Caravan toll", blurb: "An extra cut on market sales in Sunreach, paid into its treasury." },
    rivals: ["saltmere"],
  },
  saltmere: {
    name: "Saltmere", long: "the Isles of Saltmere", theme: "sailors and the sea", motto: "The tide takes; the tide gives.",
    banner: [0x2a6a9a, 0xf0e6d0], sigil: "⚓",
    area: { x0: 3, y0: -2, x1: 7, y1: 2 }, capital: { x: 5, y: 0, name: "Gullhaven" },
    biomes: ["coast", "meadow", "swamp"], regent: "the Admiralty", rulerStyles: ["Sea-King", "Sea-Queen", "Admiral"],
    law: { id: "harbourFee", name: "Harbour fee", blurb: "What fish fetch at Saltmere's markets (and what the harbour keeps)." },
    rivals: ["sunreach"],
  },
  emberfall: {
    name: "Emberfall", long: "the Dominion of Emberfall", theme: "fire and dragons", motto: "From ash, a crown.",
    banner: [0x3a1a1a, 0xff7a2a], sigil: "🔥",
    area: { x0: 3, y0: -7, x1: 7, y1: -3 }, capital: { x: 5, y: -5, name: "Cinderspire" },
    biomes: ["volcanic", "badlands", "crystalBarrens"], regent: "the Ember Conclave", rulerStyles: ["Dragonlord", "Dragonlady", "Pyrarch"],
    law: { id: "dragonWatch", name: "Dragon-watch reward", blurb: "What Emberfall pays for drakes and fire beasts brought down." },
    rivals: ["frosthold"],
  },
  verdance: {
    name: "Verdance", long: "the Grove-Realm of Verdance", theme: "druids and wild things", motto: "All that grows is kin.",
    banner: [0x4a8a3a, 0xc89ad8], sigil: "🍄",
    area: { x0: -7, y0: 3, x1: -3, y1: 7 }, capital: { x: -5, y: 5, name: "Mossheart" },
    biomes: ["jungle", "mushroomGrove", "swamp"], regent: "the Circle of Druids", rulerStyles: ["Archdruid", "Archdruid", "Elder"],
    law: { id: "sanctuary", name: "Wildkin sanctuary", blurb: "Befriending Wildkin is easier in Verdance's protected groves." },
    rivals: ["thornmarch"],
  },
} as const satisfies Record<string, Omit<KingdomDef, "rivals"> & { rivals: readonly string[] }>;

export type KingdomId = keyof typeof KINGDOMS;
export const KINGDOM_IDS = Object.keys(KINGDOMS) as KingdomId[];
export const isKingdomId = (k: string): k is KingdomId => k in KINGDOMS;

/** Whose land is this region (region grid coordinates)? null = the Wildlands. */
export function kingdomOfRegion(rx: number, ry: number): KingdomId | null {
  for (const id of KINGDOM_IDS) {
    const a = KINGDOMS[id].area;
    if (rx >= a.x0 && rx <= a.x1 && ry >= a.y0 && ry <= a.y1) return id;
  }
  return null;
}

/** Is this region a kingdom's capital? */
export function capitalAt(rx: number, ry: number): KingdomId | null {
  for (const id of KINGDOM_IDS) if (KINGDOMS[id].capital.x === rx && KINGDOMS[id].capital.y === ry) return id;
  return null;
}

/** The Vale's hand-made maps (the heart of the world). */
const VALE_MAPS = new Set([
  "crossroads", "inn", "smithy", "store", "chapel", "watchhouse", "ward", "house", "guildhall", "bakery", "rook_house", "scribe_house", "nell_house",
  "tam_house", "millbrook", "millbrook_inn", "mill", "lise_house", "agnes_house", "highpass", "saltcove", "ruins", "gull_tavern", "gilly_house",
]);

/** Whose land a map is on: hand-made maps are the Vale's; regions and dungeons by their grid square. */
export function kingdomOfMap(map: string): KingdomId | null {
  if (VALE_MAPS.has(map)) return "vale";
  const m = /^[rd]_(-?\d+)_(-?\d+)/.exec(map);
  return m ? kingdomOfRegion(Number(m[1]), Number(m[2])) : null;
}

/** "the Kingdom of Frosthold" / "the Wildlands". */
export function landName(map: string): string {
  const k = kingdomOfMap(map);
  return k ? KINGDOMS[k].long : "the Wildlands";
}
