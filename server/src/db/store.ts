import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, desc, eq, or, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { ITEMS, SAVE_CODE_ALPHABET, isBagPlace, STARTING_COINS, WORLD_DAY_MS, repairCost, type EquipSlot, type ItemView, type Needs, type Wallet } from "@talesreach/shared";
import { CREATE_TABLES, accounts, blocks, economyLog, itemLog, items, plots, reports, sessions } from "./schema.js";
import { KIT_VERSION, planExchange, planGrant, planKit, planMove, type ExchangeRequest, type ExchangeResult, type Grant, type MoveResult } from "./inventory.js";

export type Account = typeof accounts.$inferSelect;
export type Report = typeof reports.$inferSelect;
export type EconomyEntry = typeof economyLog.$inferSelect;
export type CoinResult = "ok" | "poor" | "empty";
export type ItemLogEntry = typeof itemLog.$inferSelect;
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

export interface PlotRecord {
  id: string;
  accountId: string;
  ownerName: string;
  until: number;
  crops: string;
}
export type RentResult = "ok" | "taken" | "has" | "poor";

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
  /** Take/give items and coins in one transaction (crafting, gathering, shops). Logged. */
  exchange(accountId: string, req: ExchangeRequest): Promise<ExchangeResult>;
  /** Coins earned selling to NPC shops since then (the daily cap). */
  vendorEarnings(accountId: string, sinceMs: number): Promise<number>;
}

const toView = (r: { id: string; def: string; qty: number; dur: number; place: string }): ItemView => ({ id: r.id, def: r.def, qty: r.qty, dur: r.dur, place: r.place });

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
        await tx.insert(items).values({ id, accountId, def: c.def, qty: c.qty, dur: c.dur, place: c.place });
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
      if (!row) return "missing";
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
      if (!a || !row || !def) return { result: "missing" as const, cost: 0 };
      const cost = repairCost(def, row.dur);
      if (cost <= 0) return { result: "fine" as const, cost: 0 };
      if (a.coins < cost) return { result: "poor" as const, cost };
      await tx.update(accounts).set({ coins: a.coins - cost }).where(eq(accounts.id, accountId));
      await tx.insert(economyLog).values({ accountId, coinsDelta: -cost, chestDelta: 0, coinsAfter: a.coins - cost, chestAfter: a.chestCoins, reason: `repair:${row.def}` });
      await tx.update(items).set({ dur: def.durability ?? 0 }).where(eq(items.id, itemId));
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
      coins: STARTING_COINS, chestCoins: 0, roomUntil: null, restPoint: null, skills: "{}", title: "", kit: 0, needs: "", journal: "",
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
    if (!row || row.accountId !== accountId) return "missing";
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
    if (!a || !row || row.accountId !== accountId || !def) return { result: "missing", cost: 0 };
    const cost = repairCost(def, row.dur);
    if (cost <= 0) return { result: "fine", cost: 0 };
    if (a.coins < cost) return { result: "poor", cost };
    a.coins -= cost;
    this.addLog(a, -cost, 0, `repair:${row.def}`);
    row.dur = def.durability ?? 0;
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
