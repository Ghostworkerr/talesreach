import { z } from "zod";
import type { GuildRank } from "./guilds.js";

/**
 * Task 3.6d: guild treasuries and guild halls.
 *
 * The treasury is a pot of coins the guild shares. Anyone in the guild can put coins in; the
 * Leader can take any amount out, an Officer up to a daily limit, Members none. Every coin in or
 * out is written to an append-only guild log (and the economy log) with who did it.
 *
 * A guild hall is bought from the treasury. Every guild's hall is its own private copy of one
 * big hall behind the Guild Hall door in the Hearthside Ward, with a hearth, the guild's banner
 * and a shared chest. Upgrades (also from the treasury) add crafting stations and a bigger chest.
 * Upkeep is taken from the treasury each week; if the treasury can't pay, the hall closes
 * (nothing is lost) until someone tops the treasury up.
 */

export const GUILD_TREASURY_MAX = 100_000;
/** An Officer may take out at most this much in any 24 hours. */
export const OFFICER_DAILY_WITHDRAW = 200;
export const GUILD_HALL_PRICE = 1500;
export const GUILD_HALL_WEEK_MS = 7 * 24 * 3600_000;
export const GUILD_HALL_UPKEEP = 60;
/** Each upgrade adds this much to the weekly upkeep. */
export const GUILD_UPGRADE_UPKEEP = 20;
export const GUILD_CHEST_SIZE = 40;
export const GUILD_VAULT_CHEST_SIZE = 100;
export const GUILD_CHEST_RANGE = 40;
export const GUILD_HALL_MAP = "guildhall";
/** The hidden account that holds a guild's chest items (it can never sign in). */
export const guildVaultId = (guildId: number) => `guild-vault-${guildId}`;

export const GUILD_UPGRADES = {
  workshop: { name: "Workshop", icon: "🪚", price: 600, stations: ["workbench", "loom"], blurb: "A carpenter's workbench and a loom." },
  forge: { name: "Forge", icon: "⚒️", price: 600, stations: ["anvil"], blurb: "An anvil and forge to smith and mend." },
  brewhouse: { name: "Brewhouse", icon: "🍺", price: 600, stations: ["brewery", "alchemy"], blurb: "A brewing barrel and an alchemy table." },
  vault: { name: "Vault", icon: "🔐", price: 800, stations: [], blurb: `The hall chest grows from ${GUILD_CHEST_SIZE} to ${GUILD_VAULT_CHEST_SIZE} spaces.` },
} as const;
export type GuildUpgradeId = keyof typeof GUILD_UPGRADES;
export const GUILD_UPGRADE_IDS = Object.keys(GUILD_UPGRADES) as GuildUpgradeId[];

/** The guild's banner colours (the Leader picks one). */
export const GUILD_BANNER_COLOURS = ["#b33a3a", "#3a6fb3", "#3a9a4f", "#c9a227", "#7a4ab3", "#d0772a", "#2e8f8f", "#e8e2d0"] as const;

export function weeklyUpkeep(upgrades: readonly string[]): number {
  return GUILD_HALL_UPKEEP + upgrades.length * GUILD_UPGRADE_UPKEEP;
}
export function chestSizeFor(upgrades: readonly string[]): number {
  return upgrades.includes("vault") ? GUILD_VAULT_CHEST_SIZE : GUILD_CHEST_SIZE;
}
/** Which station types the hall has with these upgrades. */
export function hallStations(upgrades: readonly string[]): string[] {
  return upgrades.flatMap((u) => [...(GUILD_UPGRADES[u as GuildUpgradeId]?.stations ?? [])]);
}

/** May this rank take coins out of the treasury? (Leader: any; Officer: daily limit; Member: no.) */
export function withdrawLimit(rank: GuildRank, takenToday: number): number {
  if (rank === "leader") return GUILD_TREASURY_MAX;
  if (rank === "officer") return Math.max(0, OFFICER_DAILY_WITHDRAW - takenToday);
  return 0;
}
/** Buying the hall, upgrades and the banner: Leader only. Taking from the hall chest: Officer and up. */
export const canManageHall = (rank: GuildRank) => rank === "leader";
export const canTakeFromChest = (rank: GuildRank) => rank === "leader" || rank === "officer";

/** Hall chest slots live on the vault account as places "gchest:0".."gchest:99". */
export const guildChestPlace = (n: number) => `gchest:${n}`;
export const isGuildChestPlace = (place: string) => /^gchest:\d{1,3}$/.test(place);

export interface GuildLogLine {
  name: string;
  delta: number;
  after: number;
  reason: string;
  at: number;
}
export interface GuildHallView {
  treasury: number;
  hall: boolean;
  dormant: boolean;
  paidUntil: number;
  upgrades: GuildUpgradeId[];
  banner: number;
  upkeep: number;
  chestSize: number;
  /** How much more I may take out today. */
  canWithdraw: number;
  log: GuildLogLine[];
}

// --------------------------------------------------------------------------- messages
const Coins = z.number().int().min(1).max(GUILD_TREASURY_MAX);
const ItemUuid = z.string().uuid();
/** "guildTreasury": put coins in (into) or take them out. The server checks rank and limits. */
export const GuildTreasuryMessage = z.object({ coins: Coins, into: z.boolean() }).strict();
export const GuildUpgradeMessage = z.object({ id: z.enum(GUILD_UPGRADE_IDS as [GuildUpgradeId, ...GuildUpgradeId[]]) }).strict();
export const GuildBannerMessage = z.object({ colour: z.number().int().min(0).max(GUILD_BANNER_COLOURS.length - 1) }).strict();
export const GuildChestPutMessage = z.object({ item: ItemUuid }).strict();
export const GuildChestTakeMessage = z.object({ item: ItemUuid }).strict();
