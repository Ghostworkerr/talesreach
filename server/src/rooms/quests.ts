import type { Client } from "@colyseus/core";
import {
  BOARD_RANGE,
  ITEMS,
  MAX_ACTIVE_QUESTS,
  QUEST_BY_ID,
  ALL_QUESTS,
  VISIT_RANGE,
  objectiveText,
  worldTime,
  type BoardEntry,
  type QuestDef,
  type ClientMessage,
  type GameMap,
  type Objective,
  type QuestMonster,
  type QuestView,
  type Reward,
  type SkillId,
} from "@talesreach/shared";
import { z } from "zod";
import { getAccountStore } from "../services.js";
import type { Account } from "../db/store.js";
import type { WorldState } from "./WorldState.js";
import { NPC_DEFS } from "../world/npcs.js";
import { BOARD_REFRESH_MS, BOUNTIES, BOUNTY_BY_ID, writeJobs, type AreaInfo, type BoardQuest } from "../world/questBoard.js";
import { recall, remember, forget, type MemoryEntry, type MemoryEvent, type Recall } from "../world/memory.js";
import { CLUE_SPOTS, RUMOURS } from "../world/secrets.js";

/** After dark, as the townsfolk count it (they say their night lines then too). */
export function isNight(now: number) {
  const h = worldTime(now).hour;
  return h >= 21 || h < 5;
}

/** A quest someone has taken, with the progress so far (saved in their journal). */
export interface ActiveQuest {
  id: string;
  kind: "story" | "job" | "bounty";
  title: string;
  /** NPC id, or "board". */
  giver: string;
  text: string;
  objectives: Objective[];
  /** Per objective: kills counted / place visited (1). Items to bring are counted at hand-in. */
  progress: number[];
  reward: Reward;
  takenAt: number;
}

export interface Journal {
  active: ActiveQuest[];
  /** Story quests finished. */
  done: string[];
  /** Bounty id → when you may take it again. */
  wait: Record<string, number>;
  memory: MemoryEntry[];
  /** Where you are in the main story (shared/saga.ts). */
  saga?: { step: number; progress: number[] };
  /** Clues to hidden quests you've found (rumours heard, things spotted). */
  clues?: string[];
}

export const emptyJournal = (): Journal => ({ active: [], done: [], wait: {}, memory: [] });

// The journal is written by the server, but it's read back from storage: check it anyway.
const RewardSchema = z.object({
  coins: z.number().int().min(0).max(10_000),
  items: z.array(z.object({ def: z.string(), qty: z.number().int().min(1).max(99) })).max(8).optional(),
  xp: z.object({ skill: z.string(), amount: z.number().min(0).max(10_000) }).optional(),
});
const ObjectiveSchema = z.union([
  z.object({ type: z.literal("kill"), monster: z.string(), count: z.number().int().min(1).max(99) }),
  z.object({ type: z.literal("bring"), def: z.string(), count: z.number().int().min(1).max(99) }),
  z.object({ type: z.literal("visit"), place: z.string(), label: z.string() }),
  z.object({ type: z.literal("do"), deed: z.string().max(32), count: z.number().int().min(1).max(99), label: z.string().max(120) }),
]);
export const JournalSchema = z.object({
  active: z
    .array(
      z.object({
        id: z.string().max(40),
        kind: z.enum(["story", "job", "bounty"]),
        title: z.string().max(80),
        giver: z.string().max(24),
        text: z.string().max(600),
        objectives: z.array(ObjectiveSchema).max(4),
        progress: z.array(z.number().int().min(0).max(99)).max(4),
        reward: RewardSchema,
        takenAt: z.number(),
      }),
    )
    .max(MAX_ACTIVE_QUESTS),
  done: z.array(z.string().max(40)).max(200),
  wait: z.record(z.string(), z.number()),
  memory: z
    .array(z.object({ npc: z.string().max(24), event: z.enum(["met", "helped", "traded"]), note: z.string().max(80), weight: z.number().int().min(1).max(5), at: z.number() }))
    .max(60),
  saga: z.object({ step: z.number().int().min(0).max(500), progress: z.array(z.number().int().min(0).max(99)).max(6) }).optional(),
  clues: z.array(z.string().max(32)).max(100).optional(),
});

