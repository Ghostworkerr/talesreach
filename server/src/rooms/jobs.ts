import type { Client } from "@colyseus/core";
import {
  JOBS, JOB_DAILY_CAP, JOB_RESULT_MS, MIN_ANSWER_MS, RANK_NAMES, rankOf, rankPay,
  type ClientMessage, type JobId, type JobTask,
} from "@talesreach/shared";
import { getAccountStore } from "../services.js";
import type { Account } from "../db/store.js";
import { makeTask, type GeneratedTask } from "../world/jobs.js";
import { dayStart } from "./vendor.js";

export interface JobHooks {
  account(sessionId: string): Account | undefined;
  client(sessionId: string): Client | undefined;
  reject(client: Client, reason: string): void;
  nearNpc(client: Client, npc: string): boolean;
  /** Keep the NPC standing still while you work for them. */
  holdNpc?(npc: string, ms: number): void;
  practise(sessionId: string, skill: string, amount: number): void;
  sendWallet(client: Client): Promise<unknown>;
  /** Busy with something else (downed, trading, crafting...)? */
  busy(sessionId: string): boolean;
  notifyNear(sessionId: string, type: string, msg: unknown): void;
  random?: () => number;
  now?: () => number;
  /** A paid shift raises standing (task 3.3). */
  deed?(sessionId: string, deed: `job:${JobId}`): void;
}

interface Shift {
  job: JobId;
  n: number;
  good: number;
  task: GeneratedTask;
  sentAt: number;
  deadline: number;
  /** Time the client spends showing the last result before this task appears. */
  shown: number;
  /** Paid shifts before this one (for rank). */
  before: number;
  /** Coins already earned from this job today. */
  earnedToday: number;
}

/** A small allowance for the trip across the internet. */
const LATENCY_GRACE_MS = 600;

/**
 * NPC jobs (task 3.2): short shifts of a tapping game. The server writes every task, keeps the
 * right answer to itself, times each answer, and pays wages (capped per day) at the end.
 */
export class Jobs {
  private readonly shifts = new Map<string, Shift>();
  private readonly starting = new Set<string>();
  private readonly random: () => number;
  private readonly now: () => number;

  constructor(private readonly h: JobHooks) {
    this.random = h.random ?? Math.random;
    this.now = h.now ?? Date.now;
  }

  /** Conversation options: each NPC offers its job. */
  npcOptions(npc: string): { id: string; label: string }[] {
    return (Object.entries(JOBS) as [JobId, (typeof JOBS)[JobId]][]).filter(([, j]) => j.npc === npc).map(([id, j]) => ({ id: `job:${id}`, label: `💼 ${j.offer}` }));
  }

  isWorking(sid: string): boolean {
    return this.shifts.has(sid);
  }

  async start(client: Client, msg: ClientMessage<"jobStart">) {
    const sid = client.sessionId;
    const account = this.h.account(sid);
    const job = JOBS[msg.job];
    if (!account) return;
    if (this.shifts.has(sid) || this.starting.has(sid)) return this.h.reject(client, "already working");
    if (!this.h.nearNpc(client, job.npc)) return this.h.reject(client, "too far");
    if (this.h.busy(sid)) return this.h.reject(client, "busy");
    this.starting.add(sid);
    try {
      const store = getAccountStore();
      const now = this.now();
      const earnedToday = await store.earnings(account.id, `wage:${msg.job}`, dayStart(now));
      if (earnedToday >= JOB_DAILY_CAP) return this.h.reject(client, "worked enough today");
      const before = await store.countLog(account.id, `wage:${msg.job}`);
      const shift: Shift = { job: msg.job, n: 0, good: 0, task: { prompt: "", choices: [], answer: 0 }, sentAt: 0, deadline: 0, shown: 0, before, earnedToday };
      this.shifts.set(sid, shift);
      this.h.holdNpc?.(job.npc, 3000);
      client.send("jobStarted", { job: msg.job, name: job.name, rank: rankOf(before), rankName: RANK_NAMES[rankOf(before)], of: job.tasks });
      this.next(sid, shift);
    } finally {
      this.starting.delete(sid);
    }
  }

