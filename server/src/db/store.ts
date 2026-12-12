import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, desc, eq, or, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import {
  GUILD_HALL_PRICE, GUILD_HALL_WEEK_MS, GUILD_TREASURY_MAX, GUILD_UPGRADES, GUILD_UPGRADE_IDS, chestSizeFor, guildVaultId, isGuildChestPlace, weeklyUpkeep, withdrawLimit,
  type GuildLogLine, type GuildUpgradeId, type BondKind,
  ITEMS, LISTING_MS, MAX_LISTINGS, MAX_ORDERS, ORDER_MS, SAVE_CODE_ALPHABET, isBagPlace, listingFee, salesTax, sellerGets, STARTING_COINS, WORLD_DAY_MS, repairCost, maxDurability,
  type EquipSlot, type GuildRank, type HouseAccess, type ItemView, type MarketView, type Needs, type Wallet,
  parseStable, type MountKind, type KinRecord,
} from "@talesreach/shared";
import { CREATE_TABLES, accounts, blocks, bonds, bounties, firsts, meta, news, economyLog, guildLog, guildMembers, guilds, houseLog, houses, itemLog, items, marketListings, marketOrders, plots, reports, sessions, treasury, treasuryLog } from "./schema.js";
import {
  MARKET_PLACE, PARCEL_PLACE, isHeld, marketViewOf, planBuy, planCollect, planFill, planList, planTrade,
  type ListingRecord, type Offer, type OrderRecord, type PlanResult, type TradePlan,
} from "./market.js";
import { planGuildPut, planGuildTake } from "./guildChest.js";
import { planLegacy, type LegacyInput, type LegacyPlan } from "./legacy.js";
import { planHouseholdPut, planHouseholdTake, planSplitChest } from "./bonds.js";
import { KIT_VERSION, planExchange, planGrant, planKit, planMove, type ExchangeRequest, type ExchangeResult, type Grant, type MoveResult } from "./inventory.js";

export type Account = typeof accounts.$inferSelect;
export type Report = typeof reports.$inferSelect;
export type EconomyEntry = typeof economyLog.$inferSelect;
export type CoinResult = "ok" | "poor" | "empty";
export type ItemLogEntry = typeof itemLog.$inferSelect;
export interface GuildRecord { id: number; name: string; tag: string; motd: string }
export interface GuildHallRecord { guildId: number; treasury: number; hallUntil: number; dormant: boolean; upgrades: GuildUpgradeId[]; banner: number }
export type TreasuryResult = "ok" | "poor" | "empty" | "full" | "limit" | "missing";
const upgradesOf = (s: string) => s.split(",").filter((u): u is GuildUpgradeId => (GUILD_UPGRADE_IDS as string[]).includes(u));
export interface GuildMemberRecord { accountId: string; name: string; rank: GuildRank; joinedAt: number }
export type GuildCreateResult = { ok: true; guild: GuildRecord } | { ok: false; why: "poor" | "name taken" | "tag taken" | "in a guild" | "missing" };
export interface HouseRecord { plot: number; ownerId: string; ownerName: string; access: HouseAccess; strongbox: number; paidUntil: number; dormant: boolean }
export type HouseLogEntry = typeof houseLog.$inferSelect;
export type HouseBuyResult = "ok" | "poor" | "taken" | "has one" | "missing";
export type StrongboxResult = "ok" | "poor" | "empty" | "full" | "none";
export type GuildJoinResult = "ok" | "full" | "in a guild" | "missing";
/** After leaving: whether the guild is gone, and who leads it now (if the leader left). */
export type GuildLeaveResult = { guildId: number; disbanded: boolean; newLeader: string | null } | null;
export type RepairResult = { result: "ok" | "poor" | "missing" | "fine"; cost: number };
export type DiscardResult = "ok" | "missing" | "too many";
/** Using up one of something (eating, cooking, pitching a camp). */
export type ConsumeResult = { result: "ok" | "missing" | "wrong" | "full"; def: string };

/** Public player id (shown to other players for mute/block/report/invite); never the account id. */
export const publicId = (accountId: string) => createHash("sha256").update(`pid:${accountId}`).digest("hex").slice(0, 12);

type Db = PgDatabase<PgQueryResultHKT, Record<string, never>>;

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** A new device secret (sent to the client once; we keep only its hash). */
export const newToken = () => randomBytes(32).toString("base64url");

/** A 12-character save code from an alphabet without look-alike characters. */
export function newSaveCode(): string {
  // Rejection sampling: only use bytes below the largest multiple of the alphabet size (no bias).
  const n = SAVE_CODE_ALPHABET.length;
  const limit = 256 - (256 % n);
  let out = "";
  while (out.length < 12) {
    for (const b of randomBytes(16)) {
      if (b < limit && out.length < 12) out += SAVE_CODE_ALPHABET[b % n];
    }
  }
  return out;
}

/** A friend (task 3.7b), from one side. */
export interface NewsRecord {
  at: number;
  kind: string;
  text: string;
}

export interface BondRecord {
  otherId: string;
  otherName: string;
  otherDob: string;
  friendSince: number;
  kind: BondKind | "";
  kindSince: number;
}
export type SetBondResult = "ok" | "missing" | "taken" | "has bond" | "poor";
const pair = (x: string, y: string) => (x < y ? { a: x, b: y } : { a: y, b: x });

export interface PlotRecord {
  id: string;
  accountId: string;
  ownerName: string;
  until: number;
  crops: string;
}
export type RentResult = "ok" | "taken" | "has" | "poor";
export type TradeResult = "ok" | "missing" | "full" | "poor";
export type ListResult = "ok" | "missing" | "poor" | "too many";
/** Listing on a player's stall (task 4.3). */
export interface StallListing {
  id: string;
  until: number;
  slots: number;
}
export type BuyResult = "ok" | "gone" | "own" | "poor" | "full" | "changed";
export type FillResult = "ok" | "gone" | "own" | "missing";
export type PostResult = "ok" | "poor" | "too many";

/** Everything the game needs from account storage. Two implementations below. */
export interface AccountStore {
  createGuest(dob: string): Promise<{ account: Account; token: string }>;
  byToken(token: string): Promise<Account | undefined>;
  rotateSaveCode(accountId: string): Promise<string>;
  loginWithSaveCode(code: string): Promise<{ account: Account; token: string } | undefined>;
  touch(accountId: string): Promise<void>;
  block(accountId: string, blockedId: string): Promise<void>;
  unblock(accountId: string, blockedId: string): Promise<void>;
  blockedEitherWay(accountId: string): Promise<Set<string>>;
  addReport(r: NewReport): Promise<Report>;
  listReports(status: string, limit?: number): Promise<Report[]>;
  setReportStatus(id: number, status: string): Promise<void>;
  /** Save name + appearance. Returns false if another character already has that name. */
  setProfile(accountId: string, name: string, appearance: string): Promise<boolean>;

  // --- economy: every change is atomic and written to the economy log ---
  wallet(accountId: string): Promise<Wallet>;
  /** Pay for one more world day of inn room (from now, or from the end of the current rental). */
  rentRoom(accountId: string, price: number, nowMs: number): Promise<CoinResult>;
  /** Move coins between purse and chest: positive = put in the chest, negative = take out. */
  moveChestCoins(accountId: string, amount: number): Promise<CoinResult>;
  setRestPoint(accountId: string, point: string | null): Promise<void>;
  economyLog(accountId: string): Promise<EconomyEntry[]>;
  /** Pay coins for something (a song, a drink...). Never goes below zero. */
  spend(accountId: string, amount: number, reason: string): Promise<CoinResult>;
  /** The world pays you (monster loot, wages...): a whole number 1..10,000. Returns the new purse or null. */
  reward(accountId: string, amount: number, reason: string): Promise<number | null>;
  /**
   * Falling in a dangerous place: lose `share` (0..1) of carried coins (never the chest).
   * If `killerId` is given (lawless PvP) they receive it. Returns the amount lost.
   */
  deathLoss(victimId: string, share: number, killerId: string | null): Promise<number>;
  /** Saved skill practice ({skillId: xp}) and the chosen title. */
  skills(accountId: string): Promise<{ xp: Record<string, number>; title: string }>;
  saveSkills(accountId: string, xp: Record<string, number>): Promise<void>;
  setTitle(accountId: string, title: string): Promise<void>;

  // --- items (task 2.7): each has a unique id; every change is in one transaction and logged ---
  /** Everything the player owns (bags + equipment). */
  inventory(accountId: string): Promise<ItemView[]>;
  /** Hand out the starting kit once per account. Returns true if it was given now. */
  starterKit(accountId: string): Promise<boolean>;
  /** New items from the world (loot, rewards). Returns what fitted and what was lost (bags full). */
  grantItems(accountId: string, grants: Grant[], reason: string): Promise<{ given: Grant[]; lost: Grant[] }>;
  moveItem(accountId: string, itemId: string, to: number | EquipSlot): Promise<MoveResult>;
  discardItem(accountId: string, itemId: string, qty: number): Promise<DiscardResult>;
  /** Pay coins to mend an item to full. */
  repairItem(accountId: string, itemId: string): Promise<RepairResult>;
  /** Save wear from fighting: durability only ever goes down here. */
  wearItems(accountId: string, wear: Record<string, number>): Promise<void>;
  itemLog(accountId: string): Promise<ItemLogEntry[]>;
  /**
   * Use up one of an item the player owns (in their bags) if `allowed(def)` says it's the right
   * kind; optionally one `into` takes its place (cooking). One transaction, logged.
   */
  consumeItem(accountId: string, itemId: string, allowed: (def: string) => boolean, reason: string, into?: string): Promise<ConsumeResult>;
  /** Saved hunger/thirst/warmth (or null for a fresh, full character). */
  needs(accountId: string): Promise<Needs | null>;
  saveNeeds(accountId: string, needs: Needs): Promise<void>;
  /** Every rented farm plot (task 2.11). */
  plots(): Promise<PlotRecord[]>;
  /**
   * Rent a plot (or pay another week for yours) in one transaction: the plot must be free or
   * yours, you may rent only one, and the rent is paid and logged. `until` is the new end.
   */
  rentPlot(accountId: string, plotId: string, ownerName: string, price: number, until: number, now: number): Promise<RentResult>;
  /** What's growing (JSON), saved now and then. */
  savePlotCrops(plotId: string, crops: string): Promise<void>;
  /** Rent ran out: the plot is free again. */
  releasePlot(plotId: string, accountId: string): Promise<void>;
  /** Quest journal + NPC memory as saved JSON ("" if none yet). The quest code checks it on load. */
  journal(accountId: string): Promise<string>;
  saveJournal(accountId: string, json: string): Promise<void>;
  /** Standing, Fame and Infamy as saved JSON ("" if none yet; task 3.3). */
  reputation(accountId: string): Promise<string>;
  saveReputation(accountId: string, json: string): Promise<void>;
  /** Wanted stars, jail and recent kills as saved JSON (task 3.4). */
  law(accountId: string): Promise<string>;
  /** Waystones found (ids). */
  waystones(accountId: string): Promise<string[]>;
  /** Mounts, Wildkin and journal as saved JSON ("" = empty; shared/mounts.ts parseStable). */
  stable(accountId: string): Promise<string>;
  /** Save stable changes that move no coins or items (companion choice, kin XP, journal). */
  saveStable(accountId: string, json: string): Promise<void>;
  /** Buy a mount: coins and the new mount in one transaction, logged. */
  buyMount(accountId: string, kind: MountKind, price: number): Promise<"ok" | "poor" | "owned" | "empty">;
  /**
   * Offer a treat to a wild Wildkin: one of the item (which must be `def` and held) is used up and
   * logged; if `kin` is given it joins the stable in the same transaction (unless the stable is full).
   */
  offerTreat(accountId: string, itemId: string, def: string, kin: KinRecord | null, max: number, reason: string): Promise<"ok" | "missing" | "full">;
  /** Where you logged out (JSON, "" = never): you come back there. */
  lastPlace(accountId: string): Promise<string>;
  saveLastPlace(accountId: string, place: string): Promise<void>;
  /** Friendship and marriage with villagers (JSON, "" = none yet; task 3.7a). */
  romance(accountId: string): Promise<string>;
  saveRomance(accountId: string, json: string): Promise<void>;
  /** World-wide settings by key (task 4.1: the realm). */
  meta(key: string): Promise<string>;
  saveMeta(key: string, value: string): Promise<void>;
  /** Task 3.8: the Herald's world news (append-only), newest first. */
  addNews(kind: string, text: string): Promise<void>;
  news(limit: number): Promise<NewsRecord[]>;
  /** Claim a "first in the realm" once; true only for the very first claim. */
  claimFirst(key: string): Promise<boolean>;
  /** The biggest player bounties (for the public Most Wanted page). */
  topBounties(limit: number): Promise<{ accountId: string; name: string; dob: string; coins: number }[]>;
  /** Task 3.7c: family name, crest and adopted children (JSON the server checks on load). */
  family(accountId: string): Promise<string>;
  /**
   * Task 4.4: retire the character and carry on as a grown child, in one transaction (name, look,
   * skills, reputation, romance, family line; the inheritance tax taken and logged).
   */
  retire(accountId: string, input: LegacyInput, minMs: number): Promise<LegacyPlan | { ok: false; why: "name taken" | "missing" }>;
  /** Families with a line, for the Great Houses list: their saved family JSON and the account's age group input. */
  families(limit: number): Promise<{ name: string; dob: string; family: string }[]>;
  saveFamily(accountId: string, json: string): Promise<void>;
  /** Hand one of an item from your bags to a villager (a gift, a ring): gone for good, logged. */
  giveAway(accountId: string, itemId: string, reason: string): Promise<{ result: "ok"; def: string } | { result: "missing" }>;
  /** Take one item of this kind from your bags (the first found), logged. */
  takeOne(accountId: string, def: string, reason: string): Promise<boolean>;
  /** Friends and bonds (task 3.7b). */
  bondsOf(accountId: string): Promise<BondRecord[]>;
  addFriend(a: string, b: string, max: number, now: number): Promise<"ok" | "already" | "full" | "missing">;
  removeFriend(a: string, b: string): Promise<"ok" | "missing" | "married">;
  /** Form a bond between friends. Marriage: neither may be married already; `fee` is taken from `payer`. */
  setBond(a: string, b: string, kind: BondKind, now: number, fee?: { payer: string; coins: number }): Promise<SetBondResult>;
  /** End a bond. Ending a marriage splits the cottage's barrel and strongbox evenly. */
  endBond(a: string, b: string): Promise<{ result: "ok" | "missing"; items: number; coins: number }>;
  spouseOf(accountId: string): Promise<string | null>;
  /** The owner's spouse uses the cottage barrel (only while married). */
  householdChestMove(ownerId: string, memberId: string, itemId: string, into: boolean): Promise<"ok" | "missing" | "chest full" | "bags full" | "not married">;
  /** Remember a newly found waystone; returns the full list. */
  addWaystone(accountId: string, id: string): Promise<string[]>;
  saveLaw(accountId: string, json: string): Promise<void>;
  /** Put coins on someone's head (paid now, logged); held until someone claims them. */
  postBounty(posterId: string, targetId: string, coins: number): Promise<"ok" | "poor" | "self" | "missing">;
  /** Coins waiting on each of these heads. */
  bountyTotals(targetIds: string[]): Promise<Record<string, number>>;
  /** Someone downed the target: every bounty on them goes to the claimer (one transaction, logged). */
  claimBounties(targetId: string, claimerId: string): Promise<number>;
  // --- houses (task 3.6b) ---
  houses(): Promise<HouseRecord[]>;
  /** Buy a free plot: pays the price (logged), first week's upkeep included, all at once. */
  buyHouse(accountId: string, plot: number, price: number, paidUntil: number): Promise<HouseBuyResult>;
  setHouseAccess(accountId: string, access: HouseAccess): Promise<boolean>;
  /** Move coins between your purse and your house's strongbox (positive = put in). Logged both sides. */
  strongbox(accountId: string, delta: number, max: number): Promise<StrongboxResult>;
  /** Weekly upkeep for one plot if it's due: from the strongbox, or the house goes dormant. */
  chargeUpkeep(plot: number, upkeep: number, now: number, weekMs: number): Promise<"paid" | "dormant" | "not due">;
  /** The owner pays from their purse to wake a dormant house (one week paid). */
  wakeHouse(accountId: string, upkeep: number, now: number, weekMs: number): Promise<"ok" | "poor" | "awake" | "none">;
  /** Give the house up: part of the price and the whole strongbox back. Returns coins returned, or null. */
  abandonHouse(accountId: string, refund: number): Promise<number | null>;
  /** Free plots dormant since before `before`; returns the plots freed (strongboxes are empty by then). */
  releaseDormant(before: number): Promise<number[]>;
  houseLog(plot: number): Promise<HouseLogEntry[]>;
  // --- guilds (task 3.5) ---
  /** Found a guild: pays the fee (logged) and makes the founder its Leader, all at once. */
  createGuild(founderId: string, name: string, tag: string, cost: number): Promise<GuildCreateResult>;
  guildOf(accountId: string): Promise<{ guild: GuildRecord; rank: GuildRank } | null>;
  guildMembers(guildId: number): Promise<GuildMemberRecord[]>;
  // ---------- guild treasury and hall (task 3.6d) ----------
  guildHall(guildId: number): Promise<GuildHallRecord | null>;
  /** Every guild that owns a hall (for weekly upkeep). */
  guildHalls(): Promise<GuildHallRecord[]>;
  /** Coins into (delta > 0) or out of the treasury; withdrawals are checked against the rank's limit inside the transaction. */
  guildTreasury(guildId: number, accountId: string, delta: number, rank: GuildRank, now: number): Promise<TreasuryResult>;
  /** Pay from the treasury for the hall or an upgrade (Leader checked by the caller). */
  buyGuildHall(guildId: number, accountId: string, vaultName: string, now: number): Promise<"ok" | "poor" | "has one" | "missing">;
  buyGuildUpgrade(guildId: number, accountId: string, upgrade: GuildUpgradeId): Promise<"ok" | "poor" | "no hall" | "closed" | "has it" | "missing">;
  setGuildBanner(guildId: number, colour: number): Promise<void>;
  chargeGuildUpkeep(guildId: number, now: number): Promise<"not due" | "paid" | "dormant">;
  guildLog(guildId: number, limit: number): Promise<GuildLogLine[]>;
  guildChest(guildId: number): Promise<ItemView[]>;
  guildChestMove(guildId: number, accountId: string, itemId: string, into: boolean): Promise<"ok" | "missing" | "chest full" | "bags full" | "no hall">;
  /** Join (the guild row is locked so it can never pass `max`). */
  joinGuild(guildId: number, accountId: string, max: number): Promise<GuildJoinResult>;
  /** Leave (or be removed). If the Leader goes, the longest-serving Officer (else Member) leads; the last one out closes the guild. */
  leaveGuild(accountId: string): Promise<GuildLeaveResult>;
  /** Set a member's rank. Making someone Leader turns the old Leader into an Officer. */
  setGuildRank(guildId: number, accountId: string, rank: GuildRank): Promise<boolean>;
  setGuildMotd(guildId: number, motd: string): Promise<void>;
  /** Take/give items and coins in one transaction (crafting, gathering, shops). Logged. */
  exchange(accountId: string, req: ExchangeRequest): Promise<ExchangeResult>;
  /** Coins earned selling to NPC shops since then (the daily cap). */
  vendorEarnings(accountId: string, sinceMs: number): Promise<number>;
  /** Coins gained since then for reasons starting with `prefix` (job wages' daily cap, task 3.2). */
  earnings(accountId: string, prefix: string, sinceMs: number): Promise<number>;
  /** How many economy-log lines start with `prefix` (paid shifts → promotions). */
  countLog(accountId: string, prefix: string): Promise<number>;

