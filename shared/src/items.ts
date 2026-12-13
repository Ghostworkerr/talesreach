/**
 * Items (task 2.7). Every item in the world is a row with its own unique id; this file is the
 * catalogue of what kinds exist. The server decides who gets what — clients only ask to move,
 * equip, repair or throw away items they already own.
 */
import { z } from "zod";
import type { WeaponId } from "./weapons.js";
import type { Nourishment } from "./survival.js";

export const EQUIP_SLOTS = ["weapon", "head", "body", "feet"] as const;
export type EquipSlot = (typeof EQUIP_SLOTS)[number];
export const EQUIP_SLOT_NAMES: Record<EquipSlot, string> = { weapon: "Weapon", head: "Head", body: "Body", feet: "Feet" };
/** Bag spaces. */
export const BAG_SIZE = 24;
/** Is this place a bag space ("b0".."b23"), not an equip slot (careful: "body" starts with b too)? */
export const isBagPlace = (place: string) => /^b\d{1,2}$/.test(place);

export type ItemKind = "weapon" | "armour" | "material" | "food" | "trophy" | "tool" | "furniture";

export interface ItemDef {
  id: string;
  name: string;
  icon: string;
  kind: ItemKind;
  /** How many fit in one bag space (gear: 1). */
  stack: number;
  /** Rough worth in coins (repairs cost a share of it; vendors in 2.9). */
  value: number;
  slot?: EquipSlot;
  /** Weapons: which moveset it uses. */
  weapon?: WeaponId;
  /** Armour points (each makes hits hurt a little less). */
  armour?: number;
  /** Gear wears out: hits taken (armour) or landed (weapons) until it breaks. */
  durability?: number;
  /** Clothes: how much warmer you stay outdoors. */
  warmth?: number;
  /** Food and drink: what it does for you when you eat it. */
  food?: Nourishment;
  /** Something you can use from your bags (task 2.8). */
  use?: "camp" | "homeward";
  blurb: string;
}

const gear = (d: Omit<ItemDef, "stack">): ItemDef => ({ ...d, stack: 1 });
const stuff = (id: string, name: string, icon: string, kind: ItemKind, value: number, blurb: string, stack = 20): ItemDef => ({ id, name, icon, kind, stack, value, blurb });

