import type { Client } from "@colyseus/core";
import {
  ARREST_CHOICE_MS, BOUNTY_MIN_INFAMY, FENCE_MIN_INFAMY, GUARD_ARREST_RANGE, GUARD_SIGHT, JAIL_ROCK_GAP_MS, JAIL_ROCK_MS, MAX_WANTED,
  NEW_PLAYER_SHIELD_MS, PICKPOCKET_COOLDOWN_MS, PICKPOCKET_RANGE, PLAYER_SPEED, PVP_INFAMY, REPEAT_KILL_INFAMY, REPEAT_KILL_WINDOW_MS,
  policy, WANTED_FADE_MS, dangerAt, fineFor, jailMsFor, pardonCost, pickpocketChance,
  type ClientMessage, type DangerLevel, type GameMap, type WantedEntry,
} from "@talesreach/shared";
import { getAccountStore, news } from "../services.js";
import type { Account } from "../db/store.js";
import { GUARD_IDS } from "../world/npcs.js";
import type { Reputations } from "./reputation.js";
import type { PlayerState } from "./WorldState.js";

export interface LawHooks {
  maps: Record<string, GameMap>;
  account(sessionId: string): Account | undefined;
  client(sessionId: string): Client | undefined;
  player(sessionId: string): PlayerState | undefined;
  sessions(): string[];
  reject(client: Client, reason: string): void;
  sendWallet(client: Client): Promise<unknown>;
  reps: Reputations;
  npcs(): {
    isNear(client: Client, id: string, range?: number): boolean;
    position(id: string): { x: number; y: number } | undefined;
    mapOfNpc(id: string): string | undefined;
    chase(id: string, target: { x: number; y: number } | null, speed?: number): void;
    has(id: string): boolean;
    /** Children are never anyone’s mark (population.ts). */
    isChild?(id: string): boolean;
    /** Heroes, legends and the guildmaster: nobody picks their pockets. */
    isGuarded?(id: string): boolean;
  } | undefined;
  /** Start a timed action (animation + busy); false if they're busy. */
  perform(sessionId: string, action: string, ms: number): boolean;
  stealth(sessionId: string): number;
  practise(sessionId: string, skill: "stealth", amount: number): void;
  downed(sessionId: string): boolean;
  nearBoard(sessionId: string): boolean;
  remember(sessionId: string, npc: string, event: "robbed", weight: number, note: string): void;
  /** A clean lift from this NPC (the Velvet Hand's test names a mark). */
  lifted?(sessionId: string, npc: string): void;
  /** Townsfolk saw a crime (the town thinks less of them, world/society.ts). */
  crimeSeen?(sessionId: string): void;
  findPeer(sessionId: string, pid: string): { sessionId: string; name: string; pid: string } | null;
  notifyNear(sessionId: string, type: string, msg: unknown): void;
  /** Move a player to a spot (jail, release). */
  place(sessionId: string, map: string, spot: string): void;
  random?: () => number;
  now?: () => number;
}

/** What the law knows about one player (saved with the account). */
interface Record_ {
  stars: number;
  lastCrimeAt: number;
  /** Jail: the sentence ends then (0 = free). */
  jailUntil: number;
  /** Arrested and choosing: fine or jail, until then (0 = not arrested). */
  arrestUntil: number;
  lastRockAt: number;
  /** Players you downed recently (account → when), for repeat-kill infamy. */
  kills: Record<string, number>;
  /** NPC → when you last tried their pocket. */
  tried: Record<string, number>;
}

const fresh = (): Record_ => ({ stars: 0, lastCrimeAt: 0, jailUntil: 0, arrestUntil: 0, lastRockAt: 0, kills: {}, tried: {} });
/** Bounties this big (posted or claimed) make the Herald (task 3.8). */
const BIG_BOUNTY = 100;

function parseLaw(json: string): Record_ {
  const r = fresh();
  if (!json) return r;
  try {
    const raw = JSON.parse(json) as Partial<Record_>;
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
    r.stars = Math.max(0, Math.min(MAX_WANTED, Math.round(num(raw.stars))));
    r.lastCrimeAt = num(raw.lastCrimeAt);
    r.jailUntil = num(raw.jailUntil);
    // An arrest that was cut off by leaving turns into jail on return.
    if (num(raw.arrestUntil) > 0 && r.stars > 0 && !r.jailUntil) r.jailUntil = -1;
    for (const [k, v] of Object.entries(raw.kills ?? {})) if (typeof v === "number") r.kills[k] = v;
  } catch {
    /* start clean */
  }
  return r;
}