  // --- trading (task 3.1): each runs in one transaction with every account and row involved locked ---
  /** Swap two players' offers (whole stacks + coins). All or nothing. */
  trade(a: { id: string; offer: Offer }, b: { id: string; offer: Offer }): Promise<TradeResult>;
  marketView(accountId: string, now: number): Promise<MarketView>;
  /**
   * Put an item from your bags up for sale (pays the listing fee). With `stall` it goes on your
   * stall instead (task 4.3): no fee, it lasts until the lease ends, at most `slots` there.
   */
  listItem(accountId: string, sellerName: string, itemId: string, price: number, now: number, stall?: StallListing): Promise<ListResult>;
  /** Buy a listing at `price` (refused as "changed" if that isn't its price) — at the Trading Post, or at `stall`. */
  buyListing(buyerId: string, listingId: number, price: number, now: number, stall?: string): Promise<BuyResult>;
  /** What's on a stall (task 4.3). */
  stallListings(stall: string): Promise<ListingRecord[]>;
  /** The lease ended: everything on the stall waits at the Trading Post for its owner. */
  expireStall(stall: string, now: number): Promise<void>;
  /** The realm's treasury and its latest log lines (task 4.3). */
  treasury(realm: string, limit: number): Promise<{ coins: number; log: { at: number; delta: number; reason: string; accountId: string }[] }>;
  /** Add (or, if it can afford it, take) coins; logged. Returns the new balance, or null if too poor. */
  treasuryAdd(realm: string, delta: number, reason: string, accountId?: string): Promise<number | null>;
  /** Pay a player from the treasury in one transaction (both sides logged). */
  treasuryPay(realm: string, accountId: string, coins: number, reason: string): Promise<"ok" | "poor" | "missing">;
  /** Coins paid out for reasons starting with `prefix` since then. */
  treasuryOut(realm: string, prefix: string, sinceMs: number): Promise<number>;
  /** Take your listing back into your bags. */
  cancelListing(accountId: string, listingId: number): Promise<"ok" | "gone" | "full">;
  /** Post a "wanted" order: qty × price coins are held by the post, plus the fee. */
  postOrder(accountId: string, buyerName: string, def: string, qty: number, price: number, now: number): Promise<PostResult>;
  /** Hand over up to `qty` for an order; they wait for the buyer as a parcel. */
  fillOrder(sellerId: string, orderId: number, qty: number, now: number): Promise<{ result: FillResult; n: number; coins: number; tax?: number }>;
  /** Stop your order: the held coins come back. */
  cancelOrder(accountId: string, orderId: number): Promise<"ok" | "gone">;
  /** Parcels at the post into your bags, as many as fit. */
  collectParcels(accountId: string): Promise<{ moved: number; left: number }>;
  /**
   * Move your own items about (task 3.6c: placing furniture, the house chest) in one locked
   * transaction: `planner` sees everything you own and returns the moves (logged), or a refusal.
   */
  rearrange<R extends string>(accountId: string, planner: (have: ItemView[]) => PlanResult<R>): Promise<"ok" | R | "missing">;
  /** Run out of time: listings become parcels for their sellers, orders give their coins back. */
  expireMarket(now: number): Promise<number>;
}

const toView = (r: { id: string; def: string; qty: number; dur: number; place: string; quality?: number; maker?: string }): ItemView => {
  const v: ItemView = { id: r.id, def: r.def, qty: r.qty, dur: r.dur, place: r.place };
  if (r.quality !== undefined && r.quality !== 1) v.quality = r.quality;
  if (r.maker) v.maker = r.maker;
  return v;
};

const listingRecord = (l: typeof marketListings.$inferSelect): ListingRecord => ({
  id: l.id, sellerId: l.sellerId, sellerName: l.sellerName, itemId: l.itemId, def: l.def, qty: l.qty, dur: l.dur, quality: l.quality, price: l.price, expiresAt: l.expiresAt.getTime(), stall: l.stall,
});
const orderRecord = (o: typeof marketOrders.$inferSelect): OrderRecord => ({
  id: o.id, buyerId: o.buyerId, buyerName: o.buyerName, def: o.def, qty: o.qty, price: o.price, expiresAt: o.expiresAt.getTime(),
});

/** The most the world pays in one go (anything bigger is a bug, refused). */
export const MAX_REWARD = 10_000;

const toWallet = (a: Account): Wallet => ({
  coins: a.coins,
  chest: a.chestCoins,
  roomUntil: a.roomUntil?.getTime() ?? 0,
  restPoint: a.restPoint,
});

/** The new room end time: one world day from now, or from the end of a rental still running. */
const extendRoom = (current: Date | null, nowMs: number) =>
  new Date(Math.max(nowMs, current?.getTime() ?? 0) + WORLD_DAY_MS);

/**
 * Accounts in SQL (Drizzle): real Postgres when DATABASE_URL is set, or the
 * in-memory PGlite Postgres used by the tests to check the SQL.
 */
export class SqlAccountStore implements AccountStore {
  constructor(private readonly db: Db) {}

  async migrate() {
    for (const statement of CREATE_TABLES) await this.db.execute(statement);
  }

  /** Create a guest account (with the starting purse, logged) and return it with its first device token. */
  async createGuest(dob: string): Promise<{ account: Account; token: string }> {
    const id = randomUUID();
    const token = newToken();
    const account = await this.db.transaction(async (tx) => {
      const [row] = await tx.insert(accounts).values({ id, dob, coins: STARTING_COINS }).returning();
      await tx.insert(sessions).values({ tokenHash: sha256(token), accountId: id });
      await tx.insert(economyLog).values({
        accountId: id, coinsDelta: STARTING_COINS, chestDelta: 0, coinsAfter: STARTING_COINS, chestAfter: 0, reason: "starting_purse",
      });
      return row!;
    });
    return { account, token };
  }

  async wallet(accountId: string): Promise<Wallet> {
    const [a] = await this.db.select().from(accounts).where(eq(accounts.id, accountId)).limit(1);
    return a ? toWallet(a) : { coins: 0, chest: 0, roomUntil: 0, restPoint: null };
  }

  async rentRoom(accountId: string, price: number, nowMs: number): Promise<CoinResult> {
    return this.db.transaction(async (tx) => {
      // Lock the row: two requests at once can never spend the same coins.
      const [a] = await tx.select().from(accounts).where(eq(accounts.id, accountId)).for("update");
      if (!a || a.coins < price) return "poor";
      const coins = a.coins - price;
      await tx.update(accounts).set({ coins, roomUntil: extendRoom(a.roomUntil, nowMs) }).where(eq(accounts.id, accountId));
      await tx.insert(economyLog).values({
        accountId, coinsDelta: -price, chestDelta: 0, coinsAfter: coins, chestAfter: a.chestCoins, reason: "rent_room",
      });
      return "ok";
    });
  }

  async moveChestCoins(accountId: string, amount: number): Promise<CoinResult> {
    if (!Number.isInteger(amount) || amount === 0) return "empty";
    return this.db.transaction(async (tx) => {
      const [a] = await tx.select().from(accounts).where(eq(accounts.id, accountId)).for("update");
      if (!a) return "poor";
      if (amount > 0 && a.coins < amount) return "poor";
      if (amount < 0 && a.chestCoins < -amount) return "empty";
      const coins = a.coins - amount;
      const chest = a.chestCoins + amount;
      await tx.update(accounts).set({ coins, chestCoins: chest }).where(eq(accounts.id, accountId));
      await tx.insert(economyLog).values({
        accountId, coinsDelta: -amount, chestDelta: amount, coinsAfter: coins, chestAfter: chest, reason: amount > 0 ? "chest_deposit" : "chest_withdraw",
      });
      return "ok";
    });
  }

  async setRestPoint(accountId: string, point: string | null) {
    await this.db.update(accounts).set({ restPoint: point }).where(eq(accounts.id, accountId));
  }

  async skills(accountId: string) {
    const [a] = await this.db.select({ skills: accounts.skills, title: accounts.title }).from(accounts).where(eq(accounts.id, accountId));
    return { xp: parseSkills(a?.skills), title: a?.title ?? "" };
  }

  async saveSkills(accountId: string, xp: Record<string, number>) {
    await this.db.update(accounts).set({ skills: JSON.stringify(xp) }).where(eq(accounts.id, accountId));
  }

  async setTitle(accountId: string, title: string) {
    await this.db.update(accounts).set({ title }).where(eq(accounts.id, accountId));
  }

  async spend(accountId: string, amount: number, reason: string): Promise<CoinResult> {
    if (!Number.isInteger(amount) || amount <= 0) return "empty";
    return this.db.transaction(async (tx) => {
      const [a] = await tx.select().from(accounts).where(eq(accounts.id, accountId)).for("update");
      if (!a || a.coins < amount) return "poor";
      const coins = a.coins - amount;
      await tx.update(accounts).set({ coins }).where(eq(accounts.id, accountId));
      await tx.insert(economyLog).values({ accountId, coinsDelta: -amount, chestDelta: 0, coinsAfter: coins, chestAfter: a.chestCoins, reason });
      return "ok";
    });
  }

  async reward(accountId: string, amount: number, reason: string): Promise<number | null> {
    if (!Number.isInteger(amount) || amount <= 0 || amount > MAX_REWARD) return null;
    return this.db.transaction(async (tx) => {
      const [a] = await tx.select().from(accounts).where(eq(accounts.id, accountId)).for("update");
      if (!a) return null;
      const coins = a.coins + amount;
      await tx.update(accounts).set({ coins }).where(eq(accounts.id, accountId));
      await tx.insert(economyLog).values({ accountId, coinsDelta: amount, chestDelta: 0, coinsAfter: coins, chestAfter: a.chestCoins, reason });
      return coins;
    });
  }

  // ---------- items ----------
  async inventory(accountId: string): Promise<ItemView[]> {
    const rows = await this.db.select().from(items).where(eq(items.accountId, accountId));
    return rows.map(toView);
  }

