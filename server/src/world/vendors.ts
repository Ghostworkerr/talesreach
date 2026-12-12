import type { VendorId } from "@talesreach/shared";

/**
 * NPC shops (server-only): what each vendor sells and for how much. They sell basics only
 * (GAME_SPEC §13) and buy almost anything with a worth, at a share of it that falls the more of
 * that thing they've been sold lately.
 */
export interface VendorDef {
  /** The NPC you stand next to. */
  npc: string;
  name: string;
  /** Item kind → price in coins. */
  stock: Record<string, number>;
  /** Share of an item's worth they pay when buying from you (before supply falls). */
  buyShare: number;
}

export const VENDOR_DEFS: Record<VendorId, VendorDef> = {
  trader: {
    npc: "trader",
    name: "Bram's stall",
    stock: {
      bread: 3, apple: 2, camp_kit: 20, logs: 4, rusty_sword: 25, leather_cap: 18, worn_boots: 9, traveller_coat: 15,
      carrot_seeds: 2, cabbage_seeds: 3, potato_seeds: 3, wheat_seeds: 2, barley_seeds: 2, hops_seeds: 4, flax_seeds: 2, watering_can: 8,
    },
    buyShare: 0.4,
  },
  // Task 3.4: the fence at the Thieves' Den. Pays less than Bram and asks no questions; sells
  // what an outlaw needs. Deals only with the infamous.
  fence: {
    npc: "fence",
    name: "Sly Wren's stash",
    stock: { healing_draught: 14, stamina_tonic: 12, camp_kit: 24, rusty_sword: 22 },
    buyShare: 0.3,
  },
  // Task 3.6a: the smithy, the general store, and Millbrook. Each town buys some things better
  // than others, so it pays to carry goods along the road (Albion-style local prices).
  smith: {
    npc: "smith",
    name: "Gareth's smithy",
    stock: { rusty_sword: 22, iron_sword: 70, iron_helm: 55, leather_cap: 16, iron_ingot: 14, watering_can: 8, silver_ring: 90 },
    buyShare: 0.5,
  },
  grocer: {
    npc: "grocer",
    name: "Pell's General Store",
    stock: { bread: 3, apple: 2, cooked_meat: 6, ale: 4, apple_juice: 2, camp_kit: 18, logs: 4, worn_boots: 9, traveller_coat: 14, linen_hood: 16, candle_stand: 4, wooden_stool: 8, homeward_charm: 60, posy: 4 },
    buyShare: 0.4,
  },
  miller: {
    npc: "miller",
    name: "Millbrook Mill",
    stock: { flour: 4, bread: 2, wheat_seeds: 1, barley_seeds: 1, hops_seeds: 3, flax_seeds: 1, carrot_seeds: 2, potato_seeds: 2, watering_can: 7 },
    buyShare: 0.55,
  },
  host: {
    npc: "host",
    name: "The Mill Wheel Inn",
    stock: { bread: 2, ale: 3, apple_juice: 2, cooked_fish: 6, baked_potato: 4, mushroom_stew: 9, apple: 2 },
    buyShare: 0.45,
  },
};

/** Each unit sold to a vendor lowers what they pay for that kind; it recovers over time. */
export const SUPPLY_SOFTNESS = 25;
export const SUPPLY_RECOVER_MS = 2 * 60_000;

/** What a vendor pays for one of an item worth `value` when they already have `supply` of it. */
export function vendorBuyPrice(value: number, share: number, supply: number): number {
  if (value <= 0) return 0;
  return Math.max(1, Math.floor((value * share) / (1 + supply / SUPPLY_SOFTNESS)));
}
