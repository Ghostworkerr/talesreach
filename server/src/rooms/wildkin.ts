import { randomBytes } from "node:crypto";
import type { Client } from "@colyseus/core";
import {
  BEFRIEND_RANGE, ITEMS, KIN, KIN_LEVEL_MAX, KIN_MAX, MOUNT_LEVEL, SEEN_RANGE, befriendChance, checkName, feetBlocked, hasContactBait, isKinSpecies, kinXpToNext, traitPower,
  type ClientMessage, type GameMap, type KinRecord, type KinSpecies, type MountKind, type StableData,
} from "@talesreach/shared";
import { getAccountStore } from "../services.js";
import type { Account } from "../db/store.js";
import { KIN_SPAWNS, type KinSpawn } from "../world/kin.js";
import { WildKinState, type PlayerState, type WorldState } from "./WorldState.js";

export interface WildkinHooks {
  state(): WorldState;
  maps: Record<string, GameMap>;
  account(sid: string): Account | undefined;
  client(sid: string): Client | undefined;
  sessions(): string[];
  reject(client: Client, reason: string): void;
  /** The character's stable (shared with the mounts module: one copy in memory). */
  stable(sid: string): StableData | undefined;
  husbandry(sid: string): number;
  practise(sid: string, amount: number): void;
  inFight(sid: string): boolean;
  isNight(): boolean;
  refreshInventory(sid: string): Promise<unknown>;
  notifyNear(map: string, x: number, y: number, type: string, msg: unknown): void;
  /** A companion nips at a monster fighting its owner; returns the monster's id if it struck. */
  strike(sid: string, damage: number): string | null;
  /** Rideable kin changed (a kin grew up or was released). */
  mountsChanged(sid: string): void;
  /** A kingdom's law makes befriending easier here (Verdance's sanctuary): a multiplier. */
  befriendBonus?(sid: string): number;
}

interface Wild {
  id: string;
  spawn: KinSpawn;
  species: KinSpecies;
  /** 0 (bolting) .. 1 (at ease). */
  calm: number;
  homeX: number;
  homeY: number;
  to: { x: number; y: number } | null;
  restUntil: number;
  fleeUntil: number;
  /** Someone is offering it a treat (nobody else can at the same time). */
  busy: boolean;
}

const TICK_MS = 200;
const WANDER_SPEED = 18;
const FLEE_SPEED = 70;
const SCARE_RANGE = 56;
const ASSIST_EVERY_MS = 3000;
const XP_KILL = 12;
const XP_GATHER = 4;
const XP_DISTANCE = 200;
const SAVE_EVERY_MS = 30_000;

/**
 * Wildkin (docs/MOUNTS_AND_KIN.md): peaceful creatures roam set places; players befriend them with
 * treats (the server rolls the chance), keep them in the stable, and bring one along. The companion
 * gains levels with its owner, helps through its trait, and some grow into mounts.
 */
export class Wildkin {
  private readonly wild = new Map<string, Wild>();
  private nextId = 1;
  private readonly respawnAt = new Map<string, number[]>();
  private readonly lastPos = new Map<string, { x: number; y: number; map: string }>();
  private readonly walked = new Map<string, number>();
  private readonly lastAssist = new Map<string, number>();
  private readonly lastGuard = new Map<string, number>();
  private readonly dirty = new Set<string>();
  private readonly busy = new Set<string>();
  private lastSave = Date.now();
  /** Hand-made spawns plus those of generated regions loaded since. */
  private readonly spawns: KinSpawn[] = [...KIN_SPAWNS];
  private lastTick = 0;

  constructor(private readonly h: WildkinHooks) {}

  // ---------- players ----------
  join(sid: string) {
    this.syncCompanion(sid);
    this.sendJournal(sid);
  }

  async leave(sid: string) {
    await this.save(sid);
    this.lastPos.delete(sid);
    this.walked.delete(sid);
    this.lastAssist.delete(sid);
    this.lastGuard.delete(sid);
    this.busy.delete(sid);
  }

  /** Grown kin you can ride. */
  rideable(sid: string): MountKind[] {
    const st = this.h.stable(sid);
    if (!st) return [];
    const out = new Set<MountKind>();
    for (const k of st.kin) {
      const def = isKinSpecies(k.species) ? KIN[k.species] : null;
      if (def && "mount" in def && def.mount && k.level >= MOUNT_LEVEL) out.add(def.mount);
    }
    return [...out];
  }

