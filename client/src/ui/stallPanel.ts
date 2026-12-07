import type { Room } from "@colyseus/sdk";
import {
  ITEMS, MAX_PRICE, STALL_MAX_WEEKS, STALL_NAME_MAX, isBagPlace, policy, sellerGets,
  type ItemView, type StallId, type StallView,
} from "@talesreach/shared";
import { audio } from "../audio";
import { escapeHtml } from "./marketPanel";

interface Host {
  items(): ItemView[];
  coins(): number;
  toast(text: string): void;
}

const name = (def: string) => ITEMS[def]?.name ?? def;
const icon = (def: string) => ITEMS[def]?.icon ?? "?";
const left = (ms: number) => (ms < 86_400_000 ? `${Math.max(1, Math.round(ms / 3_600_000))}h` : `${Math.round(ms / 86_400_000)} days`);

/** Why a stall said no, in plain words. */
const REFUSALS: Record<string, string> = {
  "stall taken": "Someone else keeps this stall.",
  "one stall": "You already keep a stall — one each.",
  "paid up": `You've paid as far ahead as allowed (${STALL_MAX_WEEKS} weeks).`,
  "not your stall": "That isn't your stall.",
  "stall full": "Your stall is full — take something down first.",
  "stall closed": "This stall is closed.",
  "bad name": "Try another name.",
};

/**
 * Task 4.3: a player's market stall (or the Millbrook Inn's counter). Shoppers see the goods and
 * buy; a free stall can be rented; the keeper names it, stocks it from their bags, takes things
 * back, pays ahead or gives it up. The server checks and does everything.
 */
export class StallPanel {
  private readonly panel: HTMLElement;
  private view: StallView | null = null;
  private pricing: string | null = null;

