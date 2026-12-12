import { isTouchDevice } from "../display";
import type { Room } from "@colyseus/sdk";
import { ITEMS, QUEST_BY_ID, SKILL_NAMES, isBagPlace, objectiveText, type BoardEntry, type ItemView, type QuestView, type Reward, type SagaView, type SkillId } from "@talesreach/shared";
import { audio } from "../audio";

interface Host {
  /** What's in your bags (to count things to bring). */
  items(): ItemView[];
  toast(text: string): void;
}

interface QuestsMsg {
  active: QuestView[];
  done: number;
  offers: string[];
  ready: string[];
}

interface BoardMsg {
  jobs: BoardEntry[];
  bounties: BoardEntry[];
  refreshAt: number;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** "🪙 30 · 🍞×2 · Hunting +20" */
export function rewardText(r: Reward): string {
  const parts = [`🪙 ${r.coins}`];
  for (const it of r.items ?? []) parts.push(`${ITEMS[it.def]?.icon ?? ""}${it.qty > 1 ? `×${it.qty}` : ""} ${ITEMS[it.def]?.name ?? it.def}`);
  if (r.xp) parts.push(`${SKILL_NAMES[r.xp.skill as SkillId] ?? r.xp.skill} practice`);
  return parts.join(" · ");
}

/**
 * Quests on screen (task 2.10): the 📖 quest log (Q), a small tracker, the quest board's notices,
 * quest offers from NPCs, and the banners when you take or finish one. Only asks — the server
 * checks everything and pays.
 */
export class QuestPanel {
  private readonly button: HTMLButtonElement;
  private readonly log: HTMLElement;
  private readonly boardEl: HTMLElement;
  private readonly tracker: HTMLElement;
  private quests: QuestsMsg = { active: [], done: 0, offers: [], ready: [] };
  private board: BoardMsg | null = null;
  private boardTab: "jobs" | "bounties" = "jobs";
  private logOpen = false;
  private offerBox: HTMLElement | null = null;
  /** The quest the arrow follows (remembered on this device; the arrow is optional). */
  private following: string | null = localStorage.getItem("talesreach.follow");
  private told = false;
  /** The main story, always shown at the top of the tracker. */
  private saga: SagaView | null = null;
  /** Folded small (tap the chevron) so it doesn't cover the world on a phone. */
  private folded = localStorage.getItem("talesreach.trackerFolded") === "1";

