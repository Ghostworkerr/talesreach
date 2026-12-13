import type { Client } from "@colyseus/core";
import {
  BOND_BONUS, BOND_INVITE_MS, BOND_NAMES, DAY_MS, MAX_FRIENDS, OFFICIANT, PLAYER_WEDDING_FEE, SPOUSE_BONUS, TOGETHER_RANGE,
  ageGroup, bondAllowed, longEnough,
  type BondKind, type ClientMessage, type FriendsView,
} from "@talesreach/shared";
import { getAccountStore, news } from "../services.js";
import { publicId, type Account, type BondRecord } from "../db/store.js";
import type { PlayerState } from "./WorldState.js";

export interface BondHooks {
  account(sid: string): Account | undefined;
  client(sid: string): Client | undefined;
  player(sid: string): PlayerState | undefined;
  reject(client: Client, reason: string): void;
  /** Another online player by public id, unless either has blocked the other. */
  findPeer(sid: string, pid: string): { sessionId: string; name: string; pid: string } | null;
  /** Online session of an account. */
  sessionOf(accountId: string): string | undefined;
  /** Same place (map + instance) for the "together" bonus. */
  whereOf(sid: string): string | undefined;
  near(client: Client, npc: string): boolean;
  /** Married or engaged to a villager (task 3.7a): can't marry a player too. */
  npcBound(sid: string): boolean;
  sendWallet(client: Client): Promise<unknown>;
  refreshInventory(sid: string): Promise<unknown>;
  notifyNear(sid: string, type: string, msg: unknown): void;
  broadcast(type: string, msg: unknown): void;
  /** Bonds changed (a wedding or a divorce): family names may follow (task 3.7c). */
  changed?(sid: string): Promise<unknown>;
  /** The town hears of it (villagers gossip about weddings and sworn friendships; minors are never named). */
  celebrate?(kind: BondKind, a: Account, b: Account): void;
  now?(): number;
}

type InviteKind = "friend" | BondKind;

/**
 * Task 3.7b: friends, best friends, sworn siblings and marriage between players. Both players must
 * agree to everything; every age rule is checked here (marriage: both 18+; other bonds: same age
 * group), and checked again when the answer arrives. Blocking either way stops it all.
 */
export class Bonds {
  private readonly cache = new Map<string, BondRecord[]>();
  /** Pending asks: `${to}:${from}` → what and until when. */
  private readonly invites = new Map<string, { kind: InviteKind; expires: number }>();
  private readonly together = new Map<string, number>();

  constructor(private readonly h: BondHooks) {}

  private now() {
    return this.h.now?.() ?? Date.now();
  }

  async load(sid: string) {
    const account = this.h.account(sid);
    if (!account) return;
    this.cache.set(sid, await getAccountStore().bondsOf(account.id));
    this.showSpouse(sid);
    this.sendView(sid);
    // Friends who are online see you come online.
    for (const f of this.cache.get(sid) ?? []) {
      const s = this.h.sessionOf(f.otherId);
      if (s) this.sendView(s);
    }
  }

  leave(sid: string) {
    const mine = this.cache.get(sid) ?? [];
    this.cache.delete(sid);
    this.together.delete(sid);
    for (const k of [...this.invites.keys()]) if (k.startsWith(`${sid}:`) || k.endsWith(`:${sid}`)) this.invites.delete(k);
    for (const f of mine) {
      const s = this.h.sessionOf(f.otherId);
      if (s && s !== sid) this.sendView(s);
    }
  }

  private async reload(...sids: (string | undefined)[]) {
    for (const sid of sids) if (sid && this.h.account(sid)) {
      await this.load(sid);
      await this.h.changed?.(sid);
    }
  }

  /** My married partner's account id (players only). */
  spouseId(sid: string): string | undefined {
    return this.cache.get(sid)?.find((b) => b.kind === "married")?.otherId;
  }

  married(sid: string): boolean {
    return this.spouseId(sid) !== undefined;
  }

