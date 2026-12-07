import type express from "express";
import { matchMaker } from "@colyseus/core";
import { WORLD_ROOM, ageGroup } from "@talesreach/shared";
import { getAccountStore } from "../services.js";
import { publicId } from "../db/store.js";
import type { WorldRoom } from "../rooms/WorldRoom.js";
import { limiter } from "./accounts.js";
import { greatHouses } from "../rooms/family.js";

/** What the public Most Wanted page shows for each outlaw. */
export interface PublicWanted {
  pid: string;
  name: string;
  stars: number;
  infamy: number;
  bounty: number;
  online: boolean;
}

/** Answers are kept this long, so a busy page costs the game nothing. */
const CACHE_MS = 15_000;

/**
 * Task 3.8: read-only public data for the website — the Herald (world news) and Most Wanted.
 * Anyone may read these (no login, any website may fetch them), they never change anything, and
 * they never name a minor account (player-safety rule): young outlaws are simply left off the
 * public posters (they still appear on the in-game board).
 */
export function publicRoutes(app: express.Application, perMinute = 60) {
  const limit = limiter(perMinute);
  const cached = <T>(make: () => Promise<T>) => {
    let at = 0;
    let value: Promise<T> | null = null;
    return () => {
      if (!value || Date.now() - at > CACHE_MS) {
        at = Date.now();
        value = make().catch((e) => {
          at = 0;
          throw e;
        });
      }
      return value;
    };
  };
  const herald = cached(async () => ({ news: await getAccountStore().news(40), at: Date.now() }));
  const wanted = cached(async () => ({ entries: await mostWanted(), at: Date.now() }));
  const houses = cached(async () => ({ houses: await greatHouses(20), at: Date.now() }));

  const open = (res: express.Response) => {
    res.set("Access-Control-Allow-Origin", "*");
    res.set("Cache-Control", "public, max-age=15");
  };
  app.get("/api/public/herald", limit, (_req, res) => {
    open(res);
    herald().then((v) => res.json(v), () => res.status(503).json({ error: "unavailable" }));
  });
  app.get("/api/public/wanted", limit, (_req, res) => {
    open(res);
    wanted().then((v) => res.json(v), () => res.status(503).json({ error: "unavailable" }));
  });
  // Task 4.4: the Great Houses (family lines of adult players, by prestige).
  app.get("/api/public/houses", limit, (_req, res) => {
    open(res);
    houses().then((v) => res.json(v), () => res.status(503).json({ error: "unavailable" }));
  });
}

async function mostWanted(): Promise<PublicWanted[]> {
  const byAccount = new Map<string, PublicWanted & { dob: string }>();
  for (const listing of await matchMaker.query({ name: WORLD_ROOM })) {
    const room = matchMaker.getLocalRoomById(listing.roomId) as unknown as WorldRoom | undefined;
    for (const e of room?.law.publicWanted() ?? []) {
      byAccount.set(e.accountId, { pid: e.pid, name: e.name, dob: e.dob, stars: e.stars, infamy: e.infamy, bounty: e.bounty, online: true });
    }
  }
  const store = getAccountStore();
  const totals = await store.bountyTotals([...byAccount.keys()]);
  for (const [id, e] of byAccount) e.bounty += totals[id] ?? 0;
  // Outlaws who are away still carry their posted bounties.
  for (const b of await store.topBounties(30)) {
    if (byAccount.has(b.accountId)) continue;
    byAccount.set(b.accountId, { pid: publicId(b.accountId), name: b.name, dob: b.dob, stars: 0, infamy: 0, bounty: b.coins, online: false });
  }
  return [...byAccount.values()]
    .filter((e) => ageGroup(e.dob) === "adult" && e.name)
    .sort((a, b) => b.stars - a.stars || b.bounty - a.bounty || b.infamy - a.infamy)
    .slice(0, 30)
    .map(({ dob: _dob, ...e }) => e);
}
