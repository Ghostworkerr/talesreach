import type { Client } from "@colyseus/core";
import {
  ADOPT_FEE, Appearance, CHILD_CARE_MS, CHILD_HELP_MS, CHILD_PLAY_MS, CHILD_STAGES, Crest, DEFAULT_CREST, FAMILY_NAME_FEE, FAMILY_RENAME_MS, ITEMS,
  LEGACY_MIN_MS, LEGACY_NPC, inheritTax, prestige, type GreatHouseView, type LegacyView,
  LINE_MAX, MAX_CHILDREN, OFFICIANT, ORPHANS_OFFERED, STAGE_DAYS,
  ageGroup, checkName, childStage, crestCode,
  type Ancestor, type ClientMessage, type FamilyView, type HouseholdView,
} from "@talesreach/shared";
import { getAccountStore, news } from "../services.js";
import type { Account } from "../db/store.js";
import { CHILD_HELP, orphansOn } from "../world/family.js";
import type { PlayerState } from "./WorldState.js";

export interface FamilyHooks {
  account(sid: string): Account | undefined;
  client(sid: string): Client | undefined;
  player(sid: string): PlayerState | undefined;
  reject(client: Client, reason: string): void;
  near(client: Client, npc: string): boolean;
  sessions(): string[];
  sessionOf(accountId: string): string | undefined;
  /** My player spouse's account id (task 3.7b). */
  spouseId(sid: string): string | undefined;
  ownsHouse(accountId: string): Promise<boolean>;
  /** The cottage plot this player is inside, and its owner. */
  instance(sid: string): number | undefined;
  ownerOf(plot: number): string | undefined;
  sendWallet(client: Client): Promise<unknown>;
  refreshInventory(sid: string): Promise<unknown>;
  notifyNear(sid: string, type: string, msg: unknown): void;
  /** Task 4.4: coins in purse and chest; Wanted stars; the noble title an account holds; carry out a retirement. */
  purse(sid: string): Promise<number>;
  wanted(sid: string): number;
  nobleTitle(accountId: string): string;
  retire(sid: string, input: { childId: string; name: string; title: string }): Promise<void>;
  now?(): number;
}

interface ChildData {
  id: string;
  name: string;
  look: Appearance;
  adopted: number;
  /** When they last brought something home. */
  help: number;
}
/** What's saved per character. */
interface FamilyData {
  name: string;
  crest: Crest | null;
  renamed: number;
  children: ChildData[];
  /** When I last spent time with each child (mine or my spouse's), by child id. */
  played: Record<string, number>;
  /** Task 4.4: the generations before me, oldest first; when this character began (0 = the account's start). */
  line: Ancestor[];
  since: number;
}

const empty = (): FamilyData => ({ name: "", crest: null, renamed: 0, children: [], played: {}, line: [], since: 0 });
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** Read saved data, keeping only what passes today's rules (never trust old or odd JSON). */
export function parseFamily(json: string): FamilyData {
  const out = empty();
  let raw: Record<string, unknown>;
  try {
    raw = json ? (JSON.parse(json) as Record<string, unknown>) : {};
  } catch {
    return out;
  }
  if (!raw || typeof raw !== "object") return out;
  const name = typeof raw.name === "string" ? checkName(raw.name) : null;
  if (name && !name.problem) out.name = name.name;
  const crest = Crest.safeParse(raw.crest);
  if (crest.success && out.name) out.crest = crest.data;
  out.renamed = num(raw.renamed);
  if (Array.isArray(raw.children)) {
    for (const c of raw.children.slice(0, 12) as Record<string, unknown>[]) {
      if (out.children.length >= MAX_CHILDREN) break;
      const look = Appearance.safeParse(c?.look);
      const n = typeof c?.name === "string" ? checkName(c.name) : null;
      if (typeof c?.id !== "string" || !/^c[0-9a-z]{4,12}$/.test(c.id) || !look.success || !n || n.problem) continue;
      out.children.push({ id: c.id, name: n.name, look: look.data, adopted: num(c.adopted), help: num(c.help) });
    }
  }
  if (raw.played && typeof raw.played === "object") {
    for (const [k, v] of Object.entries(raw.played as Record<string, unknown>).slice(0, 12)) if (/^c[0-9a-z]{4,12}$/.test(k)) out.played[k] = num(v);
  }
  if (Array.isArray(raw.line)) {
    for (const a of (raw.line as Record<string, unknown>[]).slice(-LINE_MAX)) {
      const n = typeof a?.name === "string" ? checkName(a.name) : null;
      if (!n || n.problem) continue;
      const look = Appearance.safeParse(a.look);
      const kin = Array.isArray(a.kin) ? (a.kin as unknown[]).flatMap((k) => (typeof k === "string" && !checkName(k).problem ? [checkName(k).name] : [])).slice(0, MAX_CHILDREN) : [];
      out.line.push({ name: n.name, look: look.success ? look.data : null, from: num(a.from), to: num(a.to), fame: Math.max(0, Math.floor(num(a.fame))), title: typeof a.title === "string" ? a.title.slice(0, 40) : "", kin });
    }
  }
  out.since = num(raw.since);
  return out;
}

