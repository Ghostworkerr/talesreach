import type { Client } from "@colyseus/core";
import {
  APPOINTED, BOUNTY_MIN_INFAMY, CLAIM_FAME, CLAIM_FEE, CROWN_NPC, KNIGHT_MAX, OFFICES, OFFICE_ICONS, POLICIES, POLICY_GAP_MS, POLICY_IDS, PROCLAIM_GAP_MS,
  VACATE_AFTER_MS,
  BARRED_MS, CHALLENGE_FEE, CHALLENGE_MS, DECLINE_FAME, DUEL_MAP, DUEL_WINDOW_MS, ELECTION_MS, MAX_CANDIDATES, REBELLION_MS, REBEL_FAIL_INFAMY, REBEL_FEE, REBEL_GAP_MS,
  REBEL_MIN, REGENTS, STAND_FEE, TERM_MS, VOTER_AGE_MS,
  GRANT_DAY_MAX, GRANT_NOTE_MAX, PEACE_COST, RAIDER_BOUNTY, RIVAL, WAR_CHEST, WAR_GAP_MS, WAR_HERO_KILLS, WAR_MS, WAR_PLUNDER, WAR_REPARATIONS, WAR_TARGET,
  type TreasuryView, type WarView,
  ageGroup, maskProfanity, officeTitle, policy, rankWord, setPolicies, stripContactInfo, stripLinks, tidyChat,
  type ClientMessage, type OfficeId, type PolicyId, type RealmView, type SuccessionView,
} from "@talesreach/shared";
import { getAccountStore, news } from "../services.js";
import { treasury } from "../treasury.js";
import { publicId, type Account } from "../db/store.js";
import type { PlayerState } from "./WorldState.js";

export interface RealmHooks {
  account(sid: string): Account | undefined;
  client(sid: string): Client | undefined;
  player(sid: string): PlayerState | undefined;
  reject(client: Client, reason: string): void;
  near(client: Client, npc: string): boolean;
  sessions(): string[];
  findPeer(sid: string, pid: string): { sessionId: string; name: string; pid: string } | null;
  fame(sid: string): number;
  infamy(sid: string): number;
  wanted(sid: string): number;
  sendWallet(client: Client): Promise<unknown>;
  broadcast(type: string, msg: unknown): void;
  notifyNear(sid: string, type: string, msg: unknown): void;
  /** Change someone's Fame / Infamy (task 4.2: a declined challenge, a failed rebellion). */
  repsApply?(sid: string, effect: { fame?: number; infamy?: number }, why: string): void;
  now?(): number;
}

interface Seat {
  accountId: string;
  name: string;
  since: number;
  style: number;
  /** Last seen in the world (offices of the long-gone fall empty). */
  seen: number;
}
interface RealmState {
  offices: Partial<Record<OfficeId, Seat>>;
  policies: Partial<Record<PolicyId, { value: number; at: number }>>;
  knights: { accountId: string; name: string; style: number }[];
  decrees: { at: number; text: string }[];
  proclaimAt: number;
  // ---- task 4.2: succession
  /** When the current reign's term ends (an election follows). */
  termEndsAt: number;
  election: { closesAt: number; candidates: { accountId: string; name: string }[]; votes: Record<string, string> } | null;
  rebellion: { leaderId: string; leaderName: string; endsAt: number; pledges: Record<string, "rebel" | "crown"> } | null;
  lastRebellionAt: number;
  challenge: { challengerId: string; challengerName: string; expiresAt: number; fighterId: string; fighterName: string; duelUntil: number } | null;
  /** Failed rebels, barred from office until. */
  barred: Record<string, number>;
  /** When the regents last eased the laws. */
  regentAt: number;
  // ---- task 4.3: war and grants
  war: { startedAt: number; endsAt: number; score: number; kills: Record<string, number> } | null;
  lastWarAt: number;
  granted: { day: number; coins: number };
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const str = (v: unknown, max = 40) => (typeof v === "string" ? v.slice(0, max) : "");

/** Read the saved realm, keeping only what makes sense. */
export function parseRealm(json: string): RealmState {
  const out: RealmState = { offices: {}, policies: {}, knights: [], decrees: [], proclaimAt: 0, termEndsAt: 0, election: null, rebellion: null, lastRebellionAt: 0, challenge: null, barred: {}, regentAt: 0, war: null, lastWarAt: 0, granted: { day: 0, coins: 0 } };
  let raw: Record<string, unknown>;
  try {
    raw = json ? (JSON.parse(json) as Record<string, unknown>) : {};
  } catch {
    return out;
  }
  if (!raw || typeof raw !== "object") return out;
  const seen = new Set<string>();
  for (const o of OFFICES) {
    const s = (raw.offices as Record<string, Record<string, unknown>> | undefined)?.[o];
    const id = str(s?.accountId, 64);
    if (!s || !id || seen.has(id)) continue;
    seen.add(id);
    out.offices[o] = { accountId: id, name: str(s.name), since: num(s.since), style: Math.min(2, Math.max(0, Math.floor(num(s.style)))), seen: num(s.seen) };
  }
  for (const p of POLICY_IDS) {
    const v = (raw.policies as Record<string, { value?: unknown; at?: unknown }> | undefined)?.[p];
    const value = num(v?.value);
    if (v && Number.isInteger(value) && value >= POLICIES[p].min && value <= POLICIES[p].max) out.policies[p] = { value, at: num(v.at) };
  }
  if (Array.isArray(raw.knights)) {
    for (const k of raw.knights.slice(0, KNIGHT_MAX) as Record<string, unknown>[]) {
      const id = str(k?.accountId, 64);
      if (id && !out.knights.some((x) => x.accountId === id)) out.knights.push({ accountId: id, name: str(k.name), style: Math.min(2, Math.max(0, Math.floor(num(k.style)))) });
    }
  }
  if (Array.isArray(raw.decrees)) {
    for (const d of raw.decrees.slice(0, 20) as Record<string, unknown>[]) if (typeof d?.text === "string") out.decrees.push({ at: num(d.at), text: d.text.slice(0, 300) });
  }
  out.proclaimAt = num(raw.proclaimAt);
  out.termEndsAt = num(raw.termEndsAt);
  out.lastRebellionAt = num(raw.lastRebellionAt);
  out.regentAt = num(raw.regentAt);
  const e = raw.election as { closesAt?: unknown; candidates?: unknown; votes?: unknown } | null;
  if (e && typeof e === "object" && Array.isArray(e.candidates)) {
    const candidates = (e.candidates as Record<string, unknown>[]).slice(0, MAX_CANDIDATES).flatMap((c) => (str(c?.accountId, 64) ? [{ accountId: str(c.accountId, 64), name: str(c.name) }] : []));
    out.election = { closesAt: num(e.closesAt), candidates, votes: ids(e.votes, (v) => (typeof v === "string" ? v.slice(0, 64) : null)) };
  }
  const r = raw.rebellion as { leaderId?: unknown; leaderName?: unknown; endsAt?: unknown; pledges?: unknown } | null;
  if (r && typeof r === "object" && str(r.leaderId, 64)) {
    out.rebellion = { leaderId: str(r.leaderId, 64), leaderName: str(r.leaderName), endsAt: num(r.endsAt), pledges: ids(r.pledges, (v) => (v === "rebel" || v === "crown" ? v : null)) };
  }
  const c = raw.challenge as Record<string, unknown> | null;
  if (c && typeof c === "object" && str(c.challengerId, 64)) {
    out.challenge = { challengerId: str(c.challengerId, 64), challengerName: str(c.challengerName), expiresAt: num(c.expiresAt), fighterId: str(c.fighterId, 64), fighterName: str(c.fighterName), duelUntil: num(c.duelUntil) };
  }
  out.barred = ids(raw.barred, (v) => (typeof v === "number" && Number.isFinite(v) ? v : null));
  const w = raw.war as Record<string, unknown> | null;
  if (w && typeof w === "object" && num(w.endsAt) > 0) {
    out.war = { startedAt: num(w.startedAt), endsAt: num(w.endsAt), score: Math.max(0, Math.floor(num(w.score))), kills: ids(w.kills, (v) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null)) };
  }
  out.lastWarAt = num(raw.lastWarAt);
  const g = raw.granted as Record<string, unknown> | null;
  out.granted = { day: num(g?.day), coins: num(g?.coins) };
  return out;
}