  async starterKit(accountId: string): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const [a] = await tx.select().from(accounts).where(eq(accounts.id, accountId)).for("update");
      if (!a || a.kit >= KIT_VERSION) return false;
      const have = (await tx.select().from(items).where(eq(items.accountId, accountId))).map(toView);
      for (const k of planKit(have, a.kit)) {
        const id = randomUUID();
        await tx.insert(items).values({ id, accountId, ...k });
        await tx.insert(itemLog).values({ accountId, itemId: id, def: k.def, qtyDelta: k.qty, reason: "starter_kit" });
      }
      await tx.update(accounts).set({ kit: KIT_VERSION }).where(eq(accounts.id, accountId));
      return true;
    });
  }

  async grantItems(accountId: string, grants: Grant[], reason: string) {
    return this.db.transaction(async (tx) => {
      const [a] = await tx.select().from(accounts).where(eq(accounts.id, accountId)).for("update");
      if (!a) return { given: [], lost: grants };
      const have = (await tx.select().from(items).where(eq(items.accountId, accountId))).map(toView);
      const plan = planGrant(have, grants);
      const given: Grant[] = [];
      for (const g of plan.grow) {
        await tx.update(items).set({ qty: g.qty }).where(and(eq(items.id, g.id), eq(items.accountId, accountId)));
        await tx.insert(itemLog).values({ accountId, itemId: g.id, def: g.def, qtyDelta: g.add, reason });
        given.push({ def: g.def, qty: g.add });
      }
      for (const c of plan.create) {
        const id = randomUUID();
        await tx.insert(items).values({ id, accountId, def: c.def, qty: c.qty, dur: c.dur, place: c.place, quality: c.quality ?? 1, maker: c.maker ?? "" });
        await tx.insert(itemLog).values({ accountId, itemId: id, def: c.def, qtyDelta: c.qty, reason });
        given.push({ def: c.def, qty: c.qty });
      }
      return { given, lost: plan.lost };
    });
  }

  async moveItem(accountId: string, itemId: string, to: number | EquipSlot): Promise<MoveResult> {
    return this.db.transaction(async (tx) => {
      await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, accountId)).for("update");
      const have = (await tx.select().from(items).where(eq(items.accountId, accountId))).map(toView);
      const plan = planMove(have, itemId, to);
      for (const c of plan.changes) {
        const row = have.find((i) => i.id === c.id)!;
        if (c.delete) {
          await tx.delete(items).where(and(eq(items.id, c.id), eq(items.accountId, accountId)));
          await tx.insert(itemLog).values({ accountId, itemId: c.id, def: row.def, qtyDelta: -row.qty, reason: "merged" });
          continue;
        }
        const set: { place?: string; qty?: number } = {};
        if (c.place !== undefined) set.place = c.place;
        if (c.qty !== undefined) set.qty = c.qty;
        await tx.update(items).set(set).where(and(eq(items.id, c.id), eq(items.accountId, accountId)));
        if (c.qty !== undefined) await tx.insert(itemLog).values({ accountId, itemId: c.id, def: row.def, qtyDelta: c.qty - row.qty, reason: "merged" });
      }
      return plan.result;
    });
  }

  async discardItem(accountId: string, itemId: string, qty: number): Promise<DiscardResult> {
    if (!Number.isInteger(qty) || qty <= 0) return "too many";
    return this.db.transaction(async (tx) => {
      await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, accountId)).for("update");
      const [row] = await tx.select().from(items).where(and(eq(items.id, itemId), eq(items.accountId, accountId))).for("update");
      if (!row || !isHeld(row.place)) return "missing";
      if (qty > row.qty) return "too many";
      if (qty === row.qty) await tx.delete(items).where(eq(items.id, itemId));
      else await tx.update(items).set({ qty: row.qty - qty }).where(eq(items.id, itemId));
      await tx.insert(itemLog).values({ accountId, itemId, def: row.def, qtyDelta: -qty, reason: "discarded" });
      return "ok";
    });
  }

  async repairItem(accountId: string, itemId: string): Promise<RepairResult> {
    return this.db.transaction(async (tx) => {
      const [a] = await tx.select().from(accounts).where(eq(accounts.id, accountId)).for("update");
      const [row] = await tx.select().from(items).where(and(eq(items.id, itemId), eq(items.accountId, accountId))).for("update");
      const def = row ? ITEMS[row.def] : undefined;
      if (!a || !row || !def || !isHeld(row.place)) return { result: "missing" as const, cost: 0 };
      const cost = repairCost(def, row.dur, row.quality);
      if (cost <= 0) return { result: "fine" as const, cost: 0 };
      if (a.coins < cost) return { result: "poor" as const, cost };
      await tx.update(accounts).set({ coins: a.coins - cost }).where(eq(accounts.id, accountId));
      await tx.insert(economyLog).values({ accountId, coinsDelta: -cost, chestDelta: 0, coinsAfter: a.coins - cost, chestAfter: a.chestCoins, reason: `repair:${row.def}` });
      await tx.update(items).set({ dur: maxDurability(def, row.quality) }).where(eq(items.id, itemId));
      return { result: "ok" as const, cost };
    });
  }

  async wearItems(accountId: string, wear: Record<string, number>) {
    for (const [id, dur] of Object.entries(wear)) {
      if (!Number.isInteger(dur) || dur < 0) continue;
      await this.db
        .update(items)
        .set({ dur: sql`LEAST(${items.dur}, ${dur})` })
        .where(and(eq(items.id, id), eq(items.accountId, accountId)));
    }
  }

  async itemLog(accountId: string): Promise<ItemLogEntry[]> {
    return this.db.select().from(itemLog).where(eq(itemLog.accountId, accountId)).orderBy(itemLog.id);
  }

  async consumeItem(accountId: string, itemId: string, allowed: (def: string) => boolean, reason: string, into?: string): Promise<ConsumeResult> {
    return this.db.transaction(async (tx) => {
      await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, accountId)).for("update");
      const have = (await tx.select().from(items).where(eq(items.accountId, accountId))).map(toView);
      const row = have.find((i) => i.id === itemId);
      if (!row || !isBagPlace(row.place)) return { result: "missing" as const, def: "" };
      if (!allowed(row.def)) return { result: "wrong" as const, def: row.def };
      const after = row.qty > 1 ? have.map((i) => (i.id === itemId ? { ...i, qty: i.qty - 1 } : i)) : have.filter((i) => i.id !== itemId);
      const plan = into ? planGrant(after, [{ def: into, qty: 1 }]) : null;
      if (plan && plan.lost.length) return { result: "full" as const, def: row.def };
      if (row.qty > 1) await tx.update(items).set({ qty: row.qty - 1 }).where(eq(items.id, itemId));
      else await tx.delete(items).where(eq(items.id, itemId));
      await tx.insert(itemLog).values({ accountId, itemId, def: row.def, qtyDelta: -1, reason });
      for (const g of plan?.grow ?? []) {
        await tx.update(items).set({ qty: g.qty }).where(and(eq(items.id, g.id), eq(items.accountId, accountId)));
        await tx.insert(itemLog).values({ accountId, itemId: g.id, def: g.def, qtyDelta: g.add, reason });
      }
      for (const c of plan?.create ?? []) {
        const id = randomUUID();
        await tx.insert(items).values({ id, accountId, ...c });
        await tx.insert(itemLog).values({ accountId, itemId: id, def: c.def, qtyDelta: c.qty, reason });
      }
      return { result: "ok" as const, def: row.def };
    });
  }

  async exchange(accountId: string, req: ExchangeRequest): Promise<ExchangeResult> {
    const coins = req.coins ?? 0;
    if (!Number.isInteger(coins) || Math.abs(coins) > MAX_REWARD) return "poor";
    return this.db.transaction(async (tx) => {
      const [a] = await tx.select().from(accounts).where(eq(accounts.id, accountId)).for("update");
      if (!a) return "missing" as const;
      if (a.coins + coins < 0) return "poor" as const;
      const have = (await tx.select().from(items).where(eq(items.accountId, accountId))).map(toView);
      const plan = planExchange(have, req);
      if (plan.result !== "ok") return plan.result;
      for (const s of plan.shrink) {
        if (s.qty <= 0) await tx.delete(items).where(and(eq(items.id, s.id), eq(items.accountId, accountId)));
        else await tx.update(items).set({ qty: s.qty }).where(and(eq(items.id, s.id), eq(items.accountId, accountId)));
        await tx.insert(itemLog).values({ accountId, itemId: s.id, def: s.def, qtyDelta: s.delta, reason: req.reason });
      }
      for (const g of plan.grant.grow) {
        await tx.update(items).set({ qty: g.qty }).where(and(eq(items.id, g.id), eq(items.accountId, accountId)));
        await tx.insert(itemLog).values({ accountId, itemId: g.id, def: g.def, qtyDelta: g.add, reason: req.reason });
      }
      for (const c of plan.grant.create) {
        const id = randomUUID();
        await tx.insert(items).values({ id, accountId, ...c });
        await tx.insert(itemLog).values({ accountId, itemId: id, def: c.def, qtyDelta: c.qty, reason: req.reason });
      }
      if (coins) {
        await tx.update(accounts).set({ coins: a.coins + coins }).where(eq(accounts.id, accountId));
        await tx.insert(economyLog).values({ accountId, coinsDelta: coins, chestDelta: 0, coinsAfter: a.coins + coins, chestAfter: a.chestCoins, reason: req.reason });
      }
      return "ok" as const;
    });
  }

  // ---------- trading (task 3.1) ----------
  /** Lock accounts in id order (two trades at once can never deadlock). */
  private async lockAccounts(tx: Db, ids: string[]): Promise<Map<string, Account>> {
    const out = new Map<string, Account>();
    for (const id of [...new Set(ids)].sort()) {
      const [a] = await tx.select().from(accounts).where(eq(accounts.id, id)).for("update");
      if (a) out.set(id, a);
    }
    return out;
  }

  private async ownedLocked(tx: Db, accountId: string): Promise<ItemView[]> {
    return (await tx.select().from(items).where(eq(items.accountId, accountId)).for("update")).map(toView);
  }

  private async applyPlan(tx: Db, plan: TradePlan, accts: Map<string, Account>) {
    for (const op of plan.ops) {
      if (op.k === "move") await tx.update(items).set({ accountId: op.to, place: op.place }).where(eq(items.id, op.id));
      else if (op.k === "qty") await tx.update(items).set({ qty: op.qty }).where(eq(items.id, op.id));
      else await tx.insert(items).values({ id: op.id, accountId: op.accountId, def: op.def, qty: op.qty, dur: op.dur, place: op.place });
    }
    for (const l of plan.itemLog) await tx.insert(itemLog).values(l);
    for (const c of plan.coins) {
      const a = accts.get(c.accountId)!;
      a.coins += c.delta;
      await tx.update(accounts).set({ coins: a.coins }).where(eq(accounts.id, a.id));
      await tx.insert(economyLog).values({ accountId: a.id, coinsDelta: c.delta, chestDelta: 0, coinsAfter: a.coins, chestAfter: a.chestCoins, reason: c.reason });
    }
  }

  async trade(a: { id: string; offer: Offer }, b: { id: string; offer: Offer }): Promise<TradeResult> {
    if (a.id === b.id) return "missing";
    return this.db.transaction(async (tx) => {
      const accts = await this.lockAccounts(tx, [a.id, b.id]);
      const A = accts.get(a.id);
      const B = accts.get(b.id);
      if (!A || !B) return "missing";
      const r = planTrade(
        { id: a.id, coins: A.coins, items: await this.ownedLocked(tx, a.id), offer: a.offer },
        { id: b.id, coins: B.coins, items: await this.ownedLocked(tx, b.id), offer: b.offer },
      );
      if (!("plan" in r)) return r.result;
      await this.applyPlan(tx, r.plan, accts);
      return "ok";
    });
  }

  async marketView(accountId: string, now: number): Promise<MarketView> {
    const ls = await this.db.select().from(marketListings).orderBy(desc(marketListings.id)).limit(300);
    const os = await this.db.select().from(marketOrders).orderBy(desc(marketOrders.id)).limit(300);
    const parcels = await this.db.select().from(items).where(and(eq(items.accountId, accountId), eq(items.place, PARCEL_PLACE)));
    return marketViewOf(ls.map(listingRecord), os.map(orderRecord), parcels.map(toView), accountId, now);
  }

  async listItem(accountId: string, sellerName: string, itemId: string, price: number, now: number, stall?: StallListing): Promise<ListResult> {
    return this.db.transaction(async (tx) => {
      const accts = await this.lockAccounts(tx, [accountId]);
      const a = accts.get(accountId);
      if (!a) return "missing";
      const where = stall ? eq(marketListings.stall, stall.id) : and(eq(marketListings.sellerId, accountId), eq(marketListings.stall, ""));
      const mine = await tx.select({ id: marketListings.id }).from(marketListings).where(where);
      if (mine.length >= (stall ? stall.slots : MAX_LISTINGS)) return "too many";
      const have = await this.ownedLocked(tx, accountId);
      const r = planList(accountId, a.coins, have, itemId, stall ? 0 : listingFee(price));
      if (!("plan" in r)) return r.result;
      const item = have.find((i) => i.id === itemId)!;
      await this.applyPlan(tx, r.plan, accts);
      await tx.insert(marketListings).values({
        sellerId: accountId, sellerName, itemId, def: item.def, qty: item.qty, dur: item.dur, quality: item.quality ?? 1, price,
        expiresAt: new Date(stall ? stall.until : now + LISTING_MS), stall: stall?.id ?? "",
      });
      return "ok";
    });
  }

  async buyListing(buyerId: string, listingId: number, price: number, now: number, stall = ""): Promise<BuyResult> {
    return this.db.transaction(async (tx) => {
      const [first] = await tx.select().from(marketListings).where(eq(marketListings.id, listingId));
      if (!first) return "gone";
      const accts = await this.lockAccounts(tx, [buyerId, first.sellerId]);
      const [l] = await tx.select().from(marketListings).where(eq(marketListings.id, listingId)).for("update");
      const buyer = accts.get(buyerId);
      if (!l || !buyer || !accts.has(l.sellerId) || l.stall !== stall) return "gone";
      if (l.price !== price) return "changed";
      const [row] = await tx.select().from(items).where(eq(items.id, l.itemId)).for("update");
      const item = row ? { ...toView(row), accountId: row.accountId } : undefined;
      const r = planBuy(listingRecord(l), item, buyerId, buyer.coins, await this.ownedLocked(tx, buyerId), now);
      if (!("plan" in r)) return r.result;
      await this.applyPlan(tx, r.plan, accts);
      await tx.delete(marketListings).where(eq(marketListings.id, listingId));
      return "ok";
    });
  }

  async cancelListing(accountId: string, listingId: number): Promise<"ok" | "gone" | "full"> {
    return this.db.transaction(async (tx) => {
      const accts = await this.lockAccounts(tx, [accountId]);
      const [l] = await tx.select().from(marketListings).where(and(eq(marketListings.id, listingId), eq(marketListings.sellerId, accountId))).for("update");
      if (!l || !accts.has(accountId)) return "gone";
      const { plan, left } = planCollect(accountId, await this.ownedLocked(tx, accountId), [l.itemId], `market_cancel:${l.id}`);
      if (left) return "full";
      await this.applyPlan(tx, plan, accts);
      await tx.delete(marketListings).where(eq(marketListings.id, listingId));
      return "ok";
    });
  }

  async stallListings(stall: string) {
    const ls = await this.db.select().from(marketListings).where(eq(marketListings.stall, stall)).orderBy(marketListings.id);
    return ls.map(listingRecord);
  }

  async expireStall(stall: string, now: number) {
    await this.db.update(marketListings).set({ expiresAt: new Date(now) }).where(and(eq(marketListings.stall, stall), sql`${marketListings.expiresAt} > ${new Date(now).toISOString()}`));
  }

  async treasury(realm: string, limit: number) {
    const [t] = await this.db.select().from(treasury).where(eq(treasury.realm, realm));
    const log = await this.db.select().from(treasuryLog).where(eq(treasuryLog.realm, realm)).orderBy(desc(treasuryLog.id)).limit(limit);
    return { coins: t?.coins ?? 0, log: log.map((l) => ({ at: l.createdAt.getTime(), delta: l.delta, reason: l.reason, accountId: l.accountId })) };
  }

  async treasuryAdd(realm: string, delta: number, reason: string, accountId = "") {
    if (!Number.isInteger(delta) || delta === 0) return null;
    return this.db.transaction(async (tx) => {
      await tx.insert(treasury).values({ realm, coins: 0 }).onConflictDoNothing();
      const [t] = await tx.select().from(treasury).where(eq(treasury.realm, realm)).for("update");
      const after = (t?.coins ?? 0) + delta;
      if (after < 0) return null;
      await tx.update(treasury).set({ coins: after }).where(eq(treasury.realm, realm));
      await tx.insert(treasuryLog).values({ realm, accountId, delta, after, reason: reason.slice(0, 80) });
      return after;
    });
  }

  async treasuryPay(realm: string, accountId: string, coins: number, reason: string): Promise<"ok" | "poor" | "missing"> {
    if (!Number.isInteger(coins) || coins <= 0) return "poor";
    return this.db.transaction(async (tx) => {
      const [a] = await tx.select().from(accounts).where(eq(accounts.id, accountId)).for("update");
      if (!a) return "missing";
      await tx.insert(treasury).values({ realm, coins: 0 }).onConflictDoNothing();
      const [t] = await tx.select().from(treasury).where(eq(treasury.realm, realm)).for("update");
      if (!t || t.coins < coins) return "poor";
      await tx.update(treasury).set({ coins: t.coins - coins }).where(eq(treasury.realm, realm));
      await tx.insert(treasuryLog).values({ realm, accountId, delta: -coins, after: t.coins - coins, reason: reason.slice(0, 80) });
      await tx.update(accounts).set({ coins: a.coins + coins }).where(eq(accounts.id, accountId));
      await tx.insert(economyLog).values({ accountId, coinsDelta: coins, chestDelta: 0, coinsAfter: a.coins + coins, chestAfter: a.chestCoins, reason: `treasury:${reason}`.slice(0, 80) });
      return "ok";
    });
  }

  async treasuryOut(realm: string, prefix: string, sinceMs: number) {
    const [r] = await this.db
      .select({ n: sql<number>`coalesce(sum(-${treasuryLog.delta}), 0)` })
      .from(treasuryLog)
      .where(and(eq(treasuryLog.realm, realm), sql`${treasuryLog.delta} < 0`, sql`starts_with(${treasuryLog.reason}, ${prefix})`, sql`${treasuryLog.createdAt} >= ${new Date(sinceMs).toISOString()}`));
    return Number(r?.n ?? 0);
  }

  async postOrder(accountId: string, buyerName: string, def: string, qty: number, price: number, now: number): Promise<PostResult> {
    const total = qty * price;
    const fee = listingFee(total);
    if (!ITEMS[def] || !Number.isInteger(total) || total <= 0) return "poor";
    return this.db.transaction(async (tx) => {
      const accts = await this.lockAccounts(tx, [accountId]);
      const a = accts.get(accountId);
      if (!a || a.coins < total + fee) return "poor";
      const mine = await tx.select({ id: marketOrders.id }).from(marketOrders).where(eq(marketOrders.buyerId, accountId));
      if (mine.length >= MAX_ORDERS) return "too many";
      const [o] = await tx.insert(marketOrders).values({ buyerId: accountId, buyerName, def, qty, price, expiresAt: new Date(now + ORDER_MS) }).returning();
      await this.applyPlan(tx, { ops: [], itemLog: [], coins: [{ accountId, delta: -total, reason: `order_hold:${o!.id}` }, { accountId, delta: -fee, reason: `order_fee:${o!.id}` }] }, accts);
      return "ok";
    });
  }

  async fillOrder(sellerId: string, orderId: number, qty: number, now: number) {
    return this.db.transaction(async (tx) => {
      const none = (result: FillResult) => ({ result, n: 0, coins: 0 });
      const [first] = await tx.select().from(marketOrders).where(eq(marketOrders.id, orderId));
      if (!first) return none("gone");
      const accts = await this.lockAccounts(tx, [sellerId, first.buyerId]);
      const [o] = await tx.select().from(marketOrders).where(eq(marketOrders.id, orderId)).for("update");
      if (!o || !accts.has(sellerId) || !accts.has(o.buyerId)) return none("gone");
      const r = planFill(orderRecord(o), sellerId, await this.ownedLocked(tx, sellerId), qty, now);
      if (r.result !== "ok") return none(r.result);
      const n = Math.min(qty, o.qty);
      await this.applyPlan(tx, r.plan, accts);
      if (o.qty - n <= 0) await tx.delete(marketOrders).where(eq(marketOrders.id, orderId));
      else await tx.update(marketOrders).set({ qty: o.qty - n }).where(eq(marketOrders.id, orderId));
      return { result: "ok" as const, n, coins: sellerGets(n * o.price), tax: salesTax(n * o.price) };
    });
  }

  async cancelOrder(accountId: string, orderId: number): Promise<"ok" | "gone"> {
    return this.db.transaction(async (tx) => {
      const accts = await this.lockAccounts(tx, [accountId]);
      const [o] = await tx.select().from(marketOrders).where(and(eq(marketOrders.id, orderId), eq(marketOrders.buyerId, accountId))).for("update");
      if (!o || !accts.has(accountId)) return "gone";
      const refund = o.qty * o.price;
      if (refund > 0) await this.applyPlan(tx, { ops: [], itemLog: [], coins: [{ accountId, delta: refund, reason: `order_refund:${o.id}` }] }, accts);
      await tx.delete(marketOrders).where(eq(marketOrders.id, orderId));
      return "ok";
    });
  }

  async rearrange<R extends string>(accountId: string, planner: (have: ItemView[]) => PlanResult<R>): Promise<"ok" | R | "missing"> {
    return this.db.transaction(async (tx) => {
      const accts = await this.lockAccounts(tx, [accountId]);
      if (!accts.has(accountId)) return "missing" as const;
      const r = planner(await this.ownedLocked(tx, accountId));
      if (!("plan" in r)) return r.result;
      await this.applyPlan(tx, r.plan, accts);
      return "ok" as const;
    });
  }

  async collectParcels(accountId: string) {
    return this.db.transaction(async (tx) => {
      const accts = await this.lockAccounts(tx, [accountId]);
      if (!accts.has(accountId)) return { moved: 0, left: 0 };
      const have = await this.ownedLocked(tx, accountId);
      const ids = have.filter((i) => i.place === PARCEL_PLACE).map((i) => i.id);
      const { plan, left } = planCollect(accountId, have, ids, "parcel");
      await this.applyPlan(tx, plan, accts);
      return { moved: plan.ops.length, left };
    });
  }

  async expireMarket(now: number): Promise<number> {
    const at = new Date(now);
    let n = 0;
    const ls = await this.db.select().from(marketListings).where(sql`${marketListings.expiresAt} <= ${at.toISOString()}`).limit(100);
    for (const first of ls) {
      await this.db.transaction(async (tx) => {
        const accts = await this.lockAccounts(tx, [first.sellerId]);
        const [l] = await tx.select().from(marketListings).where(eq(marketListings.id, first.id)).for("update");
        if (!l || l.expiresAt.getTime() > now) return;
        const [row] = await tx.select().from(items).where(eq(items.id, l.itemId)).for("update");
        const plan: TradePlan = { ops: [], itemLog: [], coins: [] };
        if (row && row.accountId === l.sellerId && row.place === MARKET_PLACE) {
          plan.ops.push({ k: "move", id: row.id, to: l.sellerId, place: PARCEL_PLACE });
          plan.itemLog.push({ accountId: l.sellerId, itemId: row.id, def: row.def, qtyDelta: 0, reason: `market_expired:${l.id}` });
        }
        await this.applyPlan(tx, plan, accts);
        await tx.delete(marketListings).where(eq(marketListings.id, l.id));
        n++;
      });
    }
    const os = await this.db.select().from(marketOrders).where(sql`${marketOrders.expiresAt} <= ${at.toISOString()}`).limit(100);
    for (const first of os) {
      await this.db.transaction(async (tx) => {
        const accts = await this.lockAccounts(tx, [first.buyerId]);
        const [o] = await tx.select().from(marketOrders).where(eq(marketOrders.id, first.id)).for("update");
        if (!o || o.expiresAt.getTime() > now || !accts.has(o.buyerId)) return;
        const refund = o.qty * o.price;
        if (refund > 0) await this.applyPlan(tx, { ops: [], itemLog: [], coins: [{ accountId: o.buyerId, delta: refund, reason: `order_expired:${o.id}` }] }, accts);
        await tx.delete(marketOrders).where(eq(marketOrders.id, o.id));
        n++;
      });
    }
    return n;
  }

  async earnings(accountId: string, prefix: string, sinceMs: number): Promise<number> {
    const [row] = await this.db
      .select({ total: sql<string>`coalesce(sum(${economyLog.coinsDelta}), 0)` })
      .from(economyLog)
      .where(and(eq(economyLog.accountId, accountId), sql`starts_with(${economyLog.reason}, ${prefix})`, sql`${economyLog.createdAt} >= ${new Date(sinceMs).toISOString()}`));
    return Number(row?.total ?? 0);
  }

  async countLog(accountId: string, prefix: string): Promise<number> {
    const [row] = await this.db
      .select({ n: sql<string>`count(*)` })
      .from(economyLog)
      .where(and(eq(economyLog.accountId, accountId), sql`starts_with(${economyLog.reason}, ${prefix})`));
    return Number(row?.n ?? 0);
  }

  async vendorEarnings(accountId: string, sinceMs: number): Promise<number> {
    const [row] = await this.db
      .select({ total: sql<string>`coalesce(sum(${economyLog.coinsDelta}), 0)` })
      .from(economyLog)
      .where(and(eq(economyLog.accountId, accountId), sql`${economyLog.reason} like 'sell:%'`, sql`${economyLog.createdAt} >= ${new Date(sinceMs).toISOString()}`));
    return Number(row?.total ?? 0);
  }

  async needs(accountId: string): Promise<Needs | null> {
    const [a] = await this.db.select({ needs: accounts.needs }).from(accounts).where(eq(accounts.id, accountId));
    return parseNeeds(a?.needs);
  }

  async saveNeeds(accountId: string, needs: Needs) {
    await this.db.update(accounts).set({ needs: JSON.stringify(needs) }).where(eq(accounts.id, accountId));
  }

  async journal(accountId: string): Promise<string> {
    const [a] = await this.db.select({ journal: accounts.journal }).from(accounts).where(eq(accounts.id, accountId));
    return a?.journal ?? "";
  }

  async saveJournal(accountId: string, json: string) {
    await this.db.update(accounts).set({ journal: json }).where(eq(accounts.id, accountId));
  }

  async reputation(accountId: string): Promise<string> {
    const [a] = await this.db.select({ reputation: accounts.reputation }).from(accounts).where(eq(accounts.id, accountId));
    return a?.reputation ?? "";
  }

  async saveReputation(accountId: string, json: string) {
    await this.db.update(accounts).set({ reputation: json }).where(eq(accounts.id, accountId));
  }

  async law(accountId: string): Promise<string> {
    const [a] = await this.db.select({ law: accounts.law }).from(accounts).where(eq(accounts.id, accountId));
    return a?.law ?? "";
  }

  async lastPlace(accountId: string): Promise<string> {
    const [a] = await this.db.select({ p: accounts.lastPlace }).from(accounts).where(eq(accounts.id, accountId));
    return a?.p ?? "";
  }

  async saveLastPlace(accountId: string, place: string) {
    await this.db.update(accounts).set({ lastPlace: place.slice(0, 200) }).where(eq(accounts.id, accountId));
  }

  async romance(accountId: string): Promise<string> {
    const [a] = await this.db.select({ r: accounts.romance }).from(accounts).where(eq(accounts.id, accountId));
    return a?.r ?? "";
  }

  async saveRomance(accountId: string, json: string) {
    await this.db.update(accounts).set({ romance: json.slice(0, 20_000) }).where(eq(accounts.id, accountId));
  }

  async family(accountId: string): Promise<string> {
    const [a] = await this.db.select({ f: accounts.family }).from(accounts).where(eq(accounts.id, accountId));
    return a?.f ?? "";
  }

  async retire(accountId: string, input: LegacyInput, minMs: number) {
    try {
      return await this.db.transaction(async (tx) => {
        const [a] = await tx.select().from(accounts).where(eq(accounts.id, accountId)).for("update");
        if (!a) return { ok: false as const, why: "missing" as const };
        const plan = planLegacy({ ...a, createdAt: a.createdAt.getTime() }, input, minMs);
        if (!plan.ok) return plan;
        await tx.update(accounts).set(plan.set).where(eq(accounts.id, accountId));
        if (plan.tax) {
          await tx.insert(economyLog).values({
            accountId, coinsDelta: plan.set.coins - a.coins, chestDelta: plan.set.chestCoins - a.chestCoins,
            coinsAfter: plan.set.coins, chestAfter: plan.set.chestCoins, reason: "inheritance_tax",
          });
        }
        return plan;
      });
    } catch (err) {
      if (isUniqueViolation(err)) return { ok: false as const, why: "name taken" as const };
      throw err;
    }
  }

  async families(limit: number) {
    const rows = await this.db
      .select({ name: accounts.name, dob: accounts.dob, family: accounts.family })
      .from(accounts)
      .where(sql`${accounts.family} like '%"line":[{%'`)
      .limit(limit);
    return rows;
  }

  async saveFamily(accountId: string, json: string) {
    await this.db.update(accounts).set({ family: json.slice(0, 10_000) }).where(eq(accounts.id, accountId));
  }

  async meta(key: string) {
    const [r] = await this.db.select().from(meta).where(eq(meta.key, key));
    return r?.value ?? "";
  }

  async saveMeta(key: string, value: string) {
    const v = value.slice(0, 50_000);
    await this.db.insert(meta).values({ key, value: v }).onConflictDoUpdate({ target: meta.key, set: { value: v } });
  }

  async addNews(kind: string, text: string) {
    await this.db.insert(news).values({ kind: kind.slice(0, 20), text: text.slice(0, 300) });
  }

  async news(limit: number): Promise<NewsRecord[]> {
    const rows = await this.db.select().from(news).orderBy(desc(news.id)).limit(Math.min(Math.max(1, limit), 200));
    return rows.map((r) => ({ at: r.at.getTime(), kind: r.kind, text: r.text }));
  }

  async claimFirst(key: string) {
    const rows = await this.db.insert(firsts).values({ key: key.slice(0, 80) }).onConflictDoNothing().returning({ key: firsts.key });
    return rows.length > 0;
  }

  async topBounties(limit: number) {
    const rows = await this.db
      .select({ accountId: bounties.targetId, name: accounts.name, dob: accounts.dob, coins: sql<number>`sum(${bounties.coins})::int` })
      .from(bounties)
      .innerJoin(accounts, eq(accounts.id, bounties.targetId))
      .groupBy(bounties.targetId, accounts.name, accounts.dob)
      .orderBy(desc(sql`sum(${bounties.coins})`))
      .limit(Math.min(Math.max(1, limit), 100));
    return rows.map((r) => ({ ...r, coins: Number(r.coins) }));
  }

  async giveAway(accountId: string, itemId: string, reason: string) {
    return this.db.transaction(async (tx) => {
      await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, accountId)).for("update");
      const [row] = await tx.select().from(items).where(and(eq(items.id, itemId), eq(items.accountId, accountId))).for("update");
      if (!row || !isBagPlace(row.place)) return { result: "missing" as const };
      if (row.qty <= 1) await tx.delete(items).where(eq(items.id, itemId));
      else await tx.update(items).set({ qty: row.qty - 1 }).where(eq(items.id, itemId));
      await tx.insert(itemLog).values({ accountId, itemId, def: row.def, qtyDelta: -1, reason: reason.slice(0, 40) });
      return { result: "ok" as const, def: row.def };
    });
  }

  async takeOne(accountId: string, def: string, reason: string) {
    const rows = await this.db.select({ id: items.id, place: items.place }).from(items).where(and(eq(items.accountId, accountId), eq(items.def, def)));
    const row = rows.find((r) => isBagPlace(r.place));
    if (!row) return false;
    return (await this.giveAway(accountId, row.id, reason)).result === "ok";
  }

  // ------------------------------------------------------------------ friends and bonds (task 3.7b)
  async bondsOf(accountId: string): Promise<BondRecord[]> {
    const rows = await this.db.select().from(bonds).where(or(eq(bonds.a, accountId), eq(bonds.b, accountId)));
    const out: BondRecord[] = [];
    for (const r of rows) {
      const otherId = r.a === accountId ? r.b : r.a;
      const [o] = await this.db.select({ name: accounts.name, dob: accounts.dob }).from(accounts).where(eq(accounts.id, otherId));
      if (!o) continue;
      out.push({ otherId, otherName: o.name, otherDob: o.dob, friendSince: r.friendSince.getTime(), kind: r.kind as BondKind | "", kindSince: r.kindSince?.getTime() ?? 0 });
    }
    return out;
  }

  async addFriend(x: string, y: string, max: number, now: number) {
    if (x === y) return "missing" as const;
    const { a, b } = pair(x, y);
    return this.db.transaction(async (tx) => {
      const accts = await this.lockAccounts(tx, [a, b]);
      if (accts.size < 2) return "missing" as const;
      const [has] = await tx.select().from(bonds).where(and(eq(bonds.a, a), eq(bonds.b, b)));
      if (has) return "already" as const;
      for (const id of [a, b]) {
        const [c] = await tx.select({ n: sql<number>`count(*)::int` }).from(bonds).where(or(eq(bonds.a, id), eq(bonds.b, id)));
        if ((c?.n ?? 0) >= max) return "full" as const;
      }
      await tx.insert(bonds).values({ a, b, friendSince: new Date(now) });
      return "ok" as const;
    });
  }

  async removeFriend(x: string, y: string) {
    const { a, b } = pair(x, y);
    return this.db.transaction(async (tx) => {
      const [r] = await tx.select().from(bonds).where(and(eq(bonds.a, a), eq(bonds.b, b))).for("update");
      if (!r) return "missing" as const;
      if (r.kind === "married") return "married" as const;
      await tx.delete(bonds).where(and(eq(bonds.a, a), eq(bonds.b, b)));
      return "ok" as const;
    });
  }

  async setBond(x: string, y: string, kind: BondKind, now: number, fee?: { payer: string; coins: number }): Promise<SetBondResult> {
    const { a, b } = pair(x, y);
    return this.db.transaction(async (tx) => {
      const accts = await this.lockAccounts(tx, [a, b]);
      const [r] = await tx.select().from(bonds).where(and(eq(bonds.a, a), eq(bonds.b, b))).for("update");
      if (!r || accts.size < 2) return "missing";
      if (r.kind) return "has bond";
      if (kind === "married") {
        const others = await tx
          .select({ a: bonds.a })
          .from(bonds)
          .where(and(eq(bonds.kind, "married"), or(eq(bonds.a, a), eq(bonds.b, a), eq(bonds.a, b), eq(bonds.b, b))));
        if (others.length) return "taken";
      }
      if (fee && fee.coins > 0) {
        const p = accts.get(fee.payer);
        if (!p || p.coins < fee.coins) return "poor";
        p.coins -= fee.coins;
        await tx.update(accounts).set({ coins: p.coins }).where(eq(accounts.id, p.id));
        await tx.insert(economyLog).values({ accountId: p.id, coinsDelta: -fee.coins, chestDelta: 0, coinsAfter: p.coins, chestAfter: p.chestCoins, reason: "wedding" });
      }
      await tx.update(bonds).set({ kind, kindSince: new Date(now) }).where(and(eq(bonds.a, a), eq(bonds.b, b)));
      return "ok";
    });
  }

  async endBond(x: string, y: string) {
    const { a, b } = pair(x, y);
    return this.db.transaction(async (tx) => {
      const accts = await this.lockAccounts(tx, [a, b]);
      const [r] = await tx.select().from(bonds).where(and(eq(bonds.a, a), eq(bonds.b, b))).for("update");
      if (!r || !r.kind) return { result: "missing" as const, items: 0, coins: 0 };
      let moved = 0;
      let coins = 0;
      if (r.kind === "married") {
        for (const [owner, other] of [[a, b], [b, a]] as const) {
          const [h] = await tx.select().from(houses).where(eq(houses.ownerId, owner)).for("update");
          if (!h) continue;
          const plan = planSplitChest(owner, await this.ownedLocked(tx, owner), other);
          await this.applyPlan(tx, plan, accts);
          moved += plan.ops.length;
          const half = Math.floor(h.strongbox / 2);
          if (half > 0) {
            await tx.update(houses).set({ strongbox: h.strongbox - half }).where(eq(houses.plot, h.plot));
            await tx.insert(houseLog).values({ plot: h.plot, accountId: owner, delta: -half, strongboxAfter: h.strongbox - half, reason: "divorce_split" });
            const o = accts.get(other)!;
            o.coins += half;
            await tx.update(accounts).set({ coins: o.coins }).where(eq(accounts.id, other));
            await tx.insert(economyLog).values({ accountId: other, coinsDelta: half, chestDelta: 0, coinsAfter: o.coins, chestAfter: o.chestCoins, reason: "divorce_split" });
            coins += half;
          }
        }
      }
      await tx.update(bonds).set({ kind: "", kindSince: null }).where(and(eq(bonds.a, a), eq(bonds.b, b)));
      return { result: "ok" as const, items: moved, coins };
    });
  }

  async spouseOf(accountId: string): Promise<string | null> {
    const [r] = await this.db.select().from(bonds).where(and(eq(bonds.kind, "married"), or(eq(bonds.a, accountId), eq(bonds.b, accountId))));
    return r ? (r.a === accountId ? r.b : r.a) : null;
  }

  async householdChestMove(ownerId: string, memberId: string, itemId: string, into: boolean) {
    const { a, b } = pair(ownerId, memberId);
    return this.db.transaction(async (tx) => {
      const [r] = await tx.select().from(bonds).where(and(eq(bonds.a, a), eq(bonds.b, b))).for("update");
      if (r?.kind !== "married" || ownerId === memberId) return "not married" as const;
      const accts = await this.lockAccounts(tx, [ownerId, memberId]);
      if (accts.size < 2) return "missing" as const;
      const mine = await this.ownedLocked(tx, memberId);
      const theirs = await this.ownedLocked(tx, ownerId);
      const res = into ? planHouseholdPut(memberId, mine, ownerId, theirs, itemId) : planHouseholdTake(memberId, mine, ownerId, theirs, itemId);
      if (!("plan" in res)) return res.result;
      await this.applyPlan(tx, res.plan, accts);
      return "ok" as const;
    });
  }

  async waystones(accountId: string): Promise<string[]> {
    const [a] = await this.db.select({ w: accounts.waystones }).from(accounts).where(eq(accounts.id, accountId));
    return a?.w ? a.w.split(",") : [];
  }

  async addWaystone(accountId: string, id: string): Promise<string[]> {
    return this.db.transaction(async (tx) => {
      const [a] = await tx.select({ w: accounts.waystones }).from(accounts).where(eq(accounts.id, accountId)).for("update");
      const list = a?.w ? a.w.split(",") : [];
      if (!a || list.includes(id)) return list;
      list.push(id);
      await tx.update(accounts).set({ waystones: list.join(",") }).where(eq(accounts.id, accountId));
      return list;
    });
  }

  async stable(accountId: string): Promise<string> {
    const [a] = await this.db.select({ s: accounts.stable }).from(accounts).where(eq(accounts.id, accountId));
    return a?.s ?? "";
  }

  async saveStable(accountId: string, json: string) {
    await this.db.update(accounts).set({ stable: json }).where(eq(accounts.id, accountId));
  }

  async buyMount(accountId: string, kind: MountKind, price: number) {
    if (!Number.isInteger(price) || price <= 0) return "empty" as const;
    return this.db.transaction(async (tx) => {
      const [a] = await tx.select().from(accounts).where(eq(accounts.id, accountId)).for("update");
      if (!a) return "empty" as const;
      const st = parseStable(a.stable);
      if (st.mounts.includes(kind)) return "owned" as const;
      if (a.coins < price) return "poor" as const;
      st.mounts.push(kind);
      const coins = a.coins - price;
      await tx.update(accounts).set({ coins, stable: JSON.stringify(st) }).where(eq(accounts.id, accountId));
      await tx.insert(economyLog).values({ accountId, coinsDelta: -price, chestDelta: 0, coinsAfter: coins, chestAfter: a.chestCoins, reason: `mount:${kind}` });
      return "ok" as const;
    });
  }

  async offerTreat(accountId: string, itemId: string, def: string, kin: KinRecord | null, max: number, reason: string) {
    return this.db.transaction(async (tx) => {
      const [a] = await tx.select().from(accounts).where(eq(accounts.id, accountId)).for("update");
      const [row] = await tx.select().from(items).where(and(eq(items.id, itemId), eq(items.accountId, accountId))).for("update");
      if (!a || !row || row.def !== def || !isHeld(row.place) || row.qty < 1) return "missing" as const;
      const st = parseStable(a.stable);
      if (kin && st.kin.length >= max) return "full" as const;
      if (row.qty === 1) await tx.delete(items).where(eq(items.id, itemId));
      else await tx.update(items).set({ qty: row.qty - 1 }).where(eq(items.id, itemId));
      await tx.insert(itemLog).values({ accountId, itemId, def, qtyDelta: -1, reason });
      if (kin) {
        st.kin.push(kin);
        await tx.update(accounts).set({ stable: JSON.stringify(st) }).where(eq(accounts.id, accountId));
      }
      return "ok" as const;
    });
  }

  async saveLaw(accountId: string, json: string) {
    await this.db.update(accounts).set({ law: json }).where(eq(accounts.id, accountId));
  }

  async postBounty(posterId: string, targetId: string, coins: number) {
    if (posterId === targetId) return "self" as const;
    if (!Number.isInteger(coins) || coins <= 0) return "poor" as const;
    return this.db.transaction(async (tx) => {
      const locked = await this.lockAccounts(tx, [posterId, targetId]);
      const poster = locked.get(posterId);
      if (!poster || !locked.get(targetId)) return "missing" as const;
      if (poster.coins < coins) return "poor" as const;
      const left = poster.coins - coins;
      await tx.update(accounts).set({ coins: left }).where(eq(accounts.id, posterId));
      await tx.insert(economyLog).values({ accountId: posterId, coinsDelta: -coins, chestDelta: 0, coinsAfter: left, chestAfter: poster.chestCoins, reason: "bounty_post" });
      await tx.insert(bounties).values({ targetId, posterId, coins });
      return "ok" as const;
    });
  }

  async bountyTotals(targetIds: string[]) {
    const out: Record<string, number> = {};
    if (!targetIds.length) return out;
    const rows = await this.db
      .select({ targetId: bounties.targetId, total: sql<number>`sum(${bounties.coins})::int` })
      .from(bounties)
      .where(or(...targetIds.map((id) => eq(bounties.targetId, id))))
      .groupBy(bounties.targetId);
    for (const r of rows) out[r.targetId] = Number(r.total);
    return out;
  }

  async claimBounties(targetId: string, claimerId: string) {
    if (targetId === claimerId) return 0;
    return this.db.transaction(async (tx) => {
      const locked = await this.lockAccounts(tx, [targetId, claimerId]);
      const claimer = locked.get(claimerId);
      if (!claimer) return 0;
      const rows = await tx.select().from(bounties).where(eq(bounties.targetId, targetId)).for("update");
      const total = rows.reduce((n, r) => n + r.coins, 0);
      if (total <= 0) return 0;
      await tx.delete(bounties).where(eq(bounties.targetId, targetId));
      const coins = claimer.coins + total;
      await tx.update(accounts).set({ coins }).where(eq(accounts.id, claimerId));
      await tx.insert(economyLog).values({ accountId: claimerId, coinsDelta: total, chestDelta: 0, coinsAfter: coins, chestAfter: claimer.chestCoins, reason: "bounty_claim" });
      return total;
    });
  }

  // ---------- houses (task 3.6b) ----------
  async houses(): Promise<HouseRecord[]> {
    const rows = await this.db.select({ h: houses, name: accounts.name }).from(houses).innerJoin(accounts, eq(accounts.id, houses.ownerId));
    return rows.map(({ h, name }) => ({ plot: h.plot, ownerId: h.ownerId, ownerName: name, access: h.access as HouseAccess, strongbox: h.strongbox, paidUntil: h.paidUntil.getTime(), dormant: h.dormant }));
  }

  async buyHouse(accountId: string, plot: number, price: number, paidUntil: number): Promise<HouseBuyResult> {
    try {
      return await this.db.transaction(async (tx) => {
        const [a] = await tx.select().from(accounts).where(eq(accounts.id, accountId)).for("update");
        if (!a) return "missing";
        const [taken] = await tx.select().from(houses).where(eq(houses.plot, plot)).for("update");
        if (taken) return "taken";
        const [mine] = await tx.select().from(houses).where(eq(houses.ownerId, accountId));
        if (mine) return "has one";
        if (a.coins < price) return "poor";
        const left = a.coins - price;
        await tx.update(accounts).set({ coins: left }).where(eq(accounts.id, accountId));
        await tx.insert(economyLog).values({ accountId, coinsDelta: -price, chestDelta: 0, coinsAfter: left, chestAfter: a.chestCoins, reason: `house_buy:${plot}` });
        await tx.insert(houses).values({ plot, ownerId: accountId, paidUntil: new Date(paidUntil) });
        await tx.insert(houseLog).values({ plot, accountId, delta: 0, strongboxAfter: 0, reason: "bought" });
        return "ok";
      });
    } catch (err) {
      if (isUniqueViolation(err)) return "taken";
      throw err;
    }
  }

  async setHouseAccess(accountId: string, access: HouseAccess) {
    const rows = await this.db.update(houses).set({ access }).where(eq(houses.ownerId, accountId)).returning({ plot: houses.plot });
    return rows.length > 0;
  }

  async strongbox(accountId: string, delta: number, max: number): Promise<StrongboxResult> {
    if (!Number.isInteger(delta) || delta === 0) return "empty";
    return this.db.transaction(async (tx) => {
      const [a] = await tx.select().from(accounts).where(eq(accounts.id, accountId)).for("update");
      const [h] = await tx.select().from(houses).where(eq(houses.ownerId, accountId)).for("update");
      if (!a || !h) return "none";
      if (delta > 0 && a.coins < delta) return "poor";
      if (delta > 0 && h.strongbox + delta > max) return "full";
      if (delta < 0 && h.strongbox < -delta) return "empty";
      const coins = a.coins - delta;
      const box = h.strongbox + delta;
      await tx.update(accounts).set({ coins }).where(eq(accounts.id, accountId));
      await tx.update(houses).set({ strongbox: box }).where(eq(houses.plot, h.plot));
      await tx.insert(economyLog).values({ accountId, coinsDelta: -delta, chestDelta: 0, coinsAfter: coins, chestAfter: a.chestCoins, reason: delta > 0 ? "strongbox_in" : "strongbox_out" });
      await tx.insert(houseLog).values({ plot: h.plot, accountId, delta, strongboxAfter: box, reason: delta > 0 ? "deposit" : "withdraw" });
      return "ok";
    });
  }

  async chargeUpkeep(plot: number, upkeep: number, now: number, weekMs: number) {
    return this.db.transaction(async (tx) => {
      const [h] = await tx.select().from(houses).where(eq(houses.plot, plot)).for("update");
      if (!h || h.dormant || h.paidUntil.getTime() > now) return "not due" as const;
      if (h.strongbox < upkeep) {
        await tx.update(houses).set({ dormant: true }).where(eq(houses.plot, plot));
        await tx.insert(houseLog).values({ plot, accountId: h.ownerId, delta: 0, strongboxAfter: h.strongbox, reason: "dormant" });
        return "dormant" as const;
      }
      const box = h.strongbox - upkeep;
      await tx.update(houses).set({ strongbox: box, paidUntil: new Date(h.paidUntil.getTime() + weekMs) }).where(eq(houses.plot, plot));
      await tx.insert(houseLog).values({ plot, accountId: h.ownerId, delta: -upkeep, strongboxAfter: box, reason: "upkeep" });
      return "paid" as const;
    });
  }

  async wakeHouse(accountId: string, upkeep: number, now: number, weekMs: number) {
    return this.db.transaction(async (tx) => {
      const [a] = await tx.select().from(accounts).where(eq(accounts.id, accountId)).for("update");
      const [h] = await tx.select().from(houses).where(eq(houses.ownerId, accountId)).for("update");
      if (!a || !h) return "none" as const;
      if (!h.dormant) return "awake" as const;
      if (a.coins < upkeep) return "poor" as const;
      const coins = a.coins - upkeep;
      await tx.update(accounts).set({ coins }).where(eq(accounts.id, accountId));
      await tx.update(houses).set({ dormant: false, paidUntil: new Date(now + weekMs) }).where(eq(houses.plot, h.plot));
      await tx.insert(economyLog).values({ accountId, coinsDelta: -upkeep, chestDelta: 0, coinsAfter: coins, chestAfter: a.chestCoins, reason: "house_wake" });
      await tx.insert(houseLog).values({ plot: h.plot, accountId, delta: 0, strongboxAfter: h.strongbox, reason: "woken" });
      return "ok" as const;
    });
  }

  async abandonHouse(accountId: string, refund: number) {
    return this.db.transaction(async (tx) => {
      const [a] = await tx.select().from(accounts).where(eq(accounts.id, accountId)).for("update");
      const [h] = await tx.select().from(houses).where(eq(houses.ownerId, accountId)).for("update");
      if (!a || !h) return null;
      const back = refund + h.strongbox;
      const coins = a.coins + back;
      await tx.update(accounts).set({ coins }).where(eq(accounts.id, accountId));
      await tx.delete(houses).where(eq(houses.plot, h.plot));
      await tx.insert(economyLog).values({ accountId, coinsDelta: back, chestDelta: 0, coinsAfter: coins, chestAfter: a.chestCoins, reason: `house_abandon:${h.plot}` });
      await tx.insert(houseLog).values({ plot: h.plot, accountId, delta: -h.strongbox, strongboxAfter: 0, reason: "abandoned" });
      return back;
    });
  }

  async releaseDormant(before: number) {
    const rows = await this.db.select().from(houses).where(and(eq(houses.dormant, true), sql`${houses.paidUntil} < ${new Date(before)}`));
    const freed: number[] = [];
    for (const h of rows) {
      // Anything left in the strongbox goes back to the owner's purse first.
      const back = await this.abandonHouse(h.ownerId, 0);
      if (back !== null) freed.push(h.plot);
    }
    return freed;
  }

  async houseLog(plot: number) {
    return this.db.select().from(houseLog).where(eq(houseLog.plot, plot)).orderBy(houseLog.id);
  }

  // ---------- guilds (task 3.5) ----------
  async createGuild(founderId: string, name: string, tag: string, cost: number): Promise<GuildCreateResult> {
    try {
      return await this.db.transaction(async (tx) => {
        const [a] = await tx.select().from(accounts).where(eq(accounts.id, founderId)).for("update");
        if (!a) return { ok: false, why: "missing" } as const;
        const [already] = await tx.select().from(guildMembers).where(eq(guildMembers.accountId, founderId));
        if (already) return { ok: false, why: "in a guild" } as const;
        const [byName] = await tx.select({ id: guilds.id }).from(guilds).where(eq(guilds.nameKey, name.toLowerCase()));
        if (byName) return { ok: false, why: "name taken" } as const;
        const [byTag] = await tx.select({ id: guilds.id }).from(guilds).where(eq(guilds.tagKey, tag.toUpperCase()));
        if (byTag) return { ok: false, why: "tag taken" } as const;
        if (a.coins < cost) return { ok: false, why: "poor" } as const;
        const left = a.coins - cost;
        await tx.update(accounts).set({ coins: left }).where(eq(accounts.id, founderId));
        await tx.insert(economyLog).values({ accountId: founderId, coinsDelta: -cost, chestDelta: 0, coinsAfter: left, chestAfter: a.chestCoins, reason: "guild_found" });
        const [g] = await tx.insert(guilds).values({ name, nameKey: name.toLowerCase(), tag, tagKey: tag.toUpperCase() }).returning();
        await tx.insert(guildMembers).values({ accountId: founderId, guildId: g!.id, rank: "leader" });
        return { ok: true, guild: { id: g!.id, name: g!.name, tag: g!.tag, motd: g!.motd } } as const;
      });
    } catch (err) {
      // Two people founding the same name at the same moment: the unique index decides.
      if (isUniqueViolation(err)) return { ok: false, why: "name taken" };
      throw err;
    }
  }

  async guildOf(accountId: string) {
    const [row] = await this.db
      .select({ id: guilds.id, name: guilds.name, tag: guilds.tag, motd: guilds.motd, rank: guildMembers.rank })
      .from(guildMembers)
      .innerJoin(guilds, eq(guilds.id, guildMembers.guildId))
      .where(eq(guildMembers.accountId, accountId));
    return row ? { guild: { id: row.id, name: row.name, tag: row.tag, motd: row.motd }, rank: row.rank as GuildRank } : null;
  }

  async guildMembers(guildId: number): Promise<GuildMemberRecord[]> {
    const rows = await this.db
      .select({ accountId: guildMembers.accountId, name: accounts.name, rank: guildMembers.rank, joinedAt: guildMembers.joinedAt })
      .from(guildMembers)
      .innerJoin(accounts, eq(accounts.id, guildMembers.accountId))
      .where(eq(guildMembers.guildId, guildId))
      .orderBy(guildMembers.joinedAt);
    return rows.map((r) => ({ accountId: r.accountId, name: r.name, rank: r.rank as GuildRank, joinedAt: r.joinedAt.getTime() }));
  }

  async joinGuild(guildId: number, accountId: string, max: number): Promise<GuildJoinResult> {
    try {
      return await this.db.transaction(async (tx) => {
        const [g] = await tx.select().from(guilds).where(eq(guilds.id, guildId)).for("update");
        if (!g) return "missing";
        const [already] = await tx.select().from(guildMembers).where(eq(guildMembers.accountId, accountId));
        if (already) return "in a guild";
        const [{ n } = { n: 0 }] = await tx.select({ n: sql<number>`count(*)::int` }).from(guildMembers).where(eq(guildMembers.guildId, guildId));
        if (Number(n) >= max) return "full";
        await tx.insert(guildMembers).values({ accountId, guildId, rank: "member" });
        return "ok";
      });
    } catch (err) {
      if (isUniqueViolation(err)) return "in a guild";
      throw err;
    }
  }

  async leaveGuild(accountId: string): Promise<GuildLeaveResult> {
    return this.db.transaction(async (tx) => {
      const [me] = await tx.select().from(guildMembers).where(eq(guildMembers.accountId, accountId));
      if (!me) return null;
      await tx.select().from(guilds).where(eq(guilds.id, me.guildId)).for("update");
      await tx.delete(guildMembers).where(eq(guildMembers.accountId, accountId));
      const rest = await tx.select().from(guildMembers).where(eq(guildMembers.guildId, me.guildId)).orderBy(guildMembers.joinedAt);
      if (!rest.length) {
        await tx.delete(guilds).where(eq(guilds.id, me.guildId));
        return { guildId: me.guildId, disbanded: true, newLeader: null };
      }
      let newLeader: string | null = null;
      if (me.rank === "leader") {
        newLeader = (rest.find((r) => r.rank === "officer") ?? rest[0]!).accountId;
        await tx.update(guildMembers).set({ rank: "leader" }).where(eq(guildMembers.accountId, newLeader));
      }
      return { guildId: me.guildId, disbanded: false, newLeader };
    });
  }

  // ---------- guild treasury and hall (task 3.6d) ----------
  private hallRecord(g: typeof guilds.$inferSelect): GuildHallRecord {
    return { guildId: g.id, treasury: g.treasury, hallUntil: g.hallUntil?.getTime() ?? 0, dormant: g.hallDormant, upgrades: upgradesOf(g.upgrades), banner: g.banner };
  }

  async guildHall(guildId: number) {
    const [g] = await this.db.select().from(guilds).where(eq(guilds.id, guildId));
    return g ? this.hallRecord(g) : null;
  }

  async guildHalls() {
    const gs = await this.db.select().from(guilds).where(sql`${guilds.hallUntil} IS NOT NULL`);
    return gs.map((g) => this.hallRecord(g));
  }

  async guildTreasury(guildId: number, accountId: string, delta: number, rank: GuildRank, now: number): Promise<TreasuryResult> {
    if (!Number.isInteger(delta) || delta === 0) return "empty";
    return this.db.transaction(async (tx) => {
      const [a] = await tx.select().from(accounts).where(eq(accounts.id, accountId)).for("update");
      const [g] = await tx.select().from(guilds).where(eq(guilds.id, guildId)).for("update");
      if (!a || !g) return "missing";
      if (delta > 0) {
        if (a.coins < delta) return "poor";
        if (g.treasury + delta > GUILD_TREASURY_MAX) return "full";
      } else {
        if (g.treasury < -delta) return "empty";
        const since = new Date(now - 24 * 3600_000);
        const [t] = await tx
          .select({ n: sql<number>`coalesce(sum(-${guildLog.delta}), 0)` })
          .from(guildLog)
          .where(and(eq(guildLog.guildId, guildId), eq(guildLog.accountId, accountId), eq(guildLog.reason, "withdraw"), sql`${guildLog.createdAt} >= ${since.toISOString()}`));
        if (-delta > withdrawLimit(rank, Number(t?.n ?? 0))) return "limit";
      }
      const coins = a.coins - delta;
      let treasury = g.treasury + delta;
      await tx.update(accounts).set({ coins }).where(eq(accounts.id, accountId));
      await tx.insert(economyLog).values({ accountId, coinsDelta: -delta, chestDelta: 0, coinsAfter: coins, chestAfter: a.chestCoins, reason: delta > 0 ? `guild_deposit:${guildId}` : `guild_withdraw:${guildId}` });
      await tx.insert(guildLog).values({ guildId, accountId, delta, treasuryAfter: treasury, reason: delta > 0 ? "deposit" : "withdraw" });
      // A closed hall opens again as soon as the treasury can pay the week.
      const upkeep = weeklyUpkeep(upgradesOf(g.upgrades));
      if (delta > 0 && g.hallUntil && g.hallDormant && treasury >= upkeep) {
        treasury -= upkeep;
        await tx.update(guilds).set({ treasury, hallDormant: false, hallUntil: new Date(now + GUILD_HALL_WEEK_MS) }).where(eq(guilds.id, guildId));
        await tx.insert(guildLog).values({ guildId, accountId, delta: -upkeep, treasuryAfter: treasury, reason: "upkeep:reopened" });
      } else await tx.update(guilds).set({ treasury }).where(eq(guilds.id, guildId));
      return "ok";
    });
  }

  async buyGuildHall(guildId: number, accountId: string, vaultName: string, now: number) {
    return this.db.transaction(async (tx) => {
      const [g] = await tx.select().from(guilds).where(eq(guilds.id, guildId)).for("update");
      if (!g) return "missing" as const;
      if (g.hallUntil) return "has one" as const;
      if (g.treasury < GUILD_HALL_PRICE) return "poor" as const;
      const treasury = g.treasury - GUILD_HALL_PRICE;
      await tx.update(guilds).set({ treasury, hallUntil: new Date(now + GUILD_HALL_WEEK_MS), hallDormant: false }).where(eq(guilds.id, guildId));
      await tx.insert(guildLog).values({ guildId, accountId, delta: -GUILD_HALL_PRICE, treasuryAfter: treasury, reason: "hall" });
      // The hidden account that holds the chest (it has no session, so nobody can sign in as it).
      await tx.insert(accounts).values({ id: guildVaultId(guildId), dob: "2000-01-01", name: vaultName.slice(0, 40) }).onConflictDoNothing();
      return "ok" as const;
    });
  }

  async buyGuildUpgrade(guildId: number, accountId: string, upgrade: GuildUpgradeId) {
    return this.db.transaction(async (tx) => {
      const [g] = await tx.select().from(guilds).where(eq(guilds.id, guildId)).for("update");
      if (!g) return "missing" as const;
      if (!g.hallUntil) return "no hall" as const;
      if (g.hallDormant) return "closed" as const;
      const have = upgradesOf(g.upgrades);
      if (have.includes(upgrade)) return "has it" as const;
      const price = GUILD_UPGRADES[upgrade].price;
      if (g.treasury < price) return "poor" as const;
      const treasury = g.treasury - price;
      await tx.update(guilds).set({ treasury, upgrades: [...have, upgrade].join(",") }).where(eq(guilds.id, guildId));
      await tx.insert(guildLog).values({ guildId, accountId, delta: -price, treasuryAfter: treasury, reason: `upgrade:${upgrade}` });
      return "ok" as const;
    });
  }

  async setGuildBanner(guildId: number, colour: number) {
    await this.db.update(guilds).set({ banner: colour }).where(eq(guilds.id, guildId));
  }

  async chargeGuildUpkeep(guildId: number, now: number) {
    return this.db.transaction(async (tx) => {
      const [g] = await tx.select().from(guilds).where(eq(guilds.id, guildId)).for("update");
      if (!g?.hallUntil || g.hallDormant || g.hallUntil.getTime() > now) return "not due" as const;
      const upkeep = weeklyUpkeep(upgradesOf(g.upgrades));
      if (g.treasury < upkeep) {
        await tx.update(guilds).set({ hallDormant: true }).where(eq(guilds.id, guildId));
        await tx.insert(guildLog).values({ guildId, accountId: "", delta: 0, treasuryAfter: g.treasury, reason: "closed" });
        return "dormant" as const;
      }
      const treasury = g.treasury - upkeep;
      await tx.update(guilds).set({ treasury, hallUntil: new Date(g.hallUntil.getTime() + GUILD_HALL_WEEK_MS) }).where(eq(guilds.id, guildId));
      await tx.insert(guildLog).values({ guildId, accountId: "", delta: -upkeep, treasuryAfter: treasury, reason: "upkeep" });
      return "paid" as const;
    });
  }

  async guildLog(guildId: number, limit: number): Promise<GuildLogLine[]> {
    const rows = await this.db
      .select({ l: guildLog, name: accounts.name })
      .from(guildLog)
      .leftJoin(accounts, eq(accounts.id, guildLog.accountId))
      .where(eq(guildLog.guildId, guildId))
      .orderBy(desc(guildLog.id))
      .limit(limit);
    return rows.map((r) => ({ name: r.name ?? "", delta: r.l.delta, after: r.l.treasuryAfter, reason: r.l.reason, at: r.l.createdAt.getTime() }));
  }

  async guildChest(guildId: number) {
    const rows = await this.db.select().from(items).where(eq(items.accountId, guildVaultId(guildId)));
    return rows.map(toView).filter((i) => isGuildChestPlace(i.place));
  }

  async guildChestMove(guildId: number, accountId: string, itemId: string, into: boolean) {
    const vaultId = guildVaultId(guildId);
    return this.db.transaction(async (tx) => {
      const [g] = await tx.select().from(guilds).where(eq(guilds.id, guildId)).for("update");
      if (!g?.hallUntil) return "no hall" as const;
      const accts = await this.lockAccounts(tx, [accountId, vaultId]);
      if (!accts.has(accountId) || !accts.has(vaultId)) return "missing" as const;
      const mine = await this.ownedLocked(tx, accountId);
      const vault = await this.ownedLocked(tx, vaultId);
      const r = into
        ? planGuildPut(accountId, mine, vaultId, vault, itemId, chestSizeFor(upgradesOf(g.upgrades)), guildId)
        : planGuildTake(accountId, mine, vaultId, vault, itemId, guildId);
      if (!("plan" in r)) return r.result;
      await this.applyPlan(tx, r.plan, accts);
      return "ok" as const;
    });
  }

  async setGuildRank(guildId: number, accountId: string, rank: GuildRank) {
    return this.db.transaction(async (tx) => {
      await tx.select().from(guilds).where(eq(guilds.id, guildId)).for("update");
      const [m] = await tx.select().from(guildMembers).where(eq(guildMembers.accountId, accountId));
      if (!m || m.guildId !== guildId) return false;
      if (rank === "leader") {
        await tx.update(guildMembers).set({ rank: "officer" }).where(and(eq(guildMembers.guildId, guildId), eq(guildMembers.rank, "leader")));
      }
      await tx.update(guildMembers).set({ rank }).where(eq(guildMembers.accountId, accountId));
      return true;
    });
  }

  async setGuildMotd(guildId: number, motd: string) {
    await this.db.update(guilds).set({ motd }).where(eq(guilds.id, guildId));
  }

  async plots(): Promise<PlotRecord[]> {
    const rows = await this.db.select().from(plots);
    return rows.map((r) => ({ id: r.id, accountId: r.accountId, ownerName: r.ownerName, until: r.rentUntil.getTime(), crops: r.crops }));
  }

  async rentPlot(accountId: string, plotId: string, ownerName: string, price: number, until: number, now: number): Promise<RentResult> {
    return this.db.transaction(async (tx) => {
      const [a] = await tx.select().from(accounts).where(eq(accounts.id, accountId)).for("update");
      if (!a) return "poor";
      const [row] = await tx.select().from(plots).where(eq(plots.id, plotId)).for("update");
      if (row && row.accountId !== accountId && row.rentUntil.getTime() > now) return "taken";
      const mine = await tx.select().from(plots).where(eq(plots.accountId, accountId));
      if (mine.some((r) => r.id !== plotId && r.rentUntil.getTime() > now)) return "has";
      if (a.coins < price) return "poor";
      const coins = a.coins - price;
      await tx.update(accounts).set({ coins }).where(eq(accounts.id, accountId));
      await tx.insert(economyLog).values({ accountId, coinsDelta: -price, chestDelta: 0, coinsAfter: coins, chestAfter: a.chestCoins, reason: `rent:${plotId}` });
      const keep = row && row.accountId === accountId && row.rentUntil.getTime() > now;
      if (row) await tx.update(plots).set({ accountId, ownerName, rentUntil: new Date(until), crops: keep ? row.crops : "[]" }).where(eq(plots.id, plotId));
      else await tx.insert(plots).values({ id: plotId, accountId, ownerName, rentUntil: new Date(until), crops: "[]" });
      return "ok";
    });
  }

  async savePlotCrops(plotId: string, crops: string) {
    await this.db.update(plots).set({ crops }).where(eq(plots.id, plotId));
  }

  async releasePlot(plotId: string, accountId: string) {
    await this.db.delete(plots).where(and(eq(plots.id, plotId), eq(plots.accountId, accountId)));
  }

  async deathLoss(victimId: string, share: number, killerId: string | null): Promise<number> {
    if (!(share > 0) || share > 1 || killerId === victimId) return 0;
    return this.db.transaction(async (tx) => {
      // Lock both rows in a fixed order (no deadlocks when two players fall at once).
      const ids = killerId ? [victimId, killerId].sort() : [victimId];
      const rows = new Map<string, typeof accounts.$inferSelect>();
      for (const id of ids) {
        const [row] = await tx.select().from(accounts).where(eq(accounts.id, id)).for("update");
        if (row) rows.set(id, row);
      }
      const victim = rows.get(victimId);
      if (!victim) return 0;
      const lost = Math.floor(victim.coins * share);
      if (lost <= 0) return 0;
      await tx.update(accounts).set({ coins: victim.coins - lost }).where(eq(accounts.id, victimId));
      await tx.insert(economyLog).values({ accountId: victimId, coinsDelta: -lost, chestDelta: 0, coinsAfter: victim.coins - lost, chestAfter: victim.chestCoins, reason: killerId ? "death_robbed" : "death_loss" });
      const killer = killerId ? rows.get(killerId) : undefined;
      if (killer) {
        await tx.update(accounts).set({ coins: killer.coins + lost }).where(eq(accounts.id, killer.id));
        await tx.insert(economyLog).values({ accountId: killer.id, coinsDelta: lost, chestDelta: 0, coinsAfter: killer.coins + lost, chestAfter: killer.chestCoins, reason: "pvp_loot" });
      }
      return lost;
    });
  }

  async economyLog(accountId: string): Promise<EconomyEntry[]> {
    return this.db.select().from(economyLog).where(eq(economyLog.accountId, accountId)).orderBy(economyLog.id);
  }

  async byToken(token: string): Promise<Account | undefined> {
    const rows = await this.db
      .select({ account: accounts })
      .from(sessions)
      .innerJoin(accounts, eq(sessions.accountId, accounts.id))
      .where(eq(sessions.tokenHash, sha256(token)))
      .limit(1);
    return rows[0]?.account;
  }

  /** Make (or replace) the save code. The old code stops working. */
  async rotateSaveCode(accountId: string): Promise<string> {
    const code = newSaveCode();
    await this.db.update(accounts).set({ saveCodeHash: sha256(code) }).where(eq(accounts.id, accountId));
    return code;
  }

  /** Log in on a new device with a save code; returns a fresh device token. */
  async loginWithSaveCode(code: string): Promise<{ account: Account; token: string } | undefined> {
    const [account] = await this.db.select().from(accounts).where(eq(accounts.saveCodeHash, sha256(code))).limit(1);
    if (!account) return undefined;
    const token = newToken();
    await this.db.insert(sessions).values({ tokenHash: sha256(token), accountId: account.id });
    return { account, token };
  }

  async touch(accountId: string) {
    await this.db.update(accounts).set({ lastSeenAt: new Date() }).where(eq(accounts.id, accountId));
  }

  async block(accountId: string, blockedId: string) {
    await this.db.insert(blocks).values({ accountId, blockedId }).onConflictDoNothing();
  }

  async unblock(accountId: string, blockedId: string) {
    await this.db.delete(blocks).where(and(eq(blocks.accountId, accountId), eq(blocks.blockedId, blockedId)));
  }

  /** Everyone this account has blocked, and everyone who has blocked it (blocking hides both ways). */
  async blockedEitherWay(accountId: string): Promise<Set<string>> {
    const rows = await this.db
      .select({ a: blocks.accountId, b: blocks.blockedId })
      .from(blocks)
      .where(or(eq(blocks.accountId, accountId), eq(blocks.blockedId, accountId)));
    return new Set(rows.map((r) => (r.a === accountId ? r.b : r.a)));
  }

  async addReport(r: NewReport) {
    const [row] = await this.db
      .insert(reports)
      .values({ ...r, evidence: JSON.stringify(r.evidence) })
      .returning();
    return row!;
  }

  async listReports(status: string, limit = 100): Promise<Report[]> {
    return this.db.select().from(reports).where(eq(reports.status, status)).orderBy(desc(reports.createdAt)).limit(limit);
  }

  async setReportStatus(id: number, status: string) {
    await this.db.update(reports).set({ status }).where(eq(reports.id, id));
  }

  async setProfile(accountId: string, name: string, appearance: string): Promise<boolean> {
    try {
      await this.db.update(accounts).set({ name, appearance }).where(eq(accounts.id, accountId));
      return true;
    } catch (err) {
      if (isUniqueViolation(err)) return false;
      throw err;
    }
  }
}

