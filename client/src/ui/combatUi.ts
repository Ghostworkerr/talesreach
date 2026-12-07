import { REVIVE_MS, SKILL_NAMES, WEAPONS, levelProgress, type DangerLevel, type SkillId, type WeaponId } from "@talesreach/shared";
import { audio } from "../audio";

export interface CombatActions {
  attack(): void;
  special(slot: 1 | 2 | 3): void;
  dodge(): void;
  jump(): void;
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
 * Attack / Roll / Guard buttons for thumbs (keys on PC: J or click an enemy, X to roll, Space to jump,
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
  private readonly specialBtns: HTMLButtonElement[] = [];
  private readonly weaponBadge: HTMLElement;
  private weaponInfo: WeaponInfo | null = null;
  private serverNow: () => number = () => Date.now();
  private cooldownTimer = 0;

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
    this.weaponBadge = el("div", "weapon-badge");
    this.vitals.append(this.weaponBadge);

    this.pad = el("div", "combat-pad");
    const attack = button("cbtn attack", "⚔️", "Attack (J)");
    const dodge = button("cbtn dodge", "💨", "Roll (X)");
    const jump = button("cbtn jump", "⤴️", "Jump (Space)");
    this.guardBtn = button("cbtn guard", "🛡️", "Guard (hold Shift)");
    for (const slot of [1, 2, 3] as const) {
      const b = button(`cbtn special s${slot}`, "", `Special move ${slot} (${slot})`);
      b.innerHTML = `<span class="icon"></span><span class="cd"></span><span class="lock">🔒</span>`;
      press(b, () => {
        this.pop(b);
        this.useSpecial(slot);
      });
      this.specialBtns.push(b);
    }
    this.pad.append(dodge, jump, this.guardBtn, attack, ...this.specialBtns);
    // pointerdown, not click: thumbs need instant answers.
    press(attack, () => {
      this.pop(attack);
      this.act.attack();
    });
    press(dodge, () => {
      this.pop(dodge);
      this.act.dodge();
    });
    press(jump, () => {
      this.pop(jump);
      this.act.jump();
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
        this.pop(jump);
        this.act.jump();
      } else if (e.key === "x" || e.key === "X") {
        this.pop(dodge);
        this.act.dodge();
      } else if (e.key === "j" || e.key === "J") {
        this.pop(attack);
        this.act.attack();
      } else if (e.key === "Shift" || e.key === "k" || e.key === "K") this.act.guard(true);
      else if ((e.key === "r" || e.key === "R") && !this.reviveBtn.hidden) this.act.revive();
      else if (e.key === "1" || e.key === "2" || e.key === "3") {
        const slot = Number(e.key) as 1 | 2 | 3;
        this.pop(this.specialBtns[slot - 1]!);
        this.useSpecial(slot);
      }
    });
    document.addEventListener("keyup", (e) => {
      if (e.key === "Shift" || e.key === "k" || e.key === "K") this.act.guard(false);
    });
    window.addEventListener("blur", () => this.act.guard(false));
  }

  /** What you hold, how good you are with it, and which special moves are ready. */
  setWeapon(info: WeaponInfo, serverNow: () => number) {
    const changed = info.weapon !== this.weaponInfo?.weapon;
    const prevUnlocked = this.weaponInfo?.weapon === info.weapon ? this.weaponInfo.specials.map((s) => s.unlocked) : null;
    this.weaponInfo = info;
    this.serverNow = serverNow;
    const w = WEAPONS[info.weapon];
    const pct = Math.round(levelProgress(info.xp) * 100);
    this.weaponBadge.innerHTML = `<span class="w">${w.icon} ${w.name}</span><span class="lvl">${SKILL_NAMES[info.skill as SkillId] ?? info.skill} ${info.level}</span><span class="xp"><i style="width:${pct}%"></i></span>`;
    if (changed) this.weaponBadge.animate([{ transform: "scale(0.85)", opacity: 0.4 }, { transform: "scale(1)", opacity: 1 }], { duration: 220, easing: "ease-out" });
    w.specials.forEach((m, i) => {
      const b = this.specialBtns[i]!;
      const s = info.specials[i];
      b.querySelector(".icon")!.textContent = m.icon;
      const unlocked = !!s?.unlocked;
      b.classList.toggle("locked", !unlocked);
      b.title = unlocked ? `${m.name} (${i + 1})` : `${m.name} — unlocks at ${SKILL_NAMES[w.skill]} ${m.unlockLevel}`;
      b.setAttribute("aria-label", b.title);
      b.querySelector(".lock")!.textContent = unlocked ? "" : `🔒${m.unlockLevel}`;
      // Just unlocked: a little celebration on the button.
      if (unlocked && prevUnlocked && prevUnlocked[i] === false) {
        b.animate([{ transform: "scale(1.4)", filter: "brightness(2)" }, { transform: "scale(1)", filter: "none" }], { duration: 600, easing: "ease-out" });
      }
    });
    this.tickCooldowns();
    clearInterval(this.cooldownTimer);
    this.cooldownTimer = window.setInterval(() => this.tickCooldowns(), 100);
  }

  /** The server said no to a special move. */
  specialRefused(reason: string) {
    audio.play("error", { volume: 0.35 });
    const i = this.weaponInfo ? this.weaponInfo.specials.findIndex((s) => (reason === "locked" ? !s.unlocked : true)) : -1;
    const b = this.specialBtns[Math.max(0, i)];
    b?.animate([{ transform: "translateX(0)" }, { transform: "translateX(-4px)" }, { transform: "translateX(4px)" }, { transform: "translateX(0)" }], { duration: 240 });
  }

  private useSpecial(slot: 1 | 2 | 3) {
    const s = this.weaponInfo?.specials[slot - 1];
    if (s && !s.unlocked) {
      this.specialRefused("locked");
      const w = WEAPONS[this.weaponInfo!.weapon];
      this.toast(`${w.specials[slot - 1]!.name} unlocks at ${SKILL_NAMES[w.skill]} ${w.specials[slot - 1]!.unlockLevel}. Keep practising!`);
      return;
    }
    this.act.special(slot);
  }

  /** Dark sweep over special buttons that are cooling down. */
  private tickCooldowns() {
    const info = this.weaponInfo;
    if (!info) return;
    const now = this.serverNow();
    const w = WEAPONS[info.weapon];
    let any = false;
    info.specials.forEach((s, i) => {
      const total = w.specials[i]?.cooldownMs ?? 1;
      const left = Math.max(0, s.readyAt - now);
      const b = this.specialBtns[i]!;
      const cd = b.querySelector<HTMLElement>(".cd")!;
      if (left > 0) {
        any = true;
        cd.style.background = `conic-gradient(rgba(0,0,0,0.6) ${(left / total) * 360}deg, transparent 0)`;
        cd.textContent = String(Math.ceil(left / 1000));
      } else if (cd.textContent) {
        cd.style.background = "";
        cd.textContent = "";
        b.animate([{ filter: "brightness(1.8)" }, { filter: "none" }], { duration: 300 });
      }
    });
    if (!any) clearInterval(this.cooldownTimer);
  }

  /** A big line across the screen (a boss changing phase). */
  announce(text: string) {
    const t = el("div", "combat-announce");
    t.textContent = text;
    this.root.append(t);
    setTimeout(() => {
      t.classList.add("leaving");
      setTimeout(() => t.remove(), 600);
    }, 3000);
  }

  private boss: HTMLElement | null = null;
  /** A boss's health bar along the top while you're near it (null hides it). */
  setBoss(b: { name: string; hp: number; maxHp: number } | null) {
    if (!b) {
      if (this.boss && !this.boss.classList.contains("leaving")) {
        const old = this.boss;
        old.classList.add("leaving");
        setTimeout(() => old.remove(), 400);
        this.boss = null;
      }
      return;
    }
    if (!this.boss) {
      this.boss = el("div", "boss-bar");
      this.boss.innerHTML = `<span class="name"></span><div class="track" role="meter"><div class="fill"></div><div class="half" title="Half health: it grows angrier"></div></div>`;
      this.root.append(this.boss);
    }
    const name = this.boss.querySelector<HTMLElement>(".name")!;
    if (name.textContent !== b.name) name.textContent = b.name;
    const pct = Math.max(0, Math.min(100, (b.hp / Math.max(1, b.maxHp)) * 100));
    this.boss.querySelector<HTMLElement>(".fill")!.style.width = `${pct}%`;
    this.boss.querySelector(".track")!.setAttribute("aria-valuenow", String(Math.round(pct)));
  }

  toast(text: string) {
    const t = el("div", "combat-toast");
    t.textContent = text;
    this.root.append(t);
    setTimeout(() => {
      t.classList.add("leaving");
      setTimeout(() => t.remove(), 400);
    }, 2600);
  }

  /** The box with the health bars (survival needs go in it too). */
  get vitalsBox(): HTMLElement {
    return this.vitals;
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

interface WeaponInfo {
  weapon: WeaponId;
  skill: string;
  level: number;
  xp: number;
  specials: { id: string; unlocked: boolean; readyAt: number }[];
}