export function parseJournal(raw: string | undefined | null): Journal {
  if (!raw) return emptyJournal();
  try {
    const parsed = JournalSchema.safeParse(JSON.parse(raw));
    return parsed.success ? (parsed.data as Journal) : emptyJournal();
  } catch {
    return emptyJournal();
  }
}

export interface QuestHooks {
  state: WorldState;
  maps: Record<string, GameMap>;
  account(sessionId: string): Account | undefined;
  client(sessionId: string): Client | undefined;
  reject(client: Client, reason: string): void;
  /** Is the player standing by that NPC? */
  nearNpc(client: Client, npc: string): boolean;
  /** Monster areas right now (hunts follow the world). */
  areas(): AreaInfo[];
  /** Has nobody sold the trader any of this lately? */
  traderShortOf(def: string): boolean;
  practise(sessionId: string, skill: SkillId, amount: number): void;
  sendWallet(client: Client): Promise<unknown>;
  refreshInventory(sessionId: string): Promise<unknown>;
  notifyNear(map: string, x: number, y: number, type: string, msg: unknown): void;
  random?: () => number;
  /** A deed for reputation (task 3.3). */
  deed?(sessionId: string, deed: "quest:story" | "quest:job" | "quest:bounty"): void;
  /** Helped a villager (friendship, task 3.7a). */
  helped?(sessionId: string, npc: string): void;
  /** A story quest was handed in (notable figures follow their questlines). */
  done?(sessionId: string, questId: string): void;
  /** Names of people who aren't hand-made NPCs (notable figures, townsfolk). */
  npcName?(id: string): string | undefined;
}

const NPC_NAMES: Record<string, string> = Object.fromEntries(NPC_DEFS.map((d) => [d.id, d.name]));
const itemName = (def: string) => ITEMS[def]?.name ?? def;

/**
 * Quests, the job board, bounties and NPC memory (task 2.10). Everything is decided here: who may
 * take what, what counts as progress, and what you're paid (one logged transaction per hand-in).
 */
export class Quests {
  private readonly journals = new Map<string, Journal>();
  private readonly dirty = new Set<string>();
  private readonly inFlight = new Set<string>();
  private jobs: BoardQuest[] = [];
  private jobsUntil = 0;
  private jobSeq = 0;
  private readonly random: () => number;

  constructor(private readonly h: QuestHooks) {
    this.random = h.random ?? Math.random;
  }

  // ---------- joining and saving ----------
  async join(sid: string) {
    const account = this.h.account(sid);
    if (!account) return;
    const j = parseJournal(await getAccountStore().journal(account.id));
    j.memory = forget(j.memory, Date.now());
    this.journals.set(sid, j);
    this.sendLog(sid);
  }

  /** Leaving: returns what to save. */
  leave(sid: string): string | null {
    const j = this.journals.get(sid);
    this.journals.delete(sid);
    this.dirty.delete(sid);
    this.inFlight.delete(sid);
    return j ? JSON.stringify(j) : null;
  }

  /** Save journals that changed. */
  async saveDirty() {
    const store = getAccountStore();
    for (const sid of [...this.dirty]) {
      this.dirty.delete(sid);
      const account = this.h.account(sid);
      const j = this.journals.get(sid);
      if (account && j) await store.saveJournal(account.id, JSON.stringify(j)).catch(() => undefined);
    }
  }

  /** Something else changed a journal (the main story): save it soon. */
  touch(sid: string) {
    this.dirty.add(sid);
  }

  journalOf(sid: string): Journal | undefined {
    return this.journals.get(sid);
  }