export interface NewReport {
  reporterId: string;
  reportedId: string;
  reportedName: string;
  reason: string;
  note: string;
  evidence: unknown[];
}

/** Postgres "unique_violation" (23505), however the driver wraps it. */
function isUniqueViolation(err: unknown): boolean {
  for (let e: unknown = err; e; e = (e as { cause?: unknown }).cause) {
    if ((e as { code?: unknown }).code === "23505") return true;
  }
  return false;
}

/**
 * Accounts kept in plain memory: used when no database is connected. Very light
 * (free hosting gives the whole server 512 MB), and resets when the server restarts.
 * Behaves exactly like the SQL store (the same contract tests run against both).
 */
export class MemoryAccountStore implements AccountStore {
  private readonly accounts = new Map<string, Account>();
  private readonly sessions = new Map<string, string>(); // token hash -> account id
  private readonly blocks = new Set<string>(); // "a|b": a blocked b
  private readonly reports: Report[] = [];
  private nextReport = 1;
  private readonly log: EconomyEntry[] = [];
  private nextLog = 1;

  async createGuest(dob: string) {
    const now = new Date();
    const account: Account = {
      id: randomUUID(), dob, name: "", appearance: "{}", saveCodeHash: null, createdAt: now, lastSeenAt: now,
      coins: STARTING_COINS, chestCoins: 0, roomUntil: null, restPoint: null, skills: "{}", title: "", kit: 0, needs: "", journal: "", reputation: "", law: "", waystones: "", lastPlace: "", romance: "", family: "", stable: "",
    };
    this.accounts.set(account.id, account);
    this.addLog(account, STARTING_COINS, 0, "starting_purse");
    const token = newToken();
    this.sessions.set(sha256(token), account.id);
    return { account: { ...account }, token };
  }

