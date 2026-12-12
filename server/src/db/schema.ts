import { sql } from "drizzle-orm";
import { boolean, integer, pgTable, primaryKey, serial, text, timestamp } from "drizzle-orm/pg-core";

/** One row per player account (guest or saved). */
export const accounts = pgTable("accounts", {
  id: text("id").primaryKey(),
  /** YYYY-MM-DD; needed to know when a minor account becomes adult. Never shown to anyone. */
  dob: text("dob").notNull(),
  /** Display name chosen in the character creator (empty until then). */
  name: text("name").notNull().default(""),
  /** Appearance choices from the character creator, as JSON (validated by the server). */
  appearance: text("appearance").notNull().default("{}"),
  /** SHA-256 of the current save code, if the player made one. */
  saveCodeHash: text("save_code_hash").unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  /** Coins carried, and coins kept in the inn-room chest. Changed only in transactions, always logged. */
  coins: integer("coins").notNull().default(0),
  chestCoins: integer("chest_coins").notNull().default(0),
  /** The inn room is rented until this moment (null = no room). */
  roomUntil: timestamp("room_until", { withTimezone: true }),
  /** Which bed the player last rested in (they wake there while the room is rented). */
  restPoint: text("rest_point"),
  /** Skill practice as JSON {skillId: xp} (levels are worked out from it; see shared/src/skills.ts). */
  skills: text("skills").notNull().default("{}"),
  /** The title shown above the player's name (earned from skill milestones), or "". */
  title: text("title").notNull().default(""),
  /** 1 once the starting kit (coat, boots, bread) has been handed out. */
  kit: integer("kit").notNull().default(0),
  /** Hunger, thirst and warmth as JSON (task 2.8); "" = full. They pause while logged out. */
  needs: text("needs").notNull().default(""),
  /** Quests taken and done, bounty cooldowns and what NPCs remember about you, as JSON (task 2.10). */
  journal: text("journal").notNull().default(""),
  /** Standing with each town/faction and Fame/Infamy as JSON (task 3.3); "" = all neutral. */
  reputation: text("reputation").notNull().default(""),
  /** Wanted stars, jail time left and recent player kills as JSON (task 3.4); "" = clean. */
  law: text("law").notNull().default(""),
  /** Waystones this character has found (comma-separated ids). */
  waystones: text("waystones").notNull().default(""),
  /** Where you logged out and the practice weapon you held, as JSON {map,x,y,weapon}; "" = never. */
  lastPlace: text("last_place").notNull().default(""),
  /** Friendship, courting and marriage with villagers (task 3.7a), JSON. */
  romance: text("romance").notNull().default(""),
  family: text("family").notNull().default(""),
  /** Mounts, Wildkin and the Wildkin journal (JSON, see shared/mounts.ts StableData; "" = empty). */
  stable: text("stable").notNull().default(""),
});

/**
 * Every item in the world: one row each, with its own unique id (task 2.7). Stackable things
 * (bread, pelts) are one row with a quantity. `place` is "b0".."b23" (bag) or an equip slot.
 * Changed only inside transactions that first lock the owner's account row.
 */
export const items = pgTable("items", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  def: text("def").notNull(),
  qty: integer("qty").notNull().default(1),
  /** Durability left (gear); 0 for things that don't wear. */
  dur: integer("dur").notNull().default(0),
  place: text("place").notNull(),
  /** Crafted gear (task 3.2): 0 Crude, 1 Common, 2 Fine, 3 Masterwork; and who made a Masterwork. */
  quality: integer("quality").notNull().default(1),
  maker: text("maker").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Rented farm plots (task 2.11): who rents each one, until when, and what's growing (JSON). */
export const plots = pgTable("plots", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  ownerName: text("owner_name").notNull(),
  rentUntil: timestamp("rent_until", { withTimezone: true }).notNull(),
  crops: text("crops").notNull().default("[]"),
});

