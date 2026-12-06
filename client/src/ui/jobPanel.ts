import type { Room } from "@colyseus/sdk";
import { JOBS, JOB_RESULT_MS, type JobId, type JobTask } from "@talesreach/shared";
import { audio } from "../audio";

interface Host {
  toast(text: string): void;
  /** Little animations on a character: a good answer, a promotion. */
  cheer(sessionId: string, kind: "beat" | "promoted"): void;
}

interface JobDone {
  job: JobId;
  name: string;
  good: number;
  of: number;
  pay: number;
  early: boolean;
  capped: boolean;
  rankName: string;
  promoted: boolean;
}

/** Friendly words for job refusals. */
const REFUSALS: Record<string, string> = {
  "worked enough today": "You've earned all you can from this job today — come back tomorrow.",
  "already working": "You're already on a shift.",
  "not working": "You're not on a shift.",
};

/**
 * NPC jobs on screen (task 3.2): a short shift is a tapping game. The server sends each task
 * (what's needed and four choices) and a time limit; you tap one. The bar runs down while you
 * think, right/wrong flashes, and at the end you see your wages and any promotion.
 * Only your pick goes to the server — it knows the right answer and decides the pay.
 */
export class JobPanel {
  private readonly panel: HTMLElement;
  private task: JobTask | null = null;
  private answered = false;
  private title = "";
  private rank = "";
  private timer = 0;
  private next = 0;
  /** Asked for a shift and waiting for the answer (so "too far" is about the job). */
  private asking = 0;

  constructor(
    root: HTMLElement,
    private readonly room: Room,
    private readonly host: Host,
  ) {
    this.panel = document.createElement("div");
    this.panel.className = "panel job-panel";
    this.panel.setAttribute("role", "dialog");
    this.panel.setAttribute("aria-label", "Job");
    this.panel.hidden = true;
    root.append(this.panel);
    room.onMessage("jobStarted", (m: { job: JobId; name: string; rankName: string; of: number }) => {
      this.asking = 0;
      this.title = m.name;
      this.rank = m.rankName;
      this.panel.hidden = false;
      audio.play("open", { volume: 0.4 });
      this.panel.animate([{ opacity: 0, transform: "translateY(10px) scale(0.96)" }, { opacity: 1, transform: "none" }], { duration: 200, easing: "ease-out" });
    });
    room.onMessage("jobTask", (t: JobTask) => {
      // Let the last result show for a moment first (the server allows for this pause).
      if (t.n > 1) this.next = window.setTimeout(() => this.showTask(t), JOB_RESULT_MS);
      else this.showTask(t);
    });
    room.onMessage("jobResult", (m: { n: number; right: boolean; answer: number; timeout: boolean }) => this.showResult(m));
    room.onMessage("jobDone", (m: JobDone) => {
      if (m.early) this.done(m);
      else window.setTimeout(() => this.done(m), JOB_RESULT_MS);
    });
    room.onMessage("jobBeat", (m: { id: string }) => this.host.cheer(m.id, "beat"));
    room.onMessage("jobPromoted", (m: { id: string }) => this.host.cheer(m.id, "promoted"));
    room.onMessage("rejected", (m: { reason: string }) => {
      const asked = Date.now() - this.asking < 3000;
      const text = REFUSALS[m.reason] ?? (asked && m.reason === "too far" ? "Stand right beside them to start work." : asked && m.reason === "busy" ? "Finish what you're doing first." : undefined);
      if (text) this.host.toast(text);
      if (asked) this.asking = 0;
    });
  }

  /** Ask the server for a shift (from the NPC's conversation). */
  start(job: JobId) {
    this.asking = Date.now();
    this.room.send("jobStart", { job });
  }

