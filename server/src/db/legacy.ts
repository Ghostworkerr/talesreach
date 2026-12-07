import {
  Appearance, FAME_KEEP, LINE_MAX, SKILLS, SKILL_KEEP, STANDING_KEEP, childStage, inheritTax, levelFromXp, parseReputation, xpForLevel,
  type Ancestor,
} from "@talesreach/shared";
import { parseFamily } from "../rooms/family.js";
import { parseRomance } from "../rooms/romance.js";

/** The account columns a retirement reads. */
export interface LegacyRow {
  name: string;
  appearance: string;
  skills: string;
  reputation: string;
  romance: string;
  family: string;
  coins: number;
  chestCoins: number;
  createdAt: number;
}
export interface LegacyInput {
  childId: string;
  /** The heir's given name (already checked by the name filter). */
  name: string;
  /** The office or knighthood the old character held ("" if none). */
  title: string;
  now: number;
}
export type LegacyPlan =
  | { ok: false; why: "no heir" | "not grown" | "too soon" }
  | {
      ok: true;
      heir: string;
      ancestor: Ancestor;
      /** Coins taken by the inheritance tax: from the purse first, then the chest. */
      tax: number;
      set: { name: string; appearance: string; skills: string; reputation: string; romance: string; family: string; title: string; needs: string; coins: number; chestCoins: number };
    };

/**
 * Task 4.4: work out what a retirement changes on the account (a pure function, so both stores
 * apply exactly the same rules inside their own transaction).
 */
export function planLegacy(row: LegacyRow, input: LegacyInput, minMs: number): LegacyPlan {
  const fam = parseFamily(row.family);
  const heir = fam.children.find((c) => c.id === input.childId);
  if (!heir) return { ok: false, why: "no heir" };
  if (childStage(heir.adopted, input.now) !== "grown") return { ok: false, why: "not grown" };
  const since = fam.since || row.createdAt;
  if (input.now - since < minMs) return { ok: false, why: "too soon" };

  const rep = parseReputation(row.reputation);
  let look: Appearance | null;
  try {
    const r = Appearance.safeParse(JSON.parse(row.appearance));
    look = r.success ? r.data : null;
  } catch {
    look = null;
  }
  const kin = fam.children.filter((c) => c.id !== heir.id).map((c) => c.name);
  const ancestor: Ancestor = { name: row.name, look, from: since, to: input.now, fame: rep.fame, title: input.title, kin };

  // Half of each skill's level, learned at a parent's knee.
  let xp: Record<string, unknown>;
  try {
    xp = JSON.parse(row.skills || "{}") as Record<string, unknown>;
  } catch {
    xp = {};
  }
  const skills: Record<string, number> = {};
  for (const s of SKILLS) {
    const v = xp[s];
    if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) continue;
    const level = Math.floor(levelFromXp(v) * SKILL_KEEP);
    if (level > 0) skills[s] = xpForLevel(level);
  }
  // Half the Fame and standing; Infamy is the old character's alone.
  const standing: Record<string, number> = {};
  for (const [f, v] of Object.entries(rep.standing)) if (v) standing[f] = Math.trunc(v * STANDING_KEEP);
  const reputation = { standing, fame: Math.floor(rep.fame * FAME_KEEP), infamy: 0 };
  // A villager spouse retires with the old character; friendships stay as family friends.
  const romance = { ...parseRomance(row.romance), court: "", engaged: "", spouse: "", since: 0 };
  // The heir heads the household; brothers and sisters set out on their own.
  const family = { ...fam, children: [], played: {}, line: [...fam.line, ancestor].slice(-LINE_MAX), since: input.now };
  const tax = inheritTax(row.coins + row.chestCoins);
  const fromPurse = Math.min(row.coins, tax);
  return {
    ok: true,
    heir: input.name,
    ancestor,
    tax,
    set: {
      name: input.name,
      appearance: JSON.stringify(heir.look),
      skills: JSON.stringify(skills),
      reputation: JSON.stringify(reputation),
      romance: JSON.stringify(romance),
      family: JSON.stringify(family),
      title: "",
      needs: "",
      coins: row.coins - fromPurse,
      chestCoins: row.chestCoins - (tax - fromPurse),
    },
  };
}
