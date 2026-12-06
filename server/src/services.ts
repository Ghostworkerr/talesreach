import type { AccountStore } from "./db/store.js";
import type { Herald } from "./herald.js";

/**
 * Server-wide services, set once at start-up. Kept here (not passed through room
 * options) so a client can never inject or override them via join options.
 */
let accountStore: AccountStore | null = null;

export function setAccountStore(store: AccountStore) {
  accountStore = store;
}

export function getAccountStore(): AccountStore {
  if (!accountStore) throw new Error("account store not initialised");
  return accountStore;
}

/** The Herald (task 3.8): world news. Set at start-up; a quiet stand-in until then. */
let herald: Herald | null = null;

export function setHerald(h: Herald | null) {
  herald = h;
}

/** Post news if the Herald is running (never throws into game code). */
export function news(): Pick<Herald, "post" | "first"> {
  const h = herald;
  return {
    post: (kind, subjects, text) => (h ? h.post(kind, subjects, text).catch(() => undefined) : Promise.resolve()),
    first: (key, subjects, text) => (h ? h.first(key, subjects, text).catch(() => undefined) : Promise.resolve()),
  };
}