  // Coin changes happen synchronously here (no await in between), so they are atomic in Node.
  private addLog(a: Account, coinsDelta: number, chestDelta: number, reason: string) {
    this.log.push({
      id: this.nextLog++, accountId: a.id, coinsDelta, chestDelta, coinsAfter: a.coins, chestAfter: a.chestCoins, reason, createdAt: new Date(),
    });
  }

  async wallet(accountId: string) {
    const a = this.accounts.get(accountId);
    return a ? toWallet(a) : { coins: 0, chest: 0, roomUntil: 0, restPoint: null };
  }

  async rentRoom(accountId: string, price: number, nowMs: number): Promise<CoinResult> {
    const a = this.accounts.get(accountId);
    if (!a || a.coins < price) return "poor";
    a.coins -= price;
    a.roomUntil = extendRoom(a.roomUntil, nowMs);
    this.addLog(a, -price, 0, "rent_room");
    return "ok";
  }

  async moveChestCoins(accountId: string, amount: number): Promise<CoinResult> {
    const a = this.accounts.get(accountId);
    if (!Number.isInteger(amount) || amount === 0) return "empty";
    if (!a) return "poor";
    if (amount > 0 && a.coins < amount) return "poor";
    if (amount < 0 && a.chestCoins < -amount) return "empty";
    a.coins -= amount;
    a.chestCoins += amount;
    this.addLog(a, -amount, amount, amount > 0 ? "chest_deposit" : "chest_withdraw");
    return "ok";
  }