  // ---------- NPC memory ----------
  remember(sid: string, npc: string, event: MemoryEvent, weight: number, note = "") {
    const j = this.journals.get(sid);
    if (!j) return;
    j.memory = remember(j.memory, { npc, event, note, weight, at: Date.now() }, Date.now());
    this.dirty.add(sid);
  }

  recall(sid: string, npc: string): Recall {
    return recall(this.journals.get(sid)?.memory ?? [], npc, Date.now());
  }

  /** Dialogue options this NPC adds for you: quests on offer and quests to hand in. */
  npcOptions(sid: string, npc: string): { id: string; label: string }[] {
    const j = this.journals.get(sid);
    if (!j) return [];
    const out: { id: string; label: string }[] = [];
    // Play-test: ✅ showed on "Rats in the barley" at 0/5. Only finished quests get the tick.
    for (const q of j.active) if (q.giver === npc) out.push({ id: `turnin:${q.id}`, label: `${this.tracked(q) ? "✅" : "⏳"} ${q.title}` });
    for (const q of this.offers(j, npc)) out.push({ id: `quest:${q.id}`, label: `📜 ${q.title}` });
    return out;
  }

  private offers(j: Journal, npc?: string, now = Date.now()) {
    return ALL_QUESTS.filter(
      (q) =>
        (!npc || q.giver === npc) &&
        !j.done.includes(q.id) &&
        !j.active.some((a) => a.id === q.id) &&
        (!q.requires || j.done.includes(q.requires)) &&
        this.unlocked(j, q, now),
    );
  }

  /** A hidden quest is only offered once you hold its clue, and (some) only after dark. */
  private unlocked(j: Journal, q: QuestDef, now: number) {
    if (!q.secret) return true;
    if (q.secret.clue && !(j.clues ?? []).includes(q.secret.clue)) return false;
    if (q.secret.night && !isNight(now)) return false;
    return true;
  }

  /** You learned a clue (a rumour, a find): remember it; the quest it unlocks may now be offered. */
  private learn(sid: string, j: Journal, clue: string) {
    if ((j.clues ?? []).includes(clue)) return false;
    j.clues = [...(j.clues ?? []), clue].slice(-100);
    this.dirty.add(sid);
    this.sendLog(sid);
    return true;
  }

  /** Does this player know this clue already? */
  hasClue(sid: string, clue: string): boolean {
    return (this.journals.get(sid)?.clues ?? []).includes(clue);
  }

  /** A clue found some other way (notable figures' rumours). True if it's new. */
  grantClue(sid: string, clue: string): boolean {
    const j = this.journals.get(sid);
    return !!j && this.learn(sid, j, clue);
  }

  /** Has this player finished that quest? Is it on their list right now? */
  isDone(sid: string, id: string): boolean {
    return !!this.journals.get(sid)?.done.includes(id);
  }

  isActive(sid: string, id: string): boolean {
    return !!this.journals.get(sid)?.active.some((q) => q.id === id);
  }

  /** "do" objectives this player is working on right now (deed names, not yet complete). */
  wantedDeeds(sid: string): string[] {
    const out: string[] = [];
    for (const q of this.journals.get(sid)?.active ?? []) q.objectives.forEach((o, i) => o.type === "do" && (q.progress[i] ?? 0) < o.count && out.push(o.deed));
    return out;
  }

  /** The server saw this player do something a quest asks for ("do" objectives). */
  onDeed(sid: string, deed: string, amount = 1) {
    const j = this.journals.get(sid);
    if (!j) return false;
    let changed = false;
    for (const q of j.active) {
      q.objectives.forEach((o, i) => {
        if (o.type !== "do" || o.deed !== deed) return;
        const have = q.progress[i] ?? 0;
        if (have >= o.count) return;
        q.progress[i] = Math.min(o.count, have + amount);
        changed = true;
        this.h.client(sid)?.send("questProgress", { id: q.id, text: o.label, have: q.progress[i], need: o.count });
      });
    }
    if (changed) {
      this.dirty.add(sid);
      this.sendLog(sid);
    }
    return changed;
  }