/** Guards are a bit slower than you: you can outrun them if you see them coming. */
const GUARD_SPEED = PLAYER_SPEED * 0.85;

/**
 * Crime and the law (task 3.4): pickpocketing, Wanted stars, the Watch chasing and arresting,
 * fines and jail, bounties, pardons, infamy for player kills in lawless land, and the shield
 * that keeps new players out of fights. The server decides everything.
 */
/** Nobody picks the pockets of the fence, the Captain of the Watch or the priestess. */
const UNTOUCHABLE = ["fence", "captain", "priestess"];

/** The jail is inside the Watch House (task 3.6a). */
export const JAIL_MAP = "watchhouse";

export class Law {
  private readonly recs = new Map<string, Record_>();
  private readonly dirty = new Set<string>();
  private readonly random: () => number;
  private readonly now: () => number;

  constructor(private readonly h: LawHooks) {
    this.random = h.random ?? Math.random;
    this.now = h.now ?? Date.now;
  }

  // ---------- joining and leaving ----------
  async join(sid: string) {
    const account = this.h.account(sid);
    if (!account) return;
    const r = parseLaw(await getAccountStore().law(account.id));
    this.recs.set(sid, r);
    this.publish(sid);
    const now = this.now();
    if (r.jailUntil === -1) r.jailUntil = now + jailMsFor(r.stars);
    if (r.jailUntil > now) {
      this.h.place(sid, JAIL_MAP, "jail_cell");
      this.h.client(sid)?.send("jailed", { until: r.jailUntil, stars: r.stars });
    } else if (r.jailUntil) {
      r.jailUntil = 0;
      r.stars = 0;
      this.dirty.add(sid);
      this.publish(sid);
    }
    if (r.stars > 0) this.h.client(sid)?.send("wanted", { stars: r.stars, fine: fineFor(r.stars) });
  }

  leave(sid: string): string | null {
    const r = this.recs.get(sid);
    this.recs.delete(sid);
    const changed = this.dirty.delete(sid);
    return r && changed ? JSON.stringify({ ...r, tried: {} }) : null;
  }

  async saveDirty() {
    for (const sid of [...this.dirty]) {
      const account = this.h.account(sid);
      const r = this.recs.get(sid);
      this.dirty.delete(sid);
      if (account && r) await getAccountStore().saveLaw(account.id, JSON.stringify({ ...r, tried: {} })).catch(() => this.dirty.add(sid));
    }
  }

  // ---------- questions other systems ask ----------
  wanted(sid: string): number {
    return this.recs.get(sid)?.stars ?? 0;
  }

  /** Arrested or in jail: can't walk, fight or trade. */
  held(sid: string): boolean {
    const r = this.recs.get(sid);
    return !!r && (r.arrestUntil > 0 || r.jailUntil > this.now());
  }

  /** New characters are kept out of player fights for their first hours. */
  shielded(sid: string): boolean {
    const a = this.h.account(sid);
    return !!a && this.now() - new Date(a.createdAt).getTime() < NEW_PLAYER_SHIELD_MS;
  }

  /** Will the fence deal with them? */
  knownToFence(sid: string): boolean {
    return this.h.reps.of(sid).infamy >= FENCE_MIN_INFAMY;
  }

  // ---------- crimes ----------
  async pickpocket(client: Client, msg: ClientMessage<"pickpocket">) {
    const sid = client.sessionId;
    const r = this.recs.get(sid);
    const npcs = this.h.npcs();
    const account = this.h.account(sid);
    if (!r || !npcs || !account) return;
    if (!npcs.has(msg.npc) || GUARD_IDS.includes(msg.npc) || UNTOUCHABLE.includes(msg.npc) || npcs.isChild?.(msg.npc) || npcs.isGuarded?.(msg.npc)) return this.h.reject(client, "can't steal that");
    if (!npcs.isNear(client, msg.npc, PICKPOCKET_RANGE)) return this.h.reject(client, "too far");
    if (this.held(sid) || this.h.downed(sid)) return this.h.reject(client, "busy");
    const now = this.now();
    if (now - (r.tried[msg.npc] ?? 0) < PICKPOCKET_COOLDOWN_MS) return this.h.reject(client, "they're watching you");
    if (!this.h.perform(sid, "pickpocket", 900)) return this.h.reject(client, "busy");
    r.tried[msg.npc] = now;
    const p = this.h.player(sid)!;
    const ok = this.random() < pickpocketChance(this.h.stealth(sid));
    // The Watch sees everything within sight, even a clean lift.
    const seen = GUARD_IDS.some((g) => {
      const gp = npcs.position(g);
      return gp && npcs.mapOfNpc(g) === p.map && Math.hypot(gp.x - p.x, gp.y - p.y) <= GUARD_SIGHT;
    });
    this.h.practise(sid, "stealth", ok ? 8 : 3);
    if (ok) {
      const coins = 2 + Math.floor(this.random() * 7);
      await getAccountStore().reward(account.id, coins, `pickpocket:${msg.npc}`);
      this.h.reps.apply(sid, { standing: { thieves: 5 }, infamy: 2 }, "pickpocket");
      client.send("pickpocketed", { npc: msg.npc, ok: true, coins, seen });
      await this.h.sendWallet(client);
      this.h.lifted?.(sid, msg.npc);
    } else {
      client.send("pickpocketed", { npc: msg.npc, ok: false, coins: 0, seen });
      this.h.notifyNear(sid, "caught", { id: sid, npc: msg.npc });
    }
    if (!ok || seen) {
      this.h.remember(sid, msg.npc, "robbed", 2, "");
      this.crime(sid, ok ? 1 : 1, { standing: { crossroads: -40 }, infamy: 3 });
    }
  }

