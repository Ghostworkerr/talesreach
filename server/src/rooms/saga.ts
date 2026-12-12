import type { Client } from "@colyseus/core";
import { SAGA, SAGA_BY_ID, SAGA_CHAPTER_ONE, VISIT_RANGE, sagaNeed, type GameMap, type QuestMonster, type SagaDeed, type SagaView } from "@talesreach/shared";
import { getAccountStore } from "../services.js";
import type { Account } from "../db/store.js";
import type { Journal } from "./quests.js";

export interface SagaHooks {
  /** A new step began (the room refreshes what depends on it, e.g. the lesson's special move). */
  stepChanged?(sid: string): void;
  maps: Record<string, GameMap>;
  journal(sid: string): Journal | undefined;
  /** The journal changed: save it soon. */
  touch(sid: string): void;
  account(sid: string): Account | undefined;
  client(sid: string): Client | undefined;
  player(sid: string): { map: string; x: number; y: number; action: string; actionSeq: number } | undefined;
  reject(client: Client, reason: string): void;
  sendWallet(client: Client): Promise<unknown>;
  refreshInventory(sid: string): Promise<unknown>;
}

/** What someone is doing (their action on the server) → the lesson it counts for. */
function deedOf(action: string): SagaDeed | null {
  if (action === "dodge") return "dodge";
  if (action === "jump") return "jump";
  if (action === "guard") return "guard";
  if (action === "equip") return "equip";
  if (action.startsWith("special")) return "special";
  if (action.startsWith("attack")) return "attack";
  if (action === "sitting" || action === "sittingFire" || action === "lying") return "rest";
  return null;
}

/**
 * The main story (shared/saga.ts): every player's place in it, counted from what the server sees
 * them do. Steps finish by themselves; each reward is one logged exchange; nothing the client says
 * counts except "skip the beginner's lessons".
 */
export class Saga {
  /** Last action number seen per player (so each roll, jump or sit counts once). */
  private readonly seenSeq = new Map<string, number>();
  /** Where each player first stood (the "take a few steps" lesson). */
  private readonly startAt = new Map<string, { map: string; x: number; y: number }>();
  private readonly paying = new Set<string>();

  constructor(private readonly h: SagaHooks) {}

  join(sid: string) {
    const j = this.h.journal(sid);
    if (!j) return;
    if (!j.saga || j.saga.step < 0 || j.saga.step > SAGA.length) j.saga = { step: 0, progress: this.zeros(0) };
    const p = this.h.player(sid);
    if (p) {
      this.seenSeq.set(sid, p.actionSeq);
      this.startAt.set(sid, { map: p.map, x: p.x, y: p.y });
    }
    this.send(sid);
  }

  leave(sid: string) {
    this.seenSeq.delete(sid);
    this.startAt.delete(sid);
    this.paying.delete(sid);
  }

  /** The step a player is on (null when the story so far is finished). */
  current(sid: string) {
    const s = this.h.journal(sid)?.saga;
    return s ? (SAGA[s.step] ?? null) : null;
  }

  /** Is the step you're on waiting for this deed (e.g. the "special move" lesson)? */
  wants(sid: string, deed: SagaDeed): boolean {
    return !!this.current(sid)?.objectives.some((o) => o.type === "do" && o.deed === deed);
  }

  /** Skip the Prologue (only while you're in it). */
  skip(client: Client) {
    const sid = client.sessionId;
    const j = this.h.journal(sid);
    const step = this.current(sid);
    if (!j?.saga || !step || step.chapter !== "Prologue") return this.h.reject(client, "nothing to skip");
    const to = SAGA.findIndex((s) => s.id === SAGA_CHAPTER_ONE);
    j.saga = { step: to, progress: this.zeros(to) };
    this.h.touch(sid);
    this.h.client(sid)?.send("sagaStep", { id: SAGA[to]!.id, finished: null });
    this.send(sid);
  }

  /** Something happened that a lesson or task may be waiting for. */
  deed(sid: string, deed: SagaDeed, times = 1) {
    this.count(sid, (o) => o.type === "do" && o.deed === deed, times);
  }

  onKill(kind: QuestMonster, sids: string[]) {
    for (const sid of sids) this.count(sid, (o) => o.type === "kill" && o.monster === kind, 1);
  }

  /** Every server tick: actions (rolls, jumps, sitting…) count the moment they happen. */
  watch() {
    for (const sid of this.seenSeq.keys()) {
      const p = this.h.player(sid);
      if (!p) continue;
      if (p.actionSeq === this.seenSeq.get(sid)) continue;
      this.seenSeq.set(sid, p.actionSeq);
      const deed = deedOf(p.action);
      if (deed) this.deed(sid, deed);
    }
  }

