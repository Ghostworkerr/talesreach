import type { Room } from "@colyseus/sdk";
import { HOUSE_ACCESS, HOUSE_ACCESS_NAMES, STRONGBOX_MAX, upkeepWeeks, type HouseView, type WardSign } from "@talesreach/shared";
import { audio } from "../audio";

interface Host {
  toast(text: string): void;
  coins(): number;
  /** Which map I'm on, and whether I'm inside my own house. */
  mapName(): string;
  /** New name signs for the ward street. */
  signs(signs: WardSign[]): void;
}

interface HouseInfo {
  mine: HouseView | null;
  price: number;
  upkeep: number;
  plots: number;
  refund: number;
  signs: WardSign[];
}

const REFUSALS: Record<string, string> = {
  "already sold": "Someone else owns that house now.",
  "already own a house": "You already own a house — one each.",
  "no house": "You don't own a house.",
  "not at home": "Do that inside your own house.",
  "strongbox full": `The strongbox holds at most 🪙 ${STRONGBOX_MAX}.`,
  "strongbox short": "There aren't that many coins in the strongbox.",
  "not at the door": "They've walked away from your door.",
  "not dormant": "Your house is already open.",
  wanted: "The ward's clerk won't sell to someone the Watch is hunting.",
};

/**
 * Player housing on screen (task 3.6b): the 🏠 button (H) shows your house — who may visit,
 * the strongbox that pays the weekly upkeep, wake/give-up — or how to get one. Walking into a
 * cottage door on the ward street pops up "for sale", "locked" (you knocked) or "dormant".
 * When someone knocks on your door while you're home, a "Let in" prompt appears.
 */
export class HousePanel {
  private readonly button: HTMLButtonElement;
  private readonly panel: HTMLElement;
  private info: HouseInfo | null = null;
  private open = false;

