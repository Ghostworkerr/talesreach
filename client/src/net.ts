import { Client, type Room } from "@colyseus/sdk";
import { DEFAULT_SERVER_PORT, WORLD_ROOM, fastestRegion, parseRegions, type ServerRegion } from "@talesreach/shared";
import { prefs } from "./prefs";

/**
 * Task 5.3: world servers in several regions. A build may list them in VITE_SERVER_REGIONS
 * ("eu=wss://…,us=wss://…"); with none listed there is just the one server.
 */
export function serverRegions(): ServerRegion[] {
  return parseRegions(import.meta.env.VITE_SERVER_REGIONS as string | undefined);
}
let activeRegion: string | null = null;

/** The region in use ("" when there's only one server). */
export function currentRegion(): string {
  const regions = serverRegions();
  if (regions.length < 2) return "";
  const chosen = prefs.get().region;
  if (regions.some((r) => r.id === chosen)) return chosen;
  return activeRegion && regions.some((r) => r.id === activeRegion) ? activeRegion : regions[0]!.id;
}

/** Before the game starts: if the player hasn't picked a region, ping each and use the fastest. */
export async function chooseRegion(): Promise<void> {
  const regions = serverRegions();
  if (regions.length < 2 || regions.some((r) => r.id === prefs.get().region)) return;
  try {
    const saved = sessionStorage.getItem("talesreach.region");
    if (saved && regions.some((r) => r.id === saved)) {
      activeRegion = saved;
      return;
    }
  } catch {
    /* private mode */
  }
  const pings: Record<string, number> = {};
  await Promise.all(
    regions.map(async (r) => {
      const started = performance.now();
      try {
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), 3000);
        const res = await fetch(`${r.url.replace(/^ws/, "http").replace(/\/$/, "")}/health`, { cache: "no-store", signal: ctl.signal });
        clearTimeout(timer);
        pings[r.id] = res.ok ? performance.now() - started : Infinity;
      } catch {
        pings[r.id] = Infinity;
      }
    }),
  );
  activeRegion = fastestRegion(pings, regions);
  try {
    if (activeRegion) sessionStorage.setItem("talesreach.region", activeRegion);
  } catch {
    /* private mode */
  }
}

/** Server address: the region's, else VITE_SERVER_URL in production, otherwise the same host on the game port. */
export function serverUrl(): string {
  const region = currentRegion();
  if (region) return serverRegions().find((r) => r.id === region)!.url;
  const fromEnv = import.meta.env.VITE_SERVER_URL as string | undefined;
  if (fromEnv) return fromEnv;
  const proto = location.protocol === "https:" ? "wss" : "ws";
  return `${proto}://${location.hostname}:${DEFAULT_SERVER_PORT}`;
}

/** How long to keep trying while a sleeping free-tier server wakes up. */
const WAKE_TIMEOUT_MS = 150_000;
const RETRY_EVERY_MS = 3_000;

/** True when the server refused our login (unknown token or not allowed). */
export function isAuthError(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return code === 401 || code === 403;
}

/**
 * Join the world. Free hosting puts the server to sleep when nobody plays,
 * and waking it takes up to about a minute, so keep retrying and report progress.
 */
export async function joinWorld(token: string, onWaiting?: (secondsWaited: number) => void): Promise<Room> {
  const client = new Client(serverUrl());
  const started = Date.now();
  for (;;) {
    try {
      return await client.joinOrCreate(WORLD_ROOM, { token });
    } catch (err) {
      if (isAuthError(err)) throw err; // not a sleeping server: our login was refused
      const waited = Date.now() - started;
      if (waited > WAKE_TIMEOUT_MS) throw err;
      onWaiting?.(Math.round(waited / 1000));
      await new Promise((r) => setTimeout(r, RETRY_EVERY_MS));
    }
  }
}

/** Wait until the server answers its health check (it may be waking from sleep). */
export async function wakeServer(onWaiting?: (secondsWaited: number) => void): Promise<void> {
  const url = `${serverUrl().replace(/^ws/, "http").replace(/\/$/, "")}/health`;
  const started = Date.now();
  for (;;) {
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (res.ok) return;
    } catch {
      // asleep or unreachable: keep waiting
    }
    const waited = Date.now() - started;
    if (waited > WAKE_TIMEOUT_MS) throw new Error("server unreachable");
    onWaiting?.(Math.round(waited / 1000));
    await new Promise((r) => setTimeout(r, RETRY_EVERY_MS));
  }
}