  constructor(
    private readonly root: HTMLElement,
    private readonly room: Room,
    private readonly host: Host,
  ) {
    this.button = document.createElement("button");
    this.button.type = "button";
    this.button.className = "btn square icon-btn quest-btn";
    this.button.textContent = "📖";
    this.button.setAttribute("aria-label", "Quests (Q)");
    this.button.title = "Quests (Q)";
    this.button.addEventListener("click", () => this.toggleLog());
    this.log = this.panel("quest-log", "Quests");
    this.boardEl = this.panel("board-panel", "Quest board");
    this.tracker = document.createElement("div");
    this.tracker.className = "quest-tracker";
    this.tracker.hidden = true;
    this.tracker.addEventListener("click", (e) => {
      const t = e.target as HTMLElement;
      if (t.closest("[data-fold]")) {
        this.folded = !this.folded;
        localStorage.setItem("talesreach.trackerFolded", this.folded ? "1" : "0");
        this.renderTracker();
        return;
      }
      if (t.closest("[data-skip]")) {
        const b = t.closest<HTMLElement>("[data-skip]")!;
        if (b.dataset.sure) room.send("sagaSkip", {});
        else {
          b.dataset.sure = "1";
          b.textContent = "Skip lessons? Tap again";
        }
        return;
      }
      this.toggleLog();
    });
    root.append(this.button, this.tracker, this.log, this.boardEl);

    room.onMessage("rejected", (m: { reason: string }) => {
      if (m.reason === "not finished") this.host.toast?.("Not done yet — check the quest log (📜) for what's left.");
    });
    room.onMessage("quests", (m: QuestsMsg) => {
      this.quests = m;
      if (this.following && !m.active.some((q) => q.id === this.following)) this.follow(null, false);
      else if (!this.told && this.following) {
        this.told = true;
        room.send("questTrack", { id: this.following });
      }
      this.renderTracker();
      if (this.logOpen) this.renderLog();
    });
    room.onMessage("saga", (m: SagaView) => {
      this.saga = m;
      this.renderTracker();
      if (this.logOpen) this.renderLog();
    });
    room.onMessage("sagaProgress", (m: { text: string; have: number; need: number }) => {
      host.toast(`${m.text}${m.need > 1 ? `: ${m.have}/${m.need}` : ""}${m.have >= m.need ? " ✔" : ""}`);
      audio.play(m.have >= m.need ? "confirm" : "select", { volume: 0.45 });
      this.tracker.querySelector<HTMLElement>(".tq.main")?.animate([{ transform: "scale(1.05)", background: "rgba(255,225,74,0.35)" }, { transform: "scale(1)" }], { duration: 600, easing: "ease-out" });
    });
    room.onMessage("sagaStep", (m: { id: string | null; finished: string | null; reward?: Reward | null }) => {
      if (m.finished) this.banner("Main story", "Step complete", m.reward ? `<b>${rewardText(m.reward)}</b>` : "", "done");
    });
    room.onMessage("board", (m: BoardMsg) => {
      const first = this.boardEl.hidden;
      this.board = m;
      this.boardEl.hidden = false;
      this.renderBoard();
      if (first) {
        audio.play("page", { volume: 0.5 });
        this.boardEl.animate([{ opacity: 0, transform: "translate(-50%, -8px) rotate(-1deg)" }, { opacity: 1, transform: "translate(-50%, 0)" }], { duration: 200, easing: "ease-out" });
      }
    });
    room.onMessage("questAccepted", (m: { title: string; kind: string }) => this.banner(m.kind === "bounty" ? "Bounty taken" : "New quest", m.title, "", "accept"));
    room.onMessage("questProgress", (m: { id: string; text: string; have: number; need: number }) => {
      host.toast(`${m.text}: ${m.have}/${m.need}${m.have >= m.need ? " ✔" : ""}`);
      audio.play(m.have >= m.need ? "confirm" : "select", { volume: 0.45 });
      const row = this.tracker.querySelector<HTMLElement>(`[data-q="${CSS.escape(m.id)}"]`);
      row?.animate([{ transform: "scale(1.08)", background: "rgba(255,225,74,0.35)" }, { transform: "scale(1)", background: "transparent" }], { duration: 600, easing: "ease-out" });
    });
    room.onMessage("questDone", (m: { title: string; giver: string; thanks: string; reward: Reward }) => {
      this.banner("Quest complete!", m.title, `${m.giver ? `${m.giver}: ` : ""}“${m.thanks}”<br><b>${rewardText(m.reward)}</b>`, "done");
    });
    // Bags changed: "bring" counts change.
    room.onMessage("inventory", () =>
      setTimeout(() => {
        this.renderTracker();
        if (this.logOpen) this.renderLog();
      }, 0),
    );
    document.addEventListener("keydown", (e) => {
      const a = document.activeElement;
      if (a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA")) return;
      if (e.key === "q" || e.key === "Q") this.toggleLog();
      if (e.key === "Escape") {
        if (this.logOpen) this.toggleLog();
        if (!this.boardEl.hidden) this.closeBoard();
        this.closeOffer();
      }
    });
  }

  /** NPC ids with a new quest ("!") and with one to hand in ("?"). */
  markers(): { offers: string[]; ready: string[] } {
    // "Bring" quests are ready when your bags hold enough.
    const ready = new Set(this.quests.ready);
    for (const q of this.quests.active) if (q.giver !== "board" && this.complete(q)) ready.add(q.giver);
    return { offers: this.quests.offers, ready: [...ready] };
  }

  private panel(cls: string, label: string) {
    const p = document.createElement("div");
    p.className = `panel ${cls}`;
    p.setAttribute("role", "dialog");
    p.setAttribute("aria-label", label);
    p.hidden = true;
    return p;
  }

  private have(def: string): number {
    return this.host
      .items()
      .filter((i) => i.def === def && isBagPlace(i.place))
      .reduce((n, i) => n + i.qty, 0);
  }

  private count(o: QuestView["objectives"][number]): number {
    return Math.min(o.need, o.def ? this.have(o.def) : o.have);
  }

  private complete(q: QuestView): boolean {
    return q.objectives.every((o) => this.count(o) >= o.need);
  }

  // ---------- tracker ----------
  /** The hint for this device: "PC words | phone words". */
  private hint(h: string): string {
    const [pc, phone] = h.split(" | ");
    return (isTouchDevice() ? (phone ?? pc) : pc) ?? "";
  }

  private renderTracker() {
    const list = this.quests.active.slice(0, this.folded ? 0 : 3);
    const g = this.saga;
    this.tracker.hidden = !g && list.length === 0;
    this.tracker.classList.toggle("folded", this.folded);
    const fold = `<button type="button" class="fold" data-fold="1" aria-label="${this.folded ? "Show quests" : "Fold quests"}">${this.folded ? "▾" : "▴"}</button>`;
    let main = "";
    if (g) {
      const next = g.objectives.find((o) => o.have < o.need);
      const lines = this.folded
        ? next ? `<span>${esc(next.text)}${next.need > 1 ? ` ${next.have}/${next.need}` : ""}</span>` : ""
        : g.objectives.map((o) => `<span class="${o.have >= o.need ? "ok" : ""}">${o.have >= o.need ? "✔" : "◻"} ${esc(o.text)}${o.need > 1 ? ` ${o.have}/${o.need}` : ""}</span>`).join("");
      const hint = g.hint && !this.folded ? `<span class="hint">💡 ${esc(this.hint(g.hint))}</span>` : "";
      const skip = g.chapter === "Prologue" && !this.folded ? `<button type="button" class="skip" data-skip="1">Skip lessons</button>` : "";
      main = `<div class="tq main ${this.following ? "" : "following"}"><small>⭐ ${esc(g.chapter)}${fold}</small><b>${esc(g.title)}</b>${lines}${hint}${skip}</div>`;
    }
    this.tracker.innerHTML = main + (list.length ? `<small class="side">Side quests</small>` : "") + list
      .map((q) => {
        const done = this.complete(q);
        const lines = q.objectives.map((o) => `<span class="${this.count(o) >= o.need ? "ok" : ""}">${esc(o.text)} ${o.need > 1 ? `${this.count(o)}/${o.need}` : this.count(o) >= o.need ? "✔" : ""}</span>`).join("");
        return `<div class="tq ${done ? "done" : ""} ${q.id === this.following ? "following" : ""}" data-q="${esc(q.id)}"><b>${done ? "✅" : q.kind === "bounty" ? "🎯" : "📜"} ${esc(q.title)}</b>${done ? `<span class="ok">Return to ${esc(q.giverName)}</span>` : lines}</div>`;
      })
      .join("");
  }

  /** Follow a quest with the arrow (or stop). */
  follow(id: string | null, tell: boolean) {
    this.following = id;
    if (id) localStorage.setItem("talesreach.follow", id);
    else localStorage.removeItem("talesreach.follow");
    if (tell) this.room.send("questTrack", { id });
    this.renderTracker();
    if (this.logOpen) this.renderLog();
  }

  // ---------- quest log ----------
  toggleLog() {
    this.logOpen = !this.logOpen;
    this.log.hidden = !this.logOpen;
    audio.play(this.logOpen ? "open" : "close", { volume: 0.4 });
    if (this.logOpen) {
      this.room.send("questLog", {});
      this.renderLog();
      this.log.animate([{ opacity: 0, transform: "translateY(-6px)" }, { opacity: 1, transform: "none" }], { duration: 160, easing: "ease-out" });
    }
  }

  private renderLog() {
    const body = this.quests.active.length
      ? this.quests.active
          .map((q) => {
            const done = this.complete(q);
            return `<div class="quest ${done ? "done" : ""}">
              <div class="qhead"><b>${q.kind === "bounty" ? "🎯" : q.kind === "job" ? "📌" : "📜"} ${esc(q.title)}</b><span class="note">${esc(q.giverName)}</span></div>
              <p class="qtext">${esc(q.text)}</p>
              <ul>${q.objectives.map((o) => `<li class="${this.count(o) >= o.need ? "ok" : ""}">${this.count(o) >= o.need ? "✔" : "◻"} ${esc(o.text)}${o.need > 1 ? ` — ${this.count(o)}/${o.need}` : ""}</li>`).join("")}</ul>
              <div class="qfoot"><span class="reward">${rewardText(q.reward)}</span><span><button type="button" class="btn small follow ${q.id === this.following ? "on" : ""}" data-follow="${esc(q.id)}" aria-pressed="${q.id === this.following}">📍 ${q.id === this.following ? "Following" : "Follow"}</button> <button type="button" class="btn small" data-drop="${esc(q.id)}">Give up</button></span></div>
              ${done ? `<p class="ok">Done! Go back to ${esc(q.giverName)} to hand it in.</p>` : ""}
            </div>`;
          })
          .join("")
      : `<p class="note">No quests yet. Talk to people with a <b>!</b> over their heads, or read the quest board on the market square.</p>`;
    const g = this.saga;
    const story = g
      ? `<div class="quest main-story">
          <div class="qhead"><b>⭐ ${esc(g.title)}</b><span class="note">${esc(g.chapter)}${g.finished ? "" : ` · step ${g.index + 1} of ${g.total}`}</span></div>
          <p class="qtext">${esc(g.text)}</p>
          ${g.hint ? `<p class="note">💡 ${esc(this.hint(g.hint))}</p>` : ""}
          <ul>${g.objectives.map((o) => `<li class="${o.have >= o.need ? "ok" : ""}">${o.have >= o.need ? "✔" : "◻"} ${esc(o.text)}${o.need > 1 ? ` — ${o.have}/${o.need}` : ""}</li>`).join("")}</ul>
          <p class="note">The gold arrow follows the main story unless you follow a side quest.</p>
        </div>`
      : "";
    this.log.innerHTML = `
      <div class="head"><h2>📖 Quests</h2><button type="button" class="close" aria-label="Close">✕</button></div>
      ${story}<h3 class="side-head">Side quests</h3>
      ${body}
      <p class="note">Finished: ${this.quests.done} · You can carry 5 at once.</p>`;
    this.log.querySelector(".close")!.addEventListener("click", () => this.toggleLog());
    this.log.querySelectorAll<HTMLButtonElement>("[data-follow]").forEach((b) =>
      b.addEventListener("click", () => {
        const id = b.dataset.follow!;
        this.follow(this.following === id ? null : id, true);
        audio.play(this.following ? "page" : "close", { volume: 0.4 });
        this.host.toast(this.following ? "📍 The gold arrow will show you the way." : "Arrow off.");
      }),
    );
    this.log.querySelectorAll<HTMLButtonElement>("[data-drop]").forEach((b) =>
      b.addEventListener("click", () => {
        if (b.dataset.sure) {
          this.room.send("questAbandon", { id: b.dataset.drop! });
          audio.play("close", { volume: 0.4 });
        } else {
          b.dataset.sure = "1";
          b.textContent = "Sure?";
        }
      }),
    );
  }

  // ---------- the board ----------
  private closeBoard() {
    this.board = null;
    this.boardEl.hidden = true;
    audio.play("close", { volume: 0.4 });
  }

  private renderBoard() {
    const b = this.board;
    if (!b) return;
    const list = this.boardTab === "jobs" ? b.jobs : b.bounties;
    const now = Date.now();
    const rows = list.length
      ? list
          .map((e) => {
            const wait = e.waitUntil && e.waitUntil > now ? Math.ceil((e.waitUntil - now) / 3_600_000) : 0;
            const btn = e.taken ? `<button type="button" class="btn small" disabled>Taken ✔</button>` : wait ? `<button type="button" class="btn small" disabled>Back in ${wait}h</button>` : `<button type="button" class="btn small" data-take="${esc(e.id)}">Take</button>`;
            return `<div class="notice ${e.kind}"><b>${e.kind === "bounty" ? "🎯 " : ""}${esc(e.title)}</b><p>${esc(e.text)}</p>
              <div class="qfoot"><span class="reward">${rewardText(e.reward)}</span>${btn}</div></div>`;
          })
          .join("")
      : `<p class="note">${this.boardTab === "jobs" ? "No jobs right now — the town is quiet. New notices go up every 20 minutes." : "No bounties posted."}</p>`;
    this.boardEl.innerHTML = `
      <div class="head"><h2>📌 Quest board</h2><button type="button" class="close" aria-label="Close">✕</button></div>
      <div class="tabs" role="tablist">
        <button type="button" role="tab" class="tab ${this.boardTab === "jobs" ? "on" : ""}" data-tab="jobs">Jobs</button>
        <button type="button" role="tab" class="tab ${this.boardTab === "bounties" ? "on" : ""}" data-tab="bounties">Bounties</button>
        <button type="button" role="tab" class="tab" data-wanted="1">🪧 Most Wanted</button>
      </div>
      <div class="notices">${rows}</div>
      <p class="note">Hand finished jobs and bounties in here.${this.turnInHere()}</p>`;
    this.boardEl.querySelector(".close")!.addEventListener("click", () => this.closeBoard());
    // The Most Wanted list, bounties and pardons (task 3.4) open in their own panel.
    this.boardEl.querySelector("[data-wanted]")?.addEventListener("click", () => {
      audio.play("page", { volume: 0.4 });
      this.room.send("mostWanted", {});
      this.closeBoard();
    });
    this.boardEl.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((t) =>
      t.addEventListener("click", () => {
        this.boardTab = t.dataset.tab as "jobs" | "bounties";
        audio.play("select", { volume: 0.35 });
        this.renderBoard();
      }),
    );
    this.boardEl.querySelectorAll<HTMLButtonElement>("[data-take]").forEach((t) =>
      t.addEventListener("click", () => {
        this.room.send("questAccept", { id: t.dataset.take! });
        t.closest(".notice")?.animate([{ transform: "rotate(0)" }, { transform: "rotate(-3deg) scale(0.96)" }, { transform: "rotate(0)" }], { duration: 260 });
      }),
    );
    this.boardEl.querySelectorAll<HTMLButtonElement>("[data-turnin]").forEach((t) =>
      t.addEventListener("click", () => this.room.send("questTurnIn", { id: t.dataset.turnin! })),
    );
  }

  /** Hand-in buttons for board quests you've finished. */
  private turnInHere(): string {
    const ready = this.quests.active.filter((q) => q.giver === "board" && this.complete(q));
    return ready.map((q) => ` <button type="button" class="btn small" data-turnin="${esc(q.id)}">✅ Hand in: ${esc(q.title)}</button>`).join("");
  }

  // ---------- NPC offers ----------
  /** An NPC offers a story quest: show what it asks and pays; "Accept" asks the server. */
  offer(id: string, speaker: string) {
    const q = QUEST_BY_ID[id];
    if (!q) return;
    this.closeOffer();
    const box = document.createElement("div");
    box.className = "dialog panel quest-offer";
    box.setAttribute("role", "dialog");
    box.innerHTML = `<span class="speaker">${esc(speaker)} — ${esc(q.title)}</span>
      <p class="line">${esc(q.intro)}</p>
      <ul>${q.objectives.map((o) => `<li>◻ ${esc(objectiveText(o, (d) => ITEMS[d]?.name ?? d))}${o.type !== "visit" && o.count > 1 ? ` ×${o.count}` : ""}</li>`).join("")}</ul>
      <p class="reward">Reward: ${rewardText(q.reward)}</p>
      <div class="options"><button type="button" class="btn" data-a="yes">Accept</button><button type="button" class="btn" data-a="no">Not now</button></div>`;
    box.querySelector('[data-a="yes"]')!.addEventListener("click", () => {
      this.room.send("questAccept", { id });
      this.closeOffer();
    });
    box.querySelector('[data-a="no"]')!.addEventListener("click", () => this.closeOffer());
    this.root.append(box);
    this.offerBox = box;
    audio.play("page", { volume: 0.4 });
    box.animate([{ opacity: 0, transform: "translateX(-50%) scaleY(0.6)" }, { opacity: 1, transform: "translateX(-50%) scaleY(1)" }], { duration: 220, easing: "ease-out" });
    (box.querySelector('[data-a="yes"]') as HTMLButtonElement).focus({ preventScroll: true });
  }

  private closeOffer() {
    this.offerBox?.remove();
    this.offerBox = null;
  }

  // ---------- banners ----------
  /** A scroll unrolls across the top: a new quest, or a finished one with sparkles. */
  private banner(kicker: string, title: string, body: string, kind: "accept" | "done") {
    const b = document.createElement("div");
    b.className = `quest-banner ${kind}`;
    b.innerHTML = `<small>${esc(kicker)}</small><strong>${esc(title)}</strong>${body ? `<p>${body}</p>` : ""}`;
    this.root.append(b);
    if (kind === "done") {
      audio.play("coins", { volume: 0.6 });
      for (let i = 0; i < 18; i++) {
        const s = document.createElement("i");
        s.className = "spark";
        s.textContent = i % 3 ? "✦" : "🪙";
        b.append(s);
        const dx = (Math.random() - 0.5) * 360;
        const dy = -40 - Math.random() * 120;
        s.animate([{ transform: "translate(0,0) scale(0.4)", opacity: 1 }, { transform: `translate(${dx}px, ${dy}px) scale(1.1)`, opacity: 0 }], { duration: 900 + Math.random() * 600, easing: "cubic-bezier(.2,.7,.3,1)", fill: "forwards" });
      }
    } else {
      audio.play("jingleQuest", { volume: 0.35 });
    }
    b.animate([{ transform: "translateX(-50%) scaleX(0.1)", opacity: 0 }, { transform: "translateX(-50%) scaleX(1.04)", opacity: 1, offset: 0.7 }, { transform: "translateX(-50%) scaleX(1)", opacity: 1 }], { duration: 420, easing: "ease-out" });
    const stay = kind === "done" ? 5200 : 2600;
    setTimeout(() => {
      const out = b.animate([{ opacity: 1 }, { opacity: 0, transform: "translateX(-50%) translateY(-12px)" }], { duration: 400, fill: "forwards" });
      out.onfinish = () => b.remove();
    }, stay);
  }
}