  answer(client: Client, msg: ClientMessage<"jobAnswer">) {
    const sid = client.sessionId;
    const shift = this.shifts.get(sid);
    if (!shift) return this.h.reject(client, "not working");
    if (msg.n !== shift.n) return this.h.reject(client, "wrong task");
    const now = this.now();
    const elapsed = now - shift.sentAt - shift.shown;
    // Too quick to be a person, too late, or simply the wrong pick: no wage for this one.
    const right = msg.choice === shift.task.answer && elapsed >= MIN_ANSWER_MS && now <= shift.deadline + LATENCY_GRACE_MS;
    this.score(sid, shift, right, false);
  }

  quit(client: Client) {
    const shift = this.shifts.get(client.sessionId);
    if (!shift) return;
    void this.finish(client.sessionId, shift, true);
  }

  /** Someone left: the shift ends unpaid. */
  leave(sid: string) {
    this.shifts.delete(sid);
  }

  /** Twice a second: time out slow answers; stop the shift if you walk away from the NPC. */
  update() {
    const now = this.now();
    for (const [sid, shift] of this.shifts) {
      const client = this.h.client(sid);
      if (!client) {
        this.shifts.delete(sid);
        continue;
      }
      this.h.holdNpc?.(JOBS[shift.job].npc, 3000);
      if (!this.h.nearNpc(client, JOBS[shift.job].npc)) {
        client.send("notice", { text: "You wandered off — the shift's over." });
        void this.finish(sid, shift, true);
        continue;
      }
      if (now > shift.deadline + LATENCY_GRACE_MS) this.score(sid, shift, false, true);
    }
  }

  private score(sid: string, shift: Shift, right: boolean, timeout: boolean) {
    const job = JOBS[shift.job];
    if (right) {
      shift.good += 1;
      this.h.practise(sid, job.skill, job.xp);
    }
    this.h.client(sid)?.send("jobResult", { n: shift.n, right, answer: shift.task.answer, timeout });
    if (right) this.h.notifyNear(sid, "jobBeat", { id: sid, job: shift.job });
    if (shift.n >= job.tasks) void this.finish(sid, shift, false);
    else this.next(sid, shift);
  }

  private next(sid: string, shift: Shift) {
    const job = JOBS[shift.job];
    shift.n += 1;
    shift.task = makeTask(shift.job, shift.n, this.random);
    shift.sentAt = this.now();
    // From the second task on, the client first shows how the last answer went.
    shift.shown = shift.n > 1 ? JOB_RESULT_MS : 0;
    shift.deadline = shift.sentAt + shift.shown + job.taskMs;
    const view: JobTask = { job: shift.job, n: shift.n, of: job.tasks, prompt: shift.task.prompt, choices: shift.task.choices, ms: job.taskMs };
    this.h.client(sid)?.send("jobTask", view);
  }

  private async finish(sid: string, shift: Shift, early: boolean) {
    if (this.shifts.get(sid) !== shift) return;
    this.shifts.delete(sid);
    const client = this.h.client(sid);
    const account = this.h.account(sid);
    if (!client || !account) return;
    const job = JOBS[shift.job];
    const rank = rankOf(shift.before);
    const earned = Math.round(shift.good * job.pay * rankPay(rank));
    const pay = Math.max(0, Math.min(earned, JOB_DAILY_CAP - shift.earnedToday));
    let paid = 0;
    if (pay > 0) paid = (await getAccountStore().reward(account.id, pay, `wage:${shift.job}`)) === null ? 0 : pay;
    const shifts = shift.before + (paid > 0 ? 1 : 0);
    const newRank = rankOf(shifts);
    client.send("jobDone", {
      job: shift.job, name: job.name, good: shift.good, of: job.tasks, pay: paid, early,
      capped: paid < earned, rank: newRank, rankName: RANK_NAMES[newRank], promoted: newRank > rank,
    });
    if (paid > 0) {
      this.h.deed?.(sid, `job:${shift.job}`);
      client.send("sound", { name: "coins" });
      void this.h.sendWallet(client);
    }
    if (newRank > rank) this.h.notifyNear(sid, "jobPromoted", { id: sid, rankName: RANK_NAMES[newRank] });
  }
}
