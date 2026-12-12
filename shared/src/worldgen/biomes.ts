/**
 * The biomes of the generated world (docs/WORLDS_AND_KINGDOMS.md). Each one is drawn only with
 * tiles from the two Kenney sheets (no recolouring), picked to read as that land: sand and dead
 * trees for the desert, snow and pines for the tundra, scorched earth and lava for volcanic land,
 * violet glitter and mushrooms for the mushroom grove.
 *
 * Wildkin and monster entries are only theme tags: the server's spawn tables decide what appears.
 */
import type { NodeKind } from "../crafting.js";
import type { WeatherKind } from "../weather.js";
import { T, type EdgeSetName, type SmallTreeKind, type TreeKind } from "./tiles.js";

export const BIOME_IDS = [
  "meadow", "forest", "deepForest", "swamp", "jungle", "mushroomGrove", "desert", "badlands",
  "savanna", "tundra", "snowfields", "highlands", "volcanic", "coast", "crystalBarrens",
] as const;
export type BiomeId = (typeof BIOME_IDS)[number];
export const isBiomeId = (s: string): s is BiomeId => (BIOME_IDS as readonly string[]).includes(s);

/** What fills the region's lakes. */
export type WaterKind = "water" | "lava" | "ice" | "none";
type Rgb = readonly [number, number, number];

export interface BiomeDef {
  id: BiomeId;
  name: string;
  /** Ground tiles (sheet ids): mostly `main`, some `alt`, a sprinkle of `detail`. */
  ground: { main: readonly number[]; alt: readonly number[]; detail: readonly number[]; altChance: number; detailChance: number };
  /** Patches of a second ground (edge set) and how much of the land they cover (0..1). */
  patch: { set: EdgeSetName; amount: number } | null;
  /** The road's edge set. */
  path: EdgeSetName;
  /** Two-tile trees (weights), how much of the land is wooded (0..1), and how thick the woods are. */
  trees: readonly (readonly [TreeKind, number])[];
  forestCover: number;
  treeDensity: number;
  /** One-tile saplings among the trees. */
  smallTrees: readonly (readonly [SmallTreeKind, number])[];
  /** Boulders (solid) and how common. */
  rocks: readonly number[];
  rockDensity: number;
  /** Shrubs (solid). */
  bushes: readonly number[];
  bushDensity: number;
  /** Little things on the ground (walkable). */
  flowers: readonly number[];
  flowerDensity: number;
  /** Lakes: what kind, which edge set, how much (0..1), and what floats on them. */
  water: WaterKind;
  waterSet: EdgeSetName;
  waterAmount: number;
  waterDecor: readonly number[];
  /** A stretch of open sea in one corner (coast). */
  sea: boolean;
  /** What blocks the region's edges. */
  border: "trees" | "rocks";
  /** Big-map colours (0..255 RGB). */
  minimap: { ground: Rgb; patch: Rgb; path: Rgb; water: Rgb; tree: Rgb; rock: Rgb };
  /** The weather this land leans to (the server owns the real weather). */
  weather: readonly WeatherKind[];
  /** Hints for the 3D view: the lie of the land and how rough it is (0..1). */
  height: { shape: "flat" | "rolling" | "hilly" | "mountain" | "dunes" | "sunken"; roughness: number };
  /** Gathering spots this land offers (existing node kinds only) and how many per region. */
  nodes: readonly (readonly [NodeKind, number])[];
  /** Theme tags for the server's spawn tables. */
  monsters: readonly string[];
  kin: readonly string[];
  /** Music, ambience and footsteps (zone props; same values as the hand-made maps). */
  mood: "day" | "night" | "forest";
  ambience: "forest" | "rain" | "fire" | "wind";
  /** Ideal climate (temperature, moisture, elevation, strangeness; 0..1): the nearest wins. */
  climate: { t: number; m: number; e: number; w: number };
  /** Words for region titles ("Whispering Thicket"). */
  names: { adj: readonly string[]; noun: readonly string[] };
}

const GRASS_GROUND = { main: [T.grass], alt: [T.grassAlt], detail: [T.grassStones], altChance: 0.18, detailChance: 0.01 };
const COMMON_ADJ = ["Old", "Silent", "Lonely", "Hollow", "Far", "Grey", "Wild", "Lost", "Elder", "Wandering"];