  /** A crime someone saw: more Wanted stars, less standing, more Infamy. */
  crime(sid: string, stars: number, effect: Parameters<Reputations["apply"]>[1]) {
    const r = this.recs.get(sid);
    if (!r) return;
    r.stars = Math.min(MAX_WANTED, r.stars + stars);
    r.lastCrimeAt = this.now();
    this.dirty.add(sid);
    this.publish(sid);
    this.h.reps.apply(sid, effect, "crime");
    this.h.crimeSeen?.(sid);
    this.h.client(sid)?.send("wanted", { stars: r.stars, fine: fineFor(r.stars), crime: true });
  }

  // ---------- the Watch ----------
  /** Twice a second: guards chase and arrest; stars fade; sentences end; arrests time out. */
  update() {
    const now = this.now();
    const npcs = this.h.npcs();
    for (const [sid, r] of this.recs) {
      if (r.arrestUntil > 0 && now >= r.arrestUntil) this.jail(sid);
      if (r.jailUntil > 0 && now >= r.jailUntil) this.release(sid);
      if (r.stars > 0 && !this.held(sid) && now - r.lastCrimeAt >= WANTED_FADE_MS) {
        r.stars -= 1;
        r.lastCrimeAt = now;
        this.dirty.add(sid);
        this.publish(sid);
        this.h.client(sid)?.send("wanted", { stars: r.stars, fine: fineFor(r.stars), faded: true });
      }
    }
    if (!npcs) return;
    for (const g of GUARD_IDS) {
      if (!npcs.has(g)) continue;
      const gp = npcs.position(g)!;
      const gmap = npcs.mapOfNpc(g);
      let best: { sid: string; d: number; x: number; y: number } | null = null;
      for (const [sid, r] of this.recs) {
        if (r.stars <= 0 || this.held(sid) || this.h.downed(sid)) continue;
        const p = this.h.player(sid);
        if (!p || p.map !== gmap) continue;
        const map = this.h.maps[p.map];
        // No law in lawless land: the Watch won't follow you there.
        if (!map || dangerAt(map, p.x, p.y) === "lawless") continue;
        const d = Math.hypot(p.x - gp.x, p.y - gp.y);
        if (d <= GUARD_SIGHT && (!best || d < best.d)) best = { sid, d, x: p.x, y: p.y };
      }
      if (!best) {
        npcs.chase(g, null);
        continue;
      }
      if (best.d <= GUARD_ARREST_RANGE) {
        npcs.chase(g, null);
        this.arrest(best.sid, g);
      } else npcs.chase(g, { x: best.x, y: best.y }, GUARD_SPEED);
    }
  }

  private arrest(sid: string, guard: string) {
    const r = this.recs.get(sid);
    if (!r || r.arrestUntil > 0) return;
    r.arrestUntil = this.now() + ARREST_CHOICE_MS;
    this.dirty.add(sid);
    this.publish(sid);
    this.h.client(sid)?.send("arrested", { stars: r.stars, fine: fineFor(r.stars), jailMs: jailMsFor(r.stars), until: r.arrestUntil, guard });
    this.h.notifyNear(sid, "arrestScene", { id: sid, guard });
  }

