import type { Room } from "@colyseus/sdk";
import { whenClear } from "./whenClear";
import { ITEMS, type CalendarView } from "@talesreach/shared";
import { audio } from "../audio";
import { t } from "../i18n";

interface Host {
  toast(text: string): void;
  /** Play the sky/world effect for a festival or rare event (comet, bunting, rats…). */
  effect(kind: "festival" | "rare" | "rareEnd" | "gift", id: string): void;
}

export interface WorldEventMsg {
  kind: "festival" | "rare" | "rareEnd";
  id: string;
  name: string;
  icon: string;
  blurb?: string;
  endsAt?: number;
}

const REFUSALS: Record<string, () => string> = {
  "no festival": () => t("cal.noFestival"),
  "gift taken": () => t("cal.giftTaken"),
};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** "3h 12m", "2d 4h" — how long until a moment. */
export function timeLeft(ms: number): string {
  if (ms <= 0) return "now";
  const m = Math.floor(ms / 60_000);
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m % 60}m`;
  return `${Math.max(1, m)}m`;
}

/**
 * The 📅 calendar (task 5.2, key C): the festival running now and its gift, any rare event, and
 * the festivals to come. The server keeps the calendar and hands out gifts; this only shows and asks.
 */
export class CalendarPanel {
  private readonly button: HTMLButtonElement;
  private readonly panel: HTMLElement;
  private view: CalendarView | null = null;
  private open = false;
  private skew = 0;

  constructor(
    private readonly root: HTMLElement,
    private readonly room: Room,
    private readonly host: Host,
  ) {
    this.button = document.createElement("button");
    this.button.type = "button";
    this.button.className = "btn square icon-btn calendar-btn";
    this.button.textContent = "📅";
    this.button.setAttribute("aria-label", t("cal.button"));
    this.button.title = t("cal.button");
    this.button.addEventListener("click", () => this.toggle());
    this.panel = document.createElement("div");
    this.panel.className = "panel calendar-panel";
    this.panel.setAttribute("role", "dialog");
    this.panel.setAttribute("aria-label", "Calendar");
    this.panel.hidden = true;
    root.append(this.button, this.panel);

    room.onMessage("calendar", (v: CalendarView) => {
      this.view = v;
      this.button.classList.toggle("festive", !!v.festival || !!v.rare);
      this.button.classList.toggle("gift-ready", !!v.festival && !v.festival.giftTaken);
      if (this.open) this.render();
    });
    room.onMessage("worldEvent", (m: WorldEventMsg) => this.onEvent(m));
    room.onMessage("festivalGift", (m: { id: string; name: string; icon: string }) => {
      this.giftOpen(m.icon, m.name);
      host.effect("gift", m.id);
    });
    room.onMessage("rejected", (m: { reason: string }) => {
      const why = REFUSALS[m.reason];
      if (why) host.toast(why());
    });
    document.addEventListener("keydown", (e) => {
      const a = document.activeElement;
      if (a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA")) return;
      if (e.key === "c" || e.key === "C") this.toggle();
      if (e.key === "Escape" && this.open) this.toggle();
    });
    this.panel.addEventListener("click", (e) => {
      const el = e.target as HTMLElement;
      if (el.closest(".close")) this.toggle();
      else if (el.closest(".gift-btn")) {
        audio.play("click", { volume: 0.5 });
        this.room.send("festivalGift", {});
      }
    });
    // Keep the countdowns fresh while it's open.
    setInterval(() => {
      if (this.open) this.render();
    }, 30_000);
  }

  /** `calendar:open` / `calendar:gift` from a quest board conversation. */
  choose(id: string): boolean {
    if (id === "calendar:open") {
      if (!this.open) this.toggle();
      return true;
    }
    if (id === "calendar:gift") {
      this.room.send("festivalGift", {});
      return true;
    }
    return false;
  }

  /** Is there a gift waiting (for the quest board to offer)? */
  giftWaiting(): boolean {
    return !!this.view?.festival && !this.view.festival.giftTaken;
  }

  private toggle() {
    this.open = !this.open;
    this.panel.hidden = !this.open;
    audio.play(this.open ? "open" : "close", { volume: 0.4 });
    if (this.open) {
      this.room.send("calendar", {});
      this.render();
      this.panel.animate([{ opacity: 0, transform: "translateY(-8px)" }, { opacity: 1, transform: "none" }], { duration: 180, easing: "ease-out" });
    }
  }

  private now() {
    return Date.now() + this.skew;
  }

  private render() {
    const v = this.view;
    const head = `<div class="head"><h2>${t("cal.title")}</h2><button type="button" class="close" aria-label="Close">✕</button></div>`;
    if (!v) {
      this.panel.innerHTML = `${head}<p>${t("cal.reading")}</p>`;
      return;
    }
    const now = this.now();
    const parts: string[] = [head];
    if (v.festival) {
      const f = v.festival;
      const gifts = f.gift.map((g) => `<li>${esc(ITEMS[g.def]?.name ?? g.def)} ×${g.qty}</li>`).join("");
      parts.push(`<section class="fest now"><div class="big">${f.icon}</div><div><h3>${esc(f.name)} <span class="tag">${t("cal.onNow", { left: timeLeft(f.endsAt - now) })}</span></h3><p>${esc(f.blurb)}</p>
        <p class="gift-line">${t("cal.gift")}</p><ul class="gifts">${gifts}</ul>
        ${f.giftTaken ? `<p class="note">${t("cal.collected")}</p>` : `<button type="button" class="btn gift-btn">${t("cal.collect")}</button><p class="note">${t("cal.where")}</p>`}</div></section>`);
    } else {
      parts.push(`<p class="note">${t("cal.none")}</p>`);
    }
    if (v.rare) {
      parts.push(`<section class="fest rare"><div class="big">${v.rare.icon}</div><div><h3>${esc(v.rare.name)} <span class="tag">${t("cal.left", { left: timeLeft(v.rare.endsAt - now) })}</span></h3><p>${esc(v.rare.blurb)}</p></div></section>`);
    }
    if (v.upcoming.length) {
      parts.push(`<h3>${t("cal.coming")}</h3><ul class="upcoming">${v.upcoming
        .map((u) => `<li><span class="ico">${u.icon}</span> <b>${esc(u.name)}</b> <span class="when">${t("cal.in", { left: timeLeft(u.startsAt - now) })}</span></li>`)
        .join("")}</ul>`);
    }
    parts.push(`<p class="note">${t("cal.rareNote")}</p>`);
    this.panel.innerHTML = parts.join("");
  }

  private onEvent(m: WorldEventMsg) {
    if (m.kind === "festival") {
      this.banner(t("cal.begun", { icon: m.icon, name: m.name }), m.blurb ?? "", "festival");
      audio.play("jingleWelcome", { volume: 0.6 });
    } else if (m.kind === "rare") {
      this.banner(`${m.icon} ${m.name}!`, m.blurb ?? "", `rare ${m.id}`);
      audio.play("jingleQuest", { volume: 0.55, detune: m.id === "dragon_sighting" ? -600 : 0 });
    } else {
      this.host.toast(t("cal.over", { icon: m.icon, name: m.name }));
    }
    this.host.effect(m.kind, m.id);
    this.room.send("calendar", {});
  }

  private banner(title: string, text: string, cls: string) {
    whenClear(() => this.showBanner(title, text, cls));
  }

  private showBanner(title: string, text: string, cls: string) {
    const b = document.createElement("div");
    b.className = `romance-banner event-banner ${cls}`;
    const h = document.createElement("h2");
    h.textContent = title;
    const p = document.createElement("p");
    p.textContent = text;
    b.append(h, p);
    this.root.append(b);
    b.animate(
      [
        { opacity: 0, transform: "translate(-50%, -50%) scale(0.7)" },
        { opacity: 1, transform: "translate(-50%, -50%) scale(1.05)", offset: 0.12 },
        { opacity: 1, transform: "translate(-50%, -50%) scale(1)", offset: 0.9 },
        { opacity: 0, transform: "translate(-50%, -56%) scale(1)" },
      ],
      { duration: 7000, easing: "ease-out" },
    ).onfinish = () => b.remove();
    // Confetti / embers falling across the banner.
    const bits = cls.startsWith("rare dragon") ? ["🔥", "✨"] : cls.startsWith("rare rat") ? ["🐀", "🧀"] : cls.startsWith("rare comet") ? ["✨", "⭐"] : ["🎉", "🎊", "🌸", "✨"];
    for (let i = 0; i < 18; i++) {
      const c = document.createElement("span");
      c.className = "event-confetti";
      c.textContent = bits[i % bits.length]!;
      c.style.left = `${5 + Math.random() * 90}%`;
      this.root.append(c);
      c.animate(
        [
          { transform: "translateY(-20px) rotate(0deg)", opacity: 1 },
          { transform: `translateY(${50 + Math.random() * 40}vh) rotate(${(Math.random() - 0.5) * 720}deg)`, opacity: 0 },
        ],
        { duration: 2200 + Math.random() * 1600, delay: Math.random() * 700, easing: "ease-in" },
      ).onfinish = () => c.remove();
    }
  }

  /** The gift box shakes, pops open, and the gift name rises out. */
  private giftOpen(icon: string, name: string) {
    audio.play("jingleQuest", { volume: 0.55 });
    const box = document.createElement("div");
    box.className = "gift-box";
    box.innerHTML = `<span class="box">🎁</span><span class="pop">${icon}</span><p>${esc(t("cal.giftOpen", { name }))}</p>`;
    this.root.append(box);
    const b = box.querySelector<HTMLElement>(".box")!;
    const pop = box.querySelector<HTMLElement>(".pop")!;
    b.animate(
      [
        { transform: "rotate(0) scale(1)" }, { transform: "rotate(-12deg) scale(1.05)" }, { transform: "rotate(12deg) scale(1.05)" },
        { transform: "rotate(-8deg) scale(1.1)" }, { transform: "rotate(0) scale(1.3)", opacity: 1 }, { transform: "scale(0.2)", opacity: 0 },
      ],
      { duration: 1100, easing: "ease-in-out", fill: "forwards" },
    );
    pop.animate([{ transform: "translateY(0) scale(0)", opacity: 0 }, { transform: "translateY(-30px) scale(1.6)", opacity: 1 }, { transform: "translateY(-40px) scale(1.4)", opacity: 0 }], {
      duration: 1600, delay: 900, easing: "ease-out", fill: "forwards",
    });
    box.animate([{ opacity: 1 }, { opacity: 1, offset: 0.85 }, { opacity: 0 }], { duration: 2800 }).onfinish = () => box.remove();
  }
}