  async setRestPoint(accountId: string, point: string | null) {
    const a = this.accounts.get(accountId);
    if (a) a.restPoint = point;
  }

  async skills(accountId: string) {
    const a = this.accounts.get(accountId);
    return { xp: parseSkills(a?.skills), title: a?.title ?? "" };
  }

  async saveSkills(accountId: string, xp: Record<string, number>) {
    const a = this.accounts.get(accountId);
    if (a) a.skills = JSON.stringify(xp);
  }

  async setTitle(accountId: string, title: string) {
    const a = this.accounts.get(accountId);
    if (a) a.title = title;
  }

  async spend(accountId: string, amount: number, reason: string): Promise<CoinResult> {
    if (!Number.isInteger(amount) || amount <= 0) return "empty";
    const a = this.accounts.get(accountId);
    if (!a || a.coins < amount) return "poor";
    a.coins -= amount;
    this.addLog(a, -amount, 0, reason);
    return "ok";
  }

  async reward(accountId: string, amount: number, reason: string) {
    if (!Number.isInteger(amount) || amount <= 0 || amount > MAX_REWARD) return null;
    const a = this.accounts.get(accountId);
    if (!a) return null;
    a.coins += amount;
    this.addLog(a, amount, 0, reason);
    return a.coins;
  }

  // ---------- items (synchronous inside each call, so atomic in Node) ----------
  private readonly items = new Map<string, ItemView & { accountId: string }>();
  private readonly ilog: ItemLogEntry[] = [];
  private nextItemLog = 1;

  private logItem(accountId: string, itemId: string, def: string, qtyDelta: number, reason: string) {
    this.ilog.push({ id: this.nextItemLog++, accountId, itemId, def, qtyDelta, reason, createdAt: new Date() });
  }

  private owned(accountId: string): ItemView[] {
    return [...this.items.values()].filter((i) => i.accountId === accountId).map(toView);
  }

  async inventory(accountId: string) {
    return this.owned(accountId);
  }

  async starterKit(accountId: string) {
    const a = this.accounts.get(accountId);
    if (!a || a.kit >= KIT_VERSION) return false;
    for (const k of planKit(this.owned(accountId), a.kit)) {
      const id = randomUUID();
      this.items.set(id, { id, accountId, ...k });
      this.logItem(accountId, id, k.def, k.qty, "starter_kit");
    }
    a.kit = KIT_VERSION;
    return true;
  }

  async grantItems(accountId: string, grants: Grant[], reason: string) {
    if (!this.accounts.has(accountId)) return { given: [], lost: grants };
    const plan = planGrant(this.owned(accountId), grants);
    const given: Grant[] = [];
    for (const g of plan.grow) {
      this.items.get(g.id)!.qty = g.qty;
      this.logItem(accountId, g.id, g.def, g.add, reason);
      given.push({ def: g.def, qty: g.add });
    }
    for (const c of plan.create) {
      const id = randomUUID();
      this.items.set(id, { id, accountId, ...c });
      this.logItem(accountId, id, c.def, c.qty, reason);
      given.push({ def: c.def, qty: c.qty });
    }
    return { given, lost: plan.lost };
  }

  async moveItem(accountId: string, itemId: string, to: number | EquipSlot) {
    const have = this.owned(accountId);
    const plan = planMove(have, itemId, to);
    for (const c of plan.changes) {
      const row = this.items.get(c.id)!;
      if (c.delete) {
        this.items.delete(c.id);
        this.logItem(accountId, c.id, row.def, -row.qty, "merged");
        continue;
      }
      if (c.place !== undefined) row.place = c.place;
      if (c.qty !== undefined) {
        this.logItem(accountId, c.id, row.def, c.qty - row.qty, "merged");
        row.qty = c.qty;
      }
    }
    return plan.result;
  }

  async discardItem(accountId: string, itemId: string, qty: number): Promise<DiscardResult> {
    if (!Number.isInteger(qty) || qty <= 0) return "too many";
    const row = this.items.get(itemId);
    if (!row || row.accountId !== accountId || !isHeld(row.place)) return "missing";
    if (qty > row.qty) return "too many";
    if (qty === row.qty) this.items.delete(itemId);
    else row.qty -= qty;
    this.logItem(accountId, itemId, row.def, -qty, "discarded");
    return "ok";
  }

  async repairItem(accountId: string, itemId: string): Promise<RepairResult> {
    const a = this.accounts.get(accountId);
    const row = this.items.get(itemId);
    const def = row ? ITEMS[row.def] : undefined;
    if (!a || !row || row.accountId !== accountId || !def || !isHeld(row.place)) return { result: "missing", cost: 0 };
    const cost = repairCost(def, row.dur, row.quality ?? 1);
    if (cost <= 0) return { result: "fine", cost: 0 };
    if (a.coins < cost) return { result: "poor", cost };
    a.coins -= cost;
    this.addLog(a, -cost, 0, `repair:${row.def}`);
    row.dur = maxDurability(def, row.quality ?? 1);
    return { result: "ok", cost };
  }

  async wearItems(accountId: string, wear: Record<string, number>) {
    for (const [id, dur] of Object.entries(wear)) {
      const row = this.items.get(id);
      if (row && row.accountId === accountId && Number.isInteger(dur) && dur >= 0) row.dur = Math.min(row.dur, dur);
    }
  }

  async itemLog(accountId: string) {
    return this.ilog.filter((e) => e.accountId === accountId).map((e) => ({ ...e }));
  }

  async consumeItem(accountId: string, itemId: string, allowed: (def: string) => boolean, reason: string, into?: string): Promise<ConsumeResult> {
    const have = this.owned(accountId);
    const row = this.items.get(itemId);
    if (!row || row.accountId !== accountId || !isBagPlace(row.place)) return { result: "missing", def: "" };
    if (!allowed(row.def)) return { result: "wrong", def: row.def };
    const after = row.qty > 1 ? have.map((i) => (i.id === itemId ? { ...i, qty: i.qty - 1 } : i)) : have.filter((i) => i.id !== itemId);
    const plan = into ? planGrant(after, [{ def: into, qty: 1 }]) : null;
    if (plan && plan.lost.length) return { result: "full", def: row.def };
    if (row.qty > 1) row.qty -= 1;
    else this.items.delete(itemId);
    this.logItem(accountId, itemId, row.def, -1, reason);
    for (const g of plan?.grow ?? []) {
      this.items.get(g.id)!.qty = g.qty;
      this.logItem(accountId, g.id, g.def, g.add, reason);
    }
    for (const c of plan?.create ?? []) {
      const id = randomUUID();
      this.items.set(id, { id, accountId, ...c });
      this.logItem(accountId, id, c.def, c.qty, reason);
    }
    return { result: "ok", def: row.def };
  }

  async needs(accountId: string) {
    return parseNeeds(this.accounts.get(accountId)?.needs);
  }

  async exchange(accountId: string, req: ExchangeRequest): Promise<ExchangeResult> {
    const coins = req.coins ?? 0;
    if (!Number.isInteger(coins) || Math.abs(coins) > MAX_REWARD) return "poor";
    const a = this.accounts.get(accountId);
    if (!a) return "missing";
    if (a.coins + coins < 0) return "poor";
    const plan = planExchange(this.owned(accountId), req);
    if (plan.result !== "ok") return plan.result;
    for (const s of plan.shrink) {
      if (s.qty <= 0) this.items.delete(s.id);
      else this.items.get(s.id)!.qty = s.qty;
      this.logItem(accountId, s.id, s.def, s.delta, req.reason);
    }
    for (const g of plan.grant.grow) {
      this.items.get(g.id)!.qty = g.qty;
      this.logItem(accountId, g.id, g.def, g.add, req.reason);
    }
    for (const c of plan.grant.create) {
      const id = randomUUID();
      this.items.set(id, { id, accountId, ...c });
      this.logItem(accountId, id, c.def, c.qty, req.reason);
    }
    if (coins) {
      a.coins += coins;
      this.addLog(a, coins, 0, req.reason);
    }
    return "ok";
  }

  // ---------- trading (task 3.1): synchronous inside each call, so atomic in Node ----------
  private readonly listings = new Map<number, ListingRecord>();
  private readonly orders = new Map<number, OrderRecord>();
  private nextListing = 1;
  private nextOrder = 1;

  private applyPlan(plan: TradePlan) {
    for (const op of plan.ops) {
      if (op.k === "move") {
        const r = this.items.get(op.id)!;
        r.accountId = op.to;
        r.place = op.place;
      } else if (op.k === "qty") this.items.get(op.id)!.qty = op.qty;
      else this.items.set(op.id, { id: op.id, accountId: op.accountId, def: op.def, qty: op.qty, dur: op.dur, place: op.place });
    }
    for (const l of plan.itemLog) this.logItem(l.accountId, l.itemId, l.def, l.qtyDelta, l.reason);
    for (const c of plan.coins) {
      const a = this.accounts.get(c.accountId)!;
      a.coins += c.delta;
      this.addLog(a, c.delta, 0, c.reason);
    }
  }

  async trade(a: { id: string; offer: Offer }, b: { id: string; offer: Offer }): Promise<TradeResult> {
    const A = this.accounts.get(a.id);
    const B = this.accounts.get(b.id);
    if (!A || !B || a.id === b.id) return "missing";
    const r = planTrade({ id: a.id, coins: A.coins, items: this.owned(a.id), offer: a.offer }, { id: b.id, coins: B.coins, items: this.owned(b.id), offer: b.offer });
    if (!("plan" in r)) return r.result;
    this.applyPlan(r.plan);
    return "ok";
  }

  async marketView(accountId: string, now: number) {
    const ls = [...this.listings.values()].sort((x, y) => y.id - x.id);
    const os = [...this.orders.values()].sort((x, y) => y.id - x.id);
    return marketViewOf(ls, os, this.owned(accountId), accountId, now);
  }

  async listItem(accountId: string, sellerName: string, itemId: string, price: number, now: number, stall?: StallListing): Promise<ListResult> {
    const a = this.accounts.get(accountId);
    if (!a) return "missing";
    const here = [...this.listings.values()].filter((l) => (stall ? l.stall === stall.id : l.sellerId === accountId && !l.stall));
    if (here.length >= (stall ? stall.slots : MAX_LISTINGS)) return "too many";
    const have = this.owned(accountId);
    const r = planList(accountId, a.coins, have, itemId, stall ? 0 : listingFee(price));
    if (!("plan" in r)) return r.result;
    const item = have.find((i) => i.id === itemId)!;
    this.applyPlan(r.plan);
    const id = this.nextListing++;
    this.listings.set(id, {
      id, sellerId: accountId, sellerName, itemId, def: item.def, qty: item.qty, dur: item.dur, quality: item.quality ?? 1, price,
      expiresAt: stall ? stall.until : now + LISTING_MS, stall: stall?.id ?? "",
    });
    return "ok";
  }

  async buyListing(buyerId: string, listingId: number, price: number, now: number, stall = ""): Promise<BuyResult> {
    const l = this.listings.get(listingId);
    const buyer = this.accounts.get(buyerId);
    if (!l || !buyer || !this.accounts.has(l.sellerId) || l.stall !== stall) return "gone";
    if (l.price !== price) return "changed";
    const r = planBuy(l, this.items.get(l.itemId), buyerId, buyer.coins, this.owned(buyerId), now);
    if (!("plan" in r)) return r.result;
    this.applyPlan(r.plan);
    this.listings.delete(listingId);
    return "ok";
  }

  private readonly treasuries = new Map<string, number>();
  private readonly tlog: { realm: string; accountId: string; delta: number; after: number; reason: string; at: number }[] = [];

  async stallListings(stall: string) {
    return [...this.listings.values()].filter((l) => l.stall === stall).sort((x, y) => x.id - y.id);
  }

  async expireStall(stall: string, now: number) {
    for (const l of this.listings.values()) if (l.stall === stall && l.expiresAt > now) l.expiresAt = now;
  }

  async treasury(realm: string, limit: number) {
    const log = this.tlog.filter((l) => l.realm === realm).slice(-limit).reverse();
    return { coins: this.treasuries.get(realm) ?? 0, log: log.map((l) => ({ at: l.at, delta: l.delta, reason: l.reason, accountId: l.accountId })) };
  }