const pick = <T,>(a: readonly T[]) => a[Math.floor(Math.random() * a.length)]!;

/** Task 4.4: the Great Houses of the Vale — family lines by prestige (adults only; minors are never listed). */
export async function greatHouses(limit = 10): Promise<GreatHouseView[]> {
  const rows = await getAccountStore().families(500);
  return rows
    .filter((r) => ageGroup(r.dob) === "adult" && r.name)
    .map((r) => {
      const f = parseFamily(r.family);
      return { family: f.name || `the line of ${f.line[0]?.name ?? r.name}`, crest: crestCode(f.crest), gens: f.line.length + 1, prestige: prestige(f.line), head: r.name };
    })
    .filter((h) => h.gens > 1)
    .sort((a, b) => b.prestige - a.prestige || b.gens - a.gens)
    .slice(0, limit);
}

/**
 * Task 3.7c: adoption, children and family names. The client only asks ("adopt child 2", "name
 * us Ashford", "play with Pip"); the age rule (adults adopt), the home, the fee, the name filter
 * and the cooldowns are all checked here. Each player saves only their own record; a married
 * couple read each other's to share the name, the crest and the children.
 */
export class Family {
  private readonly data = new Map<string, FamilyData>();
  private readonly adult = new Map<string, boolean>();
  /** What "household" view each player in a cottage was last sent. */
  private readonly shown = new Map<string, string>();
  /** Bumped whenever any family changes, so cottages redraw. */
  private version = 0;

  constructor(private readonly h: FamilyHooks) {}

  private now() {
    return this.h.now?.() ?? Date.now();
  }

  async load(sid: string) {
    const account = this.h.account(sid);
    if (!account) return;
    this.data.set(sid, parseFamily(await getAccountStore().family(account.id)));
    this.adult.set(sid, ageGroup(account.dob) === "adult");
    await this.showName(sid);
    await this.dailyHelp(sid);
  }

  leave(sid: string) {
    this.data.delete(sid);
    this.adult.delete(sid);
    this.shown.delete(sid);
  }

  private async save(sid: string) {
    const account = this.h.account(sid);
    const d = this.data.get(sid);
    this.version++;
    if (account && d) await getAccountStore().saveFamily(account.id, JSON.stringify(d));
  }

  /** Someone's family, live if they're online, else as saved. */
  private async familyOf(accountId: string | undefined): Promise<FamilyData | null> {
    if (!accountId) return null;
    const sid = this.h.sessionOf(accountId);
    const live = sid ? this.data.get(sid) : undefined;
    return live ?? parseFamily(await getAccountStore().family(accountId));
  }

  /** The name and crest over my head: my own, or else my spouse's. */
  async showName(sid: string) {
    const p = this.h.player(sid);
    const d = this.data.get(sid);
    if (!p || !d) return;
    const spouse = d.name ? null : await this.familyOf(this.h.spouseId(sid));
    const name = d.name || spouse?.name || "";
    const crest = d.name ? d.crest : spouse?.crest ?? null;
    p.family = name;
    p.crest = crestCode(crest);
  }

  /** A marriage began or ended (task 3.7b): both names may change. */
  async bondsChanged(sid: string) {
    this.version++;
    await this.showName(sid);
    this.sendViewTo(sid);
  }