  private companion(sid: string): KinRecord | undefined {
    const st = this.h.stable(sid);
    return st?.companion ? st.kin.find((k) => k.id === st.companion) : undefined;
  }

  private syncCompanion(sid: string) {
    const p = this.h.state().players.get(sid);
    if (!p) return;
    const c = this.companion(sid);
    p.companion = c?.species ?? "";
    p.companionLevel = c?.level ?? 0;
    p.companionName = c?.name ?? "";
  }

  sendJournal(sid: string) {
    const st = this.h.stable(sid);
    if (!st) return;
    this.h.client(sid)?.send("kinJournal", { kin: st.kin, companion: st.companion, seen: st.seen, max: KIN_MAX });
  }

  // ---------- messages ----------
  journal(client: Client) {
    this.sendJournal(client.sessionId);
  }

  setCompanion(client: Client, msg: ClientMessage<"kinCompanion">) {
    const sid = client.sessionId;
    const st = this.h.stable(sid);
    if (!st) return;
    if (msg.id && !st.kin.some((k) => k.id === msg.id)) return this.h.reject(client, "not your kin");
    st.companion = msg.id;
    this.dirty.add(sid);
    this.syncCompanion(sid);
    const p = this.h.state().players.get(sid);
    if (p && msg.id) this.h.notifyNear(p.map, p.x, p.y, "kinCalled", { id: sid });
    this.sendJournal(sid);
  }

  rename(client: Client, msg: ClientMessage<"kinRename">) {
    const sid = client.sessionId;
    const k = this.h.stable(sid)?.kin.find((x) => x.id === msg.id);
    if (!k) return this.h.reject(client, "not your kin");
    // Names go through the same check as character names (others see them over your companion).
    const checked = checkName(msg.name);
    if (checked.problem || hasContactBait(checked.name)) return this.h.reject(client, "bad name");
    k.name = checked.name.slice(0, 16);
    this.dirty.add(sid);
    this.syncCompanion(sid);
    this.sendJournal(sid);
  }

  release(client: Client, msg: ClientMessage<"kinRelease">) {
    const sid = client.sessionId;
    const st = this.h.stable(sid);
    if (!st) return;
    const i = st.kin.findIndex((x) => x.id === msg.id);
    if (i < 0) return this.h.reject(client, "not your kin");
    const [gone] = st.kin.splice(i, 1);
    if (st.companion === msg.id) st.companion = "";
    this.dirty.add(sid);
    this.syncCompanion(sid);
    this.sendJournal(sid);
    const def = gone && isKinSpecies(gone.species) ? KIN[gone.species] : null;
    if (def && "mount" in def) this.h.mountsChanged(sid);
    void this.save(sid);
  }