  async treasuryAdd(realm: string, delta: number, reason: string, accountId = "") {
    if (!Number.isInteger(delta) || delta === 0) return null;
    const after = (this.treasuries.get(realm) ?? 0) + delta;
    if (after < 0) return null;
    this.treasuries.set(realm, after);
    this.tlog.push({ realm, accountId, delta, after, reason: reason.slice(0, 80), at: Date.now() });
    return after;
  }

  async treasuryPay(realm: string, accountId: string, coins: number, reason: string): Promise<"ok" | "poor" | "missing"> {
    if (!Number.isInteger(coins) || coins <= 0) return "poor";
    const a = this.accounts.get(accountId);
    if (!a) return "missing";
    const have = this.treasuries.get(realm) ?? 0;
    if (have < coins) return "poor";
    this.treasuries.set(realm, have - coins);
    this.tlog.push({ realm, accountId, delta: -coins, after: have - coins, reason: reason.slice(0, 80), at: Date.now() });
    a.coins += coins;
    this.addLog(a, coins, 0, `treasury:${reason}`.slice(0, 80));
    return "ok";
  }

  async treasuryOut(realm: string, prefix: string, sinceMs: number) {
    return this.tlog.filter((l) => l.realm === realm && l.delta < 0 && l.reason.startsWith(prefix) && l.at >= sinceMs).reduce((n, l) => n - l.delta, 0);
  }

  async cancelListing(accountId: string, listingId: number): Promise<"ok" | "gone" | "full"> {
    const l = this.listings.get(listingId);
    if (!l || l.sellerId !== accountId) return "gone";
    const { plan, left } = planCollect(accountId, this.owned(accountId), [l.itemId], `market_cancel:${l.id}`);
    if (left) return "full";
    this.applyPlan(plan);
    this.listings.delete(listingId);
    return "ok";
  }

  async postOrder(accountId: string, buyerName: string, def: string, qty: number, price: number, now: number): Promise<PostResult> {
    const total = qty * price;
    const fee = listingFee(total);
    const a = this.accounts.get(accountId);
    if (!a || !ITEMS[def] || !Number.isInteger(total) || total <= 0 || a.coins < total + fee) return "poor";
    if ([...this.orders.values()].filter((o) => o.buyerId === accountId).length >= MAX_ORDERS) return "too many";
    const id = this.nextOrder++;
    this.orders.set(id, { id, buyerId: accountId, buyerName, def, qty, price, expiresAt: now + ORDER_MS });
    this.applyPlan({ ops: [], itemLog: [], coins: [{ accountId, delta: -total, reason: `order_hold:${id}` }, { accountId, delta: -fee, reason: `order_fee:${id}` }] });
    return "ok";
  }

  async fillOrder(sellerId: string, orderId: number, qty: number, now: number) {
    const o = this.orders.get(orderId);
    if (!o || !this.accounts.has(sellerId) || !this.accounts.has(o.buyerId)) return { result: "gone" as FillResult, n: 0, coins: 0 };
    const r = planFill(o, sellerId, this.owned(sellerId), qty, now);
    if (r.result !== "ok") return { result: r.result as FillResult, n: 0, coins: 0 };
    const n = Math.min(qty, o.qty);
    this.applyPlan(r.plan);
    o.qty -= n;
    if (o.qty <= 0) this.orders.delete(orderId);
    return { result: "ok" as FillResult, n, coins: sellerGets(n * o.price), tax: salesTax(n * o.price) };
  }

  async cancelOrder(accountId: string, orderId: number): Promise<"ok" | "gone"> {
    const o = this.orders.get(orderId);
    if (!o || o.buyerId !== accountId) return "gone";
    const refund = o.qty * o.price;
    if (refund > 0) this.applyPlan({ ops: [], itemLog: [], coins: [{ accountId, delta: refund, reason: `order_refund:${o.id}` }] });
    this.orders.delete(orderId);
    return "ok";
  }

  async rearrange<R extends string>(accountId: string, planner: (have: ItemView[]) => PlanResult<R>): Promise<"ok" | R | "missing"> {
    if (!this.accounts.has(accountId)) return "missing";
    const r = planner(this.owned(accountId));
    if (!("plan" in r)) return r.result;
    this.applyPlan(r.plan);
    return "ok";
  }

  async collectParcels(accountId: string) {
    if (!this.accounts.has(accountId)) return { moved: 0, left: 0 };
    const have = this.owned(accountId);
    const { plan, left } = planCollect(accountId, have, have.filter((i) => i.place === PARCEL_PLACE).map((i) => i.id), "parcel");
    this.applyPlan(plan);
    return { moved: plan.ops.length, left };
  }

  async expireMarket(now: number) {
    let n = 0;
    for (const l of [...this.listings.values()]) {
      if (l.expiresAt > now) continue;
      const row = this.items.get(l.itemId);
      if (row && row.accountId === l.sellerId && row.place === MARKET_PLACE) {
        this.applyPlan({ ops: [{ k: "move", id: row.id, to: l.sellerId, place: PARCEL_PLACE }], itemLog: [{ accountId: l.sellerId, itemId: row.id, def: row.def, qtyDelta: 0, reason: `market_expired:${l.id}` }], coins: [] });
      }
      this.listings.delete(l.id);
      n++;
    }
    for (const o of [...this.orders.values()]) {
      if (o.expiresAt > now) continue;
      const refund = o.qty * o.price;
      if (refund > 0 && this.accounts.has(o.buyerId)) this.applyPlan({ ops: [], itemLog: [], coins: [{ accountId: o.buyerId, delta: refund, reason: `order_expired:${o.id}` }] });
      this.orders.delete(o.id);
      n++;
    }
    return n;
  }

  async earnings(accountId: string, prefix: string, sinceMs: number) {
    return this.log.filter((e) => e.accountId === accountId && e.reason.startsWith(prefix) && e.createdAt.getTime() >= sinceMs).reduce((n, e) => n + e.coinsDelta, 0);
  }

  async countLog(accountId: string, prefix: string) {
    return this.log.filter((e) => e.accountId === accountId && e.reason.startsWith(prefix)).length;
  }

  async vendorEarnings(accountId: string, sinceMs: number) {
    return this.log.filter((e) => e.accountId === accountId && e.reason.startsWith("sell:") && e.createdAt.getTime() >= sinceMs).reduce((n, e) => n + e.coinsDelta, 0);
  }

  async saveNeeds(accountId: string, needs: Needs) {
    const a = this.accounts.get(accountId);
    if (a) a.needs = JSON.stringify(needs);
  }

  async journal(accountId: string) {
    return this.accounts.get(accountId)?.journal ?? "";
  }

  async saveJournal(accountId: string, json: string) {
    const a = this.accounts.get(accountId);
    if (a) a.journal = json;
  }

  async reputation(accountId: string) {
    return this.accounts.get(accountId)?.reputation ?? "";
  }

  async saveReputation(accountId: string, json: string) {
    const a = this.accounts.get(accountId);
    if (a) a.reputation = json;
  }

  async law(accountId: string) {
    return this.accounts.get(accountId)?.law ?? "";
  }

  async saveLaw(accountId: string, json: string) {
    const a = this.accounts.get(accountId);
    if (a) a.law = json;
  }

  async lastPlace(accountId: string) {
    return this.accounts.get(accountId)?.lastPlace ?? "";
  }

  async saveLastPlace(accountId: string, place: string) {
    const a = this.accounts.get(accountId);
    if (a) a.lastPlace = place.slice(0, 200);
  }

  async romance(accountId: string) {
    return this.accounts.get(accountId)?.romance ?? "";
  }

  async saveRomance(accountId: string, json: string) {
    const a = this.accounts.get(accountId);
    if (a) a.romance = json.slice(0, 20_000);
  }

  async family(accountId: string) {
    return this.accounts.get(accountId)?.family ?? "";
  }

  async retire(accountId: string, input: LegacyInput, minMs: number) {
    const a = this.accounts.get(accountId);
    if (!a) return { ok: false as const, why: "missing" as const };
    const lower = input.name.toLowerCase();
    for (const o of this.accounts.values()) if (o.id !== accountId && o.name !== "" && o.name.toLowerCase() === lower) return { ok: false as const, why: "name taken" as const };
    const plan = planLegacy({ ...a, createdAt: a.createdAt.getTime() }, input, minMs);
    if (!plan.ok) return plan;
    const before = { coins: a.coins, chest: a.chestCoins };
    Object.assign(a, plan.set);
    if (plan.tax) this.addLog(a, a.coins - before.coins, a.chestCoins - before.chest, "inheritance_tax");
    return plan;
  }

  async families(limit: number) {
    return [...this.accounts.values()].filter((a) => a.family.includes('"line":[{')).slice(0, limit).map((a) => ({ name: a.name, dob: a.dob, family: a.family }));
  }

  async saveFamily(accountId: string, json: string) {
    const a = this.accounts.get(accountId);
    if (a) a.family = json.slice(0, 10_000);
  }

  private readonly newsRows: NewsRecord[] = [];
  private readonly metaRows = new Map<string, string>();

  async meta(key: string) {
    return this.metaRows.get(key) ?? "";
  }

  async saveMeta(key: string, value: string) {
    this.metaRows.set(key, value.slice(0, 50_000));
  }
  private readonly firstKeys = new Set<string>();

  async addNews(kind: string, text: string) {
    this.newsRows.push({ at: Date.now(), kind: kind.slice(0, 20), text: text.slice(0, 300) });
  }

  async news(limit: number) {
    return this.newsRows.slice(-Math.min(Math.max(1, limit), 200)).reverse();
  }

  async claimFirst(key: string) {
    const k = key.slice(0, 80);
    if (this.firstKeys.has(k)) return false;
    this.firstKeys.add(k);
    return true;
  }

  async topBounties(limit: number) {
    const totals = new Map<string, number>();
    for (const r of this.bountyRows) totals.set(r.targetId, (totals.get(r.targetId) ?? 0) + r.coins);
    return [...totals.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, Math.min(Math.max(1, limit), 100))
      .flatMap(([id, coins]) => {
        const a = this.accounts.get(id);
        return a ? [{ accountId: id, name: a.name, dob: a.dob, coins }] : [];
      });
  }

  async giveAway(accountId: string, itemId: string, reason: string) {
    const row = this.items.get(itemId);
    if (!row || row.accountId !== accountId || !isBagPlace(row.place)) return { result: "missing" as const };
    if (row.qty <= 1) this.items.delete(itemId);
    else row.qty -= 1;
    this.logItem(accountId, itemId, row.def, -1, reason.slice(0, 40));
    return { result: "ok" as const, def: row.def };
  }

  async takeOne(accountId: string, def: string, reason: string) {
    const row = [...this.items.values()].find((i) => i.accountId === accountId && i.def === def && isBagPlace(i.place));
    if (!row) return false;
    return (await this.giveAway(accountId, row.id, reason)).result === "ok";
  }

  // ------------------------------------------------------------------ friends and bonds (task 3.7b)
  private readonly bondRows = new Map<string, { a: string; b: string; friendSince: number; kind: BondKind | ""; kindSince: number }>();
  private bondKey(x: string, y: string) {
    const { a, b } = pair(x, y);
    return `${a}|${b}`;
  }

  async bondsOf(accountId: string): Promise<BondRecord[]> {
    const out: BondRecord[] = [];
    for (const r of this.bondRows.values()) {
      if (r.a !== accountId && r.b !== accountId) continue;
      const otherId = r.a === accountId ? r.b : r.a;
      const o = this.accounts.get(otherId);
      if (o) out.push({ otherId, otherName: o.name, otherDob: o.dob, friendSince: r.friendSince, kind: r.kind, kindSince: r.kindSince });
    }
    return out;
  }

  async addFriend(x: string, y: string, max: number, now: number) {
    if (x === y || !this.accounts.has(x) || !this.accounts.has(y)) return "missing" as const;
    if (this.bondRows.has(this.bondKey(x, y))) return "already" as const;
    const count = (id: string) => [...this.bondRows.values()].filter((r) => r.a === id || r.b === id).length;
    if (count(x) >= max || count(y) >= max) return "full" as const;
    this.bondRows.set(this.bondKey(x, y), { ...pair(x, y), friendSince: now, kind: "", kindSince: 0 });
    return "ok" as const;
  }

  async removeFriend(x: string, y: string) {
    const r = this.bondRows.get(this.bondKey(x, y));
    if (!r) return "missing" as const;
    if (r.kind === "married") return "married" as const;
    this.bondRows.delete(this.bondKey(x, y));
    return "ok" as const;
  }

  async setBond(x: string, y: string, kind: BondKind, now: number, fee?: { payer: string; coins: number }): Promise<SetBondResult> {
    const r = this.bondRows.get(this.bondKey(x, y));
    if (!r || !this.accounts.has(x) || !this.accounts.has(y)) return "missing";
    if (r.kind) return "has bond";
    if (kind === "married" && [...this.bondRows.values()].some((o) => o.kind === "married" && [o.a, o.b].some((id) => id === x || id === y))) return "taken";
    if (fee && fee.coins > 0) {
      const p = this.accounts.get(fee.payer);
      if (!p || p.coins < fee.coins) return "poor";
      p.coins -= fee.coins;
      this.addLog(p, -fee.coins, 0, "wedding");
    }
    r.kind = kind;
    r.kindSince = now;
    return "ok";
  }

  async endBond(x: string, y: string) {
    const r = this.bondRows.get(this.bondKey(x, y));
    if (!r || !r.kind) return { result: "missing" as const, items: 0, coins: 0 };
    let moved = 0;
    let coins = 0;
    if (r.kind === "married") {
      for (const [owner, other] of [[r.a, r.b], [r.b, r.a]] as const) {
        const h = this.houseOfAccount(owner);
        if (!h) continue;
        const plan = planSplitChest(owner, this.owned(owner), other);
        this.applyPlan(plan);
        moved += plan.ops.length;
        const half = Math.floor(h.strongbox / 2);
        if (half > 0) {
          h.strongbox -= half;
          this.hlog(h.plot, owner, -half, h.strongbox, "divorce_split");
          const o = this.accounts.get(other)!;
          o.coins += half;
          this.addLog(o, half, 0, "divorce_split");
          coins += half;
        }
      }
    }
    r.kind = "";
    r.kindSince = 0;
    return { result: "ok" as const, items: moved, coins };
  }

  async spouseOf(accountId: string) {
    const r = [...this.bondRows.values()].find((o) => o.kind === "married" && (o.a === accountId || o.b === accountId));
    return r ? (r.a === accountId ? r.b : r.a) : null;
  }

  async householdChestMove(ownerId: string, memberId: string, itemId: string, into: boolean) {
    if (ownerId === memberId || this.bondRows.get(this.bondKey(ownerId, memberId))?.kind !== "married") return "not married" as const;
    const mine = this.owned(memberId);
    const theirs = this.owned(ownerId);
    const res = into ? planHouseholdPut(memberId, mine, ownerId, theirs, itemId) : planHouseholdTake(memberId, mine, ownerId, theirs, itemId);
    if (!("plan" in res)) return res.result;
    this.applyPlan(res.plan);
    return "ok" as const;
  }

  async waystones(accountId: string) {
    const w = this.accounts.get(accountId)?.waystones;
    return w ? w.split(",") : [];
  }

  async addWaystone(accountId: string, id: string) {
    const a = this.accounts.get(accountId);
    const list = a?.waystones ? a.waystones.split(",") : [];
    if (a && !list.includes(id)) {
      list.push(id);
      a.waystones = list.join(",");
    }
    return list;
  }

  async stable(accountId: string) {
    return this.accounts.get(accountId)?.stable ?? "";
  }

  async saveStable(accountId: string, json: string) {
    const a = this.accounts.get(accountId);
    if (a) a.stable = json;
  }

  async buyMount(accountId: string, kind: MountKind, price: number) {
    if (!Number.isInteger(price) || price <= 0) return "empty" as const;
    const a = this.accounts.get(accountId);
    if (!a) return "empty" as const;
    const st = parseStable(a.stable);
    if (st.mounts.includes(kind)) return "owned" as const;
    if (a.coins < price) return "poor" as const;
    st.mounts.push(kind);
    a.coins -= price;
    a.stable = JSON.stringify(st);
    this.addLog(a, -price, 0, `mount:${kind}`);
    return "ok" as const;
  }

  async offerTreat(accountId: string, itemId: string, def: string, kin: KinRecord | null, max: number, reason: string) {
    const a = this.accounts.get(accountId);
    const row = this.items.get(itemId);
    if (!a || !row || row.accountId !== accountId || row.def !== def || !isHeld(row.place) || row.qty < 1) return "missing" as const;
    const st = parseStable(a.stable);
    if (kin && st.kin.length >= max) return "full" as const;
    if (row.qty === 1) this.items.delete(itemId);
    else row.qty -= 1;
    this.logItem(accountId, itemId, def, -1, reason);
    if (kin) {
      st.kin.push(kin);
      a.stable = JSON.stringify(st);
    }
    return "ok" as const;
  }

  private readonly bountyRows: { targetId: string; posterId: string; coins: number }[] = [];

  async postBounty(posterId: string, targetId: string, coins: number) {
    if (posterId === targetId) return "self" as const;
    if (!Number.isInteger(coins) || coins <= 0) return "poor" as const;
    const poster = this.accounts.get(posterId);
    if (!poster || !this.accounts.get(targetId)) return "missing" as const;
    if (poster.coins < coins) return "poor" as const;
    poster.coins -= coins;
    this.addLog(poster, -coins, 0, "bounty_post");
    this.bountyRows.push({ targetId, posterId, coins });
    return "ok" as const;
  }

  async bountyTotals(targetIds: string[]) {
    const out: Record<string, number> = {};
    for (const r of this.bountyRows) if (targetIds.includes(r.targetId)) out[r.targetId] = (out[r.targetId] ?? 0) + r.coins;
    return out;
  }

  async claimBounties(targetId: string, claimerId: string) {
    if (targetId === claimerId) return 0;
    const claimer = this.accounts.get(claimerId);
    if (!claimer) return 0;
    let total = 0;
    for (let i = this.bountyRows.length - 1; i >= 0; i--) {
      if (this.bountyRows[i]!.targetId !== targetId) continue;
      total += this.bountyRows[i]!.coins;
      this.bountyRows.splice(i, 1);
    }
    if (total <= 0) return 0;
    claimer.coins += total;
    this.addLog(claimer, total, 0, "bounty_claim");
    return total;
  }

  // ---------- houses (task 3.6b) ----------
  private readonly houseRows = new Map<number, Omit<HouseRecord, "ownerName">>();
  private readonly houseLogRows: HouseLogEntry[] = [];
  private houseLogSeq = 1;
  private hlog(plot: number, accountId: string, delta: number, strongboxAfter: number, reason: string) {
    this.houseLogRows.push({ id: this.houseLogSeq++, plot, accountId, delta, strongboxAfter, reason, createdAt: new Date() });
  }
  private houseOfAccount(accountId: string) {
    return [...this.houseRows.values()].find((h) => h.ownerId === accountId);
  }

  async houses(): Promise<HouseRecord[]> {
    return [...this.houseRows.values()].map((h) => ({ ...h, ownerName: this.accounts.get(h.ownerId)?.name ?? "" }));
  }

  async buyHouse(accountId: string, plot: number, price: number, paidUntil: number): Promise<HouseBuyResult> {
    const a = this.accounts.get(accountId);
    if (!a) return "missing";
    if (this.houseRows.has(plot)) return "taken";
    if (this.houseOfAccount(accountId)) return "has one";
    if (a.coins < price) return "poor";
    a.coins -= price;
    this.addLog(a, -price, 0, `house_buy:${plot}`);
    this.houseRows.set(plot, { plot, ownerId: accountId, access: "private", strongbox: 0, paidUntil, dormant: false });
    this.hlog(plot, accountId, 0, 0, "bought");
    return "ok";
  }

