/**
 * Gathering and crafting (task 2.9). What players can see: the kinds of gathering spots, the
 * recipes (inputs, station, skill level), and the shop messages. What they find at each spot
 * (the "drop tables") and the vendors' stock stay on the server.
 */
import { z } from "zod";
import { ITEM_IDS } from "./items.js";
import type { SkillId } from "./skills.js";

/** Gathering spots in the world (map points named `node_<kind>_<n>`). */
export const NODE_KINDS = ["herb", "berry", "mushroom", "log", "ore"] as const;
export type NodeKind = (typeof NODE_KINDS)[number];

export const NODE_INFO: Record<NodeKind, { name: string; verb: string; action: string; skill: SkillId }> = {
  herb: { name: "Herb patch", verb: "Pick herbs", action: "gathering", skill: "foraging" },
  berry: { name: "Berry bush", verb: "Pick berries", action: "gathering", skill: "foraging" },
  mushroom: { name: "Mushrooms", verb: "Pick mushrooms", action: "gathering", skill: "foraging" },
  log: { name: "Fallen log", verb: "Chop wood", action: "chopping", skill: "foraging" },
  ore: { name: "Iron rock", verb: "Mine ore", action: "mining", skill: "foraging" },
};

/** The kind of a node from its map point name ("node_herb_3" → "herb"), or null. */
export function nodeKind(name: string): NodeKind | null {
  const m = /^node_([a-z]+)_\d+$/.exec(name);
  return m && (NODE_KINDS as readonly string[]).includes(m[1]!) ? (m[1] as NodeKind) : null;
}

/** How long gathering and fishing take (you stand still; a hit stops you). */
export const GATHER_MS = 1600;
export const FISH_MS = 3200;

export const STATIONS = ["fire", "anvil", "workbench", "loom", "alchemy", "brewery"] as const;
export type Station = (typeof STATIONS)[number];
export const STATION_NAMES: Record<Station, string> = {
  fire: "Fire", anvil: "Anvil & forge", workbench: "Workbench", loom: "Loom", alchemy: "Alchemy table", brewery: "Brewing barrel",
};
/** The animation each station plays while you work (task 3.2). */
export const STATION_ACTION: Record<Station, string> = {
  fire: "cooking", anvil: "smithing", workbench: "carpentry", loom: "tailoring", alchemy: "alchemy", brewery: "brewing",
};
/** How close you must stand to a workstation (map point of the same type). */
export const STATION_RANGE = 36;

export interface Recipe {
  id: string;
  name: string;
  station: Station;
  skill: SkillId;
  /** Skill level needed to try it. */
  level: number;
  inputs: Record<string, number>;
  output: { def: string; qty: number };
  /** How long it takes (ms). */
  ms: number;
  /** Practice for making it (half if it goes wrong). */
  xp: number;
}

const r = (id: string, name: string, station: Station, skill: SkillId, level: number, inputs: Record<string, number>, def: string, ms: number, xp: number, qty = 1): Recipe => ({
  id, name, station, skill, level, inputs, output: { def, qty }, ms, xp,
});