export const ITEMS: Record<string, ItemDef> = {
  // ---- weapons ----
  rusty_sword: gear({ id: "rusty_sword", name: "Rusty sword & buckler", icon: "🗡️", kind: "weapon", slot: "weapon", weapon: "sword", durability: 80, value: 18, blurb: "Old, nicked, still sharp enough." }),
  iron_sword: gear({ id: "iron_sword", name: "Iron sword & shield", icon: "⚔️", kind: "weapon", slot: "weapon", weapon: "sword", durability: 160, value: 60, blurb: "Honest smithing. Holds an edge." }),
  hunting_bow: gear({ id: "hunting_bow", name: "Hunting bow", icon: "🏹", kind: "weapon", slot: "weapon", weapon: "bow", durability: 100, value: 35, blurb: "Yew and gut-string. Comes with a quiver of arrows that never quite runs out." }),
  ember_staff: gear({ id: "ember_staff", name: "Ember staff", icon: "🔥", kind: "weapon", slot: "weapon", weapon: "staff", durability: 90, value: 45, blurb: "A charred staff that remembers fire." }),
  // ---- armour ----
  leather_cap: gear({ id: "leather_cap", name: "Leather cap", icon: "🧢", kind: "armour", slot: "head", armour: 2, durability: 60, warmth: 4, value: 12, blurb: "Better than nothing between you and a club." }),
  iron_helm: gear({ id: "iron_helm", name: "Iron helm", icon: "⛑️", kind: "armour", slot: "head", armour: 4, durability: 120, warmth: 2, value: 40, blurb: "Heavy, but your head will thank you." }),
  leather_jerkin: gear({ id: "leather_jerkin", name: "Leather jerkin", icon: "🦺", kind: "armour", slot: "body", armour: 4, durability: 80, warmth: 8, value: 30, blurb: "Boiled leather, laced tight." }),
  traveller_coat: gear({ id: "traveller_coat", name: "Traveller's coat", icon: "🧥", kind: "armour", slot: "body", armour: 1, durability: 60, warmth: 14, value: 10, blurb: "Keeps the rain off. Mostly." }),
  worn_boots: gear({ id: "worn_boots", name: "Worn boots", icon: "🥾", kind: "armour", slot: "feet", armour: 1, durability: 50, warmth: 4, value: 6, blurb: "They've walked a long way already." }),
  // ---- food ----
  bread: { ...stuff("bread", "Bread", "🍞", "food", 2, "A round loaf from the inn's oven."), food: { hunger: 25 } },
  raw_meat: { ...stuff("raw_meat", "Raw meat", "🥩", "food", 3, "Better cooked: take it to a campfire."), food: { hunger: 8 } },
  cooked_meat: { ...stuff("cooked_meat", "Roast meat", "🍖", "food", 8, "Hot from the fire. Fills you up and warms you through."), food: { hunger: 40, warmth: 15 } },
  apple: { ...stuff("apple", "Apple", "🍎", "food", 1, "Crisp and a little sour."), food: { hunger: 10, thirst: 8 } },
  // Farming (task 2.11): seeds from Bram, produce from your plot.
  carrot_seeds: stuff("carrot_seeds", "Carrot seeds", "🌱", "material", 1, "Sow in spring, summer or autumn. Quick to grow."),
  cabbage_seeds: stuff("cabbage_seeds", "Cabbage seeds", "🌱", "material", 1, "Sow in spring or autumn."),
  potato_seeds: stuff("potato_seeds", "Seed potatoes", "🌱", "material", 1, "Sow in spring or summer."),
  wheat_seeds: stuff("wheat_seeds", "Wheat seeds", "🌾", "material", 1, "Sow in summer or autumn. Slow, but bakes into bread."),
  carrot: { ...stuff("carrot", "Carrot", "🥕", "food", 2, "Sweet and crunchy, straight from the earth."), food: { hunger: 10, thirst: 4 } },
  cabbage: { ...stuff("cabbage", "Cabbage", "🥬", "food", 3, "A big leafy head. Filling, if dull."), food: { hunger: 16, thirst: 6 } },
  potato: { ...stuff("potato", "Potato", "🥔", "food", 2, "Better baked. Much better baked."), food: { hunger: 6 } },
  baked_potato: { ...stuff("baked_potato", "Baked potato", "🥔", "food", 5, "Hot, fluffy, with a crispy skin."), food: { hunger: 30, warmth: 10 } },
  wheat: stuff("wheat", "Wheat", "🌾", "material", 2, "Golden sheaves. Grind them into flour at a workbench."),
  // ---- crafting chains (task 3.2) ----
  barley_seeds: stuff("barley_seeds", "Barley seeds", "🌱", "material", 1, "Sow in spring or summer. Brewers want the grain."),
  hops_seeds: stuff("hops_seeds", "Hop cuttings", "🌱", "material", 2, "Sow in summer or autumn. The bitter in good ale."),
  flax_seeds: stuff("flax_seeds", "Flax seeds", "🌱", "material", 1, "Sow in spring or summer. Spun into linen at the loom."),
  barley: stuff("barley", "Barley", "🌾", "material", 2, "Whiskery grain. Brew it with hops."),
  hops: stuff("hops", "Hops", "🍃", "material", 3, "Green, papery cones that smell of pine."),
  flax: stuff("flax", "Flax", "🌾", "material", 2, "Long blue-flowered stalks. Spin three into linen."),
  flour: stuff("flour", "Flour", "🥣", "material", 3, "Fine and white. Bake two into a pair of loaves at a fire."),
  linen: stuff("linen", "Linen", "🧵", "material", 8, "Woven flax cloth. Tailors sew it into clothes."),
  planks: stuff("planks", "Planks", "🪚", "material", 3, "Sawn and planed. Carpenters build with them."),
  ale: { ...stuff("ale", "Ale", "🍺", "food", 6, "Brown, frothy and warming. The inn's favourite."), food: { thirst: 30, warmth: 6 } },
  apple_juice: { ...stuff("apple_juice", "Apple juice", "🧃", "food", 2, "Pressed from Crossroads apples. Sweet and cold."), food: { thirst: 30 } },
  healing_draught: { ...stuff("healing_draught", "Healing draught", "🧪", "food", 14, "Herbs and berries, steeped and strained. Closes cuts fast.", 10), food: { thirst: 5, heal: 40 } },
  stamina_tonic: { ...stuff("stamina_tonic", "Stamina tonic", "🍵", "food", 12, "Bitter mushroom tea. You feel like running.", 10), food: { thirst: 8, stamina: 60 } },
  padded_tunic: gear({ id: "padded_tunic", name: "Padded tunic", icon: "👕", kind: "armour", slot: "body", armour: 3, durability: 90, warmth: 12, value: 34, blurb: "Quilted linen over soft leather. Warm, and it turns a blade." }),
  linen_hood: gear({ id: "linen_hood", name: "Linen hood", icon: "🧣", kind: "armour", slot: "head", armour: 1, durability: 60, warmth: 8, value: 16, blurb: "Keeps the wind off your ears." }),
  frostfur_cloak: gear({ id: "frostfur_cloak", name: "Frostfur cloak", icon: "🧥", kind: "armour", slot: "body", armour: 3, durability: 120, warmth: 24, value: 80, blurb: "Wolf fur lined with giant's frost. Made for the Frostpeaks." }),
  stoneguard_helm: gear({ id: "stoneguard_helm", name: "Stoneguard helm", icon: "⛑️", kind: "armour", slot: "head", armour: 6, durability: 200, warmth: 2, value: 90, blurb: "Iron set around a golem's core. Very hard to dent." }),
  serpent_boots: gear({ id: "serpent_boots", name: "Serpentscale boots", icon: "🥾", kind: "armour", slot: "feet", armour: 3, durability: 140, warmth: 6, value: 70, blurb: "Light, quiet, and they never let the water in." }),
  // ---- notable figures' unique rewards (docs/NOTABLE_FIGURES.md): one each, from a questline ----
  velvet_hood: gear({ id: "velvet_hood", name: "Velvet Hand hood", icon: "🎭", kind: "armour", slot: "head", armour: 2, durability: 140, warmth: 6, value: 120, blurb: "Deep purple, soft as a whisper. Those who know, will know." }),
  ashbane_blade: gear({ id: "ashbane_blade", name: "Ashbane, the wyrm-cutter", icon: "⚔️", kind: "weapon", slot: "weapon", weapon: "sword", durability: 400, value: 450, blurb: "Old Hrothgar's blade, mended with a giant's frost. It hums near fire." }),
  saints_mantle: gear({ id: "saints_mantle", name: "Saint Maelis's mantle", icon: "🧥", kind: "armour", slot: "body", armour: 4, durability: 220, warmth: 22, value: 220, blurb: "Grey wool, fifty winters old, and warmer than it has any right to be." }),
  aurelin_circlet: gear({ id: "aurelin_circlet", name: "Circlet of the lost queen", icon: "👑", kind: "armour", slot: "head", armour: 3, durability: 240, warmth: 2, value: 300, blurb: "Moonsilver, mended by a queen's own hands. Meant for someone brave, not someone royal." }),
  gravewarden_boots: gear({ id: "gravewarden_boots", name: "Gravewarden boots", icon: "🥾", kind: "armour", slot: "feet", armour: 3, durability: 200, warmth: 6, value: 160, blurb: "The Church's wardens wore these to walk quietly among the graves." }),
  dragonscale_mail: gear({ id: "dragonscale_mail", name: "Dragonscale mail", icon: "🛡️", kind: "armour", slot: "body", armour: 8, durability: 300, warmth: 10, value: 400, blurb: "Scales of Ashmaw on iron rings. Proof you were there." }),
  harpy_bow: gear({ id: "harpy_bow", name: "Harpwing bow", icon: "🏹", kind: "weapon", slot: "weapon", weapon: "bow", durability: 180, value: 110, blurb: "Fletched with harpy feathers; it sings when it shoots." }),
  oak_bow: gear({ id: "oak_bow", name: "Oak bow", icon: "🏹", kind: "weapon", slot: "weapon", weapon: "bow", durability: 140, value: 50, blurb: "A carpenter's bow, strung with a hunter's leather grip." }),
  watering_can: stuff("watering_can", "Watering can", "🪣", "tool", 6, "Fill it at any well or pond and water your crops.", 1),
  berries: { ...stuff("berries", "Wild berries", "🫐", "food", 1, "Sweet and juicy, picked from a bush."), food: { hunger: 6, thirst: 5 } },
  mushroom: { ...stuff("mushroom", "Mushroom", "🍄", "food", 2, "A fat brown forest mushroom. Better in a stew."), food: { hunger: 5 } },
  raw_fish: { ...stuff("raw_fish", "Raw fish", "🐟", "food", 3, "Still wriggling a bit. Cook it at a fire."), food: { hunger: 6 } },
  cooked_fish: { ...stuff("cooked_fish", "Grilled fish", "🍤", "food", 8, "Crispy skin, flaky inside."), food: { hunger: 30, warmth: 8 } },
  mushroom_stew: { ...stuff("mushroom_stew", "Mushroom stew", "🍲", "food", 14, "Thick, hot and herby. Warms you to your toes."), food: { hunger: 45, thirst: 10, warmth: 25 } },
  // ---- tools ----
  camp_kit: { ...stuff("camp_kit", "Camping kit", "⛺", "tool", 15, "A small tent, a bedroll and flint. Pitch camp in the wild: a fire to cook at and warm up by, and a place to wake if you fall.", 1), use: "camp" },
  // ---- materials (gathering and crafting, task 2.9) ----
  logs: stuff("logs", "Logs", "🪵", "material", 2, "Good dry wood. Smiths burn it; carpenters shape it."),
  stone: stuff("stone", "Stone", "🪨", "material", 1, "A lump of grey stone."),
  iron_ore: stuff("iron_ore", "Iron ore", "⛏️", "material", 4, "Rusty-red rock. Smelt it at the anvil's forge."),
  iron_ingot: stuff("iron_ingot", "Iron ingot", "🧱", "material", 12, "A bar of good iron, ready for the hammer."),
  hide_scraps: stuff("hide_scraps", "Hide scraps", "🟫", "material", 1, "Bits of rat hide. A tanner might want them."),
  leather: stuff("leather", "Leather", "🟤", "material", 5, "Tough boar leather."),
  boar_tusk: stuff("boar_tusk", "Boar tusk", "🦷", "material", 6, "Curved and yellowed."),
  wolf_pelt: stuff("wolf_pelt", "Wolf pelt", "🐺", "material", 9, "Thick grey fur. Warm."),
  wolf_fang: stuff("wolf_fang", "Wolf fang", "🦷", "material", 5, "Sharp as a needle."),
  scrap_metal: stuff("scrap_metal", "Scrap metal", "🔩", "material", 4, "Goblins hoard it. Smiths melt it."),
  herbs: stuff("herbs", "Herbs", "🌿", "material", 3, "Bitter leaves a shaman carried."),
  venom_sac: stuff("venom_sac", "Venom sac", "🧪", "material", 8, "Handle with care."),
  bog_moss: stuff("bog_moss", "Bog moss", "🍀", "material", 2, "Damp and springy."),
  troll_hide: stuff("troll_hide", "Troll hide", "🟩", "material", 25, "Thick as a door."),
  bone_dust: stuff("bone_dust", "Bone dust", "🦴", "material", 3, "Fine grey powder from a ghoul."),
  stolen_goods: stuff("stolen_goods", "Stolen goods", "📦", "material", 15, "Someone wants these back."),
  moonsilver_shard: stuff("moonsilver_shard", "Moonsilver shard", "💠", "material", 60, "Cold to touch; it glows at night."),
  // Task 5.1: the mountains, the coast and the ruins.
  harpy_feather: stuff("harpy_feather", "Harpy feather", "🪶", "material", 6, "Long, oily and very hard to bend."),
  golem_core: stuff("golem_core", "Golem core", "🔶", "material", 30, "A warm stone heart, still faintly ticking."),
  frost_shard: stuff("frost_shard", "Frost shard", "🧊", "material", 22, "Ice that never melts, chipped from a giant's club."),
  crab_shell: stuff("crab_shell", "Crab shell", "🦀", "material", 3, "Hard, pink and smells of the sea."),
  serpent_scale: stuff("serpent_scale", "Serpent scale", "🐍", "material", 28, "Green-black and slick as wet glass."),
  cult_sigil: stuff("cult_sigil", "Cult sigil", "🔻", "material", 14, "A scorched iron sign of the Ashen cult."),
  dragon_scale: stuff("dragon_scale", "Dragon scale", "🐉", "material", 80, "Fire slides off it like water."),
  // ---- trophies ----
  goblin_totem: stuff("goblin_totem", "Goblin totem", "🗿", "trophy", 20, "Carved and painted. Ugly.", 5),
  grave_ring: stuff("grave_ring", "Grave ring", "💍", "trophy", 40, "Tarnished silver, taken from the dead.", 5),
  troll_club: stuff("troll_club", "Troll club", "🏏", "trophy", 120, "Far too heavy to swing. A fine trophy.", 1),
  spirit_antler: stuff("spirit_antler", "Spirit antler", "🦌", "trophy", 250, "Shed by the Hollow Stag. It hums faintly.", 1),
  giant_tooth: stuff("giant_tooth", "Frost giant's tooth", "🦷", "trophy", 90, "As big as your fist, and blue at the root.", 5),
  sea_pearl: stuff("sea_pearl", "Sea pearl", "🫧", "trophy", 70, "Found in a serpent's gullet. Lovely, all the same.", 5),
  torn_grey_cloak: stuff("torn_grey_cloak", "Torn grey cloak", "🧣", "trophy", 30, "Ash-grey and torn at the hem. The Watch would like to see it.", 5),
  gravecaller_bell: stuff("gravecaller_bell", "Gravecaller's bell", "🔔", "trophy", 90, "A cracked handbell. It no longer calls anyone.", 5),
  ancient_coin: stuff("ancient_coin", "Ancient coin", "🪙", "trophy", 12, "Stamped with a king nobody remembers."),
  dragon_heart: stuff("dragon_heart", "Heart of Ashmaw", "❤️‍🔥", "trophy", 500, "Still warm. The greatest trophy in the realm.", 1),
  // ---- home (task 3.6c): furniture to place in your cottage, and the way back to it ----
  wooden_chair: stuff("wooden_chair", "Wooden chair", "🪑", "furniture", 10, "A sturdy chair. Place it in your home and sit a while.", 5),
  wooden_stool: stuff("wooden_stool", "Stool", "🪑", "furniture", 6, "Three legs, no back, no fuss.", 5),
  wooden_table: stuff("wooden_table", "Long table", "🍽️", "furniture", 24, "A three-plank table for a proper supper.", 2),
  cottage_bed: stuff("cottage_bed", "Cottage bed", "🛏️", "furniture", 30, "Straw mattress, linen sheets. Sleep in your own bed to wake up Rested.", 1),
  bookshelf: stuff("bookshelf", "Bookshelf", "📚", "furniture", 24, "Tall shelves for books and keepsakes.", 2),
  dresser: stuff("dresser", "Dresser", "🗄️", "furniture", 20, "Drawers for clothes you're not wearing.", 2),
  storage_chest: stuff("storage_chest", "Storage barrel", "🛢️", "furniture", 26, "Place it at home and it holds 30 things for you, safe from thieves.", 1),
  woven_rug: stuff("woven_rug", "Woven rug", "🟩", "furniture", 18, "A soft green rug with a cream border, three paces square.", 2),
  ale_keg: stuff("ale_keg", "Ale keg", "🍺", "furniture", 14, "For show — or for guests.", 3),
  food_crates: stuff("food_crates", "Crate of food", "📦", "furniture", 10, "Apples and turnips for the winter.", 3),
  home_workbench: stuff("home_workbench", "Home workbench", "🪚", "furniture", 40, "A carpenter's bench of your own: craft at home.", 1),
  candle_stand: stuff("candle_stand", "Candle", "🕯️", "furniture", 4, "A little light for a long evening.", 5),
  // ---- gifts and courting (task 3.7a) ----
  posy: stuff("posy", "Posy of flowers", "💐", "material", 3, "A little bunch of meadow flowers tied with string. Most people smile at one."),
  silver_ring: stuff("silver_ring", "Silver ring", "💍", "tool", 90, "A plain, bright band from Gareth's forge. For a proposal, when the time is right.", 1),
  homeward_charm: { ...stuff("homeward_charm", "Homeward charm", "🧿", "tool", 60, "A blue glass bead on a cord. Hold it and think of home: it takes you to your cottage (rest a while before using it again).", 1), use: "homeward" },
};