/** A small id → value map from saved JSON (at most 500 entries, bad values dropped). */
function ids<T>(raw: unknown, ok: (v: unknown) => T | null): Record<string, T> {
  const out: Record<string, T> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 500)) {
    const x = ok(v);
    if (x !== null && k.length <= 64) out[k] = x;
  }
  return out;
}

/**
 * Task 4.1: the Kingdom of the Vale. Who holds which office, the policies they've set (which the
 * rest of the game reads through `policy`), knights, decrees. The client only asks; every rule —
 * age, office, bounds, cooldowns, distance, fees — is checked here, and the realm is saved after
 * every change.
 */
export class Realm {
  private state: RealmState = parseRealm("");
  private loaded = false;

  constructor(private readonly h: RealmHooks) {}

  private now() {
    return this.h.now?.() ?? Date.now();
  }

  async load() {
    this.state = parseRealm(await getAccountStore().meta("realm"));
    this.loaded = true;
    this.applyPolicies();
    await treasury().refresh().catch(() => undefined);
    // Anyone who arrived while the realm was loading.
    for (const sid of this.h.sessions()) this.join(sid);
  }

  private applyPolicies() {
    const values: Partial<Record<PolicyId, number>> = {};
    for (const id of POLICY_IDS) values[id] = this.state.policies[id]?.value ?? POLICIES[id].def;
    setPolicies(values);
  }

  private async save() {
    if (this.loaded) await getAccountStore().saveMeta("realm", JSON.stringify(this.state));
  }

  private officeOf(accountId: string | undefined): OfficeId | null {
    if (!accountId) return null;
    for (const o of OFFICES) if (this.state.offices[o]?.accountId === accountId) return o;
    return null;
  }

  private adult(sid: string) {
    const a = this.h.account(sid);
    return !!a && ageGroup(a.dob) === "adult";
  }

  /** What shows before their name: "Queen", "Lady", "Commander", "Sir" (and which office). */
  private showRank(sid: string) {
    const p = this.h.player(sid);
    const a = this.h.account(sid);
    if (!p || !a) return;
    const o = this.officeOf(a.id);
    const k = this.state.knights.find((x) => x.accountId === a.id);
    p.office = o ?? (k ? "knight" : "");
    p.noble = o ? rankWord(o, this.state.offices[o]!.style) : k ? rankWord("knight", k.style) : "";
  }

  private sidOf(accountId: string): string | undefined {
    return this.h.sessions().find((s) => this.h.account(s)?.id === accountId);
  }

  private decree(text: string) {
    this.state.decrees.unshift({ at: this.now(), text: text.slice(0, 300) });
    this.state.decrees.length = Math.min(this.state.decrees.length, 20);
  }

  private holderTitle(o: OfficeId): string {
    const s = this.state.offices[o];
    return s ? `${officeTitle(o, s.style)} ${s.name}` : officeTitle(o);
  }

  // ------------------------------------------------------------------ coming and going
  join(sid: string) {
    const a = this.h.account(sid);
    const o = this.officeOf(a?.id);
    if (o) {
      this.state.offices[o]!.seen = this.now();
      this.state.offices[o]!.name = this.h.player(sid)?.name || this.state.offices[o]!.name;
    }
    this.showRank(sid);
    this.h.client(sid)?.send("policies", { ...policy });
  }

  leave(sid: string) {
    const o = this.officeOf(this.h.account(sid)?.id);
    if (!o) return;
    this.state.offices[o]!.seen = this.now();
    void this.save().catch(() => undefined);
  }

  /** Once a minute: offices of those away too long fall empty. */
  async tick() {
    const now = this.now();
    let changed = false;
    for (const o of OFFICES) {
      const s = this.state.offices[o];
      if (!s) continue;
      if (this.sidOf(s.accountId)) {
        s.seen = now;
        continue;
      }
      if (now - s.seen < VACATE_AFTER_MS) continue;
      delete this.state.offices[o];
      if (o === "monarch") this.throneEmptied();
      this.decree(`${OFFICE_ICONS[o]} ${officeTitle(o, s.style)} ${s.name} has not been seen for a week; the seat stands empty.`);
      changed = true;
    }
    if (this.regentsEase(now)) changed = true;
    if (await this.succession(now)) changed = true;
    if (this.state.war && now >= this.state.war.endsAt) await this.endWar("lost");
    if (changed) {
      await this.save();
      this.sendAll();
    }
  }