  /** Talking to someone who knows a rumour you haven't heard: what they say instead (or null). */
  rumour(sid: string, npc: string): string | null {
    const j = this.journals.get(sid);
    const r = RUMOURS[npc];
    if (!j || !r) return null;
    if (r.night && !isNight(Date.now())) return null;
    // Only worth telling if it leads somewhere new for you.
    const quest = ALL_QUESTS.find((q) => q.secret?.clue === r.clue);
    if ((j.clues ?? []).includes(r.clue) || (quest && j.done.includes(quest.id))) return null;
    this.learn(sid, j, r.clue);
    // Play-test (older players): finding a secret should feel like finding one.
    this.h.client(sid)?.send("notice", { text: "🤫 A rumour! Somebody out there may have a hidden quest for you." });
    return r.text;
  }

  // ---------- the board ----------
  private currentJobs(now: number): BoardQuest[] {
    if (now >= this.jobsUntil) {
      this.jobSeq += 1;
      this.jobs = writeJobs(this.h.areas(), (d) => this.h.traderShortOf(d), itemName, this.random, this.jobSeq);
      this.jobsUntil = now + BOARD_REFRESH_MS;
    }
    return this.jobs;
  }

  nearBoard(sid: string): boolean {
    const p = this.h.state.players.get(sid);
    if (!p) return false;
    return (this.h.maps[p.map]?.points ?? []).some((pt) => pt.type === "quest_board" && Math.hypot(pt.x - p.x, pt.y - p.y) <= BOARD_RANGE);
  }

  isBoard(target: string): boolean {
    return /^quest_board(_\d+)?$/.test(target);
  }

  openBoard(client: Client) {
    const sid = client.sessionId;
    const j = this.journals.get(sid);
    if (!j) return;
    if (!this.nearBoard(sid)) return this.h.reject(client, "too far");
    const now = Date.now();
    const entry = (q: BoardQuest, waitUntil?: number): BoardEntry => ({
      id: q.id,
      title: q.title,
      text: q.text,
      kind: q.kind,
      objectives: q.objectives.map((o) => ({ text: objectiveText(o, itemName), need: o.type === "visit" ? 1 : o.count, def: o.type === "bring" ? o.def : undefined })),
      reward: q.reward,
      taken: j.active.some((a) => a.id === q.id),
      ...(waitUntil && waitUntil > now ? { waitUntil } : {}),
    });
    client.send("board", {
      jobs: this.currentJobs(now).map((q) => entry(q)),
      bounties: BOUNTIES.map((b) => entry(b, j.wait[b.id])),
      refreshAt: this.jobsUntil,
    });
  }

  // ---------- taking, handing in, giving up ----------
  accept(client: Client, msg: ClientMessage<"questAccept">) {
    const sid = client.sessionId;
    const j = this.journals.get(sid);
    if (!j) return;
    if (j.active.some((a) => a.id === msg.id)) return this.h.reject(client, "already taken");
    if (j.active.length >= MAX_ACTIVE_QUESTS) return this.h.reject(client, "too many quests");
    const now = Date.now();
    let q: ActiveQuest;
    const story = QUEST_BY_ID[msg.id];
    if (story) {
      if (j.done.includes(story.id)) return this.h.reject(client, "already done");
      if (story.requires && !j.done.includes(story.requires)) return this.h.reject(client, "not yet");
      if (!this.unlocked(j, story, now)) return this.h.reject(client, "not yet");
      if (!this.h.nearNpc(client, story.giver)) return this.h.reject(client, "too far");
      q = { id: story.id, kind: "story", title: story.title, giver: story.giver, text: story.intro, objectives: story.objectives, progress: story.objectives.map(() => 0), reward: story.reward, takenAt: now };
    } else {
      const posted = BOUNTY_BY_ID[msg.id] ?? this.currentJobs(now).find((x) => x.id === msg.id);
      if (!posted) return this.h.reject(client, "gone");
      if (!this.nearBoard(sid)) return this.h.reject(client, "too far");
      if ((j.wait[posted.id] ?? 0) > now) return this.h.reject(client, "not yet");
      q = { id: posted.id, kind: posted.kind, title: posted.title, giver: "board", text: posted.text, objectives: posted.objectives, progress: posted.objectives.map(() => 0), reward: posted.reward, takenAt: now };
    }
    j.active.push(q);
    this.dirty.add(sid);
    client.send("questAccepted", { id: q.id, title: q.title, kind: q.kind });
    client.send("sound", { name: "page" });
    this.sendLog(sid);
    if (q.giver === "board") this.openBoard(client);
  }