  async befriend(client: Client, msg: ClientMessage<"befriend">) {
    const sid = client.sessionId;
    const account = this.h.account(sid);
    const p = this.h.state().players.get(sid);
    const st = this.h.stable(sid);
    if (!account || !p || !st) return;
    const w = this.wild.get(msg.wild);
    const ws = this.h.state().wildkin.get(msg.wild);
    if (!w || !ws || ws.map !== p.map) return this.h.reject(client, "gone");
    if (Math.hypot(ws.x - p.x, ws.y - p.y) > BEFRIEND_RANGE) return this.h.reject(client, "too far");
    if (p.mount) return this.h.reject(client, "get down first");
    if (this.h.inFight(sid)) return this.h.reject(client, "in a fight");
    if (st.kin.length >= KIN_MAX) return this.h.reject(client, "stable full");
    if (w.busy || this.busy.has(sid)) return this.h.reject(client, "busy");
    const item = (await getAccountStore().inventory(account.id)).find((i) => i.id === msg.item);
    if (!item || !ITEMS[item.def]?.food) return this.h.reject(client, "not a treat");
    const def = KIN[w.species];
    const favourite = item.def === def.favourite;
    const chance = Math.min(0.95, befriendChance(def.rarity, favourite, this.h.husbandry(sid), w.calm) * (this.h.befriendBonus?.(sid) ?? 1));
    const won = Math.random() < chance;
    const kin: KinRecord | null = won ? { id: `k${randomBytes(6).toString("hex")}`, species: w.species, name: def.name.split(" ").pop()!, level: 1, xp: 0, at: Date.now() } : null;
    w.busy = true;
    this.busy.add(sid);
    ws.action = "eat";
    try {
      const res = await getAccountStore().offerTreat(account.id, item.id, item.def, kin, KIN_MAX, `kin_treat:${w.species}`);
      if (res === "full") return this.h.reject(client, "stable full");
      if (res !== "ok") return this.h.reject(client, "not a treat");
      this.h.practise(sid, won ? 6 : 2);
      await this.h.refreshInventory(sid);
      if (kin) {
        st.kin.push(kin);
        if (!st.seen.includes(w.species)) st.seen.push(w.species);
        const following = !st.companion;
        if (following) st.companion = kin.id;
        this.syncCompanion(sid);
        this.dirty.add(sid);
        ws.action = "joined";
        this.h.notifyNear(ws.map, ws.x, ws.y, "kinJoined", { id: sid, wild: w.id, species: w.species });
        client.send("kinBefriended", { kin, favourite, following, first: st.kin.filter((k) => k.species === w.species).length === 1 });
        this.sendJournal(sid);
        // It goes off with its new friend: the wild one leaves, another comes in time.
        setTimeout(() => this.despawn(w.id), 900);
      } else {
        client.send("kinRefused", { species: w.species, favourite, chance: Math.round(chance * 100) });
        // Fed but unsure: a little calmer, or it bolts if already nervous.
        w.calm = Math.min(1, w.calm + 0.15);
        ws.action = "";
      }
    } finally {
      w.busy = false;
      this.busy.delete(sid);
    }
  }

  // ---------- companion help and growth ----------
  /** The owner downed a monster (credit) or gathered something: the companion learns too. */
  gainXp(sid: string, amount: number) {
    const k = this.companion(sid);
    if (!k || k.level >= KIN_LEVEL_MAX) return;
    k.xp += amount;
    let grew = false;
    while (k.level < KIN_LEVEL_MAX && k.xp >= kinXpToNext(k.level)) {
      k.xp -= kinXpToNext(k.level);
      k.level += 1;
      grew = true;
    }
    this.dirty.add(sid);
    if (!grew) return;
    this.syncCompanion(sid);
    const def = isKinSpecies(k.species) ? KIN[k.species] : null;
    const rideable = !!def && "mount" in def && k.level === MOUNT_LEVEL;
    this.h.client(sid)?.send("kinGrew", { id: k.id, level: k.level, rideable });
    const p = this.h.state().players.get(sid);
    if (p) this.h.notifyNear(p.map, p.x, p.y, "kinLevel", { id: sid });
    if (rideable) this.h.mountsChanged(sid);
    void this.save(sid);
  }

  killed(sids: string[]) {
    for (const sid of sids) this.gainXp(sid, XP_KILL);
  }

  gathered(sid: string) {
    this.gainXp(sid, XP_GATHER);
  }

  /** Forage trait: chance of one extra item when gathering. */
  forageBonus(sid: string): number {
    const k = this.companion(sid);
    const def = k && isKinSpecies(k.species) ? KIN[k.species] : null;
    return def?.trait === "forage" ? traitPower("forage", k!.level) : 0;
  }

  /** Mend trait: extra health per second out of combat. */
  regenBonus(sid: string): number {
    const k = this.companion(sid);
    const def = k && isKinSpecies(k.species) ? KIN[k.species] : null;
    return def?.trait === "mend" ? traitPower("mend", k!.level) : 0;
  }

  /** Guard trait: this hit is blocked (once every so often). */
  guardBlock(sid: string, now = Date.now()): boolean {
    const k = this.companion(sid);
    const def = k && isKinSpecies(k.species) ? KIN[k.species] : null;
    if (def?.trait !== "guard") return false;
    if (now - (this.lastGuard.get(sid) ?? 0) < traitPower("guard", k!.level) * 1000) return false;
    this.lastGuard.set(sid, now);
    const p = this.h.state().players.get(sid);
    if (p) this.h.notifyNear(p.map, p.x, p.y, "kinGuard", { id: sid });
    return true;
  }