/** Things for sale at the Trading Post (task 3.1). The item row itself waits in place "market". */
export const marketListings = pgTable("market_listings", {
  id: serial("id").primaryKey(),
  sellerId: text("seller_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  sellerName: text("seller_name").notNull(),
  itemId: text("item_id").notNull(),
  def: text("def").notNull(),
  qty: integer("qty").notNull(),
  dur: integer("dur").notNull().default(0),
  quality: integer("quality").notNull().default(1),
  price: integer("price").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  /** A player's stall it's sold at (task 4.3); "" = the Trading Post. */
  stall: text("stall").notNull().default(""),
});

/** The kingdom's treasury (task 4.3): one row per realm. */
export const treasury = pgTable("treasury", {
  realm: text("realm").primaryKey(),
  coins: integer("coins").notNull().default(0),
});
/** Append-only: every coin in or out of a treasury. */
export const treasuryLog = pgTable("treasury_log", {
  id: serial("id").primaryKey(),
  realm: text("realm").notNull(),
  accountId: text("account_id").notNull().default(""),
  delta: integer("delta").notNull(),
  after: integer("after").notNull(),
  reason: text("reason").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** "Wanted" orders (task 3.1). The coins for what's still wanted (qty × price) are held by the post. */
export const marketOrders = pgTable("market_orders", {
  id: serial("id").primaryKey(),
  buyerId: text("buyer_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  buyerName: text("buyer_name").notNull(),
  def: text("def").notNull(),
  qty: integer("qty").notNull(),
  price: integer("price").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

/** Coins players have put on a criminal's head (task 3.4). Held until someone downs them. */
export const bounties = pgTable("bounties", {
  id: serial("id").primaryKey(),
  targetId: text("target_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  posterId: text("poster_id").notNull(),
  coins: integer("coins").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Guilds (task 3.5). Names and tags are unique ignoring capitals (`name_key`, `tag_key`). */
export const guilds = pgTable("guilds", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  nameKey: text("name_key").notNull().unique(),
  tag: text("tag").notNull(),
  tagKey: text("tag_key").notNull().unique(),
  motd: text("motd").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  /** Task 3.6d: the shared treasury; the hall (paid until; null = no hall), closed for unpaid upkeep, upgrades and banner colour. */
  treasury: integer("treasury").notNull().default(0),
  hallUntil: timestamp("hall_until", { withTimezone: true }),
  hallDormant: boolean("hall_dormant").notNull().default(false),
  upgrades: text("upgrades").notNull().default(""),
  banner: integer("banner").notNull().default(0),
});

/** Append-only record of every coin into or out of a guild treasury (task 3.6d), with who did it. */
export const guildLog = pgTable("guild_log", {
  id: serial("id").primaryKey(),
  guildId: integer("guild_id").notNull(),
  accountId: text("account_id").notNull(),
  delta: integer("delta").notNull(),
  treasuryAfter: integer("treasury_after").notNull(),
  reason: text("reason").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** One row per guild member; an account is in at most one guild (primary key). */
export const guildMembers = pgTable("guild_members", {
  accountId: text("account_id").primaryKey().references(() => accounts.id, { onDelete: "cascade" }),
  guildId: integer("guild_id").notNull().references(() => guilds.id, { onDelete: "cascade" }),
  rank: text("rank").notNull(),
  joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Houses in the Hearthside Ward (task 3.6b): one row per owned plot; one house per account. */
export const houses = pgTable("houses", {
  plot: integer("plot").primaryKey(),
  ownerId: text("owner_id").notNull().unique().references(() => accounts.id, { onDelete: "cascade" }),
  access: text("access").notNull().default("private"),
  strongbox: integer("strongbox").notNull().default(0),
  paidUntil: timestamp("paid_until", { withTimezone: true }).notNull(),
  dormant: boolean("dormant").notNull().default(false),
  boughtAt: timestamp("bought_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Append-only record of every coin into or out of a house strongbox, and every purchase/upkeep. */
export const houseLog = pgTable("house_log", {
  id: serial("id").primaryKey(),
  plot: integer("plot").notNull(),
  accountId: text("account_id").notNull(),
  delta: integer("delta").notNull(),
  strongboxAfter: integer("strongbox_after").notNull(),
  reason: text("reason").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Append-only record of every item that appears, changes hands, merges or is destroyed. */
export const itemLog = pgTable("item_log", {
  id: serial("id").primaryKey(),
  accountId: text("account_id").notNull(),
  itemId: text("item_id").notNull(),
  def: text("def").notNull(),
  qtyDelta: integer("qty_delta").notNull(),
  reason: text("reason").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Append-only record of every coin change (CLAUDE.md security rules). Never updated or deleted. */
export const economyLog = pgTable("economy_log", {
  id: serial("id").primaryKey(),
  accountId: text("account_id").notNull(),
  /** Change to coins carried and to the chest (either may be 0). */
  coinsDelta: integer("coins_delta").notNull(),
  chestDelta: integer("chest_delta").notNull(),
  coinsAfter: integer("coins_after").notNull(),
  chestAfter: integer("chest_after").notNull(),
  reason: text("reason").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Device logins: each device holds a random secret; we store only its SHA-256. */
export const sessions = pgTable("sessions", {
  tokenHash: text("token_hash").primaryKey(),
  accountId: text("account_id")
    .notNull()
    .references(() => accounts.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Player A has blocked player B: B's chat and invites never reach A (and vice versa). */
export const blocks = pgTable(
  "blocks",
  {
    accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
    blockedId: text("blocked_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.blockedId] })],
);

/** Friends and bonds between players (task 3.7b). One row per pair, a < b. */
/** The Herald (task 3.8): append-only world news, written by the server from templates. */
export const news = pgTable("news", {
  id: serial("id").primaryKey(),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  kind: text("kind").notNull(),
  text: text("text").notNull(),
});
/** Small world-wide settings saved as JSON (task 4.1: "realm" — offices, policies, knights). */
export const meta = pgTable("meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull().default(""),
});
/** "First in the realm" achievements: each key can be claimed once. */
export const firsts = pgTable("firsts", {
  key: text("key").primaryKey(),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
});

export const bonds = pgTable(
  "bonds",
  {
    a: text("a").notNull().references(() => accounts.id, { onDelete: "cascade" }),
    b: text("b").notNull().references(() => accounts.id, { onDelete: "cascade" }),
    friendSince: timestamp("friend_since", { withTimezone: true }).notNull(),
    /** "" (friends), "best", "sibling" or "married". */
    kind: text("kind").notNull().default(""),
    kindSince: timestamp("kind_since", { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.a, t.b] })],
);

/** Player reports: the admin queue. Evidence is the recent chat, captured by the server. */
export const reports = pgTable("reports", {
  id: serial("id").primaryKey(),
  reporterId: text("reporter_id").notNull(),
  reportedId: text("reported_id").notNull(),
  reportedName: text("reported_name").notNull(),
  reason: text("reason").notNull(),
  note: text("note").notNull().default(""),
  evidence: text("evidence").notNull().default("[]"),
  status: text("status").notNull().default("open"),
  strikes: integer("strikes").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Create tables if missing (small, explicit migration run at start-up; one statement each). */
export const CREATE_TABLES = [
  sql`CREATE TABLE IF NOT EXISTS accounts (
    id text PRIMARY KEY,
    dob text NOT NULL,
    name text NOT NULL DEFAULT '',
    appearance text NOT NULL DEFAULT '{}',
    save_code_hash text UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now(),
    last_seen_at timestamptz NOT NULL DEFAULT now()
  )`,
  sql`CREATE TABLE IF NOT EXISTS sessions (
    token_hash text PRIMARY KEY,
    account_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  sql`CREATE INDEX IF NOT EXISTS sessions_account_idx ON sessions(account_id)`,
  // Character names are unique, ignoring capital letters (empty = not chosen yet).
  sql`CREATE UNIQUE INDEX IF NOT EXISTS accounts_name_unique ON accounts (lower(name)) WHERE name <> ''`,
  sql`CREATE TABLE IF NOT EXISTS blocks (
    account_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    blocked_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (account_id, blocked_id)
  )`,
  sql`CREATE TABLE IF NOT EXISTS reports (
    id serial PRIMARY KEY,
    reporter_id text NOT NULL,
    reported_id text NOT NULL,
    reported_name text NOT NULL,
    reason text NOT NULL,
    note text NOT NULL DEFAULT '',
    evidence text NOT NULL DEFAULT '[]',
    status text NOT NULL DEFAULT 'open',
    strikes integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  sql`CREATE INDEX IF NOT EXISTS reports_status_idx ON reports(status, created_at)`,
  sql`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS coins integer NOT NULL DEFAULT 0`,
  sql`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS chest_coins integer NOT NULL DEFAULT 0`,
  sql`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS room_until timestamptz`,
  sql`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS rest_point text`,
  sql`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS skills text NOT NULL DEFAULT '{}'`,
  sql`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS title text NOT NULL DEFAULT ''`,
  sql`CREATE TABLE IF NOT EXISTS economy_log (
    id serial PRIMARY KEY,
    account_id text NOT NULL,
    coins_delta integer NOT NULL,
    chest_delta integer NOT NULL,
    coins_after integer NOT NULL,
    chest_after integer NOT NULL,
    reason text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  sql`CREATE INDEX IF NOT EXISTS economy_log_account_idx ON economy_log(account_id, id)`,
  sql`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS kit integer NOT NULL DEFAULT 0`,
  sql`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS needs text NOT NULL DEFAULT ''`,
  sql`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS journal text NOT NULL DEFAULT ''`,
  sql`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS reputation text NOT NULL DEFAULT ''`,
  sql`CREATE TABLE IF NOT EXISTS plots (
    id text PRIMARY KEY,
    account_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    owner_name text NOT NULL,
    rent_until timestamptz NOT NULL,
    crops text NOT NULL DEFAULT '[]'
  )`,
  sql`CREATE TABLE IF NOT EXISTS items (
    id text PRIMARY KEY,
    account_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    def text NOT NULL,
    qty integer NOT NULL DEFAULT 1,
    dur integer NOT NULL DEFAULT 0,
    place text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  sql`CREATE INDEX IF NOT EXISTS items_account_idx ON items(account_id)`,
  sql`CREATE TABLE IF NOT EXISTS item_log (
    id serial PRIMARY KEY,
    account_id text NOT NULL,
    item_id text NOT NULL,
    def text NOT NULL,
    qty_delta integer NOT NULL,
    reason text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  sql`CREATE INDEX IF NOT EXISTS item_log_account_idx ON item_log(account_id, id)`,
  sql`CREATE TABLE IF NOT EXISTS market_listings (
    id serial PRIMARY KEY,
    seller_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    seller_name text NOT NULL,
    item_id text NOT NULL UNIQUE,
    def text NOT NULL,
    qty integer NOT NULL,
    dur integer NOT NULL DEFAULT 0,
    price integer NOT NULL,
    expires_at timestamptz NOT NULL
  )`,
  sql`ALTER TABLE items ADD COLUMN IF NOT EXISTS quality integer NOT NULL DEFAULT 1`,
  sql`ALTER TABLE items ADD COLUMN IF NOT EXISTS maker text NOT NULL DEFAULT ''`,
  sql`ALTER TABLE market_listings ADD COLUMN IF NOT EXISTS quality integer NOT NULL DEFAULT 1`,
  sql`CREATE TABLE IF NOT EXISTS market_orders (
    id serial PRIMARY KEY,
    buyer_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    buyer_name text NOT NULL,
    def text NOT NULL,
    qty integer NOT NULL,
    price integer NOT NULL,
    expires_at timestamptz NOT NULL
  )`,
  sql`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS law text NOT NULL DEFAULT ''`,
  sql`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS waystones text NOT NULL DEFAULT ''`,
  sql`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS last_place text NOT NULL DEFAULT ''`,
  sql`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS romance text NOT NULL DEFAULT ''`,
  sql`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS family text NOT NULL DEFAULT ''`,
  sql`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS stable text NOT NULL DEFAULT ''`,
  sql`CREATE TABLE IF NOT EXISTS bounties (
    id serial PRIMARY KEY,
    target_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    poster_id text NOT NULL,
    coins integer NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  sql`CREATE INDEX IF NOT EXISTS bounties_target_idx ON bounties(target_id)`,
  sql`CREATE TABLE IF NOT EXISTS guilds (
    id serial PRIMARY KEY,
    name text NOT NULL,
    name_key text NOT NULL UNIQUE,
    tag text NOT NULL,
    tag_key text NOT NULL UNIQUE,
    motd text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  sql`CREATE TABLE IF NOT EXISTS guild_members (
    account_id text PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    guild_id integer NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
    rank text NOT NULL,
    joined_at timestamptz NOT NULL DEFAULT now()
  )`,
  sql`CREATE INDEX IF NOT EXISTS guild_members_guild_idx ON guild_members(guild_id)`,
  sql`ALTER TABLE guilds ADD COLUMN IF NOT EXISTS treasury integer NOT NULL DEFAULT 0`,
  sql`ALTER TABLE guilds ADD COLUMN IF NOT EXISTS hall_until timestamptz`,
  sql`ALTER TABLE guilds ADD COLUMN IF NOT EXISTS hall_dormant boolean NOT NULL DEFAULT false`,
  sql`ALTER TABLE guilds ADD COLUMN IF NOT EXISTS upgrades text NOT NULL DEFAULT ''`,
  sql`ALTER TABLE guilds ADD COLUMN IF NOT EXISTS banner integer NOT NULL DEFAULT 0`,
  sql`CREATE TABLE IF NOT EXISTS guild_log (
    id serial PRIMARY KEY,
    guild_id integer NOT NULL,
    account_id text NOT NULL,
    delta integer NOT NULL,
    treasury_after integer NOT NULL,
    reason text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  sql`CREATE INDEX IF NOT EXISTS guild_log_guild_idx ON guild_log(guild_id, id)`,
  sql`CREATE TABLE IF NOT EXISTS bonds (
    a text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    b text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    friend_since timestamptz NOT NULL,
    kind text NOT NULL DEFAULT '',
    kind_since timestamptz,
    PRIMARY KEY (a, b)
  )`,
  sql`CREATE INDEX IF NOT EXISTS bonds_b_idx ON bonds(b)`,
  sql`CREATE TABLE IF NOT EXISTS news (
    id serial PRIMARY KEY,
    at timestamptz NOT NULL DEFAULT now(),
    kind text NOT NULL,
    text text NOT NULL
  )`,
  sql`CREATE TABLE IF NOT EXISTS meta (
    key text PRIMARY KEY,
    value text NOT NULL DEFAULT ''
  )`,
  sql`ALTER TABLE market_listings ADD COLUMN IF NOT EXISTS stall text NOT NULL DEFAULT ''`,
  sql`CREATE TABLE IF NOT EXISTS treasury (
    realm text PRIMARY KEY,
    coins integer NOT NULL DEFAULT 0
  )`,
  sql`CREATE TABLE IF NOT EXISTS treasury_log (
    id serial PRIMARY KEY,
    realm text NOT NULL,
    account_id text NOT NULL DEFAULT '',
    delta integer NOT NULL,
    after integer NOT NULL,
    reason text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  sql`CREATE INDEX IF NOT EXISTS treasury_log_idx ON treasury_log(realm, created_at)`,
  sql`CREATE TABLE IF NOT EXISTS firsts (
    key text PRIMARY KEY,
    at timestamptz NOT NULL DEFAULT now()
  )`,
  sql`CREATE TABLE IF NOT EXISTS houses (
    plot integer PRIMARY KEY,
    owner_id text NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
    access text NOT NULL DEFAULT 'private',
    strongbox integer NOT NULL DEFAULT 0,
    paid_until timestamptz NOT NULL,
    dormant boolean NOT NULL DEFAULT false,
    bought_at timestamptz NOT NULL DEFAULT now()
  )`,
  sql`CREATE TABLE IF NOT EXISTS house_log (
    id serial PRIMARY KEY,
    plot integer NOT NULL,
    account_id text NOT NULL,
    delta integer NOT NULL,
    strongbox_after integer NOT NULL,
    reason text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
];