export const RECIPES: Recipe[] = [
  r("cook_meat", "Roast meat", "fire", "cooking", 1, { raw_meat: 1 }, "cooked_meat", 2000, 14),
  r("cook_fish", "Grilled fish", "fire", "cooking", 1, { raw_fish: 1 }, "cooked_fish", 2000, 14),
  r("mushroom_stew", "Mushroom stew", "fire", "cooking", 5, { mushroom: 2, herbs: 1 }, "mushroom_stew", 3000, 26),
  r("bake_potato", "Baked potato", "fire", "cooking", 1, { potato: 1 }, "baked_potato", 2000, 12),
  r("bake_bread", "Bake bread", "fire", "cooking", 3, { flour: 2 }, "bread", 3000, 20, 2),
  // ---- task 3.2: the chains (each needs things from at least one other way of life) ----
  r("grind_flour", "Grind flour", "workbench", "cooking", 1, { wheat: 2 }, "flour", 2500, 10),
  r("saw_planks", "Saw planks", "workbench", "carpentry", 1, { logs: 2 }, "planks", 2500, 12, 2),
  // Task 3.6c: furniture for your home.
  r("make_stool", "Make a stool", "workbench", "carpentry", 1, { planks: 2 }, "wooden_stool", 3000, 14),
  r("make_chair", "Make a chair", "workbench", "carpentry", 2, { planks: 3 }, "wooden_chair", 3500, 18),
  r("make_crates", "Pack a crate of food", "workbench", "carpentry", 2, { planks: 2, apple: 2 }, "food_crates", 3000, 14),
  r("make_table", "Make a long table", "workbench", "carpentry", 5, { planks: 6 }, "wooden_table", 5000, 36),
  r("make_keg", "Make an ale keg", "workbench", "carpentry", 5, { planks: 4, ale: 1 }, "ale_keg", 4000, 26),
  r("make_chest", "Make a storage barrel", "workbench", "carpentry", 6, { planks: 6, iron_ingot: 1 }, "storage_chest", 5000, 40),
  r("make_dresser", "Make a dresser", "workbench", "carpentry", 8, { planks: 5 }, "dresser", 5000, 40),
  r("make_bookshelf", "Make a bookshelf", "workbench", "carpentry", 10, { planks: 6 }, "bookshelf", 5500, 46),
  r("make_bed", "Make a cottage bed", "workbench", "carpentry", 10, { planks: 6, linen: 2 }, "cottage_bed", 6000, 52),
  r("make_bench", "Build a home workbench", "workbench", "carpentry", 15, { planks: 8, iron_ingot: 2 }, "home_workbench", 7000, 70),
  r("weave_rug", "Weave a rug", "loom", "tailoring", 4, { linen: 4 }, "woven_rug", 4500, 30),
  r("carve_bow", "Carve an oak bow", "workbench", "carpentry", 8, { planks: 3, leather: 1 }, "oak_bow", 5000, 60),
  r("spin_linen", "Spin & weave linen", "loom", "tailoring", 1, { flax: 3 }, "linen", 3000, 14),
  r("sew_hood", "Sew a linen hood", "loom", "tailoring", 3, { linen: 2 }, "linen_hood", 3500, 26),
  r("sew_cap", "Stitch a leather cap", "loom", "tailoring", 5, { leather: 2, linen: 1 }, "leather_cap", 3500, 32),
  r("sew_tunic", "Sew a padded tunic", "loom", "tailoring", 8, { linen: 3, leather: 1 }, "padded_tunic", 5000, 55),
  r("brew_healing", "Brew a healing draught", "alchemy", "alchemy", 1, { herbs: 2, berries: 2 }, "healing_draught", 3500, 18),
  r("brew_tonic", "Steep a stamina tonic", "alchemy", "alchemy", 4, { mushroom: 2, herbs: 1 }, "stamina_tonic", 3500, 24),
  r("brew_ale", "Brew ale", "brewery", "brewing", 1, { barley: 2, hops: 1 }, "ale", 4000, 18, 2),
  r("smelt_iron", "Smelt iron", "anvil", "smithing", 1, { iron_ore: 2, logs: 1 }, "iron_ingot", 3000, 16),
  r("smelt_scrap", "Melt down scrap", "anvil", "smithing", 1, { scrap_metal: 3 }, "iron_ingot", 3000, 12),
  r("forge_helm", "Forge an iron helm", "anvil", "smithing", 5, { iron_ingot: 2, leather: 1 }, "iron_helm", 4000, 40),
  r("forge_sword", "Forge an iron sword & shield", "anvil", "smithing", 10, { iron_ingot: 3, leather: 1, logs: 1 }, "iron_sword", 5000, 70),
  // Task 5.1: gear from the wild regions' monsters.
  r("sew_frostfur", "Sew a frostfur cloak", "loom", "tailoring", 12, { wolf_pelt: 2, frost_shard: 1, linen: 2 }, "frostfur_cloak", 6000, 80),
  r("sew_serpent_boots", "Stitch serpentscale boots", "loom", "tailoring", 10, { serpent_scale: 2, leather: 1 }, "serpent_boots", 5000, 70),
  r("forge_stoneguard", "Forge a stoneguard helm", "anvil", "smithing", 14, { iron_ingot: 2, golem_core: 1 }, "stoneguard_helm", 5500, 90),
  r("forge_dragonscale", "Forge dragonscale mail", "anvil", "smithing", 25, { dragon_scale: 3, iron_ingot: 3, leather: 2 }, "dragonscale_mail", 9000, 200),
  r("carve_harpy_bow", "Carve a harpwing bow", "workbench", "carpentry", 14, { planks: 3, harpy_feather: 4, leather: 1 }, "harpy_bow", 6000, 90),
];
export const RECIPE_IDS = RECIPES.map((x) => x.id) as [string, ...string[]];
export const RECIPE_BY_ID: Record<string, Recipe> = Object.fromEntries(RECIPES.map((x) => [x.id, x]));

/**
 * Chance a craft goes wrong (some of the first input is ruined): 20% at exactly the level
 * needed, none once you're 10 levels past it.
 */
export function failChance(level: number, recipe: Recipe): number {
  return Math.max(0, 0.2 - 0.02 * (level - recipe.level));
}

/** Vendors (NPC shops). */
export const VENDORS = [
  "trader", "fence", "smith", "grocer", "miller", "host",
  // The kingdoms' capitals (docs/WORLDS_AND_KINGDOMS.md): each capital's Merchant.
  "cap_thornmarch", "cap_frosthold", "cap_sunreach", "cap_saltmere", "cap_emberfall", "cap_verdance",
] as const;
export type VendorId = (typeof VENDORS)[number];
/** Most coins one character can earn selling to NPC shops in a day (keeps farming in check). */
export const VENDOR_DAILY_CAP = 150;
/** How many of one thing you can buy at once. */
export const MAX_BUY = 20;

/** "craft": make a recipe at the station you're standing at. */
export const CraftMessage = z.object({ recipe: z.enum(RECIPE_IDS) }).strict();
/** "shopOpen": see what a vendor sells and what they'd pay for your things. */
export const ShopOpenMessage = z.object({ vendor: z.enum(VENDORS) }).strict();
/** "buy": buy some of something the vendor sells (the server sets the price). */
export const BuyMessage = z.object({ vendor: z.enum(VENDORS), def: z.enum(ITEM_IDS as [string, ...string[]]), qty: z.number().int().min(1).max(MAX_BUY) }).strict();
/** "sell": sell some of one of your items (the server sets the price). */
export const SellMessage = z.object({ vendor: z.enum(VENDORS), id: z.string().uuid(), qty: z.number().int().min(1).max(999) }).strict();