  // ------------------------------------------------------------------ the crown
  /** Why this player can't petition for the crown now ("" = they can). */
  private claimRefusal(sid: string): string {
    const a = this.h.account(sid);
    if (!a) return "missing";
    if (!this.adult(sid)) return "adults only";
    if ((this.state.barred[a.id] ?? 0) > this.now()) return "barred";
    if (this.state.offices.monarch) return "throne taken";
    if (this.officeOf(a.id)) return "has office";
    if (this.h.wanted(sid) > 0) return "wanted";
    if (this.h.infamy(sid) >= BOUNTY_MIN_INFAMY) return "infamous";
    if (this.h.fame(sid) < CLAIM_FAME) return "not famous";
    return "";
  }

  async claim(client: Client) {
    const sid = client.sessionId;
    const a = this.h.account(sid);
    if (!a) return;
    if (!this.h.near(client, CROWN_NPC)) return this.h.reject(client, "too far");
    const why = this.claimRefusal(sid);
    if (why) return this.h.reject(client, why);
    const paid = await getAccountStore().spend(a.id, CLAIM_FEE, "crown_claim");
    if (paid !== "ok") return this.h.reject(client, "not enough coins");
    void treasury().income(CLAIM_FEE, "crown:claim", a.id).catch(() => undefined);
    await this.h.sendWallet(client);
    await this.crownAccount(a.id, this.h.player(sid)?.name || a.name, "was crowned at the watch house");
  }

  /**
   * Put a player on the throne (a claim, an election, a rebellion or a trial of arms). The old
   * Monarch steps down; the new one leaves any other office; a new term begins; every pending
   * election, rebellion or challenge ends.
   */
  private async crownAccount(accountId: string, name: string, how: string) {
    const now = this.now();
    const old = this.state.offices.monarch;
    for (const o of OFFICES) if (this.state.offices[o]?.accountId === accountId) delete this.state.offices[o];
    this.state.offices.monarch = { accountId, name, since: now, style: 0, seen: now };
    this.state.termEndsAt = now + TERM_MS;
    this.state.election = null;
    this.state.rebellion = null;
    this.state.challenge = null;
    const title = officeTitle("monarch", 0);
    this.decree(`👑 ${name} ${how} and crowned ${title}.`);
    await this.save();
    const sid = this.sidOf(accountId);
    if (sid) this.showRank(sid);
    const oldSid = old && old.accountId !== accountId ? this.sidOf(old.accountId) : undefined;
    if (oldSid) this.showRank(oldSid);
    this.h.broadcast("crowned", { id: sid ?? "", name, title });
    this.h.broadcast("notice", { text: `👑 Long live ${name}! ${name} ${how}. Captain Orla places the crown of ${title.split(" of ")[1]} on their head.` });
    // Only adults ever reach the throne (checked when they claim, stand, rebel or challenge).
    void news().post("crown", [], () => `👑 ${name} ${how} and was crowned ${title}. Long may they reign!`);
    this.sendAll();
  }

  /** The throne fell empty: whatever was under way for it ends. */
  private throneEmptied() {
    this.state.election = null;
    this.state.rebellion = null;
    this.state.challenge = null;
    this.state.termEndsAt = 0;
  }

  /** Give up your office (or your crown). */
  async abdicate(client: Client) {
    const sid = client.sessionId;
    const a = this.h.account(sid);
    const o = this.officeOf(a?.id);
    if (!a || !o) return this.h.reject(client, "no office");
    const s = this.state.offices[o]!;
    delete this.state.offices[o];
    if (o === "monarch") this.throneEmptied();
    this.decree(`${OFFICE_ICONS[o]} ${officeTitle(o, s.style)} ${s.name} stepped down.`);
    await this.save();
    this.showRank(sid);
    this.h.broadcast("notice", { text: `${OFFICE_ICONS[o]} ${s.name} has stepped down as ${officeTitle(o, s.style)}.` });
    if (o === "monarch") void news().post("crown", [{ name: s.name, dob: a.dob }], (n) => `👑 ${n} gave up the crown. The throne of the Vale stands empty.`);
    this.sendAll();
  }

  // ------------------------------------------------------------------ task 4.2: regents and succession
  /** Once a day the villager officials in empty seats ease each law one step back toward custom. */
  private regentsEase(now: number): boolean {
    if (now - this.state.regentAt < 86_400_000) return false;
    this.state.regentAt = now;
    let changed = false;
    for (const id of POLICY_IDS) {
      const def = POLICIES[id];
      const p = this.state.policies[id];
      if (this.state.offices[def.office] || !p || p.value === def.def) continue;
      const value = p.value + Math.sign(def.def - p.value);
      if (value === def.def) delete this.state.policies[id];
      else this.state.policies[id] = { value, at: now };
      this.decree(`${OFFICE_ICONS[def.office]} Acting for the empty seat, ${REGENTS[def.office].name} eases ${def.name.toLowerCase()} to ${value}${def.unit === "%" ? "%" : " coins"}.`);
      changed = true;
    }
    if (changed) {
      this.applyPolicies();
      this.h.broadcast("policies", { ...policy });
    }
    return changed;
  }