  async setHouseAccess(accountId: string, access: HouseAccess) {
    const h = this.houseOfAccount(accountId);
    if (h) h.access = access;
    return !!h;
  }

  async strongbox(accountId: string, delta: number, max: number): Promise<StrongboxResult> {
    if (!Number.isInteger(delta) || delta === 0) return "empty";
    const a = this.accounts.get(accountId);
    const h = this.houseOfAccount(accountId);
    if (!a || !h) return "none";
    if (delta > 0 && a.coins < delta) return "poor";
    if (delta > 0 && h.strongbox + delta > max) return "full";
    if (delta < 0 && h.strongbox < -delta) return "empty";
    a.coins -= delta;
    h.strongbox += delta;
    this.addLog(a, -delta, 0, delta > 0 ? "strongbox_in" : "strongbox_out");
    this.hlog(h.plot, accountId, delta, h.strongbox, delta > 0 ? "deposit" : "withdraw");
    return "ok";
  }

  async chargeUpkeep(plot: number, upkeep: number, now: number, weekMs: number) {
    const h = this.houseRows.get(plot);
    if (!h || h.dormant || h.paidUntil > now) return "not due" as const;
    if (h.strongbox < upkeep) {
      h.dormant = true;
      this.hlog(plot, h.ownerId, 0, h.strongbox, "dormant");
      return "dormant" as const;
    }
    h.strongbox -= upkeep;
    h.paidUntil += weekMs;
    this.hlog(plot, h.ownerId, -upkeep, h.strongbox, "upkeep");
    return "paid" as const;
  }

  async wakeHouse(accountId: string, upkeep: number, now: number, weekMs: number) {
    const a = this.accounts.get(accountId);
    const h = this.houseOfAccount(accountId);
    if (!a || !h) return "none" as const;
    if (!h.dormant) return "awake" as const;
    if (a.coins < upkeep) return "poor" as const;
    a.coins -= upkeep;
    h.dormant = false;
    h.paidUntil = now + weekMs;
    this.addLog(a, -upkeep, 0, "house_wake");
    this.hlog(h.plot, accountId, 0, h.strongbox, "woken");
    return "ok" as const;
  }

  async abandonHouse(accountId: string, refund: number) {
    const a = this.accounts.get(accountId);
    const h = this.houseOfAccount(accountId);
    if (!a || !h) return null;
    const back = refund + h.strongbox;
    a.coins += back;
    this.houseRows.delete(h.plot);
    this.addLog(a, back, 0, `house_abandon:${h.plot}`);
    this.hlog(h.plot, accountId, -h.strongbox, 0, "abandoned");
    return back;
  }

  async releaseDormant(before: number) {
    const freed: number[] = [];
    for (const h of [...this.houseRows.values()]) {
      if (!h.dormant || h.paidUntil >= before) continue;
      if ((await this.abandonHouse(h.ownerId, 0)) !== null) freed.push(h.plot);
    }
    return freed;
  }

  async houseLog(plot: number) {
    return this.houseLogRows.filter((r) => r.plot === plot);
  }

  // ---------- guilds (task 3.5) ----------
  private readonly guildRows = new Map<number, GuildRecord>();
  private readonly memberRows = new Map<string, { guildId: number; rank: GuildRank; joinedAt: number; seq: number }>();
  private guildSeq = 1;
  private joinSeq = 1;

  async createGuild(founderId: string, name: string, tag: string, cost: number): Promise<GuildCreateResult> {
    const a = this.accounts.get(founderId);
    if (!a) return { ok: false, why: "missing" };
    if (this.memberRows.has(founderId)) return { ok: false, why: "in a guild" };
    const guilds = [...this.guildRows.values()];
    if (guilds.some((g) => g.name.toLowerCase() === name.toLowerCase())) return { ok: false, why: "name taken" };
    if (guilds.some((g) => g.tag.toUpperCase() === tag.toUpperCase())) return { ok: false, why: "tag taken" };
    if (a.coins < cost) return { ok: false, why: "poor" };
    a.coins -= cost;
    this.addLog(a, -cost, 0, "guild_found");
    const guild = { id: this.guildSeq++, name, tag, motd: "" };
    this.guildRows.set(guild.id, guild);
    this.memberRows.set(founderId, { guildId: guild.id, rank: "leader", joinedAt: Date.now(), seq: this.joinSeq++ });
    return { ok: true, guild: { ...guild } };
  }

  async guildOf(accountId: string) {
    const m = this.memberRows.get(accountId);
    const g = m && this.guildRows.get(m.guildId);
    return m && g ? { guild: { ...g }, rank: m.rank } : null;
  }

  async guildMembers(guildId: number): Promise<GuildMemberRecord[]> {
    return [...this.memberRows.entries()]
      .filter(([, m]) => m.guildId === guildId)
      .sort((x, y) => x[1].seq - y[1].seq)
      .map(([accountId, m]) => ({ accountId, name: this.accounts.get(accountId)?.name ?? "", rank: m.rank, joinedAt: m.joinedAt }));
  }

  async joinGuild(guildId: number, accountId: string, max: number): Promise<GuildJoinResult> {
    if (!this.guildRows.has(guildId) || !this.accounts.has(accountId)) return "missing";
    if (this.memberRows.has(accountId)) return "in a guild";
    if ((await this.guildMembers(guildId)).length >= max) return "full";
    this.memberRows.set(accountId, { guildId, rank: "member", joinedAt: Date.now(), seq: this.joinSeq++ });
    return "ok";
  }

  async leaveGuild(accountId: string): Promise<GuildLeaveResult> {
    const me = this.memberRows.get(accountId);
    if (!me) return null;
    this.memberRows.delete(accountId);
    const rest = await this.guildMembers(me.guildId);
    if (!rest.length) {
      this.guildRows.delete(me.guildId);
      return { guildId: me.guildId, disbanded: true, newLeader: null };
    }
    let newLeader: string | null = null;
    if (me.rank === "leader") {
      newLeader = (rest.find((r) => r.rank === "officer") ?? rest[0]!).accountId;
      this.memberRows.get(newLeader)!.rank = "leader";
    }
    return { guildId: me.guildId, disbanded: false, newLeader };
  }

  // ---------- guild treasury and hall (task 3.6d) ----------
  private readonly halls = new Map<number, GuildHallRecord>();
  private readonly glog: { guildId: number; accountId: string; delta: number; after: number; reason: string; at: number }[] = [];

  private hallOf(guildId: number): GuildHallRecord | undefined {
    if (!this.guildRows.has(guildId)) return undefined;
    let h = this.halls.get(guildId);
    if (!h) this.halls.set(guildId, (h = { guildId, treasury: 0, hallUntil: 0, dormant: false, upgrades: [], banner: 0 }));
    return h;
  }

  private glogPush(guildId: number, accountId: string, delta: number, after: number, reason: string, at = Date.now()) {
    this.glog.push({ guildId, accountId, delta, after, reason, at });
  }

  async guildHall(guildId: number) {
    const h = this.hallOf(guildId);
    return h ? { ...h, upgrades: [...h.upgrades] } : null;
  }

  async guildHalls() {
    return [...this.halls.values()].filter((h) => h.hallUntil > 0 && this.guildRows.has(h.guildId)).map((h) => ({ ...h, upgrades: [...h.upgrades] }));
  }

  async guildTreasury(guildId: number, accountId: string, delta: number, rank: GuildRank, now: number): Promise<TreasuryResult> {
    if (!Number.isInteger(delta) || delta === 0) return "empty";
    const a = this.accounts.get(accountId);
    const g = this.hallOf(guildId);
    if (!a || !g) return "missing";
    if (delta > 0) {
      if (a.coins < delta) return "poor";
      if (g.treasury + delta > GUILD_TREASURY_MAX) return "full";
    } else {
      if (g.treasury < -delta) return "empty";
      const taken = this.glog.filter((l) => l.guildId === guildId && l.accountId === accountId && l.reason === "withdraw" && l.at >= now - 24 * 3600_000).reduce((n, l) => n - l.delta, 0);
      if (-delta > withdrawLimit(rank, taken)) return "limit";
    }
    a.coins -= delta;
    g.treasury += delta;
    this.addLog(a, -delta, 0, delta > 0 ? `guild_deposit:${guildId}` : `guild_withdraw:${guildId}`);
    this.glogPush(guildId, accountId, delta, g.treasury, delta > 0 ? "deposit" : "withdraw", now);
    const upkeep = weeklyUpkeep(g.upgrades);
    if (delta > 0 && g.hallUntil && g.dormant && g.treasury >= upkeep) {
      g.treasury -= upkeep;
      g.dormant = false;
      g.hallUntil = now + GUILD_HALL_WEEK_MS;
      this.glogPush(guildId, accountId, -upkeep, g.treasury, "upkeep:reopened", now);
    }
    return "ok";
  }

  async buyGuildHall(guildId: number, accountId: string, vaultName: string, now: number) {
    const g = this.hallOf(guildId);
    if (!g) return "missing" as const;
    if (g.hallUntil) return "has one" as const;
    if (g.treasury < GUILD_HALL_PRICE) return "poor" as const;
    g.treasury -= GUILD_HALL_PRICE;
    g.hallUntil = now + GUILD_HALL_WEEK_MS;
    g.dormant = false;
    this.glogPush(guildId, accountId, -GUILD_HALL_PRICE, g.treasury, "hall", now);
    const id = guildVaultId(guildId);
    if (!this.accounts.has(id)) {
      const at = new Date(now);
      this.accounts.set(id, {
        id, dob: "2000-01-01", name: vaultName.slice(0, 40), appearance: "{}", saveCodeHash: null, createdAt: at, lastSeenAt: at,
        coins: 0, chestCoins: 0, roomUntil: null, restPoint: null, skills: "{}", title: "", kit: 0, needs: "", journal: "", reputation: "", law: "", waystones: "", lastPlace: "", romance: "", family: "", stable: "",
      });
    }
    return "ok" as const;
  }

  async buyGuildUpgrade(guildId: number, accountId: string, upgrade: GuildUpgradeId) {
    const g = this.hallOf(guildId);
    if (!g) return "missing" as const;
    if (!g.hallUntil) return "no hall" as const;
    if (g.dormant) return "closed" as const;
    if (g.upgrades.includes(upgrade)) return "has it" as const;
    const price = GUILD_UPGRADES[upgrade].price;
    if (g.treasury < price) return "poor" as const;
    g.treasury -= price;
    g.upgrades.push(upgrade);
    this.glogPush(guildId, accountId, -price, g.treasury, `upgrade:${upgrade}`);
    return "ok" as const;
  }

  async setGuildBanner(guildId: number, colour: number) {
    const g = this.hallOf(guildId);
    if (g) g.banner = colour;
  }

  async chargeGuildUpkeep(guildId: number, now: number) {
    const g = this.hallOf(guildId);
    if (!g?.hallUntil || g.dormant || g.hallUntil > now) return "not due" as const;
    const upkeep = weeklyUpkeep(g.upgrades);
    if (g.treasury < upkeep) {
      g.dormant = true;
      this.glogPush(guildId, "", 0, g.treasury, "closed", now);
      return "dormant" as const;
    }
    g.treasury -= upkeep;
    g.hallUntil += GUILD_HALL_WEEK_MS;
    this.glogPush(guildId, "", -upkeep, g.treasury, "upkeep", now);
    return "paid" as const;
  }

  async guildLog(guildId: number, limit: number): Promise<GuildLogLine[]> {
    return this.glog
      .filter((l) => l.guildId === guildId)
      .slice(-limit)
      .reverse()
      .map((l) => ({ name: this.accounts.get(l.accountId)?.name ?? "", delta: l.delta, after: l.after, reason: l.reason, at: l.at }));
  }

  async guildChest(guildId: number) {
    return this.owned(guildVaultId(guildId)).filter((i) => isGuildChestPlace(i.place));
  }

  async guildChestMove(guildId: number, accountId: string, itemId: string, into: boolean) {
    const g = this.hallOf(guildId);
    if (!g?.hallUntil) return "no hall" as const;
    const vaultId = guildVaultId(guildId);
    if (!this.accounts.has(accountId) || !this.accounts.has(vaultId)) return "missing" as const;
    const mine = this.owned(accountId);
    const vault = this.owned(vaultId);
    const r = into ? planGuildPut(accountId, mine, vaultId, vault, itemId, chestSizeFor(g.upgrades), guildId) : planGuildTake(accountId, mine, vaultId, vault, itemId, guildId);
    if (!("plan" in r)) return r.result;
    this.applyPlan(r.plan);
    return "ok" as const;
  }

  async setGuildRank(guildId: number, accountId: string, rank: GuildRank) {
    const m = this.memberRows.get(accountId);
    if (!m || m.guildId !== guildId) return false;
    if (rank === "leader") for (const o of this.memberRows.values()) if (o.guildId === guildId && o.rank === "leader") o.rank = "officer";
    m.rank = rank;
    return true;
  }

  async setGuildMotd(guildId: number, motd: string) {
    const g = this.guildRows.get(guildId);
    if (g) g.motd = motd;
  }

  private readonly plotRows = new Map<string, PlotRecord>();

  async plots() {
    return [...this.plotRows.values()].map((r) => ({ ...r }));
  }

  async rentPlot(accountId: string, plotId: string, ownerName: string, price: number, until: number, now: number): Promise<RentResult> {
    const a = this.accounts.get(accountId);
    if (!a) return "poor";
    const row = this.plotRows.get(plotId);
    if (row && row.accountId !== accountId && row.until > now) return "taken";
    if ([...this.plotRows.values()].some((r) => r.accountId === accountId && r.id !== plotId && r.until > now)) return "has";
    if (a.coins < price) return "poor";
    a.coins -= price;
    this.addLog(a, -price, 0, `rent:${plotId}`);
    const keep = row && row.accountId === accountId && row.until > now;
    this.plotRows.set(plotId, { id: plotId, accountId, ownerName, until, crops: keep ? row.crops : "[]" });
    return "ok";
  }

  async savePlotCrops(plotId: string, crops: string) {
    const row = this.plotRows.get(plotId);
    if (row) row.crops = crops;
  }

  async releasePlot(plotId: string, accountId: string) {
    if (this.plotRows.get(plotId)?.accountId === accountId) this.plotRows.delete(plotId);
  }

  async deathLoss(victimId: string, share: number, killerId: string | null) {
    if (!(share > 0) || share > 1 || killerId === victimId) return 0;
    const victim = this.accounts.get(victimId);
    if (!victim) return 0;
    const lost = Math.floor(victim.coins * share);
    if (lost <= 0) return 0;
    victim.coins -= lost;
    const killer = killerId ? this.accounts.get(killerId) : undefined;
    this.addLog(victim, -lost, 0, killer ? "death_robbed" : "death_loss");
    if (killer) {
      killer.coins += lost;
      this.addLog(killer, lost, 0, "pvp_loot");
    }
    return lost;
  }

  async economyLog(accountId: string) {
    return this.log.filter((e) => e.accountId === accountId).map((e) => ({ ...e }));
  }

  async byToken(token: string) {
    const id = this.sessions.get(sha256(token));
    const a = id ? this.accounts.get(id) : undefined;
    return a ? { ...a } : undefined;
  }

  async rotateSaveCode(accountId: string) {
    const code = newSaveCode();
    const a = this.accounts.get(accountId);
    if (a) a.saveCodeHash = sha256(code);
    return code;
  }

  async loginWithSaveCode(code: string) {
    const hash = sha256(code);
    const account = [...this.accounts.values()].find((a) => a.saveCodeHash === hash);
    if (!account) return undefined;
    const token = newToken();
    this.sessions.set(sha256(token), account.id);
    return { account: { ...account }, token };
  }

  async touch(accountId: string) {
    const a = this.accounts.get(accountId);
    if (a) a.lastSeenAt = new Date();
  }

  async block(accountId: string, blockedId: string) {
    this.blocks.add(`${accountId}|${blockedId}`);
  }

  async unblock(accountId: string, blockedId: string) {
    this.blocks.delete(`${accountId}|${blockedId}`);
  }

  async blockedEitherWay(accountId: string) {
    const out = new Set<string>();
    for (const pair of this.blocks) {
      const [a, b] = pair.split("|") as [string, string];
      if (a === accountId) out.add(b);
      else if (b === accountId) out.add(a);
    }
    return out;
  }

  async addReport(r: NewReport) {
    const row: Report = { ...r, id: this.nextReport++, evidence: JSON.stringify(r.evidence), status: "open", strikes: 0, createdAt: new Date() };
    this.reports.push(row);
    return { ...row };
  }

  async listReports(status: string, limit = 100) {
    return this.reports
      .filter((r) => r.status === status)
      .sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime() || y.id - x.id)
      .slice(0, limit)
      .map((r) => ({ ...r }));
  }

  async setReportStatus(id: number, status: string) {
    const r = this.reports.find((x) => x.id === id);
    if (r) r.status = status;
  }

  async setProfile(accountId: string, name: string, appearance: string) {
    const lower = name.toLowerCase();
    // Same rule as the database's unique index: names are unique ignoring capitals.
    for (const a of this.accounts.values()) if (a.id !== accountId && a.name !== "" && a.name.toLowerCase() === lower) return false;
    const a = this.accounts.get(accountId);
    if (a) Object.assign(a, { name, appearance });
    return true;
  }
}

/**
 * Open the account store:
 * - DATABASE_URL set: real Postgres (Neon/Supabase), saves survive restarts;
 * - otherwise plain memory (light; resets when the server restarts);
 * - `engine: "pglite"` (tests): an in-memory Postgres, to check the SQL itself.
 */
export async function openStore(
  databaseUrl = process.env.DATABASE_URL,
  opts: { engine?: "memory" | "pglite" } = {},
): Promise<{ store: AccountStore; persistent: boolean }> {
  if (databaseUrl) {
    const { Pool } = await import("pg");
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const pool = new Pool({
      connectionString: databaseUrl,
      max: 5,
      ssl: databaseUrl.includes("localhost") ? undefined : { rejectUnauthorized: false },
    });
    const store = new SqlAccountStore(drizzle(pool) as unknown as Db);
    await store.migrate();
    return { store, persistent: true };
  }
  if (opts.engine === "pglite") {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const store = new SqlAccountStore(drizzle(new PGlite()) as unknown as Db);
    await store.migrate();
    return { store, persistent: false };
  }
  return { store: new MemoryAccountStore(), persistent: false };
}

/** Saved skills JSON → {skill: xp}, dropping anything that isn't a finite non-negative number. */
/** Saved needs, each clamped to 0..100 (null if never saved or unreadable). */
export function parseNeeds(json: string | undefined): Needs | null {
  if (!json) return null;
  try {
    const n = JSON.parse(json) as Record<string, unknown>;
    const v = (k: string) => (typeof n[k] === "number" && Number.isFinite(n[k]) ? Math.max(0, Math.min(100, n[k] as number)) : 100);
    return { hunger: v("hunger"), thirst: v("thirst"), warmth: v("warmth") };
  } catch {
    return null;
  }
}

function parseSkills(json: string | undefined): Record<string, number> {
  try {
    const raw = JSON.parse(json ?? "{}") as unknown;
    if (!raw || typeof raw !== "object") return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof v === "number" && Number.isFinite(v) && v >= 0) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}