  /** Once a second: places reached, and the first few steps you take. */
  update() {
    for (const sid of this.seenSeq.keys()) {
      const p = this.h.player(sid);
      const step = this.current(sid);
      if (!p || !step) continue;
      const start = this.startAt.get(sid);
      if (start && (start.map !== p.map || Math.hypot(start.x - p.x, start.y - p.y) > 20)) {
        this.startAt.delete(sid);
        this.deed(sid, "move");
      }
      this.count(sid, (o) => {
        if (o.type !== "visit" || o.map !== p.map) return false;
        const pt = this.h.maps[p.map]?.points.find((x) => x.name === o.place);
        return !!pt && Math.hypot(pt.x - p.x, pt.y - p.y) <= (o.range ?? VISIT_RANGE);
      }, 1);
    }
  }

  private count(sid: string, matches: (o: (typeof SAGA)[number]["objectives"][number]) => boolean, times: number) {
    const j = this.h.journal(sid);
    const step = this.current(sid);
    if (!j?.saga || !step || this.paying.has(sid)) return;
    let changed = false;
    step.objectives.forEach((o, i) => {
      if (!matches(o)) return;
      const have = j.saga!.progress[i] ?? 0;
      const need = sagaNeed(o);
      if (have >= need) return;
      j.saga!.progress[i] = Math.min(need, have + times);
      changed = true;
      this.h.client(sid)?.send("sagaProgress", { id: step.id, text: o.label, have: j.saga!.progress[i], need });
    });
    if (!changed) return;
    this.h.touch(sid);
    if (step.objectives.every((o, i) => (j.saga!.progress[i] ?? 0) >= sagaNeed(o))) void this.finish(sid);
    else this.send(sid);
  }

  /** Every task done: pay (one logged exchange) and move on to the next step. */
  private async finish(sid: string) {
    const j = this.h.journal(sid);
    const account = this.h.account(sid);
    const step = this.current(sid);
    if (!j?.saga || !account || !step || this.paying.has(sid)) return;
    this.paying.add(sid);
    try {
      const reward = step.reward;
      if (reward && (reward.coins || reward.items?.length)) {
        const store = getAccountStore();
        let res = await store.exchange(account.id, { give: reward.items?.length ? reward.items : undefined, coins: reward.coins, reason: `saga:${step.id}` });
        // Bags full: the coins still come (the items can't), and you're told.
        if (res === "full") {
          res = await store.exchange(account.id, { coins: reward.coins, reason: `saga:${step.id}` });
          this.h.client(sid)?.send("notice", { text: "Your bags were full, so the gift stayed behind — but the coin is yours." });
        }
      }
      // Still on that step? (It can't be paid twice: `paying` guards it.)
      if (SAGA[j.saga.step]?.id === step.id) {
        const next = j.saga.step + 1;
        j.saga = { step: next, progress: this.zeros(next) };
        this.h.touch(sid);
      }
      const client = this.h.client(sid);
      if (client) {
        client.send("sagaStep", { id: SAGA[j.saga.step]?.id ?? null, finished: step.id, reward: step.reward ?? null });
        this.h.stepChanged?.(sid);
        client.send("sound", { name: "jingleQuest" });
        await this.h.sendWallet(client);
        await this.h.refreshInventory(sid);
      }
    } finally {
      this.paying.delete(sid);
    }
    this.send(sid);
  }

  /** The tracker's main-story line for this player. */
  view(sid: string): SagaView | null {
    const s = this.h.journal(sid)?.saga;
    if (!s) return null;
    const step = SAGA[s.step];
    const last = SAGA[SAGA.length - 1]!;
    if (!step)
      return { index: SAGA.length, total: SAGA.length, id: last.id, chapter: last.chapter, title: "To be continued…", text: "Ashmaw is waking. The next chapter of the story is being written — keep living your life in the Vale until then.", objectives: [], finished: true };
    return {
      index: s.step,
      total: SAGA.length,
      id: step.id,
      chapter: step.chapter,
      title: step.title,
      text: step.text,
      hint: step.hint,
      objectives: step.objectives.map((o, i) => ({ text: o.label, have: s.progress[i] ?? 0, need: sagaNeed(o) })),
      finished: false,
    };
  }

  send(sid: string) {
    const v = this.view(sid);
    if (v) this.h.client(sid)?.send("saga", v);
  }

  private zeros(step: number) {
    return (SAGA[step]?.objectives ?? []).map(() => 0);
  }
}

export { SAGA_BY_ID };