  /** Terms, elections, rebellions and challenges, as time passes. */
  private async succession(now: number): Promise<boolean> {
    let changed = false;
    for (const [id, until] of Object.entries(this.state.barred)) if (until <= now) delete this.state.barred[id];
    const m = this.state.offices.monarch;
    // A reign reaches its term: the realm votes.
    if (m && !this.state.election && this.state.termEndsAt && now >= this.state.termEndsAt) {
      this.state.election = { closesAt: now + ELECTION_MS, candidates: [{ accountId: m.accountId, name: m.name }], votes: {} };
      const line = `🗳️ The reign of ${officeTitle("monarch", m.style)} ${m.name} has reached its term. The Vale votes for its monarch — stand at the watch house, vote from the 👑 sheet.`;
      this.decree(line);
      this.h.broadcast("notice", { text: line });
      this.h.broadcast("realmBanner", { kind: "election", text: "The polls are open! Vote from the 👑 sheet." });
      void news().post("crown", [], () => line);
      changed = true;
    }
    const e = this.state.election;
    if (e && now >= e.closesAt) {
      const tally = e.candidates.map((c, i) => ({ c, i, votes: Object.values(e.votes).filter((v) => v === c.accountId).length }));
      const best = Math.max(0, ...tally.map((t) => t.votes));
      const tied = tally.filter((t) => t.votes === best);
      const win = tied.find((t) => t.c.accountId === m?.accountId) ?? tied[0]!;
      this.state.election = null;
      if (m && win.c.accountId === m.accountId) {
        this.state.termEndsAt = now + TERM_MS;
        const line = `🗳️ ${m.name} was re-elected with ${win.votes} vote${win.votes === 1 ? "" : "s"} and reigns another term.`;
        this.decree(line);
        this.h.broadcast("notice", { text: line });
        void news().post("crown", [], () => line);
      } else {
        await this.crownAccount(win.c.accountId, win.c.name, `won the election with ${win.votes} vote${win.votes === 1 ? "" : "s"}`);
      }
      changed = true;
    }
    const r = this.state.rebellion;
    if (r && now >= r.endsAt) {
      const rebels = Object.values(r.pledges).filter((s) => s === "rebel").length;
      const loyal = Object.values(r.pledges).filter((s) => s === "crown").length + 1;
      this.state.rebellion = null;
      if (rebels >= REBEL_MIN && rebels > loyal) {
        await this.crownAccount(r.leaderId, r.leaderName, `led a rebellion (${rebels} rebels against ${loyal} loyal)`);
      } else {
        this.state.barred[r.leaderId] = now + BARRED_MS;
        const sid = this.sidOf(r.leaderId);
        if (sid) this.h.repsApply?.(sid, { infamy: REBEL_FAIL_INFAMY }, "a failed rebellion");
        const line = `⚔️ The rebellion of ${r.leaderName} failed (${rebels} rebels against ${loyal} loyal). They are barred from office for a week.`;
        this.decree(line);
        this.h.broadcast("notice", { text: line });
        void news().post("crown", [], () => line);
      }
      changed = true;
    }
    const c = this.state.challenge;
    if (c && ((!c.duelUntil && now >= c.expiresAt) || (c.duelUntil && now >= c.duelUntil))) {
      this.state.challenge = null;
      if (!c.duelUntil && m) {
        const sid = this.sidOf(m.accountId);
        if (sid) this.h.repsApply?.(sid, { fame: -DECLINE_FAME }, "an unanswered challenge");
        this.decree(`🛡️ ${m.name} never answered ${c.challengerName}'s challenge, and the people whisper.`);
      } else {
        this.decree(`🛡️ The trial of arms between ${c.challengerName} and ${c.fighterName} was never fought.`);
      }
      changed = true;
    }
    return changed;
  }

  private ageOk(sid: string) {
    const a = this.h.account(sid);
    return !!a && this.now() - new Date(a.createdAt).getTime() >= VOTER_AGE_MS;
  }

  /** The checks every would-be ruler passes (adult, not barred, not Wanted or infamous, well known). */
  private worthy(sid: string): string {
    const a = this.h.account(sid);
    if (!a) return "missing";
    if (!this.adult(sid)) return "adults only";
    if ((this.state.barred[a.id] ?? 0) > this.now()) return "barred";
    if (this.h.wanted(sid) > 0) return "wanted";
    if (this.h.infamy(sid) >= BOUNTY_MIN_INFAMY) return "infamous";
    if (this.h.fame(sid) < CLAIM_FAME) return "not famous";
    return "";
  }

  private standRefusal(sid: string): string {
    const e = this.state.election;
    const a = this.h.account(sid);
    if (!e) return "no election";
    if (a && e.candidates.some((c) => c.accountId === a.id)) return "already standing";
    if (e.candidates.length >= MAX_CANDIDATES) return "candidates full";
    return this.worthy(sid);
  }

  async stand(client: Client) {
    const sid = client.sessionId;
    const a = this.h.account(sid);
    if (!a) return;
    if (!this.h.near(client, CROWN_NPC)) return this.h.reject(client, "too far");
    const why = this.standRefusal(sid);
    if (why) return this.h.reject(client, why);
    if ((await getAccountStore().spend(a.id, STAND_FEE, "election_stand")) !== "ok") return this.h.reject(client, "not enough coins");
    void treasury().income(STAND_FEE, "crown:stand", a.id).catch(() => undefined);
    const name = this.h.player(sid)?.name || a.name;
    this.state.election!.candidates.push({ accountId: a.id, name });
    this.decree(`🗳️ ${name} stands for the crown.`);
    await this.save();
    await this.h.sendWallet(client);
    this.h.broadcast("notice", { text: `🗳️ ${name} stands for the crown of the Vale!` });
    this.h.notifyNear(sid, "appointed", { id: sid });
    this.sendAll();
  }

  private voteRefusal(sid: string): string {
    if (!this.state.election) return "no election";
    if (!this.ageOk(sid)) return "too new";
    return "";
  }

  async vote(client: Client, msg: ClientMessage<"vote">) {
    const sid = client.sessionId;
    const a = this.h.account(sid);
    if (!a) return;
    const why = this.voteRefusal(sid);
    if (why) return this.h.reject(client, why);
    const c = this.state.election!.candidates.find((x) => publicId(x.accountId) === msg.pid);
    if (!c) return this.h.reject(client, "not a candidate");
    this.state.election!.votes[a.id] = c.accountId;
    await this.save();
    client.send("realmBanner", { kind: "voted", text: `You voted for ${c.name}.` });
    this.sendAll();
  }

  private rebelRefusal(sid: string): string {
    const a = this.h.account(sid);
    const m = this.state.offices.monarch;
    if (!a) return "missing";
    if (!m) return "no monarch";
    if (m.accountId === a.id) return "you are the monarch";
    if (this.state.rebellion) return "rebellion under way";
    if (this.now() - this.state.lastRebellionAt < REBEL_GAP_MS) return "too soon";
    return this.worthy(sid);
  }

  async rebel(client: Client) {
    const sid = client.sessionId;
    const a = this.h.account(sid);
    if (!a) return;
    const why = this.rebelRefusal(sid);
    if (why) return this.h.reject(client, why);
    if ((await getAccountStore().spend(a.id, REBEL_FEE, "rebellion")) !== "ok") return this.h.reject(client, "not enough coins");
    void treasury().income(REBEL_FEE, "crown:rebel", a.id).catch(() => undefined);
    const name = this.h.player(sid)?.name || a.name;
    const now = this.now();
    this.state.rebellion = { leaderId: a.id, leaderName: name, endsAt: now + REBELLION_MS, pledges: { [a.id]: "rebel" } };
    this.state.lastRebellionAt = now;
    const m = this.state.offices.monarch!;
    const line = `⚔️ ${name} raises the banner of rebellion against ${officeTitle("monarch", m.style)} ${m.name}! Adults may pledge to the rebels or the crown for a day.`;
    this.decree(line);
    await this.save();
    await this.h.sendWallet(client);
    this.h.broadcast("notice", { text: line });
    this.h.broadcast("realmBanner", { kind: "rebellion", text: `${name} raises the banner of rebellion! Choose a side in the 👑 sheet.` });
    this.h.notifyNear(sid, "rebelBanner", { id: sid });
    void news().post("crown", [], () => line);
    this.sendAll();
  }