  private showTask(t: JobTask) {
    this.task = t;
    this.answered = false;
    const job = JOBS[t.job];
    this.panel.innerHTML = `
      <div class="head"><h2>💼 ${this.title || job.name}</h2><span class="rank">${this.rank}</span><button type="button" class="close quit" aria-label="Stop working">✕</button></div>
      <p class="count">Task ${t.n} of ${t.of}</p>
      <p class="prompt">${escapeHtml(t.prompt)}</p>
      <div class="timebar"><span></span></div>
      <div class="choices">${t.choices.map((c, i) => `<button type="button" class="btn choice" data-i="${i}">${escapeHtml(c)}</button>`).join("")}</div>`;
    this.panel.querySelector(".quit")!.addEventListener("click", () => {
      audio.play("close", { volume: 0.4 });
      this.room.send("jobQuit", {});
    });
    this.panel.querySelectorAll<HTMLButtonElement>(".choice").forEach((b) =>
      b.addEventListener("click", () => {
        if (this.answered || !this.task) return;
        this.answered = true;
        audio.play("click", { volume: 0.5 });
        b.classList.add("picked");
        this.room.send("jobAnswer", { n: this.task.n, choice: Number(b.dataset.i) });
      }),
    );
    // The new task slides in; the time bar drains.
    this.panel.querySelector(".prompt")!.animate([{ opacity: 0, transform: "translateX(14px)" }, { opacity: 1, transform: "none" }], { duration: 180, easing: "ease-out" });
    const bar = this.panel.querySelector<HTMLElement>(".timebar span")!;
    bar.animate([{ transform: "scaleX(1)", background: "#7bc46a" }, { transform: "scaleX(0.3)", background: "#e0b84a", offset: 0.7 }, { transform: "scaleX(0)", background: "#d2503c" }], {
      duration: t.ms,
      fill: "forwards",
    });
    window.clearTimeout(this.timer);
  }

  private showResult(m: { n: number; right: boolean; answer: number; timeout: boolean }) {
    if (!this.task || m.n !== this.task.n) return;
    this.answered = true;
    const buttons = this.panel.querySelectorAll<HTMLButtonElement>(".choice");
    buttons.forEach((b) => (b.disabled = true));
    buttons[m.answer]?.classList.add("right");
    const picked = this.panel.querySelector<HTMLButtonElement>(".choice.picked");
    if (!m.right && picked) {
      picked.classList.add("wrong");
      picked.animate([{ transform: "translateX(-4px)" }, { transform: "translateX(4px)" }, { transform: "none" }], { duration: 160, iterations: 2 });
    }
    if (m.right) {
      audio.play("confirm", { volume: 0.45 });
      buttons[m.answer]?.animate([{ transform: "scale(1)" }, { transform: "scale(1.08)" }, { transform: "scale(1)" }], { duration: 220 });
    } else audio.play("error", { volume: 0.3 });
    const note = document.createElement("p");
    note.className = `verdict ${m.right ? "good" : "bad"}`;
    note.textContent = m.right ? "✔ Well done!" : m.timeout ? "⌛ Too slow!" : "✘ Not quite.";
    this.panel.querySelector(".count")?.after(note);
  }

  private done(m: JobDone) {
    window.clearTimeout(this.next);
    this.task = null;
    const lines = [
      `<p class="prompt">${m.good} of ${m.of} done right${m.early ? " (you stopped early)" : ""}.</p>`,
      m.pay > 0 ? `<p class="pay">🪙 ${m.pay} coins earned</p>` : `<p class="note">No wages this time.</p>`,
      m.capped ? `<p class="note">That's all this job pays today — come back tomorrow.</p>` : "",
      m.promoted ? `<p class="promo">⭐ Promoted to ${escapeHtml(m.rankName)}! Your pay goes up.</p>` : `<p class="note">Rank: ${escapeHtml(m.rankName)}</p>`,
    ];
    this.panel.hidden = false;
    this.panel.innerHTML = `
      <div class="head"><h2>💼 ${escapeHtml(m.name)}</h2><button type="button" class="close" aria-label="Close">✕</button></div>
      ${lines.join("")}
      <button type="button" class="btn again">Work another shift</button>`;
    this.panel.querySelector(".close")!.addEventListener("click", () => this.close());
    this.panel.querySelector(".again")!.addEventListener("click", () => {
      audio.play("click", { volume: 0.5 });
      this.start(m.job);
    });
    if (m.promoted) {
      audio.play("jingleWelcome", { volume: 0.5 });
      this.panel.querySelector(".promo")!.animate([{ transform: "scale(0.6)", opacity: 0 }, { transform: "scale(1.12)", opacity: 1 }, { transform: "scale(1)" }], { duration: 450, easing: "ease-out" });
    }
    this.panel.querySelector(".pay")?.animate([{ transform: "translateY(6px)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 300, easing: "ease-out" });
    this.timer = window.setTimeout(() => this.close(), 9000);
  }

  private close() {
    window.clearTimeout(this.timer);
    if (this.task) return;
    this.panel.hidden = true;
    audio.play("close", { volume: 0.4 });
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