  /** My children and my spouse's, with who adopted them. */
  private async childrenOf(sid: string): Promise<{ child: ChildData; spouses: boolean }[]> {
    const d = this.data.get(sid);
    if (!d) return [];
    const spouse = await this.familyOf(this.h.spouseId(sid));
    return [...d.children.map((child) => ({ child, spouses: false })), ...(spouse?.children ?? []).map((child) => ({ child, spouses: true }))];
  }

  /** Why I can't adopt right now ("" if I can). */
  private async refusal(sid: string): Promise<string> {
    const account = this.h.account(sid);
    if (!account) return "missing";
    // Player-safety rule: only adult accounts adopt.
    if (this.adult.get(sid) !== true) return "adults only";
    const spouse = this.h.spouseId(sid);
    if (!(await this.h.ownsHouse(account.id)) && !(spouse && (await this.h.ownsHouse(spouse)))) return "no home for a child";
    if ((await this.childrenOf(sid)).length >= MAX_CHILDREN) return "family full";
    return "";
  }

  /** Sister Ama shows who's waiting at the orphanage. */
  async orphanage(client: Client) {
    const sid = client.sessionId;
    if (!this.data.has(sid)) return;
    if (!this.h.near(client, OFFICIANT)) return this.h.reject(client, "too far");
    const day = Math.floor(this.now() / 86_400_000);
    client.send("orphans", { orphans: orphansOn(day, ORPHANS_OFFERED), fee: ADOPT_FEE, refusal: await this.refusal(sid) });
  }

  async adopt(client: Client, msg: ClientMessage<"adopt">) {
    const sid = client.sessionId;
    const account = this.h.account(sid);
    const d = this.data.get(sid);
    if (!account || !d) return;
    if (!this.h.near(client, OFFICIANT)) return this.h.reject(client, "too far");
    const why = await this.refusal(sid);
    if (why) return this.h.reject(client, why);
    const now = this.now();
    const orphan = orphansOn(Math.floor(now / 86_400_000), ORPHANS_OFFERED)[msg.orphan]!;
    let name = orphan.name;
    if (msg.name !== undefined && msg.name.trim() !== "") {
      const c = checkName(msg.name);
      if (c.problem) return this.h.reject(client, "bad name");
      name = c.name;
    }
    const paid = await getAccountStore().spend(account.id, ADOPT_FEE, "adoption");
    if (paid !== "ok") return this.h.reject(client, "not enough coins");
    const id = `c${now.toString(36).slice(-6)}${Math.floor(Math.random() * 1296).toString(36)}`;
    d.children.push({ id, name, look: orphan.look, adopted: now, help: now });
    d.played[id] = now;
    await this.save(sid);
    await this.h.sendWallet(client);
    client.send("familyEvent", { kind: "adopted", name, look: orphan.look });
    this.h.notifyNear(sid, "adoptScene", { id: sid, name, look: orphan.look });
    this.sendView(client);
  }

  async setName(client: Client, msg: ClientMessage<"familyName">) {
    const sid = client.sessionId;
    const account = this.h.account(sid);
    const d = this.data.get(sid);
    if (!account || !d) return;
    const c = checkName(msg.name);
    if (c.problem) return this.h.reject(client, "bad name");
    if (c.name === d.name) return;
    if (d.renamed && this.now() - d.renamed < FAMILY_RENAME_MS) return this.h.reject(client, "renamed lately");
    const paid = await getAccountStore().spend(account.id, FAMILY_NAME_FEE, "family_name");
    if (paid !== "ok") return this.h.reject(client, "not enough coins");
    if (!d.name) void news().post("family", [{ name: this.h.player(sid)?.name ?? account.name, dob: account.dob }], (a) => `🛡️ ${a} founded a new family line: the ${c.name} family.`);
    d.name = c.name;
    d.crest ??= DEFAULT_CREST;
    d.renamed = this.now();
    await this.save(sid);
    await this.h.sendWallet(client);
    await this.refreshCouple(sid);
    client.send("familyEvent", { kind: "name", name: d.name });
    this.h.notifyNear(sid, "crestGlow", { id: sid });
  }

