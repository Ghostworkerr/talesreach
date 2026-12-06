import type { Room } from "@colyseus/sdk";
import { ITEMS, MAX_PRICE, TRADE_SLOTS, isBagPlace, type ItemView, type TradeSide, type TradeView } from "@talesreach/shared";
import { audio } from "../audio";
import { escapeHtml } from "./marketPanel";

interface Host {
  items(): ItemView[];
  coins(): number;
  toast(text: string): void;
}

const icon = (def: string) => ITEMS[def]?.icon ?? "?";
const name = (def: string) => ITEMS[def]?.name ?? def;

/**
 * Trading face to face (task 3.1). Tap a player → Trade. Each side puts up to six things and
 * some coins on the table; changing anything un-accepts both; when both accept, the server swaps
 * it all at once (or not at all).
 */
export class TradePanel {
  private readonly panel: HTMLElement;
  private readonly ask: HTMLElement;
  private view: TradeView | null = null;
  /** My offer as I'm building it (sent on every change). */
  private mine: string[] = [];
  private coins = 0;

  constructor(
    root: HTMLElement,
    private readonly room: Room,
    private readonly host: Host,
  ) {
    this.panel = document.createElement("div");
    this.panel.className = "panel shop-panel trade-panel";
    this.panel.setAttribute("role", "dialog");
    this.panel.setAttribute("aria-label", "Trade");
    this.panel.hidden = true;
    this.ask = document.createElement("div");
    this.ask.className = "invite panel trade-ask";
    this.ask.hidden = true;
    root.append(this.panel, this.ask);

    room.onMessage("tradeAsk", (m: { pid: string; name: string }) => this.showAsk(m.name));
    room.onMessage("trade", (m: TradeView) => {
      const first = !this.view;
      this.view = m;
      // The server's table is the truth (a refused offer snaps back).
      this.mine = m.me.items.map((i) => i.id);
      this.coins = m.me.coins;
      if (first) {
        this.panel.hidden = false;
        audio.play("open", { volume: 0.45 });
        this.panel.animate([{ opacity: 0, transform: "translate(-50%, 10px) scale(0.96)" }, { opacity: 1, transform: "translate(-50%, 0)" }], { duration: 180, easing: "ease-out" });
      }
      this.render();
    });
    room.onMessage("tradeDone", (m: { name: string; got: string }) => {
      this.finish();
      host.toast(`Traded with ${m.name}. You got: ${m.got}.`);
      this.celebrate();
    });
    room.onMessage("tradeClosed", (m: { text: string }) => {
      if (!this.view) return;
      this.finish();
      host.toast(m.text);
    });
    room.onMessage("inventory", () => setTimeout(() => this.view && this.render(), 0));
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.view) this.room.send("tradeCancel", {});
    });
  }

  private showAsk(from: string) {
    this.ask.hidden = false;
    this.ask.innerHTML = `<p><b>${escapeHtml(from)}</b> wants to trade with you.</p>
      <div class="row"><button class="btn" type="button" data-a="no">No thanks</button><button class="btn" type="button" data-a="yes">Trade</button></div>`;
    audio.play("jingleQuest", { volume: 0.35 });
    this.ask.animate([{ transform: "translateY(-10px)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 200, easing: "ease-out" });
    const timer = setTimeout(() => (this.ask.hidden = true), 30_000);
    this.ask.querySelectorAll<HTMLButtonElement>("[data-a]").forEach((b) =>
      b.addEventListener("click", () => {
        clearTimeout(timer);
        this.ask.hidden = true;
        audio.play("click", { volume: 0.5 });
        this.room.send("tradeRespond", { accept: b.dataset.a === "yes" });
      }),
    );
  }

  private finish() {
    this.view = null;
    this.mine = [];
    this.coins = 0;
    this.panel.hidden = true;
  }

  private send() {
    this.room.send("tradeOffer", { items: this.mine, coins: this.coins });
  }

  private side(s: TradeSide, title: string, removable: boolean): string {
    const slots = Array.from({ length: TRADE_SLOTS }, (_, k) => {
      const it = s.items[k];
      if (!it) return `<span class="pick empty"></span>`;
      return removable
        ? `<button type="button" class="pick" data-remove="${it.id}" title="${name(it.def)} (tap to take back)">${icon(it.def)}${it.qty > 1 ? `<small>${it.qty}</small>` : ""}</button>`
        : `<span class="pick" title="${name(it.def)}">${icon(it.def)}${it.qty > 1 ? `<small>${it.qty}</small>` : ""}</span>`;
    }).join("");
    return `<div class="trade-side ${s.accepted ? "accepted" : ""}"><h3>${title}${s.accepted ? " ✔" : ""}</h3>
      <div class="pick-grid">${slots}</div><p class="coins-line">🪙 ${s.coins}</p></div>`;
  }

  private render() {
    const v = this.view;
    if (!v) return;
    const bag = this.host.items().filter((i) => isBagPlace(i.place) && !this.mine.includes(i.id));
    this.panel.innerHTML = `
      <div class="head"><h2>🤝 Trading with ${escapeHtml(v.them.name)}</h2><button type="button" class="close" aria-label="Close">✕</button></div>
      <div class="trade-table">${this.side(v.me, "You give", true)}${this.side(v.them, `${escapeHtml(v.them.name)} gives`, false)}</div>
      <label class="coin-row">Coins to give <input type="number" inputmode="numeric" min="0" max="${Math.min(MAX_PRICE, this.host.coins())}" value="${this.coins}" class="coin-in"><button type="button" class="btn small" data-act="coins">Set</button></label>
      <p class="note">Tap things in your bags to put them on the table (${this.mine.length}/${TRADE_SLOTS}). Any change un-ticks both sides.</p>
      <div class="pick-grid bag-pick">${bag.map((i) => `<button type="button" class="pick" data-add="${i.id}" title="${name(i.def)}" ${this.mine.length >= TRADE_SLOTS ? "disabled" : ""}>${icon(i.def)}${i.qty > 1 ? `<small>${i.qty}</small>` : ""}</button>`).join("") || `<span class="note">Your bags are empty.</span>`}</div>
      <div class="farm-acts"><button type="button" class="btn" data-act="cancel">Cancel</button><button type="button" class="btn accept-btn ${v.me.accepted ? "on" : ""}" data-act="accept" ${v.me.accepted ? "disabled" : ""}>${v.me.accepted ? "Waiting…" : "Accept"}</button></div>`;
    this.panel.querySelector(".close")!.addEventListener("click", () => this.room.send("tradeCancel", {}));
    this.panel.querySelectorAll<HTMLButtonElement>("[data-add]").forEach((b) =>
      b.addEventListener("click", () => {
        if (this.mine.length >= TRADE_SLOTS) return;
        this.mine.push(b.dataset.add!);
        audio.play("cloth", { volume: 0.4 });
        this.send();
      }),
    );
    this.panel.querySelectorAll<HTMLButtonElement>("[data-remove]").forEach((b) =>
      b.addEventListener("click", () => {
        this.mine = this.mine.filter((id) => id !== b.dataset.remove);
        audio.play("select", { volume: 0.4 });
        this.send();
      }),
    );
    const coinIn = this.panel.querySelector<HTMLInputElement>(".coin-in");
    this.panel.querySelectorAll<HTMLButtonElement>("[data-act]").forEach((b) =>
      b.addEventListener("click", () => {
        audio.play("click", { volume: 0.5 });
        b.animate([{ transform: "scale(0.9)" }, { transform: "scale(1)" }], { duration: 140 });
        const act = b.dataset.act;
        if (act === "cancel") this.room.send("tradeCancel", {});
        else if (act === "accept") this.room.send("tradeAccept", {});
        else if (act === "coins") {
          const c = Math.floor(Number(coinIn?.value));
          if (!(c >= 0 && c <= this.host.coins() && c <= MAX_PRICE)) return this.host.toast("You don't have that many coins.");
          this.coins = c;
          this.send();
        }
      }),
    );
    // The other side ticked: make it noticeable.
    if (v.them.accepted) this.panel.querySelectorAll(".trade-side.accepted").forEach((el) => el.animate([{ boxShadow: "0 0 0 3px #9fe870" }, { boxShadow: "0 0 0 0 transparent" }], { duration: 600 }));
  }

  /** Handshake sparkle in the middle of the screen. */
  private celebrate() {
    audio.play("jingleQuest", { volume: 0.4 });
    const s = document.createElement("div");
    s.className = "trade-cheer";
    s.textContent = "🤝";
    document.body.append(s);
    s.animate(
      [
        { transform: "translate(-50%, -50%) scale(0.3)", opacity: 0 },
        { transform: "translate(-50%, -50%) scale(1.3)", opacity: 1, offset: 0.4 },
        { transform: "translate(-50%, -80%) scale(1)", opacity: 0 },
      ],
      { duration: 1100, easing: "ease-out" },
    ).onfinish = () => s.remove();
  }
}