  abandon(client: Client, msg: ClientMessage<"questAbandon">) {
    const sid = client.sessionId;
    const j = this.journals.get(sid);
    if (!j) return;
    const i = j.active.findIndex((a) => a.id === msg.id);
    if (i < 0) return this.h.reject(client, "unknown quest");
    j.active.splice(i, 1);
    this.dirty.add(sid);
    this.sendLog(sid);
  }

  /** Are the kill and visit parts done? (Items are checked when you hand in.) */
  private tracked(q: ActiveQuest): boolean {
    return q.objectives.every((o, i) => o.type === "bring" || (q.progress[i] ?? 0) >= (o.type === "visit" ? 1 : o.count));
  }

  async turnIn(client: Client, msg: ClientMessage<"questTurnIn">) {
    const sid = client.sessionId;
    const j = this.journals.get(sid);
    const account = this.h.account(sid);
    if (!j || !account) return;
    const q = j.active.find((a) => a.id === msg.id);
    if (!q) return this.h.reject(client, "unknown quest");
    if (q.giver === "board" ? !this.nearBoard(sid) : !this.h.nearNpc(client, q.giver)) return this.h.reject(client, "too far");
    if (!this.tracked(q)) return this.h.reject(client, "not finished");
    if (this.inFlight.has(sid)) return this.h.reject(client, "busy");
    this.inFlight.add(sid);
    try {
      const take = q.objectives.flatMap((o) => (o.type === "bring" ? [{ def: o.def, qty: o.count }] : []));
      const result = await getAccountStore().exchange(account.id, {
        take: take.length ? take : undefined,
        give: q.reward.items?.length ? q.reward.items : undefined,
        coins: q.reward.coins,
        reason: `quest:${q.id}`,
      });
      if (result !== "ok") return this.h.reject(client, result === "full" ? "bags full" : result === "missing" ? "missing" : result);
      // Still yours? (A second hand-in can't sneak past: inFlight guards it.)
      const i = j.active.indexOf(q);
      if (i >= 0) j.active.splice(i, 1);
      if (q.kind === "story") j.done.push(q.id);
      const bounty = BOUNTY_BY_ID[q.id];
      if (bounty) j.wait[q.id] = Date.now() + bounty.waitMs;
      if (q.reward.xp) this.h.practise(sid, q.reward.xp.skill as SkillId, q.reward.xp.amount);
      if (q.giver !== "board") {
        j.memory = remember(j.memory, { npc: q.giver, event: "helped", note: q.title, weight: 3, at: Date.now() }, Date.now());
        this.h.helped?.(sid, q.giver);
      }
      this.dirty.add(sid);
      this.h.deed?.(sid, `quest:${q.kind}`);
      if (q.kind === "story") this.h.done?.(sid, q.id);
      client.send("questDone", {
        id: q.id,
        title: q.title,
        kind: q.kind,
        giver: q.giver === "board" ? "The Watch" : (NPC_NAMES[q.giver] ?? this.h.npcName?.(q.giver) ?? ""),
        thanks: QUEST_BY_ID[q.id]?.thanks ?? "Job done. The Watch pays as promised.",
        reward: q.reward,
      });
      client.send("sound", { name: "jingleQuest" });
      const p = this.h.state.players.get(sid);
      if (p) this.h.notifyNear(p.map, p.x, p.y, "questCheer", { id: sid });
      await this.h.sendWallet(client);
      await this.h.refreshInventory(sid);
      this.sendLog(sid);
      if (q.giver === "board") this.openBoard(client);
    } finally {
      this.inFlight.delete(sid);
    }
  }