  async setCrest(client: Client, msg: ClientMessage<"familyCrest">) {
    const sid = client.sessionId;
    const d = this.data.get(sid);
    if (!d) return;
    if (!d.name) return this.h.reject(client, "no family name");
    d.crest = msg;
    await this.save(sid);
    await this.refreshCouple(sid);
    client.send("familyEvent", { kind: "crest", name: d.name });
    this.h.notifyNear(sid, "crestGlow", { id: sid });
  }

  private async refreshCouple(sid: string) {
    await this.showName(sid);
    this.sendViewTo(sid);
    const spouse = this.h.spouseId(sid);
    const other = spouse ? this.h.sessionOf(spouse) : undefined;
    if (other) {
      await this.showName(other);
      this.sendViewTo(other);
    }
  }

  /** Spend time with a child at home: once a day each; it keeps them helping. */
  async play(client: Client, msg: ClientMessage<"childPlay">) {
    const sid = client.sessionId;
    const account = this.h.account(sid);
    const d = this.data.get(sid);
    if (!account || !d) return;
    const kids = await this.childrenOf(sid);
    const kid = kids.find((k) => k.child.id === msg.child);
    if (!kid) return this.h.reject(client, "missing");
    const plot = this.h.instance(sid);
    const owner = plot === undefined ? undefined : this.h.ownerOf(plot);
    if (!owner || (owner !== account.id && owner !== this.h.spouseId(sid))) return this.h.reject(client, "not at home");
    const now = this.now();
    if (now - (d.played[kid.child.id] ?? 0) < CHILD_PLAY_MS) return this.h.reject(client, "played today");
    d.played[kid.child.id] = now;
    for (const k of Object.keys(d.played)) if (!kids.some((x) => x.child.id === k)) delete d.played[k];
    await this.save(sid);
    const stage = childStage(kid.child.adopted, now);
    const games = stage === "little" ? ["peekaboo", "a piggyback ride"] : stage === "child" ? ["tag around the table", "a story by the fire"] : ["a long talk by the fire", "a game of knucklebones"];
    client.send("familyEvent", { kind: "play", name: kid.child.name, text: `You and ${kid.child.name} enjoy ${pick(games)}.` });
    this.h.notifyNear(sid, "childPlay", { id: sid, child: kid.child.id });
    this.sendView(client);
  }

  /** Once a day each child old enough (and loved lately) brings something home. */
  async dailyHelp(sid: string) {
    const d = this.data.get(sid);
    const account = this.h.account(sid);
    const client = this.h.client(sid);
    if (!d || !account || !client || !d.children.length) return;
    const now = this.now();
    const spouse = await this.familyOf(this.h.spouseId(sid));
    let changed = false;
    for (const c of d.children) {
      const stage = childStage(c.adopted, now);
      const help = CHILD_HELP[stage];
      if (!help.say.length || now - c.help < CHILD_HELP_MS) continue;
      const cared = Math.max(d.played[c.id] ?? 0, spouse?.played[c.id] ?? 0);
      if (now - cared > CHILD_CARE_MS) continue;
      c.help = now;
      changed = true;
      const item = help.items.length ? pick(help.items) : "";
      const given = item && item in ITEMS ? (await getAccountStore().grantItems(account.id, [{ def: item, qty: 1 }], `child_help:${c.id}`)).given : [];
      if (help.coins) await getAccountStore().reward(account.id, help.coins, `child_help:${c.id}`);
      client.send("childNote", { child: c.id, name: c.name, text: `${c.name} ${pick(help.say)}`, item: given.length ? item : "", coins: help.coins });
    }
    if (!changed) return;
    await this.save(sid);
    await this.h.refreshInventory(sid);
    await this.h.sendWallet(client);
  }

  /** Every couple of seconds: children's help, and who lives in the cottage each player is in. */
  async update() {
    for (const sid of this.data.keys()) {
      await this.dailyHelp(sid).catch(() => undefined);
      const plot = this.h.instance(sid);
      const owner = plot === undefined ? undefined : this.h.ownerOf(plot);
      const key = owner ? `${owner}:${this.version}` : "";
      if (this.shown.get(sid) === key) continue;
      this.shown.set(sid, key);
      if (owner) this.h.client(sid)?.send("household", await this.household(owner).catch(() => null));
    }
  }

