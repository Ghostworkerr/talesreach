import { z } from "zod";
import { PlayerId } from "./chat.js";
import { containsBlockedWord } from "./filter.js";

/**
 * Guilds (task 3.5): a named band of players with a short tag shown by their names, ranks
 * (Leader, Officer, Member), a message of the day and their own chat channel. Founding costs
 * coins (an economy sink). The server checks every rule; these are shared so the client can
 * explain them before asking.
 */

export const GUILD_FOUND_COST = 250;
export const GUILD_MAX_MEMBERS = 30;
export const GUILD_NAME_MIN = 3;
export const GUILD_NAME_MAX = 24;
export const GUILD_MOTD_MAX = 160;
/** How long a guild invite stays open. */
export const GUILD_INVITE_MS = 60_000;
/** Officers can invite and kick members; only the Leader can promote, demote or hand over. */
export const GUILD_RANKS = ["leader", "officer", "member"] as const;
export type GuildRank = (typeof GUILD_RANKS)[number];
export const GUILD_RANK_NAMES: Record<GuildRank, string> = { leader: "Leader", officer: "Officer", member: "Member" };

const NAME_RE = /^[A-Za-z][A-Za-z' ]*[A-Za-z]$/;
const TAG_RE = /^[A-Z0-9]{2,4}$/;

/** Tidy a guild name (single spaces, trimmed); null if it isn't allowed. */
export function cleanGuildName(raw: string): string | null {
  const name = raw.replace(/\s+/g, " ").trim();
  if (name.length < GUILD_NAME_MIN || name.length > GUILD_NAME_MAX || !NAME_RE.test(name)) return null;
  if (/''|' | '/.test(name)) return null;
  if (containsBlockedWord(name) || containsBlockedWord(name.replace(/[ ']/g, ""))) return null;
  return name;
}

/** Tags are 2–4 capital letters or digits; null if not allowed. */
export function cleanGuildTag(raw: string): string | null {
  const tag = raw.trim().toUpperCase();
  if (!TAG_RE.test(tag) || containsBlockedWord(tag)) return null;
  return tag;
}

/** May someone of rank `actor` do this to someone of rank `target`? */
export function canKick(actor: GuildRank, target: GuildRank): boolean {
  return actor === "leader" ? target !== "leader" : actor === "officer" && target === "member";
}
export function canInvite(rank: GuildRank): boolean {
  return rank === "leader" || rank === "officer";
}

export interface GuildMemberView {
  pid: string;
  name: string;
  rank: GuildRank;
  online: boolean;
}
export interface GuildView {
  name: string;
  tag: string;
  motd: string;
  myRank: GuildRank;
  members: GuildMemberView[];
}

// --------------------------------------------------------------------------- messages
export const GuildCreateMessage = z
  .object({ name: z.string().min(1).max(GUILD_NAME_MAX + 8), tag: z.string().min(1).max(4) })
  .strict();
export const GuildInviteMessage = z.object({ pid: PlayerId }).strict();
export const GuildRespondMessage = z.object({ accept: z.boolean() }).strict();
export const GuildKickMessage = z.object({ pid: PlayerId }).strict();
export const GuildRankMessage = z.object({ pid: PlayerId, rank: z.enum(GUILD_RANKS) }).strict();
export const GuildMotdMessage = z.object({ text: z.string().max(GUILD_MOTD_MAX) }).strict();