  /** Is this player married to that account (the cottage owner)? */
  household(sid: string, ownerId: string): boolean {
    return this.spouseId(sid) === ownerId;
  }

  private showSpouse(sid: string) {
    const p = this.h.player(sid);
    const s = this.cache.get(sid)?.find((b) => b.kind === "married");
    if (!p) return;
    if (s) p.spouse = s.otherName;
    else if (!this.h.npcBound(sid)) p.spouse = "";
  }

  private bondWith(sid: string, otherId: string): BondRecord | undefined {
    return this.cache.get(sid)?.find((b) => b.otherId === otherId);
  }

  private peer(client: Client, pid: string) {
    const peer = this.h.findPeer(client.sessionId, pid);
    const them = peer ? this.h.account(peer.sessionId) : undefined;
    return peer && them ? { ...peer, account: them } : null;
  }

  // ------------------------------------------------------------------ friends
  async request(client: Client, msg: ClientMessage<"friendRequest">) {
    const sid = client.sessionId;
    const me = this.h.account(sid);
    const peer = this.peer(client, msg.pid);
    if (!me || !peer) return this.h.reject(client, "player not found");
    if (this.bondWith(sid, peer.account.id)) return this.h.reject(client, "already friends");
    if ((this.cache.get(sid)?.length ?? 0) >= MAX_FRIENDS) return this.h.reject(client, "friends full");
    this.invites.set(`${peer.sessionId}:${sid}`, { kind: "friend", expires: this.now() + BOND_INVITE_MS });
    this.h.client(peer.sessionId)?.send("friendInvite", { pid: publicId(me.id), name: this.h.player(sid)?.name ?? me.name });
    client.send("notice", { text: `🤝 You asked ${peer.name} to be friends.` });
  }

  private takeInvite(to: string, from: string, kinds: InviteKind[]): InviteKind | null {
    const key = `${to}:${from}`;
    const inv = this.invites.get(key);
    this.invites.delete(key);
    if (!inv || inv.expires < this.now() || !kinds.includes(inv.kind)) return null;
    return inv.kind;
  }

  async respond(client: Client, msg: ClientMessage<"friendRespond">) {
    const sid = client.sessionId;
    const me = this.h.account(sid);
    const peer = this.peer(client, msg.pid);
    if (!me || !peer) return this.h.reject(client, "player not found");
    if (!this.takeInvite(sid, peer.sessionId, ["friend"])) return this.h.reject(client, "no invite");
    if (!msg.accept) {
      this.h.client(peer.sessionId)?.send("notice", { text: `${this.h.player(sid)?.name ?? "They"} said not right now.` });
      return;
    }
    const r = await getAccountStore().addFriend(me.id, peer.account.id, MAX_FRIENDS, this.now());
    if (r !== "ok") return this.h.reject(client, r === "full" ? "friends full" : r === "already" ? "already friends" : "player not found");
    for (const [s, other] of [[sid, peer.name], [peer.sessionId, this.h.player(sid)?.name ?? me.name]] as const) this.h.client(s)?.send("bondEvent", { kind: "friend", name: other });
    this.h.notifyNear(sid, "bondGlow", { a: sid, b: peer.sessionId, kind: "friend" });
    await this.reload(sid, peer.sessionId);
  }

  async remove(client: Client, msg: ClientMessage<"friendRemove">) {
    const sid = client.sessionId;
    const me = this.h.account(sid);
    const b = this.cache.get(sid)?.find((x) => publicId(x.otherId) === msg.pid);
    if (!me || !b) return this.h.reject(client, "player not found");
    const r = await getAccountStore().removeFriend(me.id, b.otherId);
    if (r === "married") return this.h.reject(client, "married");
    await this.reload(sid, this.h.sessionOf(b.otherId));
  }