export const ITEM_IDS = Object.keys(ITEMS);

/** Damage taken is multiplied by this for so many armour points (10 points ≈ a third less). */
export function armourFactor(points: number): number {
  return 100 / (100 + Math.max(0, points) * 5);
}

/** Coins to mend an item from `dur` back to full (a sink: about half its worth for a full repair). */
export function repairCost(def: ItemDef, dur: number, quality = 1): number {
  const max = maxDurability(def, quality);
  if (!max || dur >= max) return 0;
  return Math.max(1, Math.ceil((def.value * (max - dur)) / max / 2));
}

/** An item as the server sends it to its owner. `place` is "b0".."b23" (bag) or an equip slot. */
export interface ItemView {
  id: string;
  def: string;
  qty: number;
  dur: number;
  place: string;
  /** Crafted gear (task 3.2): 0 Crude, 1 Common (default), 2 Fine, 3 Masterwork. */
  quality?: number;
  /** Masterwork pieces carry their maker's name. */
  maker?: string;
}

/** Quality tiers for crafted gear (task 3.2). Better pieces protect, hit and last a little more. */
export const QUALITY_NAMES = ["Crude", "Common", "Fine", "Masterwork"] as const;
export const QUALITY_MULT = [0.85, 1, 1.12, 1.25] as const;
export const qualityOf = (it: { quality?: number }) => Math.max(0, Math.min(3, it.quality ?? 1));
/** How many hits a piece lasts when new or mended (quality scales it). */
export const maxDurability = (def: ItemDef, quality = 1) => Math.round((def.durability ?? 0) * QUALITY_MULT[Math.max(0, Math.min(3, quality))]!);
/** "Fine Iron helm", "Iron helm". */
export function itemLabel(it: { def: string; quality?: number }): string {
  const q = qualityOf(it);
  const name = ITEMS[it.def]?.name ?? it.def;
  return q === 1 ? name : `${QUALITY_NAMES[q]} ${name.charAt(0).toLowerCase()}${name.slice(1)}`;
}

