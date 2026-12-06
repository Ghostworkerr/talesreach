import type { Client } from "@colyseus/core";
import {
  APPOINTED, BOUNTY_MIN_INFAMY, CLAIM_FAME, CLAIM_FEE, CROWN_NPC, KNIGHT_MAX, OFFICES, OFFICE_ICONS, POLICIES, POLICY_GAP_MS, POLICY_IDS, PROCLAIM_GAP_MS,
  VACATE_AFTER_MS,
  ageGroup, maskProfanity, officeTitle, policy, rankWord, setPolicies, stripContactInfo, stripLinks, tidyChat,
  type ClientMessage, type OfficeId, type PolicyId, type RealmView,
} from "@talesreach/shared";
import { getAccountStore, news } from "../services.js";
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
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const str = (v: unknown, max = 40) => (typeof v === "string" ? v.slice(0, max) : "");

/** Read the saved realm, keeping only what makes sense. */
export function parseRealm(json: string): RealmState {
  const out: RealmState = { offices: {}, policies: {}, knights: [], decrees: [], proclaimAt: 0 };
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
      this.decree(`${OFFICE_ICONS[o]} ${officeTitle(o, s.style)} ${s.name} has not been seen for a week; the seat stands empty.`);
      changed = true;
    }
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
    const name = this.h.player(sid)?.name || a.name;
    const now = this.now();
    this.state.offices.monarch = { accountId: a.id, name, since: now, style: 0, seen: now };
    const title = officeTitle("monarch", 0);
    this.decree(`👑 ${name} was crowned ${title}.`);
    await this.save();
    this.showRank(sid);
    await this.h.sendWallet(client);
    this.h.broadcast("crowned", { id: sid, name, title });
    this.h.broadcast("notice", { text: `👑 Long live ${name}! Captain Orla places the crown of ${title.split(" of ")[1]} on their head.` });
    void news().post("crown", [{ name, dob: a.dob }], (n) => `👑 ${n} was crowned at the watch house. Long may they reign over the Vale!`);
    this.sendAll();
  }

  /** Give up your office (or your crown). */
  async abdicate(client: Client) {
    const sid = client.sessionId;
    const a = this.h.account(sid);
    const o = this.officeOf(a?.id);
    if (!a || !o) return this.h.reject(client, "no office");
    const s = this.state.offices[o]!;
    delete this.state.offices[o];
    this.decree(`${OFFICE_ICONS[o]} ${officeTitle(o, s.style)} ${s.name} stepped down.`);
    await this.save();
    this.showRank(sid);
    this.h.broadcast("notice", { text: `${OFFICE_ICONS[o]} ${s.name} has stepped down as ${officeTitle(o, s.style)}.` });
    if (o === "monarch") void news().post("crown", [{ name: s.name, dob: a.dob }], (n) => `👑 ${n} gave up the crown. The throne of the Vale stands empty.`);
    this.sendAll();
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
    };
    client.send("realm", view);
  }

  /** For tests and the admin: who holds an office. */
  holder(o: OfficeId): string | undefined {
    return this.state.offices[o]?.accountId;
  }

  /** The appointed offices (for the dialog). */
  static readonly appointed = APPOINTED;
}
