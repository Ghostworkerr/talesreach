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
};

/** Each unit sold to a vendor lowers what they pay for that kind; it recovers over time. */
export const SUPPLY_SOFTNESS = 25;
export const SUPPLY_RECOVER_MS = 2 * 60_000;

/** What a vendor pays for one of an item worth `value` when they already have `supply` of it. */
export function vendorBuyPrice(value: number, share: number, supply: number): number {
  if (value <= 0) return 0;
  return Math.max(1, Math.floor((value * share) / (1 + supply / SUPPLY_SOFTNESS)));
}
