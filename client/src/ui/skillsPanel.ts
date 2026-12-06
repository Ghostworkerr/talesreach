import type { Room } from "@colyseus/sdk";
import {
  MILESTONES,
  SKILL_GROUPS,
  SKILL_NAMES,
  SKILL_TOTAL_CAP,
  WEAPONS,
  levelFromXp,
  levelProgress,
  skillTotal,
  titleText,
  type SkillId,
} from "@talesreach/shared";
import { audio } from "../audio";

interface Sheet {
  xp: Partial<Record<SkillId, number>>;
  title: string;
  titles: string[];
}

/**
 * The skill sheet (📜): every skill with its level and progress, the total against the cap,
 * which special moves each weapon skill unlocks, titles earned from milestones (pick one to
 * show above your name), and a way to let a skill drop to make room under the cap.
 */
export class SkillsPanel {
  private readonly button: HTMLButtonElement;
  private readonly panel: HTMLElement;
  private sheet: Sheet | null = null;
  private open = false;

  constructor(
    private readonly root: HTMLElement,
    private readonly room: Room,
  ) {
    this.button = document.createElement("button");
    this.button.type = "button";
    this.button.className = "btn square icon-btn skills-btn";
    this.button.textContent = "📜";
    this.button.setAttribute("aria-label", "Skills (L)");
    this.button.title = "Skills (L)";
    this.button.addEventListener("click", () => this.toggle());
    this.panel = document.createElement("div");
    this.panel.className = "panel skills-panel";
    this.panel.setAttribute("role", "dialog");
    this.panel.setAttribute("aria-label", "Skills");
    this.panel.hidden = true;
    root.append(this.button, this.panel);

    room.onMessage("skills", (s: Sheet) => {
      this.sheet = s;
      if (this.open) this.render();
    });
    // A level-up while the sheet is open: fetch fresh numbers.
    room.onMessage("levelUp", (m: { id: string }) => {
      if (m.id === room.sessionId && this.open) room.send("skills", {});
    });
    document.addEventListener("keydown", (e) => {
      const a = document.activeElement;
      if (a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement || a instanceof HTMLSelectElement) return;
      if (e.key === "l" || e.key === "L") this.toggle();
      if (e.key === "Escape" && this.open) this.toggle();
    });
  }

  toggle() {
    this.open = !this.open;
    audio.play(this.open ? "open" : "close", { volume: 0.4 });
    this.panel.hidden = !this.open;
    if (this.open) {
      this.room.send("skills", {});
      this.render();
      this.panel.animate([{ opacity: 0, transform: "translateY(-6px) scale(0.97)" }, { opacity: 1, transform: "none" }], { duration: 160, easing: "ease-out" });
    }
  }

  private render() {
    const s = this.sheet;
    if (!s) {
      this.panel.innerHTML = `<h2>Skills</h2><p class="note">Loading…</p>`;
      return;
    }
    const total = skillTotal(s.xp);
    const groups = Object.entries(SKILL_GROUPS)
      .map(([group, skills]) => {
        const rows = (skills as readonly SkillId[])
          .map((skill) => {
            const xp = s.xp[skill] ?? 0;
            const level = levelFromXp(xp);
            const pct = Math.round(levelProgress(xp) * 100);
            const next = MILESTONES.find((m) => m > level);
            const moves = Object.values(WEAPONS)
              .filter((w) => w.skill === skill)
              .flatMap((w) => w.specials.map((m) => `<span class="move ${level >= (m.unlockLevel ?? 1) ? "got" : ""}" title="${m.name}">${m.icon} ${m.name} <small>${m.unlockLevel}</small></span>`))
              .join("");
            return `<div class="skill-row ${level > 1 ? "trained" : ""}">
                <span class="name">${SKILL_NAMES[skill]}</span>
                <span class="lvl">${level}</span>
                <span class="bar" title="${pct}% to level ${level + 1}${next ? ` · milestone at ${next}` : ""}"><i style="width:${pct}%"></i></span>
                ${level > 1 ? `<button type="button" class="lower" data-skill="${skill}" aria-label="Lower ${SKILL_NAMES[skill]} by one level" title="Let it drop one level">▾</button>` : "<span></span>"}
                ${moves ? `<div class="moves">${moves}</div>` : ""}
              </div>`;
          })
          .join("");
        return `<section><h3>${group}</h3>${rows}</section>`;
      })
      .join("");
    const titleOptions = [`<option value="">No title</option>`, ...s.titles.map((t) => `<option value="${t}" ${t === s.title ? "selected" : ""}>${titleText(t)}</option>`)].join("");
    this.panel.innerHTML = `
      <div class="head"><h2>Skills</h2><button type="button" class="close" aria-label="Close">✕</button></div>
      <p class="total">Skill total <b>${total}</b> / ${SKILL_TOTAL_CAP} <span class="note">— skills rise as you use them. Milestones at ${MILESTONES.join(", ")} earn titles.</span></p>
      <label class="title-row">Title <select ${s.titles.length ? "" : "disabled"}>${titleOptions}</select></label>
      ${s.titles.length ? "" : `<p class="note">Reach level 25 in any skill to earn your first title.</p>`}
      <div class="groups">${groups}</div>`;
    this.panel.querySelector(".close")!.addEventListener("click", () => this.toggle());
    this.panel.querySelector("select")?.addEventListener("change", (e) => {
      this.room.send("setTitle", { title: (e.target as HTMLSelectElement).value });
      audio.play("confirm", { volume: 0.5 });
    });
    this.panel.querySelectorAll<HTMLButtonElement>(".lower").forEach((b) =>
      b.addEventListener("click", () => {
        const skill = b.dataset.skill as SkillId;
        if (!confirm(`Let ${SKILL_NAMES[skill]} drop one level? This makes room under the skill total cap. Practice will be lost.`)) return;
        this.room.send("lowerSkill", { skill });
      }),
    );
  }
}