  private pledgeRefusal(sid: string): string {
    const a = this.h.account(sid);
    const r = this.state.rebellion;
    if (!a) return "missing";
    if (!r) return "no rebellion";
    if (!this.adult(sid)) return "adults only";
    if (!this.ageOk(sid)) return "too new";
    if (r.leaderId === a.id) return "you lead it";
    if (this.state.offices.monarch?.accountId === a.id) return "you are the monarch";
    return "";
  }

  async pledge(client: Client, msg: ClientMessage<"pledge">) {
    const sid = client.sessionId;
    const a = this.h.account(sid);
    if (!a) return;
    const why = this.pledgeRefusal(sid);
    if (why) return this.h.reject(client, why);
    this.state.rebellion!.pledges[a.id] = msg.side;
    await this.save();
    this.h.notifyNear(sid, "pledged", { id: sid, side: msg.side });
    this.sendAll();
  }

  private challengeRefusal(sid: string): string {
    const a = this.h.account(sid);
    const m = this.state.offices.monarch;
    if (!a) return "missing";
    if (!m) return "no monarch";
    if (m.accountId === a.id) return "you are the monarch";
    if (this.state.challenge) return "challenge under way";
    return this.worthy(sid);
  }

  async challenge(client: Client) {
    const sid = client.sessionId;
    const a = this.h.account(sid);
    if (!a) return;
    if (!this.h.near(client, CROWN_NPC)) return this.h.reject(client, "too far");
    const why = this.challengeRefusal(sid);
    if (why) return this.h.reject(client, why);
    if ((await getAccountStore().spend(a.id, CHALLENGE_FEE, "trial_of_arms")) !== "ok") return this.h.reject(client, "not enough coins");
    void treasury().income(CHALLENGE_FEE, "crown:challenge", a.id).catch(() => undefined);
    const name = this.h.player(sid)?.name || a.name;
    this.state.challenge = { challengerId: a.id, challengerName: name, expiresAt: this.now() + CHALLENGE_MS, fighterId: "", fighterName: "", duelUntil: 0 };
    const m = this.state.offices.monarch!;
    const line = `🛡️ ${name} throws down the gauntlet: a trial of arms for the crown of ${officeTitle("monarch", m.style)} ${m.name}!`;
    this.decree(line);
    await this.save();
    await this.h.sendWallet(client);
    this.h.broadcast("notice", { text: line });
    const ms = this.sidOf(m.accountId);
    if (ms) this.h.client(ms)?.send("realmBanner", { kind: "challenged", text: `${name} challenges you to a trial of arms! Answer in the 👑 sheet within a day.` });
    this.h.notifyNear(sid, "gauntlet", { id: sid });
    void news().post("crown", [], () => line);
    this.sendAll();
  }

  async answerChallenge(client: Client, msg: ClientMessage<"answerChallenge">) {
    const sid = client.sessionId;
    const me = this.monarch(client);
    if (!me) return;
    const c = this.state.challenge;
    if (!c || c.duelUntil) return this.h.reject(client, "no challenge");
    const m = this.state.offices.monarch!;
    if (!msg.fight) {
      this.h.repsApply?.(sid, { fame: -DECLINE_FAME }, "declining a challenge");
      this.state.challenge = null;
      this.decree(`🛡️ ${m.name} declined ${c.challengerName}'s trial of arms.`);
      await this.save();
      this.h.broadcast("notice", { text: `🛡️ ${m.name} declined the trial of arms. The people whisper…` });
      return this.sendAll();
    }
    let fighterId = me.id;
    let fighterName = m.name;
    if (msg.champion) {
      const k = this.state.knights.find((x) => publicId(x.accountId) === msg.champion);
      if (!k || !this.sidOf(k.accountId)) return this.h.reject(client, "champion not found");
      fighterId = k.accountId;
      fighterName = k.name;
    }
    c.fighterId = fighterId;
    c.fighterName = fighterName;
    c.duelUntil = this.now() + DUEL_WINDOW_MS;
    const line = `⚔️ The trial is accepted: ${c.challengerName} will face ${fighterName}${fighterId === me.id ? "" : `, champion of ${m.name},`} in the watch house within half an hour.`;
    this.decree(line);
    await this.save();
    this.h.broadcast("notice", { text: line });
    for (const id of [c.challengerId, fighterId]) {
      const s = this.sidOf(id);
      if (s) this.h.client(s)?.send("realmBanner", { kind: "trial", text: "To the watch house! The trial of arms begins when you both stand there." });
    }
    this.sendAll();
  }

  /** Are these two fighting their trial of arms right now (combat lets them hurt each other)? */
  duelling(a: string, b: string): boolean {
    const c = this.state.challenge;
    if (!c?.duelUntil || this.now() > c.duelUntil) return false;
    const ia = this.h.account(a)?.id;
    const ib = this.h.account(b)?.id;
    const pair = (ia === c.challengerId && ib === c.fighterId) || (ia === c.fighterId && ib === c.challengerId);
    return pair && this.h.player(a)?.map === DUEL_MAP && this.h.player(b)?.map === DUEL_MAP;
  }

  /** Someone was downed: was it the end of a trial of arms? */
  async downed(victim: string, killer: string | null) {
    const c = this.state.challenge;
    if (!c?.duelUntil || !killer) return;
    const v = this.h.account(victim)?.id;
    const k = this.h.account(killer)?.id;
    if (!((v === c.challengerId && k === c.fighterId) || (v === c.fighterId && k === c.challengerId))) return;
    if (k === c.challengerId) {
      await this.crownAccount(c.challengerId, c.challengerName, "won the crown in a trial of arms");
      return;
    }
    this.state.challenge = null;
    const m = this.state.offices.monarch;
    const line = `🛡️ ${c.fighterName} defeated ${c.challengerName} in the trial of arms. ${m ? `${m.name} keeps the crown.` : ""}`;
    this.decree(line);
    await this.save();
    this.h.broadcast("notice", { text: line });
    void news().post("crown", [], () => line);
    this.sendAll();
  }