  /** A generated region was loaded: its Wildkin areas join the rest. */
  addSpawns(list: KinSpawn[]) {
    for (const s of list) if (!this.spawns.some((x) => x.id === s.id)) this.spawns.push(s);
  }

  // ---------- the world ----------
  update(now = Date.now()) {
    if (now - this.lastTick < TICK_MS) return;
    const dt = Math.min(1, (now - (this.lastTick || now)) / 1000);
    this.lastTick = now;
    this.spawnAll(now);
    // Players: who's moving fast (scares kin), how far companions have travelled, what's been seen.
    const movers: { sid: string; p: PlayerState; fast: boolean }[] = [];
    for (const sid of this.h.sessions()) {
      const p = this.h.state().players.get(sid);
      if (!p) continue;
      const last = this.lastPos.get(sid);
      const moved = last && last.map === p.map ? Math.hypot(p.x - last.x, p.y - last.y) : 0;
      this.lastPos.set(sid, { x: p.x, y: p.y, map: p.map });
      movers.push({ sid, p, fast: !!p.mount || moved > 60 * dt });
      if (p.companion && moved > 0) {
        const total = (this.walked.get(sid) ?? 0) + moved;
        const pts = Math.floor(total / XP_DISTANCE);
        this.walked.set(sid, total - pts * XP_DISTANCE);
        if (pts) this.gainXp(sid, pts);
      }
      this.assist(sid, now);
    }
    for (const w of this.wild.values()) this.think(w, movers, dt, now);
    if (now - this.lastSave > SAVE_EVERY_MS) {
      this.lastSave = now;
      for (const sid of [...this.dirty]) void this.save(sid);
    }
  }

  private assist(sid: string, now: number) {
    const k = this.companion(sid);
    const def = k && isKinSpecies(k.species) ? KIN[k.species] : null;
    if (!def || def.trait !== "assist" || !this.h.inFight(sid)) return;
    if (now - (this.lastAssist.get(sid) ?? 0) < ASSIST_EVERY_MS) return;
    this.lastAssist.set(sid, now);
    const hit = this.h.strike(sid, traitPower("assist", k!.level));
    if (hit) {
      const p = this.h.state().players.get(sid);
      if (p) this.h.notifyNear(p.map, p.x, p.y, "kinAssist", { id: sid, target: hit });
    }
  }

  private think(w: Wild, movers: { sid: string; p: PlayerState; fast: boolean }[], dt: number, now: number) {
    const s = this.h.state().wildkin.get(w.id);
    if (!s) return;
    if (w.busy) return;
    const map = this.h.maps[s.map];
    let nearest: PlayerState | null = null;
    let nd = Infinity;
    let scared = false;
    let scarer: string | null = null;
    for (const m of movers) {
      if (m.p.map !== s.map) continue;
      const d = Math.hypot(m.p.x - s.x, m.p.y - s.y);
      if (d < nd) {
        nd = d;
        nearest = m.p;
      }
      if (d < SCARE_RANGE && m.fast) {
        scared = true;
        scarer = m.sid;
      }
      // Seen: the journal fills in.
      if (d <= SEEN_RANGE) {
        const st = this.h.stable(m.sid);
        if (st && !st.seen.includes(w.species)) {
          st.seen.push(w.species);
          this.dirty.add(m.sid);
          this.h.client(m.sid)?.send("kinSeen", { species: w.species });
        }
      }
    }
    // Calm: rushing at it (or riding up) startles it; standing quietly nearby settles it.
    w.calm = Math.max(0, Math.min(1, w.calm + (scared ? -0.3 : 0.06)));
    if (scared && w.calm < 0.35 && now > w.fleeUntil) {
      w.fleeUntil = now + 1800;
      s.action = "startled";
      if (scarer) this.h.client(scarer)?.send("kinStartled", { species: w.species });
    }
    if (now < w.fleeUntil && nearest) {
      const dx = s.x - nearest.x;
      const dy = s.y - nearest.y;
      const len = Math.hypot(dx, dy) || 1;
      this.step(s, map, (dx / len) * FLEE_SPEED * dt, (dy / len) * FLEE_SPEED * dt);
      s.action = "flee";
      // Bolted far from home: it's gone for now.
      if (Math.hypot(s.x - w.homeX, s.y - w.homeY) > 16 * 14) this.despawn(w.id);
      return;
    }
    if (s.action === "flee" || s.action === "startled" || s.action === "joined") s.action = "";
    // Wander: amble to a spot, rest a while, pick another.
    if (!w.to || now < w.restUntil) {
      if (!w.to && now >= w.restUntil) w.to = this.spot(w.spawn, map);
      if (s.action === "walk") s.action = "";
      return;
    }
    const dx = w.to.x - s.x;
    const dy = w.to.y - s.y;
    const d = Math.hypot(dx, dy);
    if (d < 3) {
      w.to = null;
      w.restUntil = now + 2000 + Math.random() * 5000;
      s.action = "";
      return;
    }
    const v = Math.min(d, WANDER_SPEED * dt);
    this.step(s, map, (dx / d) * v, (dy / d) * v);
    s.action = "walk";
  }