  async arrestChoice(client: Client, msg: ClientMessage<"arrestChoice">) {
    const sid = client.sessionId;
    const r = this.recs.get(sid);
    const account = this.h.account(sid);
    if (!r || !account || r.arrestUntil <= 0) return this.h.reject(client, "not arrested");
    if (msg.choice === "jail") return this.jail(sid);
    const fine = fineFor(r.stars);
    const paid = await getAccountStore().spend(account.id, fine, "fine");
    if (paid !== "ok") return this.h.reject(client, "not enough coins");
    r.arrestUntil = 0;
    r.stars = 0;
    this.dirty.add(sid);
    this.publish(sid);
    client.send("lawFree", { how: "fine", fine });
    client.send("sound", { name: "coins" });
    await this.h.sendWallet(client);
  }

  private jail(sid: string) {
    const r = this.recs.get(sid);
    if (!r) return;
    r.arrestUntil = 0;
    r.jailUntil = this.now() + jailMsFor(r.stars);
    this.dirty.add(sid);
    this.publish(sid);
    this.h.place(sid, JAIL_MAP, "jail_cell");
    this.h.client(sid)?.send("jailed", { until: r.jailUntil, stars: r.stars });
  }

  breakRock(client: Client) {
    const sid = client.sessionId;
    const r = this.recs.get(sid);
    const now = this.now();
    if (!r || r.jailUntil <= now) return this.h.reject(client, "not in jail");
    if (now - r.lastRockAt < JAIL_ROCK_GAP_MS) return this.h.reject(client, "too fast");
    r.lastRockAt = now;
    r.jailUntil -= JAIL_ROCK_MS;
    this.h.perform(sid, "rocks", 600);
    this.h.notifyNear(sid, "rockBroken", { id: sid });
    if (r.jailUntil <= now) return this.release(sid);
    client.send("jailed", { until: r.jailUntil, stars: r.stars });
  }

  private release(sid: string) {
    const r = this.recs.get(sid);
    if (!r) return;
    r.jailUntil = 0;
    r.stars = 0;
    r.lastCrimeAt = 0;
    this.dirty.add(sid);
    this.publish(sid);
    this.h.place(sid, JAIL_MAP, "jail_exit");
    this.h.client(sid)?.send("lawFree", { how: "jail" });
  }

  // ---------- falling ----------
  /**
   * Someone was downed (called as they wake). A criminal's bounties go to the player who downed
   * them, and they wake in jail. Downing an innocent in lawless land costs Infamy — a lot more if
   * it's the same victim again.
   */
  async downed(victim: string, killer: string | null, danger: DangerLevel) {
    const rv = this.recs.get(victim);
    const victimAccount = this.h.account(victim);
    if (!rv || !victimAccount) return;
    if (rv.stars > 0) {
      const killerAccount = killer ? this.h.account(killer) : undefined;
      if (killer && killerAccount) {
        const store = getAccountStore();
        const town = rv.stars * policy.watchReward;
        await store.reward(killerAccount.id, town, "bounty:watch");
        const players = await store.claimBounties(victimAccount.id, killerAccount.id);
        const kc = this.h.client(killer);
        if (kc) {
          kc.send("bountyClaimed", { name: this.h.player(victim)?.name ?? "", coins: town + players });
          kc.send("sound", { name: "coins" });
          await this.h.sendWallet(kc);
        }
        this.h.reps.apply(killer, { standing: { crossroads: 15, adventurers: 10 }, fame: 3 }, "bounty");
        if (town + players >= BIG_BOUNTY) {
          void news().post("justice", [{ name: this.h.player(victim)?.name ?? victimAccount.name, dob: victimAccount.dob }, { name: this.h.player(killer)?.name ?? killerAccount.name, dob: killerAccount.dob }], (v, k) => `⛓️ The outlaw ${v} was brought to justice by ${k}, who claimed ${town + players} coins.`);
        }
      }
      this.jail(victim);
      return;
    }
    if (!killer || danger !== "lawless") return;
    const rk = this.recs.get(killer);
    if (!rk) return;
    const now = this.now();
    const before = rk.kills[victimAccount.id] ?? 0;
    const repeat = now - before < REPEAT_KILL_WINDOW_MS;
    rk.kills[victimAccount.id] = now;
    for (const [k, at] of Object.entries(rk.kills)) if (now - at > REPEAT_KILL_WINDOW_MS) delete rk.kills[k];
    this.dirty.add(killer);
    this.h.reps.apply(killer, { infamy: repeat ? REPEAT_KILL_INFAMY : PVP_INFAMY, standing: { thieves: 3 } }, repeat ? "repeat kill" : "pvp kill");
    if (repeat) this.h.client(killer)?.send("notice", { text: "Picking on the same traveller again? Word spreads — your Infamy soars." });
  }