  private successionView(sid: string): SuccessionView {
    const a = this.h.account(sid);
    const e = this.state.election;
    const r = this.state.rebellion;
    const c = this.state.challenge;
    return {
      termEndsAt: this.state.offices.monarch ? this.state.termEndsAt : 0,
      election: e
        ? {
            closesAt: e.closesAt,
            candidates: e.candidates.map((x) => ({ pid: publicId(x.accountId), name: x.name, votes: Object.values(e.votes).filter((v) => v === x.accountId).length })),
            myVote: a && e.votes[a.id] ? publicId(e.votes[a.id]!) : "",
            canVote: this.voteRefusal(sid),
            canStand: this.standRefusal(sid),
          }
        : null,
      rebellion: r
        ? {
            leader: r.leaderName, leaderPid: publicId(r.leaderId), endsAt: r.endsAt,
            rebels: Object.values(r.pledges).filter((s) => s === "rebel").length,
            loyal: Object.values(r.pledges).filter((s) => s === "crown").length + 1,
            mySide: a ? (r.pledges[a.id] ?? "") : "",
            canPledge: this.pledgeRefusal(sid),
          }
        : null,
      challenge: c ? { challenger: c.challengerName, challengerPid: publicId(c.challengerId), expiresAt: c.expiresAt, accepted: !!c.duelUntil, champion: c.fighterName, duelUntil: c.duelUntil } : null,
      canRebel: this.rebelRefusal(sid),
      canChallenge: this.challengeRefusal(sid),
      barredUntil: a ? (this.state.barred[a.id] ?? 0) : 0,
    };
  }

  // ------------------------------------------------------------------ task 4.3: treasury and war
  /** Royal grant: the Monarch pays a player from the treasury (capped per day; never to themself). */
  async grant(client: Client, msg: ClientMessage<"grant">) {
    const sid = client.sessionId;
    const me = this.monarch(client);
    if (!me) return;
    if (msg.pid === publicId(me.id)) return this.h.reject(client, "not yourself");
    const peer = this.h.findPeer(sid, msg.pid);
    const target = peer ? this.h.account(peer.sessionId) : undefined;
    if (!peer || !target) return this.h.reject(client, "player not found");
    if (target.id === me.id) return this.h.reject(client, "not yourself");
    const day = Math.floor(this.now() / 86_400_000);
    const used = this.state.granted.day === day ? this.state.granted.coins : 0;
    if (used + msg.coins > GRANT_DAY_MAX) return this.h.reject(client, "grant limit");
    const r = await treasury().pay(target.id, msg.coins, `grant:${publicId(me.id)}`);
    if (r !== "ok") return this.h.reject(client, r === "poor" ? "treasury too poor" : "player not found");
    this.state.granted = { day, coins: used + msg.coins };
    const note = tidyChat(maskProfanity(stripContactInfo(stripLinks(msg.note)))).slice(0, GRANT_NOTE_MAX);
    const m = this.state.offices.monarch!;
    this.decree(`💰 ${officeTitle("monarch", m.style)} ${m.name} granted ${msg.coins} coins from the treasury to ${peer.name}${note ? ` — “${note}”` : ""}.`);
    await this.save();
    const pc = this.h.client(peer.sessionId);
    if (pc) {
      pc.send("realmBanner", { kind: "grant", text: `${m.name} grants you ${msg.coins} coins from the royal treasury${note ? `: “${note}”` : "."}` });
      pc.send("sound", { name: "coins" });
      await this.h.sendWallet(pc);
    }
    this.h.notifyNear(peer.sessionId, "royalGrant", { id: peer.sessionId });
    this.sendAll();
  }

  atWar(): boolean {
    return !!this.state.war && this.now() < this.state.war.endsAt;
  }

  async declareWar(client: Client) {
    const me = this.monarch(client);
    if (!me) return;
    const now = this.now();
    if (this.state.war) return this.h.reject(client, "at war");
    if (now - this.state.lastWarAt < WAR_GAP_MS) return this.h.reject(client, "too soon");
    if (!(await treasury().spend(WAR_CHEST, "war:chest", me.id))) return this.h.reject(client, "treasury too poor");
    this.state.war = { startedAt: now, endsAt: now + WAR_MS, score: 0, kills: {} };
    this.state.lastWarAt = now;
    const m = this.state.offices.monarch!;
    const line = `${RIVAL.banner} ${officeTitle("monarch", m.style)} ${m.name} has declared war on ${RIVAL.name}! Their raiders will strike the roads — down ${WAR_TARGET} of them within two days for victory.`;
    this.decree(line);
    await this.save();
    this.h.broadcast("notice", { text: line });
    this.h.broadcast("realmBanner", { kind: "war", text: `War with ${RIVAL.name}! Raiders strike the roads by the Crossroads and Millbrook. Down ${WAR_TARGET} for victory.` });
    void news().post("crown", [], () => line);
    this.sendAll();
  }

  async suePeace(client: Client) {
    const me = this.monarch(client);
    if (!me) return;
    if (!this.state.war) return this.h.reject(client, "at peace");
    await treasury().spend(Math.min(PEACE_COST, treasury().coins), "peace", me.id);
    await this.endWar("peace");
  }

  /** Thornmarch raiders downed (by these players). */
  async warKill(sids: string[]) {
    const w = this.state.war;
    if (!w || !this.atWar()) return;
    w.score += 1;
    for (const sid of sids) {
      const a = this.h.account(sid);
      if (!a) continue;
      w.kills[a.id] = (w.kills[a.id] ?? 0) + 1;
      this.h.repsApply?.(sid, { fame: 1 }, "fighting for the Vale");
      if ((await treasury().pay(a.id, RAIDER_BOUNTY, "bounty:raider")) === "ok") {
        const c = this.h.client(sid);
        if (c) await this.h.sendWallet(c);
      }
    }
    if (w.score >= WAR_TARGET) await this.endWar("won");
    else {
      if (w.score % 10 === 0) this.h.broadcast("notice", { text: `${RIVAL.banner} The Vale has downed ${w.score} of ${WAR_TARGET} raiders.` });
      await this.save();
    }
  }