  private step(s: WildKinState, map: GameMap | undefined, dx: number, dy: number) {
    if (Math.abs(dx) > 0.05) s.faceX = dx < 0 ? -100 : 100;
    const nx = s.x + dx;
    const ny = s.y + dy;
    if (!map || !feetBlocked(map.grid, nx, ny)) {
      s.x = nx;
      s.y = ny;
    }
  }

  private spot(sp: KinSpawn, map: GameMap | undefined): { x: number; y: number } | null {
    for (let i = 0; i < 12; i++) {
      const x = (sp.area.x0 + Math.random() * (sp.area.x1 - sp.area.x0 + 1)) * 16;
      const y = (sp.area.y0 + Math.random() * (sp.area.y1 - sp.area.y0 + 1)) * 16;
      if (!map || !feetBlocked(map.grid, x, y)) return { x, y };
    }
    return null;
  }

  private spawnAll(now: number) {
    const night = this.h.isNight();
    for (const sp of this.spawns) {
      const map = this.h.maps[sp.map];
      if (!map) continue;
      const active = sp.when === "always" || (sp.when === "night") === night;
      const mine = [...this.wild.values()].filter((w) => w.spawn === sp);
      if (!active) {
        // Day creatures go home at night and the other way round.
        for (const w of mine) this.despawn(w.id, false);
        continue;
      }
      const waits = (this.respawnAt.get(sp.id) ?? []).filter((t) => t > now);
      this.respawnAt.set(sp.id, waits);
      for (let i = mine.length + waits.length; i < sp.count; i++) {
        const at = this.spot(sp, map);
        if (!at) continue;
        const species = pick(sp.kinds);
        const id = `w${this.nextId++}`;
        const s = new WildKinState();
        Object.assign(s, { species, map: sp.map, x: at.x, y: at.y, action: "", faceX: Math.random() < 0.5 ? -100 : 100 });
        this.h.state().wildkin.set(id, s);
        this.wild.set(id, { id, spawn: sp, species, calm: 1, homeX: at.x, homeY: at.y, to: null, restUntil: now + Math.random() * 3000, fleeUntil: 0, busy: false });
      }
    }
  }

  private despawn(id: string, respawn = true) {
    const w = this.wild.get(id);
    if (!w) return;
    this.wild.delete(id);
    this.h.state().wildkin.delete(id);
    if (respawn) this.respawnAt.set(w.spawn.id, [...(this.respawnAt.get(w.spawn.id) ?? []), Date.now() + w.spawn.respawnMs]);
  }

  async save(sid: string) {
    if (!this.dirty.has(sid)) return;
    const account = this.h.account(sid);
    const st = this.h.stable(sid);
    if (!account || !st) return;
    this.dirty.delete(sid);
    await getAccountStore().saveStable(account.id, JSON.stringify(st)).catch(() => this.dirty.add(sid));
  }

  async saveAll() {
    for (const sid of [...this.dirty]) await this.save(sid);
  }

  /** Tests: how calm a wild one is, and set it. */
  calmOf(id: string): number | undefined {
    return this.wild.get(id)?.calm;
  }
  setCalm(id: string, calm: number) {
    const w = this.wild.get(id);
    if (w) w.calm = calm;
  }
}

function pick<T>(kinds: [T, number][]): T {
  const total = kinds.reduce((s, [, w]) => s + w, 0);
  let r = Math.random() * total;
  for (const [k, w] of kinds) {
    r -= w;
    if (r <= 0) return k;
  }
  return kinds[0]![0];
}