  // ------------------------------------------------------------------ bonds and marriage
  /** Why these two can't form this bond right now (null = they can). Checked on ask and on answer. */
  private async refusal(sid: string, peerSid: string, kind: BondKind): Promise<string | null> {
    const me = this.h.account(sid);
    const them = this.h.account(peerSid);
    if (!me || !them) return "player not found";
    const b = this.bondWith(sid, them.id);
    if (!b) return "not friends";
    if (b.kind) return "has bond";
    // Player-safety rules: marriage only between two adults; other bonds within one age group.
    if (!bondAllowed(kind, ageGroup(me.dob), ageGroup(them.dob))) return kind === "married" ? "adults only" : "age groups";
    if (kind !== "married") return null;
    if (!longEnough(b.friendSince, this.now())) return "too soon";
    if (this.married(sid) || this.married(peerSid) || this.h.npcBound(sid) || this.h.npcBound(peerSid)) return "already married";
    if ((await getAccountStore().spouseOf(me.id)) || (await getAccountStore().spouseOf(them.id))) return "already married";
    const c1 = this.h.client(sid);
    const c2 = this.h.client(peerSid);
    if (!c1 || !c2 || !this.h.near(c1, OFFICIANT) || !this.h.near(c2, OFFICIANT)) return "go to the chapel";
    if ((await getAccountStore().wallet(me.id)).coins < PLAYER_WEDDING_FEE) return "not enough coins";
    return null;
  }

  async bondRequest(client: Client, msg: ClientMessage<"bondRequest">) {
    const sid = client.sessionId;
    const me = this.h.account(sid);
    const peer = this.peer(client, msg.pid);
    if (!me || !peer) return this.h.reject(client, "player not found");
    const why = await this.refusal(sid, peer.sessionId, msg.kind);
    if (why) return this.h.reject(client, why);
    this.invites.set(`${peer.sessionId}:${sid}`, { kind: msg.kind, expires: this.now() + BOND_INVITE_MS });
    this.h.client(peer.sessionId)?.send("bondInvite", { pid: publicId(me.id), name: this.h.player(sid)?.name ?? me.name, kind: msg.kind });
    client.send("notice", { text: msg.kind === "married" ? `💍 You knelt and asked ${peer.name} to marry you…` : `${BOND_NAMES[msg.kind]}? You asked ${peer.name}.` });
    if (msg.kind === "married") this.h.notifyNear(sid, "bondGlow", { a: sid, b: peer.sessionId, kind: "propose" });
  }

  async bondRespond(client: Client, msg: ClientMessage<"bondRespond">) {
    const sid = client.sessionId;
    const me = this.h.account(sid);
    const peer = this.peer(client, msg.pid);
    if (!me || !peer) return this.h.reject(client, "player not found");
    const kind = this.takeInvite(sid, peer.sessionId, ["best", "sibling", "married"]) as BondKind | null;
    if (!kind) return this.h.reject(client, "no invite");
    const myName = this.h.player(sid)?.name ?? me.name;
    if (!msg.accept) {
      this.h.client(peer.sessionId)?.send("notice", { text: kind === "married" ? `${myName} gently said no.` : `${myName} said not right now.` });
      return;
    }
    // Everything again: ages, time, distance, coins may all have changed.
    const why = await this.refusal(peer.sessionId, sid, kind);
    if (why) {
      this.h.reject(client, why);
      const pc = this.h.client(peer.sessionId);
      if (pc) this.h.reject(pc, why);
      return;
    }
    const r = await getAccountStore().setBond(peer.account.id, me.id, kind, this.now(), kind === "married" ? { payer: peer.account.id, coins: PLAYER_WEDDING_FEE } : undefined);
    if (r !== "ok") return this.h.reject(client, r === "poor" ? "not enough coins" : r === "taken" ? "already married" : r === "has bond" ? "has bond" : "player not found");
    await this.reload(sid, peer.sessionId);
    this.h.celebrate?.(kind, peer.account, me);
    if (kind === "married") {
      const pc = this.h.client(peer.sessionId);
      if (pc) await this.h.sendWallet(pc);
      this.h.notifyNear(sid, "weddingScene", { id: peer.sessionId, partner: sid, name: myName, players: true });
      this.h.broadcast("notice", { text: `💒 ${peer.name} and ${myName} were married today at the chapel! Bells ring across the valley.` });
      void news().post("wedding", [{ name: peer.name, dob: peer.account.dob }, { name: myName, dob: me.dob }], (a, b) => `💒 ${a} and ${b} were married at the chapel. Bells rang across the valley.`);
    } else {
      for (const [s, other] of [[sid, peer.name], [peer.sessionId, myName]] as const) this.h.client(s)?.send("bondEvent", { kind, name: other });
      this.h.notifyNear(sid, "bondGlow", { a: sid, b: peer.sessionId, kind });
    }
  }