  private async endWar(how: "won" | "lost" | "peace") {
    const w = this.state.war;
    if (!w) return;
    this.state.war = null;
    const m = this.state.offices.monarch;
    let line: string;
    if (how === "won") {
      await treasury().add(WAR_PLUNDER, "plunder");
      const heroes = Object.entries(w.kills).filter(([, k]) => k >= WAR_HERO_KILLS).map(([id]) => id);
      for (const id of heroes) {
        const sid = this.sidOf(id);
        if (sid) this.h.repsApply?.(sid, { fame: 10 }, "a hero of the war");
      }
      line = `🏆 Victory! The Vale has beaten back ${RIVAL.name} (${w.score} raiders downed). ${WAR_PLUNDER} coins of plunder fill the treasury${heroes.length ? `, and ${heroes.length} hero${heroes.length === 1 ? "" : "es"} of the war are honoured` : ""}.`;
    } else if (how === "lost") {
      await treasury().spend(Math.min(WAR_REPARATIONS, treasury().coins), "reparations");
      if (m) {
        const sid = this.sidOf(m.accountId);
        if (sid) this.h.repsApply?.(sid, { fame: -10 }, "a lost war");
      }
      line = `${RIVAL.banner} The war is lost: ${RIVAL.name}'s raiders were too many (${w.score} of ${WAR_TARGET} downed). The treasury pays reparations.`;
    } else {
      line = `🕊️ ${m ? m.name : "The crown"} sued for peace with ${RIVAL.name}. The raiders withdraw; the treasury pays the peace terms.`;
    }
    this.decree(line);
    await this.save();
    this.h.broadcast("notice", { text: line });
    this.h.broadcast("realmBanner", { kind: how === "won" ? "victory" : "peace", text: line });
    void news().post("crown", [], () => line);
    this.sendAll();
  }

  private warView(sid: string): WarView {
    const w = this.state.war;
    const a = this.h.account(sid);
    return {
      foe: RIVAL.name, banner: RIVAL.banner,
      endsAt: w?.endsAt ?? 0, score: w?.score ?? 0, target: WAR_TARGET,
      myKills: w && a ? (w.kills[a.id] ?? 0) : 0,
      nextAt: !w && this.now() - this.state.lastWarAt < WAR_GAP_MS ? this.state.lastWarAt + WAR_GAP_MS : 0,
    };
  }

  private treasuryView(isMonarch: boolean): TreasuryView {
    const t = treasury();
    const day = Math.floor(this.now() / 86_400_000);
    const used = this.state.granted.day === day ? this.state.granted.coins : 0;
    return { coins: t.coins, log: t.log.map((l) => ({ at: l.at, delta: l.delta, reason: l.reason })), grantLeft: isMonarch ? Math.max(0, GRANT_DAY_MAX - used) : 0 };
  }

  // ------------------------------------------------------------------ the Monarch's powers
  private monarch(client: Client): Account | null {
    const a = this.h.account(client.sessionId);
    if (!a || this.state.offices.monarch?.accountId !== a.id) {
      this.h.reject(client, "not the monarch");
      return null;
    }
    return a;
  }

  async appoint(client: Client, msg: ClientMessage<"appoint">) {
    const me = this.monarch(client);
    if (!me) return;
    const peer = this.h.findPeer(client.sessionId, msg.pid);
    const them = peer ? this.h.account(peer.sessionId) : undefined;
    if (!peer || !them) return this.h.reject(client, "player not found");
    if (!this.adult(peer.sessionId)) return this.h.reject(client, "adults only");
    if (this.officeOf(them.id)) return this.h.reject(client, "has office");
    if (this.state.offices[msg.office]) return this.h.reject(client, "seat taken");
    const now = this.now();
    this.state.offices[msg.office] = { accountId: them.id, name: peer.name, since: now, style: 0, seen: now };
    const title = officeTitle(msg.office, 0);
    this.decree(`${OFFICE_ICONS[msg.office]} By royal decree, ${peer.name} is named ${title}.`);
    await this.save();
    this.showRank(peer.sessionId);
    this.h.notifyNear(peer.sessionId, "appointed", { id: peer.sessionId, office: msg.office, title });
    this.h.client(peer.sessionId)?.send("realmEvent", { kind: "appointed", office: msg.office, title });
    this.h.broadcast("notice", { text: `${OFFICE_ICONS[msg.office]} ${peer.name} is now ${title}.` });
    void news().post("office", [{ name: peer.name, dob: them.dob }], (n) => `${OFFICE_ICONS[msg.office]} The crown named ${n} ${title}.`);
    this.sendAll();
  }

  async dismiss(client: Client, msg: ClientMessage<"dismiss">) {
    if (!this.monarch(client)) return;
    const s = this.state.offices[msg.office];
    if (!s) return this.h.reject(client, "seat empty");
    delete this.state.offices[msg.office];
    this.decree(`${OFFICE_ICONS[msg.office]} ${s.name} was dismissed as ${officeTitle(msg.office, s.style)}.`);
    await this.save();
    const sid = this.sidOf(s.accountId);
    if (sid) {
      this.showRank(sid);
      this.h.client(sid)?.send("realmEvent", { kind: "dismissed", office: msg.office, title: officeTitle(msg.office, s.style) });
    }
    this.sendAll();
  }

  async knight(client: Client, msg: ClientMessage<"knight">) {
    if (!this.monarch(client)) return;
    if (!msg.on) {
      const i = this.state.knights.findIndex((k) => publicId(k.accountId) === msg.pid);
      if (i < 0) return this.h.reject(client, "not a knight");
      const [k] = this.state.knights.splice(i, 1);
      await this.save();
      const sid = this.sidOf(k!.accountId);
      if (sid) this.showRank(sid);
      return this.sendAll();
    }
    const peer = this.h.findPeer(client.sessionId, msg.pid);
    const them = peer ? this.h.account(peer.sessionId) : undefined;
    if (!peer || !them) return this.h.reject(client, "player not found");
    if (!this.adult(peer.sessionId)) return this.h.reject(client, "adults only");
    if (this.state.knights.some((k) => k.accountId === them.id)) return this.h.reject(client, "already a knight");
    if (this.state.knights.length >= KNIGHT_MAX) return this.h.reject(client, "knights full");
    this.state.knights.push({ accountId: them.id, name: peer.name, style: 0 });
    this.decree(`⚔️ ${peer.name} was knighted by the crown.`);
    await this.save();
    this.showRank(peer.sessionId);
    this.h.notifyNear(client.sessionId, "knighted", { id: peer.sessionId, by: client.sessionId });
    this.h.client(peer.sessionId)?.send("realmEvent", { kind: "knighted", title: "Knight of the Vale" });
    void news().post("office", [{ name: peer.name, dob: them.dob }], (n) => `⚔️ ${n} knelt before the crown and rose a Knight of the Vale.`);
    this.sendAll();
  }

