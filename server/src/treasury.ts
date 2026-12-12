import { KINGDOM_IDS, treasuryCut, type KingdomId } from "@talesreach/shared";
import { getAccountStore } from "./services.js";

/** The Vale's treasury id (its saved rows keep this name; every other kingdom uses its own id). */
export const REALM_ID = "vale";

/**
 * Task 4.3: a kingdom's treasury. The coins live in the database (one locked row per kingdom, an
 * append-only log); this keeps a copy of the balance and the latest lines for the 👑 sheet, and
 * is how every tax collector in the game pays the realm its share.
 */
export class Treasury {
  coins = 0;
  log: { at: number; delta: number; reason: string; accountId: string }[] = [];
  /** Called after the balance changes (the realm sheet refreshes). */
  onChange: (() => void) | null = null;

  constructor(readonly realm: string = REALM_ID) {}

  async refresh() {
    const t = await getAccountStore().treasury(this.realm, 12);
    this.coins = t.coins;
    this.log = t.log;
    this.onChange?.();
  }

  /** A tax or fee of `coins` was paid: the realm's share goes into the treasury. */
  async income(coins: number, reason: string, accountId = "") {
    const cut = treasuryCut(coins);
    if (cut <= 0) return;
    if ((await getAccountStore().treasuryAdd(this.realm, cut, reason, accountId)) !== null) await this.refresh();
  }

  /** Spend from the treasury (war chest, reparations). False if it can't afford it. */
  async spend(coins: number, reason: string, accountId = ""): Promise<boolean> {
    if (coins <= 0) return true;
    const ok = (await getAccountStore().treasuryAdd(this.realm, -coins, reason, accountId)) !== null;
    if (ok) await this.refresh();
    return ok;
  }

  /** Coins straight in (plunder, reparations from a beaten foe). */
  async add(coins: number, reason: string) {
    if (coins > 0 && (await getAccountStore().treasuryAdd(this.realm, coins, reason)) !== null) await this.refresh();
  }

  /** Pay a player from the treasury (a royal grant, a raider bounty). */
  async pay(accountId: string, coins: number, reason: string) {
    const r = await getAccountStore().treasuryPay(this.realm, accountId, coins, reason);
    if (r === "ok") await this.refresh();
    return r;
  }
}

let current: Partial<Record<KingdomId, Treasury>> = {};
/**
 * A kingdom's treasury (one per kingdom per process). `treasury()` is the Vale's, so every
 * existing tax collector keeps paying the Vale: `treasury().income(...)`.
 */
export function treasury(k: KingdomId = "vale"): Treasury {
  return (current[k] ??= new Treasury(k === "vale" ? REALM_ID : k));
}
/** Every kingdom's treasury. */
export const treasuries = (): Treasury[] => KINGDOM_IDS.map((k) => treasury(k));
/** For tests: start from fresh treasury objects. */
export function resetTreasury() {
  current = {};
}