  async end(client: Client, msg: ClientMessage<"bondEnd">) {
    const sid = client.sessionId;
    const me = this.h.account(sid);
    const b = this.cache.get(sid)?.find((x) => publicId(x.otherId) === msg.pid);
    if (!me || !b || !b.kind) return this.h.reject(client, "no bond");
    const r = await getAccountStore().endBond(me.id, b.otherId);
    if (r.result !== "ok") return this.h.reject(client, "no bond");
    const otherSid = this.h.sessionOf(b.otherId);
    await this.reload(sid, otherSid);
    const myName = this.h.player(sid)?.name ?? me.name;
    for (const [s, name] of [[sid, b.otherName], [otherSid, myName]] as const) {
      if (!s) continue;
      this.h.client(s)?.send("bondEvent", { kind: `end:${b.kind}`, name, items: r.items, coins: r.coins });
      const c = this.h.client(s);
      if (c && b.kind === "married") {
        await this.h.sendWallet(c);
        await this.h.refreshInventory(s);
      }
    }
  }

  // ------------------------------------------------------------------ the sheet, the bonus
  sendView(sid: string) {
    const client = this.h.client(sid);
    const me = this.h.account(sid);
    if (!client || !me) return;
    const now = this.now();
    const mine = ageGroup(me.dob);
    const married = this.married(sid) || this.h.npcBound(sid);
    const view: FriendsView = {
      max: MAX_FRIENDS,
      friends: (this.cache.get(sid) ?? []).map((b) => {
        const online = this.h.sessionOf(b.otherId) !== undefined;
        const theirs = ageGroup(b.otherDob);
        const can: BondKind[] = [];
        if (!b.kind) {
          if (bondAllowed("best", mine, theirs)) can.push("best", "sibling");
          if (bondAllowed("married", mine, theirs) && !married && longEnough(b.friendSince, now)) can.push("married");
        }
        return { pid: publicId(b.otherId), name: b.otherName, online, days: Math.floor((now - b.friendSince) / DAY_MS), bond: b.kind, can };
      }),
    };
    client.send("friends", view);
  }

  /** Practice bonus for being near your spouse (or a best friend / sworn sibling). */
  bonus(sid: string): number {
    return this.together.get(sid) ?? 1;
  }

  /** Every couple of seconds: who is near whom (and tell the client when it changes). */
  update() {
    for (const [sid, list] of this.cache) {
      const p = this.h.player(sid);
      let best = 1;
      if (p) {
        for (const b of list) {
          if (!b.kind) continue;
          const s = this.h.sessionOf(b.otherId);
          const q = s ? this.h.player(s) : undefined;
          if (!s || !q || this.h.whereOf(s) !== this.h.whereOf(sid) || Math.hypot(q.x - p.x, q.y - p.y) > TOGETHER_RANGE) continue;
          best = Math.max(best, b.kind === "married" ? SPOUSE_BONUS : BOND_BONUS);
        }
      }
      if ((this.together.get(sid) ?? 1) !== best) {
        this.together.set(sid, best);
        this.h.client(sid)?.send("together", { bonus: best });
      }
    }
  }
}