  // ---------- progress ----------
  /** A monster fell: everyone who fought it counts it. */
  onKill(kind: QuestMonster, sids: string[]) {
    for (const sid of sids) {
      const j = this.journals.get(sid);
      if (!j) continue;
      let changed = false;
      for (const q of j.active) {
        q.objectives.forEach((o, i) => {
          if (o.type !== "kill" || o.monster !== kind) return;
          const have = q.progress[i] ?? 0;
          if (have >= o.count) return;
          q.progress[i] = have + 1;
          changed = true;
          this.h.client(sid)?.send("questProgress", { id: q.id, text: objectiveText(o, itemName), have: have + 1, need: o.count });
        });
      }
      if (changed) {
        this.dirty.add(sid);
        this.sendLog(sid);
      }
    }
  }

  /** Once a second: places reached, and clues found lying about. */
  update() {
    for (const [sid, j] of this.journals) {
      const p = this.h.state.players.get(sid);
      if (!p) continue;
      for (const pt of this.h.maps[p.map]?.points ?? []) {
        if (pt.type !== "clue" || Math.hypot(pt.x - p.x, pt.y - p.y) > VISIT_RANGE) continue;
        const found = CLUE_SPOTS[pt.name];
        if (found && !(j.clues ?? []).includes(found.clue)) {
          this.learn(sid, j, found.clue);
          this.h.client(sid)?.send("notice", { text: `🔎 ${found.text}` });
        }
      }
      let changed = false;
      for (const q of j.active) {
        q.objectives.forEach((o, i) => {
          if (o.type !== "visit" || (q.progress[i] ?? 0) >= 1) return;
          const pt = this.h.maps[p.map]?.points.find((x) => x.name === o.place);
          if (!pt || Math.hypot(pt.x - p.x, pt.y - p.y) > VISIT_RANGE) return;
          q.progress[i] = 1;
          changed = true;
          this.h.client(sid)?.send("questProgress", { id: q.id, text: o.label, have: 1, need: 1 });
        });
      }
      if (changed) {
        this.dirty.add(sid);
        this.sendLog(sid);
      }
    }
  }

  // ---------- telling the client ----------
  sendLog(sid: string) {
    const client = this.h.client(sid);
    const j = this.journals.get(sid);
    if (!client || !j) return;
    const active: QuestView[] = j.active.map((q) => ({
      id: q.id,
      title: q.title,
      giver: q.giver,
      giverName: q.giver === "board" ? "Quest board" : (NPC_NAMES[q.giver] ?? this.h.npcName?.(q.giver) ?? q.giver),
      text: q.text,
      kind: q.kind,
      reward: q.reward,
      objectives: q.objectives.map((o, i) => ({
        text: objectiveText(o, itemName),
        have: o.type === "bring" ? 0 : (q.progress[i] ?? 0),
        need: o.type === "visit" ? 1 : o.count,
        def: o.type === "bring" ? o.def : undefined,
      })),
    }));
    client.send("quests", {
      active,
      done: j.done.length,
      // NPCs with something for you: "!" (a new quest) and "?" (kills/visits done — hand in).
      // Hidden quests never get a "!": you find them by listening and exploring.
      offers: [...new Set(this.offers(j).filter((q) => !q.secret).map((q) => q.giver))],
      ready: j.active.filter((q) => this.tracked(q)).map((q) => q.giver),
    });
  }
}
