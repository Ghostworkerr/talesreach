import { REVIVE_MS, type DangerLevel } from "@talesreach/shared";
import { audio } from "../audio";

export interface CombatActions {
  attack(): void;
  dodge(): void;
  guard(on: boolean): void;
  revive(): void;
  respawn(): void;
}

const DANGER_TEXT: Record<DangerLevel, { icon: string; title: string; text: string }> = {
  safe: { icon: "🕊️", title: "Safe ground", text: "No one can hurt you here." },
  dangerous: { icon: "⚠️", title: "The wilds", text: "Beasts roam here. Fall, and you drop some coins." },
  lawless: { icon: "☠️", title: "Lawless land", text: "Other players can attack you here — and take your coins." },
};

/**
 * Combat on the HTML layer: health and stamina bars with status effects, big
 * Attack / Roll / Guard buttons for thumbs (keys on PC: J or click an enemy, Space,
 * hold Shift or the right mouse button), the knocked-down screen, the
 * "help them up" button, and a banner when you walk into dangerous land.
 */
export class CombatUi {
  private readonly vitals: HTMLElement;
  private readonly hpFill: HTMLElement;
  private readonly hpText: HTMLElement;
  private readonly stFill: HTMLElement;
  private readonly statusRow: HTMLElement;
  private readonly pad: HTMLElement;
  private readonly guardBtn: HTMLButtonElement;
  private readonly reviveBtn: HTMLButtonElement;
  private readonly flash: HTMLElement;
  private downed: HTMLElement | null = null;
  private downedTimer = 0;
  private hp = -1;
  private statusKey = "";
  private reviveName: string | null = null;
  private reviving = false;
  private dangerEl: HTMLElement | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly act: CombatActions,
  ) {
    this.vitals = el("div", "vitals");
    this.vitals.innerHTML = `
      <div class="bar hp" role="meter" aria-label="Health"><div class="fill"></div><span></span></div>
      <div class="bar st" role="meter" aria-label="Stamina"><div class="fill"></div></div>
      <div class="statuses" aria-live="polite"></div>`;
    this.hpFill = this.vitals.querySelector(".hp .fill")!;
    this.hpText = this.vitals.querySelector(".hp span")!;
    this.stFill = this.vitals.querySelector(".st .fill")!;
    this.statusRow = this.vitals.querySelector(".statuses")!;

    this.pad = el("div", "combat-pad");
    const attack = button("cbtn attack", "⚔️", "Attack (J)");
    const dodge = button("cbtn dodge", "💨", "Roll (Space)");
    this.guardBtn = button("cbtn guard", "🛡️", "Guard (hold Shift)");
    this.pad.append(dodge, this.guardBtn, attack);
    // pointerdown, not click: thumbs need instant answers.
    press(attack, () => {
      this.pop(attack);
      this.act.attack();
    });
    press(dodge, () => {
      this.pop(dodge);
      this.act.dodge();
    });
    press(this.guardBtn, () => this.act.guard(true));
    for (const ev of ["pointerup", "pointercancel", "pointerleave"]) this.guardBtn.addEventListener(ev, () => this.act.guard(false));

    this.reviveBtn = button("btn revive-btn", "", "Help them up");
    this.reviveBtn.hidden = true;
    this.reviveBtn.addEventListener("click", () => this.act.revive());

    this.flash = el("div", "hurt-flash");
    root.append(this.flash, this.vitals, this.pad, this.reviveBtn);

    document.addEventListener("keydown", (e) => {
      if (typing() || e.repeat) return;
      if (e.code === "Space") {
        e.preventDefault();
        this.pop(dodge);
        this.act.dodge();
      } else if (e.key === "j" || e.key === "J") {
        this.pop(attack);
        this.act.attack();
      } else if (e.key === "Shift" || e.key === "k" || e.key === "K") this.act.guard(true);
      else if ((e.key === "r" || e.key === "R") && !this.reviveBtn.hidden) this.act.revive();
    });
    document.addEventListener("keyup", (e) => {
      if (e.key === "Shift" || e.key === "k" || e.key === "K") this.act.guard(false);
    });
    window.addEventListener("blur", () => this.act.guard(false));
  }

  /** Show or hide the attack buttons (hidden inside the inn, where nobody fights). */
  setPadVisible(on: boolean) {
    this.pad.hidden = !on;
  }

  setVitals(hp: number, maxHp: number, stamina: number, statuses: string[]) {
    const hpPct = Math.max(0, Math.min(100, (hp / Math.max(1, maxHp)) * 100));
    this.hpFill.style.width = `${hpPct}%`;
    this.hpFill.classList.toggle("low", hpPct <= 30);
    this.hpText.textContent = `${hp}/${maxHp}`;
    this.stFill.style.width = `${Math.max(0, Math.min(100, stamina))}%`;
    this.vitals.querySelector(".hp")!.setAttribute("aria-valuenow", String(hp));
    if (this.hp >= 0 && hp > this.hp + 5) this.vitals.animate([{ filter: "brightness(1.6)" }, { filter: "none" }], { duration: 400 });
    this.hp = hp;
    const key = statuses.join(",");
    if (key !== this.statusKey) {
      this.statusKey = key;
      this.statusRow.replaceChildren(
        ...statuses.map((s) => {
          const chip = el("span", `status ${s.toLowerCase()}`);
          chip.textContent = s;
          chip.animate([{ transform: "scale(0.6)", opacity: 0 }, { transform: "scale(1)", opacity: 1 }], { duration: 160, easing: "ease-out" });
          return chip;
        }),
      );
    }
  }

  /** Not enough stamina: the bar shakes. */
  tired() {
    audio.play("error", { volume: 0.35 });
    this.vitals.querySelector(".st")!.animate(
      [{ transform: "translateX(0)" }, { transform: "translateX(-4px)" }, { transform: "translateX(4px)" }, { transform: "translateX(0)" }],
      { duration: 240 },
    );
  }

  setGuarding(on: boolean) {
    this.guardBtn.classList.toggle("held", on);
  }

  hurtFlash() {
    this.flash.animate([{ opacity: 0.55 }, { opacity: 0 }], { duration: 380, easing: "ease-out" });
  }

  /** Knocked down: a countdown until you wake at the inn, or a friend helps you up. */
  setDowned(until: number | null, serverNow: () => number) {
    if (until === null) {
      if (this.downed) {
        const d = this.downed;
        this.downed = null;
        clearInterval(this.downedTimer);
        d.classList.add("leaving");
        setTimeout(() => d.remove(), 260);
      }
      return;
    }
    if (this.downed) return;
    const box = el("div", "downed");
    box.innerHTML = `<div class="panel"><h2>You've been knocked down</h2>
      <p class="count"></p>
      <p class="small">A friend standing next to you can help you up.</p>
      <button class="btn" type="button">Wake at the inn</button></div>`;
    const count = box.querySelector(".count")!;
    box.querySelector("button")!.addEventListener("click", () => this.act.respawn());
    const tick = () => {
      const secs = Math.max(0, Math.ceil((until - serverNow()) / 1000));
      count.textContent = `You'll wake up at the inn in ${secs}s…`;
    };
    tick();
    this.downedTimer = window.setInterval(tick, 250);
    this.downed = box;
    this.root.append(box);
  }

  /** "Help <name> up" when you stand next to someone who is down. */
  setRevive(name: string | null, reviving: boolean) {
    if (name === this.reviveName && reviving === this.reviving) return;
    const appeared = name && !this.reviveName;
    this.reviveName = name;
    this.reviving = reviving;
    this.reviveBtn.hidden = !name;
    if (!name) return;
    this.reviveBtn.textContent = reviving ? `Helping ${name} up…` : `Help ${name} up`;
    this.reviveBtn.classList.toggle("busy", reviving);
    this.reviveBtn.style.setProperty("--revive-ms", `${REVIVE_MS}ms`);
    if (appeared) this.reviveBtn.animate([{ transform: "scale(0.8)", opacity: 0 }, { transform: "scale(1)", opacity: 1 }], { duration: 160, easing: "ease-out" });
  }

  /** A banner when you walk into a different kind of land. */
  setDanger(level: DangerLevel, announce: boolean) {
    this.vitals.dataset.danger = level;
    this.vitals.title = DANGER_TEXT[level].title;
    if (!announce) return;
    this.dangerEl?.remove();
    const d = DANGER_TEXT[level];
    const banner = el("div", `danger-banner ${level}`);
    banner.innerHTML = `<b>${d.icon} ${d.title}</b><span>${d.text}</span>`;
    this.root.append(banner);
    this.dangerEl = banner;
    if (level === "lawless") audio.play("jingleQuest", { volume: 0.25, detune: -700 });
    setTimeout(() => {
      banner.classList.add("leaving");
      setTimeout(() => banner.remove(), 400);
    }, 3200);
  }

  private pop(b: HTMLElement) {
    b.animate([{ transform: "scale(0.88)" }, { transform: "scale(1)" }], { duration: 140, easing: "ease-out" });
  }
}

function el(tag: string, cls: string): HTMLElement {
  const e = document.createElement(tag);
  e.className = cls;
  return e;
}

function button(cls: string, text: string, label: string): HTMLButtonElement {
  const b = el("button", cls) as HTMLButtonElement;
  b.type = "button";
  b.textContent = text;
  b.setAttribute("aria-label", label);
  b.title = label;
  return b;
}

function press(b: HTMLElement, fn: () => void) {
  b.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    fn();
  });
  // Keyboard users (Enter/Space on a focused button).
  b.addEventListener("click", (e) => {
    if ((e as MouseEvent).detail === 0) fn();
  });
}

function typing(): boolean {
  const a = document.activeElement;
  return a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement || a instanceof HTMLSelectElement;
}
