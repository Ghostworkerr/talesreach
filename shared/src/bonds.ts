import { z } from "zod";
import { PlayerId } from "./chat.js";
import type { AgeGroup } from "./accounts.js";

/**
 * Task 3.7b: friends and bonds between players, and player marriage.
 *
 * - Friends: anyone can ask anyone (unless either has blocked the other); both must agree.
 * - Best friends / sworn siblings: two friends of the same age group (adult–adult or minor–minor).
 * - Marriage: BOTH accounts 18+ (CLAUDE.md safety rule), friends for 7+ days, neither already
 *   married (to a player or a villager), proposed and accepted beside Sister Ama at the chapel.
 *   Married players share the cottage (either may come and go), its storage barrel, and gain a
 *   little faster skill practice when near each other. Either may end it: the cottage stays with
 *   its owner, and the barrel and strongbox are split evenly.
 */

export const MAX_FRIENDS = 50;
export const MARRY_FRIEND_DAYS = 7;
export const DAY_MS = 86_400_000;
export const PLAYER_WEDDING_FEE = 150;
/** Within this distance (same place) a married couple practise faster; best friends a little. */
export const TOGETHER_RANGE = 160;
export const SPOUSE_BONUS = 1.1;
export const BOND_BONUS = 1.05;
export const BOND_INVITE_MS = 60_000;

export const BOND_KINDS = ["best", "sibling", "married"] as const;
export type BondKind = (typeof BOND_KINDS)[number];
export const BOND_NAMES: Record<BondKind, string> = { best: "Best friends", sibling: "Sworn siblings", married: "Married" };
export const BOND_ICONS: Record<BondKind, string> = { best: "⭐", sibling: "🤝", married: "💍" };

/** Who may form a bond (age rules). Friendship itself is open to all ages. */
export function bondAllowed(kind: BondKind, a: AgeGroup, b: AgeGroup): boolean {
  if (a === "child" || b === "child") return false;
  if (kind === "married") return a === "adult" && b === "adult";
  return a === b;
}
/** Friends long enough to marry? */
export const longEnough = (friendSince: number, now: number) => now - friendSince >= MARRY_FRIEND_DAYS * DAY_MS;

export interface FriendView {
  pid: string;
  name: string;
  online: boolean;
  /** Whole days you've been friends. */
  days: number;
  bond: BondKind | "";
  /** Bonds you could ask for now (the server still checks everything). */
  can: BondKind[];
}
export interface FriendsView {
  friends: FriendView[];
  max: number;
}

// --------------------------------------------------------------------------- messages
export const FriendRequestMessage = z.object({ pid: PlayerId }).strict();
export const FriendRespondMessage = z.object({ pid: PlayerId, accept: z.boolean() }).strict();
export const FriendRemoveMessage = z.object({ pid: PlayerId }).strict();
export const BondRequestMessage = z.object({ pid: PlayerId, kind: z.enum(BOND_KINDS) }).strict();
export const BondRespondMessage = z.object({ pid: PlayerId, accept: z.boolean() }).strict();
/** End a bond (or divorce). */
export const BondEndMessage = z.object({ pid: PlayerId }).strict();
