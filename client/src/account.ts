import { ageGroup } from "@talesreach/shared";
import { currentRegion, serverRegions, serverUrl } from "./net";
import type { AccountInfo, Appearance } from "@talesreach/shared";

export interface Me {
  account: AccountInfo;
  name: string;
  appearance: Appearance | null;
}

/**
 * Device-side account handling. The device keeps a random token (its login).
 * The date of birth is also kept on this device only, so the game can quietly
 * re-create a guest account if the server forgot it (e.g. before a database is
 * connected) without asking the player again.
 */
const KEYS = {
  token: "talesreach.token",
  dob: "talesreach.dob",
  blocked: "talesreach.ageBlockedUntil",
  /** Copy of this device's own name + look, to restore them if the server forgot the account. */
  profile: "talesreach.profile",
} as const;
const BLOCK_MS = 24 * 60 * 60 * 1000;

/**
 * Each world server (task 5.3) has its own characters, so the login and profile copy are kept per
 * region. The first region uses the plain keys, so existing players keep their save.
 */
function scoped(k: string): string {
  if (k !== KEYS.token && k !== KEYS.profile) return k;
  const region = currentRegion();
  return region && region !== serverRegions()[0]?.id ? `${k}@${region}` : k;
}
const read = (k: string) => {
  try {
    return localStorage.getItem(scoped(k));
  } catch {
    return null;
  }
};
const write = (k: string, v: string | null) => {
  try {
    if (v === null) localStorage.removeItem(scoped(k));
    else localStorage.setItem(scoped(k), v);
  } catch {
    // Storage blocked (private mode): the session still works, it just won't be remembered.
  }
};

/** HTTP base of the game server (same host as the WebSocket). */
export function apiBase(): string {
  return serverUrl().replace(/^ws/, "http").replace(/\/$/, "");
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

async function api<T>(path: string, init: { method?: string; body?: unknown; token?: string } = {}): Promise<T> {
  const res = await fetch(`${apiBase()}/api${path}`, {
    method: init.method ?? (init.body ? "POST" : "GET"),
    headers: {
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new ApiError(res.status, data.error ?? "error");
  return data as T;
}

export const account = {
  get token() {
    return read(KEYS.token);
  },

  /** True if this device was told it's too young within the last day. */
  isBlocked(): boolean {
    const until = Number(read(KEYS.blocked) ?? 0);
    return until > Date.now();
  },

  /** Create a guest account with a date of birth (the server checks the age). */
  async createGuest(dob: string): Promise<AccountInfo> {
    try {
      const r = await api<{ token: string; account: AccountInfo }>("/guest", { body: { dob } });
      write(KEYS.token, r.token);
      write(KEYS.dob, dob);
      return r.account;
    } catch (e) {
      if (e instanceof ApiError && e.code === "too_young") write(KEYS.blocked, String(Date.now() + BLOCK_MS));
      throw e;
    }
  },

  /**
   * The server didn't recognise our token (account store reset). Quietly make a
   * new guest with the date of birth we already have; false if we can't.
   */
  async recover(): Promise<boolean> {
    write(KEYS.token, null);
    const dob = read(KEYS.dob);
    if (!dob) return false;
    try {
      await this.createGuest(dob);
      const profile = read(KEYS.profile);
      if (profile) {
        const p = JSON.parse(profile) as { name: string; appearance: Appearance };
        await this.saveProfile(p.name, p.appearance).catch(() => undefined);
      }
      return true;
    } catch {
      return false;
    }
  },

  async saveCode(): Promise<string> {
    const token = this.token;
    if (!token) throw new ApiError(401, "unknown_token");
    return (await api<{ code: string }>("/save-code", { method: "POST", body: {}, token })).code;
  },

  /** Who this device is signed in as (name and look are empty until the creator is done). */
  async me(): Promise<Me> {
    const token = this.token;
    if (!token) throw new ApiError(401, "unknown_token");
    return api<Me>("/me", { token });
  },

  /** Save the character creator's choices (the server checks the name). */
  async saveProfile(name: string, appearance: Appearance): Promise<{ name: string; appearance: Appearance }> {
    const token = this.token;
    if (!token) throw new ApiError(401, "unknown_token");
    const saved = await api<{ name: string; appearance: Appearance }>("/profile", { body: { name, appearance }, token });
    write(KEYS.profile, JSON.stringify(saved));
    return saved;
  },

  /** Log this device into an existing account with a save code. */
  async loginWithCode(code: string): Promise<void> {
    const r = await api<{ token: string }>("/login", { body: { code } });
    write(KEYS.token, r.token);
  },
};

/** Is this device's character a minor (from the date of birth given at the gate)? For hiding
 *  adults-only things in menus; the server decides for itself either way. */
export function isMinorHere(): boolean {
  try {
    const dob = localStorage.getItem("talesreach.dob");
    return !!dob && ageGroup(dob) !== "adult";
  } catch {
    return false;
  }
}
