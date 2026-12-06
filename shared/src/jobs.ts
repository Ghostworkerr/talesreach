import { z } from "zod";
import type { SkillId } from "./skills.js";

/**
 * NPC jobs (task 3.2): work a short shift for an NPC. Each shift is a quick tapping game — the
 * server shows what's needed and four choices; you pick the right one before time runs out.
 * Good answers earn wages (paid at the end of the shift), practise a skill, and every few shifts
 * you're promoted, which raises your pay. Wages per job are capped each day.
 */
export const JOB_IDS = ["inn_server", "stablehand", "scribe"] as const;
export type JobId = (typeof JOB_IDS)[number];

export interface JobDef {
  name: string;
  /** NPC who hires you (an NPC id). */
  npc: string;
  /** What the NPC calls it in conversation. */
  offer: string;
  skill: SkillId;
  /** Coins per good answer before promotions. */
  pay: number;
  /** Answers in one shift. */
  tasks: number;
  /** Time for each answer. */
  taskMs: number;
  /** Practice per good answer. */
  xp: number;
}

export const JOBS: Record<JobId, JobDef> = {
  inn_server: { name: "Serving tables", npc: "server", offer: "Help me serve tables? (job)", skill: "persuasion", pay: 2, tasks: 8, taskMs: 5000, xp: 3 },
  stablehand: { name: "Minding the horses", npc: "innkeeper", offer: "Any work in the stables? (job)", skill: "husbandry", pay: 2, tasks: 8, taskMs: 5000, xp: 3 },
  scribe: { name: "Copying notices", npc: "trader", offer: "Need anything written up? (job)", skill: "trading", pay: 3, tasks: 6, taskMs: 6000, xp: 4 },
};

/** Promotions: every this many finished shifts of a job lifts your rank (up to 3). */
export const SHIFTS_PER_RANK = 5;
export const RANK_NAMES = ["Apprentice", "Hand", "Senior hand", "Master"] as const;
export const rankOf = (shifts: number) => Math.min(3, Math.floor(shifts / SHIFTS_PER_RANK));
/** Pay rises a quarter with each rank. */
export const rankPay = (rank: number) => 1 + 0.25 * rank;
/** Most coins one character can earn from one job in a day. */
export const JOB_DAILY_CAP = 60;
/** You must be this close to the NPC to start (and stay near while working). */
export const JOB_RANGE = 60;
/** Answers faster than this aren't human: they count as wrong. */
export const MIN_ANSWER_MS = 200;
/** After each answer, how long right/wrong shows before the next task (added to its time). */
export const JOB_RESULT_MS = 600;

export interface JobTask {
  job: JobId;
  /** Which answer of the shift this is (1-based). */
  n: number;
  of: number;
  prompt: string;
  choices: string[];
  ms: number;
}

/** "jobStart": begin a shift for that job (standing by the NPC who offers it). */
export const JobStartMessage = z.object({ job: z.enum(JOB_IDS) }).strict();
/** "jobAnswer": your pick for task `n`. */
export const JobAnswerMessage = z.object({ n: z.number().int().min(1).max(50), choice: z.number().int().min(0).max(3) }).strict();
/** "jobQuit": stop the shift early (you're paid for what you did). */
export const JobQuitMessage = z.object({}).strict();