  constructor(
    root: HTMLElement,
    private readonly room: Room,
    private readonly host: Host,
  ) {
    this.panel = document.createElement("div");
    this.panel.className = "panel shop-panel market-panel stall-panel";
    this.panel.setAttribute("role", "dialog");
    this.panel.setAttribute("aria-label", "Stall");
    this.panel.hidden = true;
    root.append(this.panel);
    room.onMessage("stall", (v: StallView) => {
      const first = !this.view || this.view.id !== v.id;
      this.view = v;
      this.panel.hidden = false;
      this.render();
      if (first) {
        audio.play("open", { volume: 0.4 });
        this.panel.animate([{ opacity: 0, transform: "translate(-50%, -6px) scale(0.97)" }, { opacity: 1, transform: "translate(-50%, 0)" }], { duration: 160, easing: "ease-out" });
      }
    });
    room.onMessage("stallDone", (m: { kind: string; text: string }) => {
      host.toast(m.text);
      this.pricing = null;
      if (m.kind === "rented") audio.play("jingleQuest", { volume: 0.45 });
    });
    room.onMessage("inventory", () => setTimeout(() => this.view && !this.panel.hidden && this.render(), 0));
    room.onMessage("rejected", (m: { reason: string }) => {
      const t = REFUSALS[m.reason];
      if (t && this.view) host.toast(t);
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.view) this.close();
    });
  }

  /** Ask the server for a stall (when you walk up and press the action button). */
  open(id: StallId) {
    this.room.send("stallOpen", { stall: id });
  }

  close() {
    this.view = null;
    this.pricing = null;
    this.panel.hidden = true;
    audio.play("close", { volume: 0.4 });
  }

  private render() {
    const v = this.view;
    if (!v) return;
    const coins = this.host.coins();
    const mine = !!v.owner?.mine;
    const what = v.kind === "inn" ? "inn" : "stall";
    let body: string;
    if (!v.owner) {
      body = `<p>This ${what} is <b>free to rent</b>: 🪙 ${v.rent} a week, paid ahead (up to ${STALL_MAX_WEEKS} weeks). Name it, stock it from your bags at your own prices, and sell even while you're away. Sales pay the crown's ${policy.salesTax}% tax; there's no listing fee.</p>
        ${v.kind === "inn" ? `<p class="note">The leaseholder of the Millbrook Inn names the inn — the name hangs over its door.</p>` : ""}
        ${v.canRent ? `<p class="note">${escapeHtml(REFUSALS[v.canRent] ?? (v.canRent === "adults only" ? "Running an inn is for adult accounts." : v.canRent === "wanted" ? "Not while you're Wanted." : ""))}</p>` : this.rentButtons(v, coins)}`;
    } else {
      body = `<p class="note">${mine ? `Your ${what} — paid for ${left(v.until - Date.now())} more.` : `Kept by ${escapeHtml(v.owner.name)}.`}</p>`;
      body += v.goods.length
        ? v.goods
            .map(
              (g) => `<div class="ware"><span class="big">${icon(g.def)}</span><div class="info"><b>${name(g.def)}${g.qty > 1 ? ` ×${g.qty}` : ""}</b>${mine ? `<span class="note">you'd get 🪙 ${sellerGets(g.price)}</span>` : ""}</div>
              <div class="acts">${mine ? `<span>🪙 ${g.price}</span><button type="button" class="btn small" data-take="${g.id}">Take back</button>` : `<button type="button" class="btn small" data-buy="${g.id}" data-price="${g.price}" ${coins >= g.price ? "" : "disabled"}>🪙 ${g.price}</button>`}</div></div>`,
            )
            .join("")
        : `<p class="note">${mine ? "Nothing on show yet — put something out below." : "Nothing on the counter right now."}</p>`;
      if (mine) {
        const bag = this.host.items().filter((i) => isBagPlace(i.place));
        const pricing = this.pricing ? bag.find((i) => i.id === this.pricing) : undefined;
        const suggest = pricing ? Math.max(1, (ITEMS[pricing.def]?.value ?? 1) * pricing.qty) : 0;
        body += `<h3>Stock (${v.goods.length}/${v.slots})</h3>`;
        body += pricing
          ? `<div class="pricing"><b>${icon(pricing.def)} ${name(pricing.def)}${pricing.qty > 1 ? ` ×${pricing.qty}` : ""}</b>
              <label>Price 🪙 <input type="number" inputmode="numeric" min="1" max="${MAX_PRICE}" value="${suggest}" class="price-in"></label>
              <div class="acts"><button type="button" class="btn small" data-act="back">Back</button><button type="button" class="btn small" data-act="stock">Put out</button></div></div>`
          : bag.length
            ? `<p class="note"><b>Tap something to put out:</b></p><div class="pick-grid">${bag.map((i) => `<button type="button" class="pick" data-pick="${i.id}" title="${name(i.def)}">${icon(i.def)}${i.qty > 1 ? `<small>${i.qty}</small>` : ""}</button>`).join("")}</div>`
            : `<p class="note">Your bags are empty.</p>`;
        body += `<h3>Sign</h3><form class="stall-name"><input name="n" maxlength="${STALL_NAME_MAX}" value="${escapeHtml(v.name)}" aria-label="${what} name"><button class="btn small">Paint the sign</button></form>`;
        body += `<h3>Lease</h3>${v.canRent ? `<p class="note">${escapeHtml(REFUSALS[v.canRent] ?? "")}</p>` : this.rentButtons(v, coins)}
          <p><button type="button" class="btn small danger" data-act="leave">Give up the ${what}</button></p>`;
      }
    }
    this.panel.innerHTML = `
      <div class="head"><h2>${v.kind === "inn" ? "🍺" : "⛺"} ${escapeHtml(v.name)}</h2><span class="purse">🪙 ${coins}</span><button type="button" class="close" aria-label="Close">✕</button></div>
      <div class="wares">${body}</div>`;
    this.wire();
  }

  private rentButtons(v: StallView, coins: number) {
    return `<p class="acts">${[1, 2, 4]
      .filter((w) => w <= STALL_MAX_WEEKS)
      .map((w) => `<button type="button" class="btn small" data-rent="${w}" ${coins >= v.rent * w ? "" : "disabled"}>${v.owner ? "Pay" : "Rent"} ${w} week${w === 1 ? "" : "s"} · 🪙 ${v.rent * w}</button>`)
      .join(" ")}</p>`;
  }

  private press(b: HTMLElement) {
    audio.play("click", { volume: 0.5 });
    b.animate([{ transform: "scale(0.9)" }, { transform: "scale(1)" }], { duration: 140 });
  }

  private wire() {
    const v = this.view!;
    const stall = v.id;
    const q = <T extends HTMLElement>(sel: string) => this.panel.querySelectorAll<T>(sel);
    this.panel.querySelector(".close")!.addEventListener("click", () => this.close());
    q<HTMLButtonElement>("[data-buy]").forEach((b) =>
      b.addEventListener("click", () => {
        this.press(b);
        this.room.send("stallBuy", { stall, listing: Number(b.dataset.buy), price: Number(b.dataset.price) });
      }),
    );
    q<HTMLButtonElement>("[data-take]").forEach((b) =>
      b.addEventListener("click", () => {
        this.press(b);
        this.room.send("stallTake", { stall, listing: Number(b.dataset.take) });
      }),
    );
    q<HTMLButtonElement>("[data-rent]").forEach((b) =>
      b.addEventListener("click", () => {
        this.press(b);
        this.room.send("stallRent", { stall, weeks: Number(b.dataset.rent) });
      }),
    );
    q<HTMLButtonElement>("[data-pick]").forEach((b) =>
      b.addEventListener("click", () => {
        this.pricing = b.dataset.pick!;
        audio.play("select", { volume: 0.35 });
        this.render();
      }),
    );
    this.panel.querySelector<HTMLFormElement>(".stall-name")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const n = String(new FormData(e.target as HTMLFormElement).get("n") ?? "").trim();
      if (n) this.room.send("stallName", { stall, name: n.slice(0, STALL_NAME_MAX) });
    });
    q<HTMLButtonElement>("[data-act]").forEach((b) =>
      b.addEventListener("click", () => {
        this.press(b);
        const act = b.dataset.act;
        if (act === "back") {
          this.pricing = null;
          this.render();
        } else if (act === "stock" && this.pricing) {
          const price = Math.floor(Number(this.panel.querySelector<HTMLInputElement>(".price-in")?.value));
          if (!(price >= 1 && price <= MAX_PRICE)) return this.host.toast(`Pick a price from 1 to ${MAX_PRICE}.`);
          this.room.send("stallStock", { stall, id: this.pricing, price });
        } else if (act === "leave" && confirm("Give up the lease? Rent already paid isn't returned; unsold goods wait at the Trading Post.")) {
          this.room.send("stallLeave", { stall });
        }
      }),
    );
  }
}