  constructor(
    private readonly root: HTMLElement,
    private readonly room: Room,
    private readonly host: Host,
  ) {
    this.button = document.createElement("button");
    this.button.type = "button";
    this.button.className = "btn square icon-btn house-btn";
    this.button.textContent = "🏠";
    this.button.setAttribute("aria-label", "House (H)");
    this.button.title = "House (H)";
    this.button.addEventListener("click", () => this.toggle());
    this.panel = document.createElement("div");
    this.panel.className = "panel house-panel";
    this.panel.setAttribute("role", "dialog");
    this.panel.setAttribute("aria-label", "House");
    this.panel.hidden = true;
    root.append(this.button, this.panel);

    room.onMessage("house", (m: HouseInfo) => {
      this.info = m;
      this.button.classList.toggle("has-house", !!m.mine);
      host.signs(m.signs);
      if (this.open) this.render();
    });
    room.onMessage("ward", (m: { signs: WardSign[] }) => host.signs(m.signs));
    room.onMessage("houseDoor", (m: { plot: number; status: string; owner?: string; price?: number; upkeep?: number; mine?: boolean }) => this.door(m));
    room.onMessage("knock", (m: { pid: string; name: string; plot: number }) => this.knock(m));
    room.onMessage("houseGone", (m: { plot: number; coins: number }) => host.toast(`You gave up House ${m.plot}. 🪙 ${m.coins} came back to your purse.`));
    room.onMessage("rejected", (m: { reason: string }) => {
      const text = REFUSALS[m.reason];
      if (text) host.toast(text);
    });
    document.addEventListener("keydown", (e) => {
      const a = document.activeElement;
      if (a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.tagName === "SELECT")) return;
      if (e.key === "h" || e.key === "H") this.toggle();
      if (e.key === "Escape" && this.open) this.toggle();
    });
    room.send("houseInfo", {});
  }

  /** Did I just buy one? A banner with keys and a little fanfare. */
  celebrate(plot: number) {
    audio.play("jingleQuest", { volume: 0.5 });
    const b = document.createElement("div");
    b.className = "guild-banner house-banner";
    b.innerHTML = `<div class="crest">🗝️🏠</div><h2>House ${plot} is yours!</h2><p>Step inside — and keep a few coins in the strongbox for the weekly upkeep.</p>`;
    this.root.append(b);
    b.animate(
      [
        { opacity: 0, transform: "translate(-50%, -50%) scale(0.6)" },
        { opacity: 1, transform: "translate(-50%, -50%) scale(1.08)", offset: 0.25 },
        { opacity: 1, transform: "translate(-50%, -50%) scale(1)", offset: 0.85 },
        { opacity: 0, transform: "translate(-50%, -60%) scale(1)" },
      ],
      { duration: 3600, easing: "ease-out" },
    ).onfinish = () => b.remove();
  }

  private toggle() {
    this.open = !this.open;
    this.panel.hidden = !this.open;
    audio.play(this.open ? "open" : "close", { volume: 0.4 });
    if (this.open) {
      this.room.send("houseInfo", {});
      this.render();
      this.panel.animate([{ opacity: 0, transform: "translateY(-8px)" }, { opacity: 1, transform: "none" }], { duration: 180, easing: "ease-out" });
    }
  }

  private render() {
    const head = `<div class="head"><h2>🏠 ${this.info?.mine ? `House ${this.info.mine.plot}` : "A home of your own"}</h2><button type="button" class="close" aria-label="Close">✕</button></div>`;
    const info = this.info;
    if (!info?.mine) {
      const forSale = info ? info.plots - info.signs.length : 0;
      this.panel.innerHTML = `${head}
        <p class="note">The <b>Hearthside Ward</b> is a lane of cottages north of the East Road, just west of Millbrook. Walk up the lane and step into the door of a house that's for sale.</p>
        <ul class="facts">
          <li>🪙 <b>${info?.price ?? "…"}</b> to buy (the first week's upkeep included)</li>
          <li>🧰 Then 🪙 ${info?.upkeep ?? "…"} a week, paid from the house's strongbox</li>
          <li>🔒 You choose who may visit; anyone can knock</li>
          <li>🏡 ${forSale} of ${info?.plots ?? 12} houses for sale right now</li>
        </ul>`;
    } else {
      const h = info.mine;
      const home = this.host.mapName() === "house";
      const weeks = upkeepWeeks(h.strongbox);
      const due = new Date(h.paidUntil).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
      this.panel.innerHTML = `${head}
        ${h.dormant ? `<div class="dormant">💤 Your house is <b>dormant</b>: the strongbox ran dry. It's locked but nothing is lost. <button class="btn small wake" type="button">Open it again (🪙 ${info.upkeep})</button></div>` : ""}
        <h3>Who may come in</h3>
        <div class="access">${HOUSE_ACCESS.map((a) => `<button type="button" class="btn small ${a === h.access ? "on" : ""}" data-access="${a}" aria-pressed="${a === h.access}">${HOUSE_ACCESS_NAMES[a]}</button>`).join("")}</div>
        <h3>🧰 Strongbox</h3>
        <p><b>🪙 ${h.strongbox}</b> — pays ${weeks} more week${weeks === 1 ? "" : "s"} of upkeep. ${h.dormant ? "" : `Paid until <b>${due}</b>.`}</p>
        <form class="box">
          <input name="coins" type="number" min="1" max="${STRONGBOX_MAX}" value="${info.upkeep * 4}" aria-label="Coins" inputmode="numeric">
          <button class="btn small" type="submit" data-way="in" ${home ? "" : "disabled"}>Put in</button>
          <button class="btn small" type="submit" data-way="out" ${home ? "" : "disabled"}>Take out</button>
        </form>
        ${home ? "" : `<p class="note">Use the strongbox inside your house.</p>`}
        <button type="button" class="btn danger give-up">Give the house up (🪙 ${info.refund} + strongbox back)</button>`;
      this.panel.querySelectorAll<HTMLButtonElement>("[data-access]").forEach((b) =>
        b.addEventListener("click", () => {
          audio.play("click", { volume: 0.5 });
          this.room.send("houseAccess", { access: b.dataset.access as HouseView["access"] });
        }),
      );
      const form = this.panel.querySelector<HTMLFormElement>("form.box")!;
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const way = ((e as SubmitEvent).submitter as HTMLButtonElement | null)?.dataset.way ?? "in";
        const coins = Math.floor(Number(new FormData(form).get("coins")));
        if (!(coins >= 1 && coins <= STRONGBOX_MAX)) return this.host.toast(`Pick 1 to ${STRONGBOX_MAX} coins.`);
        audio.play("coins", { volume: 0.5 });
        this.room.send(way === "in" ? "houseDeposit" : "houseWithdraw", { coins });
      });
      this.panel.querySelector(".wake")?.addEventListener("click", () => this.room.send("houseWake", {}));
      this.panel.querySelector(".give-up")!.addEventListener("click", () => {
        if (!confirm(`Give House ${h.plot} up? You get 🪙 ${info.refund} and the strongbox back, but someone else can buy it.`)) return;
        this.room.send("houseAbandon", {});
      });
    }
    this.panel.querySelector(".close")!.addEventListener("click", () => this.toggle());
  }

  /** Walked into a cottage door that didn't open. */
  private door(m: { plot: number; status: string; owner?: string; price?: number; upkeep?: number; mine?: boolean }) {
    if (m.status === "locked") return this.host.toast(`🚪 Knock knock… House ${m.plot} belongs to ${m.owner}. They'll let you in if they're home.`);
    if (m.status === "asked to leave") return this.host.toast("🚪 The owner closed the house to visitors, so you stepped outside.");
    if (m.status === "dormant") {
      if (m.mine) return this.prompt(`💤 Your house is dormant: its strongbox ran dry. Open it again for 🪙 ${m.upkeep}?`, "Open it", () => this.room.send("houseWake", {}));
      return this.host.toast(`💤 House ${m.plot} (${m.owner}) is shut up for now.`);
    }
    if (m.status === "for sale") {
      const afford = this.host.coins() >= (m.price ?? 0);
      this.prompt(
        `🏡 <b>House ${m.plot}</b> is for sale: 🪙 ${m.price}, then 🪙 ${m.upkeep} a week from its strongbox.${afford ? "" : " <i>(You need more coins.)</i>"}`,
        `Buy it (🪙 ${m.price})`,
        () => this.room.send("houseBuy", { plot: m.plot }),
        !afford,
      );
    }
  }

  private knock(m: { pid: string; name: string; plot: number }) {
    audio.play("doorOpen", { volume: 0.3 });
    this.prompt(`🚪 <b>${esc(m.name)}</b> is knocking at your door.`, "Let them in", () => this.room.send("houseAdmit", { pid: m.pid }));
  }

  private prompt(html: string, yes: string, act: () => void, disabled = false) {
    this.root.querySelector(".house-prompt")?.remove();
    const toast = document.createElement("div");
    toast.className = "invite panel house-prompt";
    toast.innerHTML = `<p>${html}</p><div class="row"><button class="btn" type="button" data-a="no">Not now</button><button class="btn" type="button" data-a="yes" ${disabled ? "disabled" : ""}>${esc(yes)}</button></div>`;
    this.root.append(toast);
    toast.animate([{ transform: "translate(-50%, -20px)", opacity: 0 }, { transform: "translate(-50%, 0)", opacity: 1 }], { duration: 250, easing: "ease-out" });
    toast.querySelector('[data-a="yes"]')!.addEventListener("click", () => {
      audio.play("click", { volume: 0.5 });
      act();
      toast.remove();
    });
    toast.querySelector('[data-a="no"]')!.addEventListener("click", () => toast.remove());
    setTimeout(() => toast.isConnected && toast.remove(), 30_000);
  }
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