export const BIOMES: Record<BiomeId, BiomeDef> = {
  meadow: {
    id: "meadow", name: "Meadow",
    ground: GRASS_GROUND, patch: { set: "DIRT", amount: 0.04 }, path: "DIRT",
    trees: [["leafy", 5], ["fruit", 2], ["autumn", 1]], forestCover: 0.14, treeDensity: 0.35,
    smallTrees: [["leafy", 3], ["autumn", 1]],
    rocks: T.mossRocks, rockDensity: 0.004, bushes: T.bushes, bushDensity: 0.012,
    flowers: [...T.flowers, ...T.tufts, ...T.sprouts], flowerDensity: 0.07,
    water: "water", waterSet: "WATER", waterAmount: 0.06, waterDecor: [T.lily, T.lilyPad], sea: false, border: "trees",
    minimap: { ground: [141, 196, 53], patch: [180, 131, 85], path: [180, 131, 85], water: [99, 197, 207], tree: [110, 160, 45], rock: [150, 160, 140] },
    weather: ["clear", "cloudy", "rain"], height: { shape: "rolling", roughness: 0.2 },
    nodes: [["herb", 6], ["berry", 6], ["mushroom", 2], ["log", 3], ["ore", 1]],
    monsters: ["beast", "vermin", "bandit"], kin: ["hare", "hog", "moth", "finch"],
    mood: "day", ambience: "forest", climate: { t: 0.55, m: 0.45, e: 0.4, w: 0.35 },
    names: { adj: ["Golden", "Sunny", "Windswept", "Honey", "Clover", "Bright", "Green"], noun: ["Meadows", "Fields", "Downs", "Lea", "Pastures", "Commons"] },
  },
  forest: {
    id: "forest", name: "Forest",
    ground: GRASS_GROUND, patch: { set: "DIRT", amount: 0.03 }, path: "DIRT",
    trees: [["leafy", 5], ["pine", 3], ["dark", 1], ["autumn", 1]], forestCover: 0.5, treeDensity: 0.5,
    smallTrees: [["leafy", 2], ["pine", 2]],
    rocks: T.mossRocks, rockDensity: 0.006, bushes: T.bushes, bushDensity: 0.015,
    flowers: [...T.tufts, ...T.sprouts, T.mushrooms[0], T.flowers[0]], flowerDensity: 0.06,
    water: "water", waterSet: "WATER", waterAmount: 0.04, waterDecor: [T.lily, T.lilyPad], sea: false, border: "trees",
    minimap: { ground: [126, 182, 50], patch: [170, 125, 82], path: [180, 131, 85], water: [99, 197, 207], tree: [74, 128, 52], rock: [140, 150, 130] },
    weather: ["cloudy", "rain", "fog", "clear"], height: { shape: "rolling", roughness: 0.3 },
    nodes: [["log", 6], ["herb", 5], ["mushroom", 4], ["berry", 3], ["ore", 1]],
    monsters: ["beast", "goblin", "troll"], kin: ["hare", "boarlet", "fox", "owl", "fawn"],
    mood: "forest", ambience: "forest", climate: { t: 0.5, m: 0.62, e: 0.45, w: 0.35 },
    names: { adj: ["Whispering", "Bramble", "Oaken", "Mossy", "Shady", "Fernhollow", "Greenbough"], noun: ["Wood", "Thicket", "Weald", "Holt", "Copse", "Forest"] },
  },
  deepForest: {
    id: "deepForest", name: "Deep Forest",
    ground: { main: [T.grassAlt], alt: [T.grass], detail: [T.grassStones], altChance: 0.25, detailChance: 0.01 },
    patch: { set: "DIRT", amount: 0.05 }, path: "DIRT",
    trees: [["darkPine", 5], ["dark", 4], ["pine", 1]], forestCover: 0.75, treeDensity: 0.62,
    smallTrees: [["darkPine", 2], ["dark", 2]],
    rocks: T.mossRocks, rockDensity: 0.008, bushes: [528, 531, ...T.hedges], bushDensity: 0.01,
    flowers: [...T.mushrooms, ...T.tufts], flowerDensity: 0.05,
    water: "water", waterSet: "WATER", waterAmount: 0.03, waterDecor: [T.lilyPad], sea: false, border: "trees",
    minimap: { ground: [110, 160, 48], patch: [150, 110, 72], path: [170, 122, 80], water: [80, 170, 180], tree: [40, 100, 70], rock: [120, 130, 115] },
    weather: ["fog", "cloudy", "rain"], height: { shape: "hilly", roughness: 0.35 },
    nodes: [["log", 7], ["mushroom", 5], ["herb", 4], ["ore", 2]],
    monsters: ["wolf", "goblin", "troll", "spirit"], kin: ["fox", "pup", "owl", "cub", "fawn"],
    mood: "forest", ambience: "forest", climate: { t: 0.42, m: 0.78, e: 0.5, w: 0.4 },
    names: { adj: ["Blackroot", "Gloom", "Thornwild", "Raven", "Elder", "Wolfshade", "Nightbough"], noun: ["Deepwood", "Tangle", "Wildwood", "Darkling Wood", "Old Forest"] },
  },
  swamp: {
    id: "swamp", name: "Swamp",
    ground: { main: [T.grassAlt], alt: [T.grass], detail: [T.dirtAlt], altChance: 0.3, detailChance: 0.02 },
    patch: { set: "DIRT", amount: 0.16 }, path: "DIRT",
    trees: [["dead", 3], ["dark", 2], ["darkPine", 1]], forestCover: 0.22, treeDensity: 0.3,
    smallTrees: [["dead", 3], ["dark", 1]],
    rocks: T.mossRocks, rockDensity: 0.003, bushes: [...T.hedges, 528], bushDensity: 0.01,
    flowers: [...T.tufts, ...T.tufts, ...T.sprouts, ...T.mushrooms], flowerDensity: 0.14,
    water: "water", waterSet: "BOG", waterAmount: 0.15, waterDecor: [T.lily, T.lilyPad, T.lilyPad], sea: false, border: "trees",
    minimap: { ground: [110, 150, 60], patch: [130, 100, 65], path: [150, 115, 75], water: [80, 160, 110], tree: [70, 95, 55], rock: [110, 120, 100] },
    weather: ["fog", "rain", "cloudy"], height: { shape: "sunken", roughness: 0.15 },
    nodes: [["herb", 7], ["mushroom", 5], ["log", 3], ["berry", 2]],
    monsters: ["bog", "undead", "vermin"], kin: ["frog", "tortoise", "otter"],
    mood: "night", ambience: "rain", climate: { t: 0.6, m: 0.92, e: 0.2, w: 0.4 },
    names: { adj: ["Murk", "Reedy", "Sodden", "Mire", "Croaking", "Grey", "Drowned"], noun: ["Fen", "Marsh", "Bog", "Mire", "Sloughs", "Wetlands"] },
  },
  jungle: {
    id: "jungle", name: "Jungle",
    ground: { main: [T.grass], alt: [T.grassAlt], detail: [T.grassStones], altChance: 0.3, detailChance: 0.01 },
    patch: { set: "DIRT", amount: 0.06 }, path: "DIRT",
    trees: [["leafy", 4], ["dark", 3], ["fruit", 2]], forestCover: 0.7, treeDensity: 0.65,
    smallTrees: [["leafy", 2], ["dark", 2]],
    rocks: T.mossRocks, rockDensity: 0.004, bushes: [...T.bushes, ...T.hedges], bushDensity: 0.04,
    flowers: [...T.flowers, ...T.sprouts, ...T.tufts], flowerDensity: 0.12,
    water: "water", waterSet: "WATER", waterAmount: 0.08, waterDecor: [T.lily, T.lilyPad], sea: false, border: "trees",
    minimap: { ground: [120, 190, 50], patch: [160, 115, 75], path: [175, 128, 82], water: [80, 190, 190], tree: [50, 130, 50], rock: [120, 140, 110] },
    weather: ["rain", "storm", "cloudy", "fog"], height: { shape: "hilly", roughness: 0.4 },
    nodes: [["berry", 6], ["herb", 6], ["log", 5], ["mushroom", 3]],
    monsters: ["beast", "goblin", "bog", "troll"], kin: ["frog", "finch", "cub", "salamander"],
    mood: "forest", ambience: "rain", climate: { t: 0.88, m: 0.85, e: 0.35, w: 0.4 },
    names: { adj: ["Emerald", "Vinegrown", "Steaming", "Parrot", "Tangled", "Verdant", "Humming"], noun: ["Jungle", "Canopy", "Tangle", "Green Deep", "Wilds"] },
  },
  mushroomGrove: {
    id: "mushroomGrove", name: "Mushroom Grove",
    ground: { main: [T.grassAlt], alt: [T.grass], detail: [T.crystalGlints], altChance: 0.2, detailChance: 0.01 },
    patch: { set: "CRYSTAL", amount: 0.2 }, path: "DIRT",
    trees: [["dark", 4], ["darkPine", 2], ["dead", 1]], forestCover: 0.35, treeDensity: 0.4,
    smallTrees: [["dark", 3]],
    rocks: T.mossRocks, rockDensity: 0.004, bushes: [528, 651], bushDensity: 0.01,
    flowers: [...T.mushrooms, ...T.mushrooms, ...T.crystalsSmall.slice(0, 1)], flowerDensity: 0.16,
    water: "water", waterSet: "BOG", waterAmount: 0.06, waterDecor: [T.lilyPad], sea: false, border: "trees",
    minimap: { ground: [110, 160, 70], patch: [170, 90, 160], path: [160, 115, 85], water: [80, 160, 120], tree: [60, 100, 80], rock: [130, 120, 130] },
    weather: ["fog", "cloudy", "rain"], height: { shape: "rolling", roughness: 0.25 },
    nodes: [["mushroom", 9], ["herb", 4], ["log", 2]],
    monsters: ["bog", "undead", "cultist", "spore"], kin: ["moth", "frog", "wisp"],
    mood: "night", ambience: "forest", climate: { t: 0.55, m: 0.85, e: 0.5, w: 1 },
    names: { adj: ["Glowcap", "Spore", "Dreaming", "Pale", "Velvet", "Moonlit", "Puffball"], noun: ["Grove", "Hollow", "Dell", "Ring", "Glade"] },
  },
  desert: {
    id: "desert", name: "Desert",
    ground: { main: [T.sand], alt: [T.sandAlt], detail: [T.gravel], altChance: 0.25, detailChance: 0.015 },
    patch: { set: "STONE", amount: 0.05 }, path: "DIRT",
    trees: [["dead", 1]], forestCover: 0.05, treeDensity: 0.15,
    smallTrees: [["dead", 1]],
    rocks: T.brownRocks, rockDensity: 0.012, bushes: [596, T.orangeBush], bushDensity: 0.006,
    flowers: [...T.tufts, T.skull, T.brokenRocks], flowerDensity: 0.02,
    water: "water", waterSet: "WATER", waterAmount: 0.02, waterDecor: [T.lilyPad], sea: false, border: "rocks",
    minimap: { ground: [230, 218, 191], patch: [168, 182, 183], path: [190, 140, 90], water: [99, 197, 207], tree: [150, 120, 90], rock: [175, 125, 85] },
    weather: ["clear", "clear", "cloudy"], height: { shape: "dunes", roughness: 0.3 },
    nodes: [["ore", 4], ["herb", 2], ["log", 1]],
    monsters: ["bandit", "undead", "golem", "scorpion"], kin: ["crab", "salamander", "calf"],
    mood: "day", ambience: "wind", climate: { t: 0.95, m: 0.08, e: 0.4, w: 0.35 },
    names: { adj: ["Sunscorched", "Amber", "Shifting", "Bleached", "Burning", "Dune", "Mirage"], noun: ["Sands", "Waste", "Dunes", "Erg", "Expanse"] },
  },
  badlands: {
    id: "badlands", name: "Badlands",
    ground: { main: [T.dirt], alt: [T.dirtAlt], detail: [T.gravel], altChance: 0.3, detailChance: 0.03 },
    patch: { set: "SAND", amount: 0.1 }, path: "STONE",
    trees: [["dead", 1]], forestCover: 0.06, treeDensity: 0.2,
    smallTrees: [["dead", 1]],
    rocks: [...T.brownRocks, ...T.mossBrownRocks], rockDensity: 0.03, bushes: [T.orangeBush], bushDensity: 0.004,
    flowers: [T.brokenRocks, T.rubble, ...T.tufts], flowerDensity: 0.03,
    water: "none", waterSet: "WATER", waterAmount: 0, waterDecor: [], sea: false, border: "rocks",
    minimap: { ground: [180, 131, 85], patch: [220, 200, 160], path: [168, 182, 183], water: [99, 197, 207], tree: [140, 110, 80], rock: [150, 95, 60] },
    weather: ["clear", "cloudy", "storm"], height: { shape: "mountain", roughness: 0.6 },
    nodes: [["ore", 7], ["herb", 1], ["log", 1]],
    monsters: ["bandit", "harpy", "golem", "cultist"], kin: ["goat", "salamander", "bat"],
    mood: "day", ambience: "wind", climate: { t: 0.8, m: 0.15, e: 0.72, w: 0.4 },
    names: { adj: ["Redstone", "Rust", "Broken", "Vulture", "Cracked", "Sundered", "Ochre"], noun: ["Badlands", "Mesas", "Gulches", "Canyons", "Buttes"] },
  },
  savanna: {
    id: "savanna", name: "Savanna",
    ground: { main: [T.grassAlt], alt: [T.grass], detail: [T.dirtAlt], altChance: 0.2, detailChance: 0.02 },
    patch: { set: "SAND", amount: 0.18 }, path: "DIRT",
    trees: [["autumn", 3], ["leafy", 2], ["dead", 1]], forestCover: 0.08, treeDensity: 0.18,
    smallTrees: [["autumn", 2], ["leafy", 1]],
    rocks: T.brownRocks, rockDensity: 0.005, bushes: [T.orangeBush, 596], bushDensity: 0.015,
    flowers: [...T.tufts, ...T.tufts, ...T.sprouts], flowerDensity: 0.1,
    water: "water", waterSet: "WATER", waterAmount: 0.03, waterDecor: [T.lilyPad], sea: false, border: "trees",
    minimap: { ground: [150, 185, 60], patch: [225, 210, 170], path: [185, 135, 88], water: [99, 197, 207], tree: [170, 110, 45], rock: [170, 125, 85] },
    weather: ["clear", "clear", "cloudy", "storm"], height: { shape: "flat", roughness: 0.15 },
    nodes: [["berry", 5], ["herb", 4], ["log", 2], ["ore", 2]],
    monsters: ["beast", "wolf", "bandit", "harpy"], kin: ["hare", "calf", "finch"],
    mood: "day", ambience: "wind", climate: { t: 0.8, m: 0.35, e: 0.38, w: 0.35 },
    names: { adj: ["Tawny", "Lion", "Dry", "Wide", "Long-grass", "Thornbush", "Gold"], noun: ["Plains", "Savanna", "Veldt", "Grasslands", "Reach"] },
  },
  tundra: {
    id: "tundra", name: "Tundra",
    ground: { main: [T.snow], alt: [T.snow], detail: [T.stone], altChance: 0, detailChance: 0.02 },
    patch: { set: "STONE", amount: 0.14 }, path: "STONE",
    trees: [["pine", 3], ["darkPine", 3], ["dead", 1]], forestCover: 0.28, treeDensity: 0.4,
    smallTrees: [["pine", 2], ["darkPine", 2]],
    rocks: T.greyRocks, rockDensity: 0.01, bushes: [531], bushDensity: 0.006,
    flowers: [T.brokenRocks, T.tufts[0]], flowerDensity: 0.015,
    water: "ice", waterSet: "ICE", waterAmount: 0.05, waterDecor: [], sea: false, border: "trees",
    minimap: { ground: [228, 232, 236], patch: [168, 182, 183], path: [160, 172, 175], water: [150, 210, 225], tree: [48, 110, 80], rock: [140, 150, 155] },
    weather: ["snow", "cloudy", "clear"], height: { shape: "rolling", roughness: 0.3 },
    nodes: [["log", 5], ["ore", 4], ["herb", 2]],
    monsters: ["wolf", "harpy", "golem", "giant"], kin: ["snowkit", "goat", "frostmane"],
    mood: "forest", ambience: "wind", climate: { t: 0.15, m: 0.5, e: 0.5, w: 0.35 },
    names: { adj: ["Frost", "Rime", "Wolfwinter", "White", "Shiver", "Ice", "Hoar"], noun: ["Tundra", "Taiga", "Pinewastes", "Frostwood", "Barrens"] },
  },
  snowfields: {
    id: "snowfields", name: "Snowfields",
    ground: { main: [T.snow], alt: [T.snow], detail: [T.stoneAlt], altChance: 0, detailChance: 0.01 },
    patch: { set: "STONE", amount: 0.05 }, path: "STONE",
    trees: [["dead", 2], ["darkPine", 1]], forestCover: 0.06, treeDensity: 0.2,
    smallTrees: [["darkPine", 2], ["dead", 1]],
    rocks: T.greyRocks, rockDensity: 0.012, bushes: [], bushDensity: 0,
    flowers: [T.brokenRocks], flowerDensity: 0.008,
    water: "ice", waterSet: "ICE", waterAmount: 0.08, waterDecor: [], sea: false, border: "rocks",
    minimap: { ground: [240, 243, 246], patch: [168, 182, 183], path: [170, 180, 185], water: [170, 220, 235], tree: [60, 110, 90], rock: [150, 160, 165] },
    weather: ["snow", "snow", "cloudy", "fog"], height: { shape: "hilly", roughness: 0.35 },
    nodes: [["ore", 5], ["log", 2], ["herb", 1]],
    monsters: ["wolf", "golem", "giant"], kin: ["snowkit", "frostmane"],
    mood: "night", ambience: "wind", climate: { t: 0.03, m: 0.4, e: 0.62, w: 0.35 },
    names: { adj: ["Endless", "Blinding", "Howling", "Pale", "Glacier", "Snowblind", "Frozen"], noun: ["Snowfields", "Icefields", "Drifts", "Wastes", "Whiteout"] },
  },
  highlands: {
    id: "highlands", name: "Highlands",
    ground: { main: [T.stone], alt: [T.stoneAlt], detail: [T.gravel], altChance: 0.3, detailChance: 0.03 },
    patch: { set: "GRASS", amount: 0.35 }, path: "DIRT",
    trees: [["pine", 3], ["darkPine", 2]], forestCover: 0.12, treeDensity: 0.3,
    smallTrees: [["pine", 2]],
    rocks: [...T.greyRocks, ...T.mossRocks], rockDensity: 0.03, bushes: T.hedges, bushDensity: 0.004,
    flowers: [...T.tufts, T.brokenRocks, T.flowers[0]], flowerDensity: 0.04,
    water: "water", waterSet: "WATER", waterAmount: 0.05, waterDecor: [], sea: false, border: "rocks",
    minimap: { ground: [168, 182, 183], patch: [141, 196, 53], path: [180, 131, 85], water: [99, 197, 207], tree: [48, 126, 77], rock: [130, 140, 140] },
    weather: ["cloudy", "fog", "rain", "clear"], height: { shape: "mountain", roughness: 0.6 },
    nodes: [["ore", 6], ["herb", 4], ["log", 2], ["mushroom", 1]],
    monsters: ["wolf", "harpy", "golem", "goblin"], kin: ["goat", "lamb", "owl"],
    mood: "forest", ambience: "wind", climate: { t: 0.35, m: 0.4, e: 0.88, w: 0.35 },
    names: { adj: ["Craggy", "Eagle", "Stormcrest", "High", "Heather", "Cairn", "Windy"], noun: ["Highlands", "Fells", "Crags", "Moors", "Uplands"] },
  },
  volcanic: {
    id: "volcanic", name: "Volcanic",
    ground: { main: [T.scorched], alt: [T.scorchedEmbers], detail: [T.gravel], altChance: 0.12, detailChance: 0.02 },
    patch: { set: "STONE", amount: 0.2 }, path: "STONE",
    trees: [["dead", 1]], forestCover: 0.05, treeDensity: 0.25,
    smallTrees: [["dead", 1]],
    rocks: T.brownRocks, rockDensity: 0.025, bushes: [], bushDensity: 0,
    flowers: [T.rubble, T.brokenRocks, T.skull], flowerDensity: 0.03,
    water: "lava", waterSet: "LAVA", waterAmount: 0.07, waterDecor: [], sea: false, border: "rocks",
    minimap: { ground: [190, 85, 40], patch: [140, 140, 140], path: [160, 165, 165], water: [240, 130, 30], tree: [90, 60, 40], rock: [120, 80, 55] },
    weather: ["cloudy", "clear", "storm"], height: { shape: "mountain", roughness: 0.7 },
    nodes: [["ore", 8], ["herb", 1]],
    monsters: ["undead", "cultist", "golem", "dragon"], kin: ["salamander", "bat", "whelp"],
    mood: "night", ambience: "fire", climate: { t: 0.75, m: 0.15, e: 0.85, w: 1 },
    names: { adj: ["Ashen", "Smouldering", "Cinder", "Dragonfire", "Molten", "Ember", "Blackglass"], noun: ["Wastes", "Caldera", "Ashlands", "Scar", "Firefields"] },
  },
  coast: {
    id: "coast", name: "Coast",
    ground: GRASS_GROUND, patch: { set: "SAND", amount: 0.12 }, path: "DIRT",
    trees: [["leafy", 3], ["pine", 2], ["fruit", 1]], forestCover: 0.12, treeDensity: 0.3,
    smallTrees: [["leafy", 2], ["pine", 1]],
    rocks: T.greyRocks, rockDensity: 0.006, bushes: T.bushes, bushDensity: 0.012,
    flowers: [...T.flowers, ...T.tufts], flowerDensity: 0.05,
    water: "water", waterSet: "WATER", waterAmount: 0.03, waterDecor: [T.lilyPad], sea: true, border: "trees",
    minimap: { ground: [141, 196, 53], patch: [230, 218, 191], path: [180, 131, 85], water: [80, 170, 210], tree: [90, 140, 60], rock: [150, 160, 160] },
    weather: ["clear", "cloudy", "rain", "storm"], height: { shape: "flat", roughness: 0.15 },
    nodes: [["herb", 4], ["berry", 4], ["log", 3], ["ore", 2]],
    monsters: ["crab", "smuggler", "serpent"], kin: ["crab", "seal", "otter"],
    mood: "day", ambience: "wind", climate: { t: 0.55, m: 0.6, e: 0.04, w: 0.35 },
    names: { adj: ["Saltwind", "Gull", "Driftwood", "Seafoam", "Shell", "Tideworn", "Blue"], noun: ["Coast", "Shore", "Strand", "Bay", "Cove", "Isles"] },
  },
  crystalBarrens: {
    id: "crystalBarrens", name: "Crystal Barrens",
    ground: { main: [T.stone], alt: [T.gravel], detail: [T.crystalGlints], altChance: 0.2, detailChance: 0.02 },
    patch: { set: "CRYSTAL", amount: 0.28 }, path: "DIRT",
    trees: [["dead", 1]], forestCover: 0.04, treeDensity: 0.2,
    smallTrees: [["dead", 1]],
    rocks: [...T.crystalsBig, ...T.greyRocks], rockDensity: 0.025, bushes: [], bushDensity: 0,
    flowers: [...T.crystalsSmall, T.brokenRocks], flowerDensity: 0.05,
    water: "ice", waterSet: "ICE", waterAmount: 0.03, waterDecor: [], sea: false, border: "rocks",
    minimap: { ground: [168, 182, 183], patch: [175, 95, 170], path: [190, 195, 200], water: [150, 210, 230], tree: [120, 100, 120], rock: [150, 120, 190] },
    weather: ["clear", "fog", "cloudy"], height: { shape: "mountain", roughness: 0.5 },
    nodes: [["ore", 7], ["herb", 2], ["mushroom", 1]],
    monsters: ["golem", "undead", "cultist", "harpy"], kin: ["wisp", "moth", "bat"],
    mood: "night", ambience: "wind", climate: { t: 0.3, m: 0.25, e: 0.7, w: 1 },
    names: { adj: ["Shimmering", "Prism", "Singing", "Glass", "Starfall", "Amethyst", "Hollow"], noun: ["Barrens", "Shards", "Spires", "Geodes", "Glitterwaste"] },
  },
};

/** Adjectives any biome can borrow for variety. */
export const NAME_ADJ_COMMON: readonly string[] = COMMON_ADJ;