/**
 * The quality a craft comes out at, from how far past the recipe's level you are (`margin`) and a
 * roll in [0,1). At the level needed: often Crude, sometimes Fine. Far past it: Fine is common and
 * Masterwork possible (up to 15%).
 */
export function rollQuality(margin: number, roll: number): number {
  const crude = Math.max(0, 0.3 - 0.03 * margin);
  const master = Math.max(0, Math.min(0.15, (margin - 15) * 0.01));
  const fine = Math.max(0, Math.min(0.5, 0.08 + 0.015 * margin));
  if (roll < master) return 3;
  if (roll < master + fine) return 2;
  if (roll < master + fine + crude) return 0;
  return 1;
}

const ItemId = z.string().uuid();
/** "inventory": ask for your bags and equipment. */
export const InventoryRequestMessage = z.object({}).strict();
/** "moveItem": put an item in a bag space (swapping or stacking) or wear / wield it. */
export const MoveItemMessage = z
  .object({ id: ItemId, to: z.union([z.number().int().min(0).max(BAG_SIZE - 1), z.enum(EQUIP_SLOTS)]) })
  .strict();
/** "discardItem": throw away some of a stack (or a whole item). */
export const DiscardItemMessage = z.object({ id: ItemId, qty: z.number().int().min(1).max(999) }).strict();
/** "repairItem": pay to mend an item at an anvil (the server checks you're at one). */
export const RepairItemMessage = z.object({ id: ItemId }).strict();

/** Items only adults may buy or order (play-test 2026-12-12: no ale on a 14-year-old's menu). */
export const ADULT_ONLY_ITEMS: readonly string[] = ["ale", "ale_keg"];