  async proclaim(client: Client, msg: ClientMessage<"proclaim">) {
    const me = this.monarch(client);
    if (!me) return;
    const now = this.now();
    if (now - this.state.proclaimAt < PROCLAIM_GAP_MS) return this.h.reject(client, "too soon");
    // Everyone hears it (minors too): the strictest filter — no links, no contact details, no rude words.
    const text = maskProfanity(stripContactInfo(stripLinks(tidyChat(msg.text))));
    if (!text) return this.h.reject(client, "empty");
    this.state.proclaimAt = now;
    const s = this.state.offices.monarch!;
    const title = officeTitle("monarch", s.style);
    this.decree(`📯 ${title} ${s.name} proclaims: “${text}”`);
    await this.save();
    this.h.broadcast("proclamation", { id: client.sessionId, name: s.name, title, text });
    void news().post("decree", [{ name: s.name, dob: me.dob }], (n) => `📯 ${title} ${n} proclaims: “${text}”`);
    this.sendAll();
  }

  // ------------------------------------------------------------------ any office holder
  async setPolicy(client: Client, msg: ClientMessage<"setPolicy">) {
    const a = this.h.account(client.sessionId);
    const def = POLICIES[msg.id];
    if (!a || this.state.offices[def.office]?.accountId !== a.id) return this.h.reject(client, "not your power");
    if (msg.value < def.min || msg.value > def.max) return this.h.reject(client, "out of bounds");
    const now = this.now();
    const was = this.state.policies[msg.id];
    if (was && now - was.at < POLICY_GAP_MS) return this.h.reject(client, "too soon");
    if ((was?.value ?? def.def) === msg.value) return;
    this.state.policies[msg.id] = { value: msg.value, at: now };
    this.applyPolicies();
    const by = this.holderTitle(def.office);
    const unit = def.unit === "%" ? "%" : " coins";
    const line = `📜 By decree of ${by}: ${def.name.toLowerCase()} is now ${msg.value}${unit}.`;
    this.decree(line);
    await this.save();
    this.h.broadcast("policies", { ...policy });
    this.h.broadcast("notice", { text: line });
    void news().post("decree", [], () => line);
    this.sendAll();
  }

  async setStyle(client: Client, msg: ClientMessage<"setStyle">) {
    const a = this.h.account(client.sessionId);
    if (!a) return;
    const o = this.officeOf(a.id);
    const k = this.state.knights.find((x) => x.accountId === a.id);
    if (o) this.state.offices[o]!.style = msg.style;
    else if (k) k.style = msg.style;
    else return this.h.reject(client, "no office");
    await this.save();
    this.showRank(client.sessionId);
    this.sendAll();
  }

  // ------------------------------------------------------------------ the sheet
  /** The realm sheet (offices, policies, knights, decrees) for everyone online. */
  sendAll() {
    for (const sid of this.h.sessions()) {
      const c = this.h.client(sid);
      if (c) this.sendView(c);
    }
  }

  sendView(client: Client) {
    const sid = client.sessionId;
    const a = this.h.account(sid);
    if (!a) return;
    const now = this.now();
    const mine = this.officeOf(a.id);
    const knight = this.state.knights.find((k) => k.accountId === a.id);
    const isMonarch = mine === "monarch";
    const candidates = isMonarch
      ? this.h.sessions().flatMap((s) => {
          const p = this.h.player(s);
          const acc = this.h.account(s);
          return s !== sid && p && acc && ageGroup(acc.dob) === "adult" ? [{ pid: p.pid, name: p.name }] : [];
        }).slice(0, 30)
      : [];
    const view: RealmView = {
      offices: OFFICES.map((o) => {
        const s = this.state.offices[o];
        return { id: o, title: officeTitle(o, s?.style ?? 0), holder: s ? { pid: publicId(s.accountId), name: s.name, since: s.since } : null };
      }),
      policies: POLICY_IDS.map((id) => {
        const p = this.state.policies[id];
        return { id, value: policy[id], nextAt: p && now - p.at < POLICY_GAP_MS ? p.at + POLICY_GAP_MS : 0 };
      }),
      knights: this.state.knights.map((k) => ({ pid: publicId(k.accountId), name: k.name })),
      decrees: this.state.decrees.slice(0, 10),
      mine: { office: mine, style: mine ? this.state.offices[mine]!.style : knight?.style ?? 0, knight: !!knight, adult: this.adult(sid), canClaim: this.claimRefusal(sid) },
      candidates,
      proclaimAt: isMonarch && now - this.state.proclaimAt < PROCLAIM_GAP_MS ? this.state.proclaimAt + PROCLAIM_GAP_MS : 0,
      succession: this.successionView(sid),
      regents: Object.fromEntries(OFFICES.filter((o) => !this.state.offices[o]).map((o) => [o, REGENTS[o].name])),
      treasury: this.treasuryView(isMonarch),
      war: this.warView(sid),
    };
    client.send("realm", view);
  }

  /** Task 4.4: the office or knighthood an account holds, as words ("Queen of the Vale", "Dame"). */
  nobleTitle(accountId: string): string {
    const o = this.officeOf(accountId);
    if (o) return officeTitle(o, this.state.offices[o]!.style);
    const k = this.state.knights.find((x) => x.accountId === accountId);
    return k ? rankWord("knight", k.style) : "";
  }

  /** Task 4.4: a character passed on — their office and knighthood go to the heir. */
  async inherit(accountId: string, oldName: string, heir: string) {
    const o = this.officeOf(accountId);
    const k = this.state.knights.find((x) => x.accountId === accountId);
    if (!o && !k) return;
    if (o) {
      const s = this.state.offices[o]!;
      s.name = heir;
      s.since = this.now();
      this.decree(`${OFFICE_ICONS[o]} ${oldName} has passed on the line; ${heir} inherits the seat as ${officeTitle(o, s.style)}.`);
      if (o === "monarch") this.h.broadcast("notice", { text: `👑 ${oldName} passes the crown to their heir. Long live ${heir}!` });
    }
    if (k) {
      k.name = heir;
      if (!o) this.decree(`⚔️ ${heir} inherits the knighthood of ${oldName}.`);
    }
    await this.save();
    this.sendAll();
  }

  /** For tests and the admin: who holds an office. */
  holder(o: OfficeId): string | undefined {
    return this.state.offices[o]?.accountId;
  }

  /** The appointed offices (for the dialog). */
  static readonly appointed = APPOINTED;
}