  // ---------- the board: bounties, the Most Wanted list, pardons ----------
  async bountyPost(client: Client, msg: ClientMessage<"bountyPost">) {
    const sid = client.sessionId;
    const account = this.h.account(sid);
    if (!account) return;
    if (!this.h.nearBoard(sid)) return this.h.reject(client, "too far");
    const peer = this.h.findPeer(sid, msg.pid);
    const target = peer ? this.h.account(peer.sessionId) : undefined;
    if (!peer || !target) return this.h.reject(client, "unknown player");
    // Never on an innocent: only the Wanted or the truly infamous.
    if (this.wanted(peer.sessionId) <= 0 && this.h.reps.of(peer.sessionId).infamy < BOUNTY_MIN_INFAMY) return this.h.reject(client, "not a criminal");
    const r = await getAccountStore().postBounty(account.id, target.id, msg.coins);
    if (r !== "ok") return this.h.reject(client, r === "self" ? "not on yourself" : r === "poor" ? "not enough coins" : "unknown player");
    client.send("notice", { text: `You put ${msg.coins} coins on ${peer.name}'s head.` });
    if (msg.coins >= BIG_BOUNTY) void news().post("bounty", [{ name: peer.name, dob: target.dob }], (t) => `💰 A bounty of ${msg.coins} coins was posted on ${t}. See the Most Wanted posters.`);
    client.send("sound", { name: "coins" });
    await this.h.sendWallet(client);
    await this.mostWanted(client);
  }

  /** Everyone online who's Wanted or infamous (for the public Most Wanted page, task 3.8). */
  publicWanted(): { accountId: string; pid: string; name: string; dob: string; stars: number; infamy: number; bounty: number }[] {
    const out = [];
    for (const sid of this.h.sessions()) {
      const p = this.h.player(sid);
      const a = this.h.account(sid);
      if (!p || !a) continue;
      const stars = this.wanted(sid);
      const infamy = this.h.reps.of(sid).infamy;
      if (stars <= 0 && infamy < BOUNTY_MIN_INFAMY) continue;
      out.push({ accountId: a.id, pid: p.pid, name: p.name, dob: a.dob, stars, infamy, bounty: stars * policy.watchReward });
    }
    return out;
  }

  async mostWanted(client: Client) {
    const list: (WantedEntry & { accountId: string })[] = [];
    for (const sid of this.h.sessions()) {
      const p = this.h.player(sid);
      const a = this.h.account(sid);
      if (!p || !a) continue;
      const stars = this.wanted(sid);
      const infamy = this.h.reps.of(sid).infamy;
      if (stars <= 0 && infamy < BOUNTY_MIN_INFAMY) continue;
      list.push({ pid: p.pid, name: p.name, stars, infamy, bounty: stars * policy.watchReward, accountId: a.id });
    }
    const totals = await getAccountStore().bountyTotals(list.map((e) => e.accountId));
    const entries: WantedEntry[] = list
      .map(({ accountId, ...e }) => ({ ...e, bounty: e.bounty + (totals[accountId] ?? 0) }))
      .sort((a, b) => b.stars - a.stars || b.bounty - a.bounty || b.infamy - a.infamy)
      .slice(0, 20);
    client.send("mostWanted", { entries, mine: { stars: this.wanted(client.sessionId), infamy: this.h.reps.of(client.sessionId).infamy } });
  }

  async pardon(client: Client, msg: ClientMessage<"pardon">) {
    const sid = client.sessionId;
    const account = this.h.account(sid);
    if (!account) return;
    if (!this.h.nearBoard(sid)) return this.h.reject(client, "too far");
    if (this.wanted(sid) > 0 || this.held(sid)) return this.h.reject(client, "wanted");
    const infamy = this.h.reps.of(sid).infamy;
    if (msg.points > infamy) return this.h.reject(client, "not that infamous");
    const cost = pardonCost(msg.points);
    const paid = await getAccountStore().spend(account.id, cost, "pardon");
    if (paid !== "ok") return this.h.reject(client, "not enough coins");
    this.h.reps.apply(sid, { infamy: -msg.points, standing: { church: 5 } }, "pardon");
    client.send("notice", { text: `The Watch accepts ${cost} coins. ${msg.points} Infamy is forgiven.` });
    client.send("sound", { name: "coins" });
    await this.h.sendWallet(client);
    await this.mostWanted(client);
  }

  /** Wanted stars are public: they ride on the character. */
  private publish(sid: string) {
    const p = this.h.player(sid);
    const r = this.recs.get(sid);
    if (!p || !r) return;
    p.wanted = r.stars;
    p.jailed = r.jailUntil > this.now() || r.arrestUntil > 0;
  }
}