  /** The family who live in this owner's cottage (the owner's children and their spouse's). */
  private async household(ownerId: string): Promise<HouseholdView> {
    const now = this.now();
    const own = await this.familyOf(ownerId);
    const spouseId = await getAccountStore().spouseOf(ownerId);
    const spouse = await this.familyOf(spouseId ?? undefined);
    const kids = [...(own?.children ?? []), ...(spouse?.children ?? [])];
    const name = own?.name || spouse?.name || "";
    const crest = own?.name ? own.crest : spouse?.crest ?? null;
    return { children: kids.map((c) => ({ id: c.id, name: c.name, look: c.look, stage: childStage(c.adopted, now) })), family: name, crest: crestCode(crest) };
  }

  private sendViewTo(sid: string) {
    const client = this.h.client(sid);
    if (client) this.sendView(client);
  }

  // ------------------------------------------------------------------ task 4.4: legacy and dynasties
  private async legacyView(sid: string, d: FamilyData): Promise<LegacyView> {
    const account = this.h.account(sid);
    const now = this.now();
    const since = d.since || (account ? new Date(account.createdAt).getTime() : now);
    const readyAt = since + LEGACY_MIN_MS > now ? since + LEGACY_MIN_MS : 0;
    const coins = await this.h.purse(sid);
    return {
      gen: d.line.length + 1, line: d.line, prestige: prestige(d.line),
      readyAt, canRetire: this.retireRefusal(sid, readyAt), inherit: coins - inheritTax(coins),
    };
  }

  private retireRefusal(sid: string, readyAt: number): string {
    if (readyAt) return "too soon";
    if (this.h.spouseId(sid)) return "married";
    if (this.h.wanted(sid) > 0) return "wanted";
    return "";
  }

  /** Pass on: retire this character at the chapel and carry on as a grown child. */
  async retire(client: Client, msg: ClientMessage<"retire">) {
    const sid = client.sessionId;
    const account = this.h.account(sid);
    const d = this.data.get(sid);
    if (!account || !d) return;
    if (!this.h.near(client, LEGACY_NPC)) return this.h.reject(client, "too far");
    const child = d.children.find((c) => c.id === msg.child);
    if (!child) return this.h.reject(client, "no heir");
    if (childStage(child.adopted, this.now()) !== "grown") return this.h.reject(client, "not grown");
    const why = this.retireRefusal(sid, (await this.legacyView(sid, d)).readyAt);
    if (why) return this.h.reject(client, why);
    const n = checkName(msg.name?.trim() ? msg.name : child.name);
    if (n.problem) return this.h.reject(client, "bad name");
    await this.h.retire(sid, { childId: child.id, name: n.name, title: this.h.nobleTitle(account.id) });
  }

  async sendGreatHouses(client: Client) {
    client.send("greatHouses", await greatHouses());
  }

  sendView(client: Client) {
    const sid = client.sessionId;
    const d = this.data.get(sid);
    if (!d) return;
    void (async () => {
      const now = this.now();
      const spouse = await this.familyOf(this.h.spouseId(sid));
      const kids = await this.childrenOf(sid);
      const view: FamilyView = {
        adult: this.adult.get(sid) === true,
        name: d.name || spouse?.name || "",
        crest: d.name ? d.crest : spouse?.crest ?? null,
        renameAt: d.renamed ? d.renamed + FAMILY_RENAME_MS : 0,
        sharedName: !d.name && !!spouse?.name,
        legacy: await this.legacyView(sid, d),
        children: kids.map(({ child, spouses }) => {
          const stage = childStage(child.adopted, now);
          const next = CHILD_STAGES[CHILD_STAGES.indexOf(stage) + 1];
          const days = (now - child.adopted) / 86_400_000;
          return {
            id: child.id, name: child.name, look: child.look, stage, spouses, days: Math.floor(days),
            nextIn: next ? Math.max(0, Math.ceil(STAGE_DAYS[next] - days)) : 0,
            playReady: now - (d.played[child.id] ?? 0) >= CHILD_PLAY_MS,
          };
        }),
      };
      client.send("family", view);
    })().catch(() => undefined);
  }
}
