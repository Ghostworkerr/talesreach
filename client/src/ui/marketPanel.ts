import type { Room } from "@colyseus/sdk";
import {
  ITEMS, ITEM_IDS, MAX_ORDER_QTY, MAX_PRICE, policy, isBagPlace, listingFee, sellerGets,
  type ItemView, type MarketView,
} from "@talesreach/shared";
import { audio } from "../audio";

interface Host {
  items(): ItemView[];
  coins(): number;
  toast(text: string): void;
}

type Tab = "buy" | "sell" | "orders" | "parcels";

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const name = (def: string) => ITEMS[def]?.name ?? def;
const icon = (def: string) => ITEMS[def]?.icon ?? "?";
const days = (ms: number) => (ms <= 0 ? "expired" : ms < 86_400_000 ? `${Math.max(1, Math.round(ms / 3_600_000))}h left` : `${Math.round(ms / 86_400_000)}d left`);

/** Why the post or a trade said no, in plain words. */
const REFUSALS: Record<string, string> = {
  "already sold": "Someone bought that first.",
  "the price changed": "That price has changed — have another look.",
  "that's yours": "That's your own listing.",
  "that's your order": "That's your own order.",
  "bags full": "Your bags are full.",
  "too many listings": "You can have 8 things listed at once.",
  "too many orders": "You can have 5 orders at once.",
  "not enough coins for the fee": "You need a coin or two for the listing fee.",
  "not in your bags": "That isn't in your bags any more.",
  "you don't have enough": "You don't have enough of that.",
  "order closed": "That order is already closed.",
  "finish your trade first": "Finish your trade first.",
  "already trading": "You're already trading with someone.",
  "they're busy": "They're busy trading with someone else.",
  "not yours": "That isn't yours to trade.",
  "no invitation": "That invitation has run out.",
};

/**
 * The Trading Post (task 3.1): buy what other players listed, list your own things, post and
 * fill "wanted" orders, and collect parcels. The server sets every price and does every swap.
 */
export class MarketPanel {
  private readonly panel: HTMLElement;
  private view: MarketView | null = null;
  private tab: Tab = "buy";
  /** Selling: the item being priced. */
  private pricing: string | null = null;
  private orderDef = "iron_ore";

  constructor(
    root: HTMLElement,
    private readonly room: Room,
    private readonly host: Host,
  ) {
    this.panel = document.createElement("div");
    this.panel.className = "panel shop-panel market-panel";
    this.panel.setAttribute("role", "dialog");
    this.panel.setAttribute("aria-label", "Trading Post");
    this.panel.hidden = true;
    root.append(this.panel);
    room.onMessage("market", (m: MarketView) => {
      const first = !this.view;
      this.view = m;
      this.panel.hidden = false;
      this.render();
      if (first) {
        audio.play("open", { volume: 0.4 });
        this.panel.animate([{ opacity: 0, transform: "translate(-50%, -6px) scale(0.97)" }, { opacity: 1, transform: "translate(-50%, 0)" }], { duration: 160, easing: "ease-out" });
      }
    });
    room.onMessage("marketDone", (m: { kind: string; text: string }) => {
      host.toast(m.text);
      this.pricing = null;
      this.burst(m.kind === "bought" || m.kind === "collected" ? "📦" : "🪙");
    });
    room.onMessage("inventory", () => setTimeout(() => this.view && this.render(), 0));
    room.onMessage("rejected", (m: { reason: string }) => {
      const text = REFUSALS[m.reason];
      if (text) host.toast(text);
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.view) this.close();
    });
  }

  close() {
    this.view = null;
    this.pricing = null;
    this.panel.hidden = true;
    audio.play("close", { volume: 0.4 });
  }

  private bagItems(): ItemView[] {
    return this.host.items().filter((i) => isBagPlace(i.place));
  }

  private have(def: string): number {
    return this.bagItems()
      .filter((i) => i.def === def)
      .reduce((n, i) => n + i.qty, 0);
  }

  private render() {
    const v = this.view;
    if (!v) return;
    const coins = this.host.coins();
    let body: string;
    if (this.tab === "buy") {
      const others = v.listings.filter((l) => !l.mine && l.expires > Date.now());
      body = others.length
        ? others
            .map(
              (l) => `<div class="ware"><span class="big">${icon(l.def)}</span><div class="info"><b>${name(l.def)}${l.qty > 1 ? ` ×${l.qty}` : ""}</b>
              <span class="note">from ${escapeHtml(l.seller)} · ${days(l.expires - Date.now())}</span></div>
              <div class="acts"><button type="button" class="btn small" data-buy="${l.id}" data-price="${l.price}" ${coins >= l.price ? "" : "disabled"}>🪙 ${l.price}</button></div></div>`,
            )
            .join("")
        : `<p class="note">Nothing for sale right now. Check back later — or put something up yourself.</p>`;
    } else if (this.tab === "sell") {
      const mine = v.listings.filter((l) => l.mine);
      const bag = this.bagItems();
      const pricing = this.pricing ? bag.find((i) => i.id === this.pricing) : undefined;
      const suggest = pricing ? Math.max(1, (ITEMS[pricing.def]?.value ?? 1) * pricing.qty) : 0;
      body =
        `<p class="note">Listing costs ${listingFee(100)} coins per 100 (at least 1). When it sells, the post keeps ${policy.salesTax}% (set by the crown) and the rest is yours — even while you're away. Up to 8 at a time, for a week.</p>` +
        ((this.view as MarketView & { toll?: number })?.toll ? `<p class="note">☀️ Sunreach's caravan toll: buyers here pay ${(this.view as MarketView & { toll?: number }).toll}% on top of the price.</p>` : "") +
        (pricing
          ? `<div class="pricing"><b>${icon(pricing.def)} ${name(pricing.def)}${pricing.qty > 1 ? ` ×${pricing.qty}` : ""}</b>
              <label>Price 🪙 <input type="number" inputmode="numeric" min="1" max="${MAX_PRICE}" value="${suggest}" class="price-in"></label>
              <span class="note fee-note"></span>
              <div class="acts"><button type="button" class="btn small" data-act="cancel-price">Back</button><button type="button" class="btn small" data-act="list">List it</button></div></div>`
          : bag.length
            ? `<p class="note"><b>Tap something to sell:</b></p><div class="pick-grid">${bag.map((i) => `<button type="button" class="pick" data-pick="${i.id}" title="${name(i.def)}">${icon(i.def)}${i.qty > 1 ? `<small>${i.qty}</small>` : ""}</button>`).join("")}</div>`
            : `<p class="note">Your bags are empty.</p>`) +
        (mine.length
          ? `<h3>Your listings</h3>` +
            mine
              .map(
                (l) => `<div class="ware"><span class="big">${icon(l.def)}</span><div class="info"><b>${name(l.def)}${l.qty > 1 ? ` ×${l.qty}` : ""} — 🪙 ${l.price}</b>
                <span class="note">you'd get 🪙 ${sellerGets(l.price)} · ${days(l.expires - Date.now())}</span></div>
                <div class="acts"><button type="button" class="btn small" data-unlist="${l.id}">Take back</button></div></div>`,
              )
              .join("")
          : "");
    } else if (this.tab === "orders") {
      const others = v.orders.filter((o) => !o.mine && o.expires > Date.now());
      const mine = v.orders.filter((o) => o.mine);
      const options = (ITEM_IDS as readonly string[])
        .filter((d) => (ITEMS[d]?.value ?? 0) > 0)
        .map((d) => `<option value="${d}" ${d === this.orderDef ? "selected" : ""}>${icon(d)} ${name(d)}</option>`)
        .join("");
      body =
        (others.length
          ? others
              .map((o) => {
                const got = this.have(o.def);
                const n = Math.min(got, o.qty);
                return `<div class="ware"><span class="big">${icon(o.def)}</span><div class="info"><b>Wanted: ${o.qty} × ${name(o.def)}</b>
                <span class="note">${escapeHtml(o.buyer)} pays 🪙 ${o.price} each · you have ${got}</span></div>
                <div class="acts"><button type="button" class="btn small" data-fill="${o.id}" data-qty="${n}" ${n > 0 ? "" : "disabled"}>Hand over ${n || ""}</button></div></div>`;
              })
              .join("")
          : `<p class="note">No orders from other travellers right now.</p>`) +
        `<h3>Post an order</h3><div class="order-form">
          <select class="order-def" aria-label="What you want">${options}</select>
          <label>How many <input type="number" inputmode="numeric" class="order-qty" min="1" max="${MAX_ORDER_QTY}" value="5"></label>
          <label>🪙 each <input type="number" inputmode="numeric" class="order-price" min="1" max="${MAX_PRICE}" value="${ITEMS[this.orderDef]?.value ?? 1}"></label>
          <span class="note order-note"></span>
          <button type="button" class="btn small" data-act="post">Post order</button></div>` +
        (mine.length
          ? `<h3>Your orders</h3>` +
            mine
              .map(
                (o) => `<div class="ware"><span class="big">${icon(o.def)}</span><div class="info"><b>${o.qty} × ${name(o.def)} at 🪙 ${o.price}</b>
                <span class="note">🪙 ${o.qty * o.price} held · ${days(o.expires - Date.now())}</span></div>
                <div class="acts"><button type="button" class="btn small" data-unorder="${o.id}">Stop</button></div></div>`,
              )
              .join("")
          : "");
    } else {
      body = v.parcels.length
        ? `<div class="pick-grid">${v.parcels.map((p) => `<span class="pick parcel" title="${name(p.def)}">${icon(p.def)}${p.qty > 1 ? `<small>${p.qty}</small>` : ""}</span>`).join("")}</div>
           <button type="button" class="btn" data-act="collect">📦 Collect into my bags</button>`
        : `<p class="note">No parcels. Goods from filled orders and listings that ran out wait here for you.</p>`;
    }
    const tab = (id: Tab, label: string) => `<button type="button" role="tab" class="tab ${this.tab === id ? "on" : ""}" data-tab="${id}" aria-selected="${this.tab === id}">${label}</button>`;
    this.panel.innerHTML = `
      <div class="head"><h2>🏪 Trading Post</h2><span class="purse">🪙 ${coins}</span><button type="button" class="close" aria-label="Close">✕</button></div>
      <div class="tabs" role="tablist">${tab("buy", "Buy")}${tab("sell", "Sell")}${tab("orders", "Orders")}${tab("parcels", `Parcels${v.parcels.length ? ` (${v.parcels.length})` : ""}`)}</div>
      <div class="wares">${body}</div>`;
    this.wire();
  }

  private press(b: HTMLElement) {
    audio.play("click", { volume: 0.5 });
    b.animate([{ transform: "scale(0.9)" }, { transform: "scale(1)" }], { duration: 140 });
  }

  private wire() {
    const q = <T extends HTMLElement>(sel: string) => this.panel.querySelectorAll<T>(sel);
    this.panel.querySelector(".close")!.addEventListener("click", () => this.close());
    q<HTMLButtonElement>("[data-tab]").forEach((b) =>
      b.addEventListener("click", () => {
        this.tab = b.dataset.tab as Tab;
        this.pricing = null;
        audio.play("select", { volume: 0.35 });
        this.render();
      }),
    );
    q<HTMLButtonElement>("[data-buy]").forEach((b) =>
      b.addEventListener("click", () => {
        this.press(b);
        this.room.send("marketBuy", { listing: Number(b.dataset.buy), price: Number(b.dataset.price) });
      }),
    );
    q<HTMLButtonElement>("[data-pick]").forEach((b) =>
      b.addEventListener("click", () => {
        this.pricing = b.dataset.pick!;
        audio.play("select", { volume: 0.4 });
        this.render();
      }),
    );
    const priceIn = this.panel.querySelector<HTMLInputElement>(".price-in");
    const feeNote = this.panel.querySelector<HTMLElement>(".fee-note");
    const showFee = () => {
      const p = Math.floor(Number(priceIn?.value));
      if (feeNote) feeNote.textContent = p >= 1 && p <= MAX_PRICE ? `Fee now 🪙 ${listingFee(p)}. If it sells you get 🪙 ${sellerGets(p)}.` : `Pick a price from 1 to ${MAX_PRICE}.`;
    };
    priceIn?.addEventListener("input", showFee);
    showFee();
    q<HTMLButtonElement>("[data-unlist]").forEach((b) =>
      b.addEventListener("click", () => {
        this.press(b);
        this.room.send("marketCancel", { listing: Number(b.dataset.unlist) });
      }),
    );
    q<HTMLButtonElement>("[data-fill]").forEach((b) =>
      b.addEventListener("click", () => {
        this.press(b);
        this.room.send("orderFill", { order: Number(b.dataset.fill), qty: Number(b.dataset.qty) });
      }),
    );
    q<HTMLButtonElement>("[data-unorder]").forEach((b) =>
      b.addEventListener("click", () => {
        this.press(b);
        this.room.send("orderCancel", { order: Number(b.dataset.unorder) });
      }),
    );
    const defSel = this.panel.querySelector<HTMLSelectElement>(".order-def");
    const qtyIn = this.panel.querySelector<HTMLInputElement>(".order-qty");
    const eachIn = this.panel.querySelector<HTMLInputElement>(".order-price");
    const orderNote = this.panel.querySelector<HTMLElement>(".order-note");
    const showOrder = () => {
      const total = Math.floor(Number(qtyIn?.value)) * Math.floor(Number(eachIn?.value));
      if (orderNote) orderNote.textContent = total > 0 && total <= MAX_PRICE ? `The post holds 🪙 ${total} (+ fee 🪙 ${listingFee(total)}) until it's filled.` : "Check the numbers.";
    };
    defSel?.addEventListener("change", () => {
      this.orderDef = defSel.value;
      if (eachIn) eachIn.value = String(ITEMS[this.orderDef]?.value ?? 1);
      showOrder();
    });
    qtyIn?.addEventListener("input", showOrder);
    eachIn?.addEventListener("input", showOrder);
    showOrder();
    q<HTMLButtonElement>("[data-act]").forEach((b) =>
      b.addEventListener("click", () => {
        const act = b.dataset.act!;
        this.press(b);
        if (act === "cancel-price") {
          this.pricing = null;
          this.render();
        } else if (act === "list" && this.pricing) {
          const price = Math.floor(Number(priceIn?.value));
          if (!(price >= 1 && price <= MAX_PRICE)) return this.host.toast(`Pick a price from 1 to ${MAX_PRICE}.`);
          this.room.send("marketList", { id: this.pricing, price });
        } else if (act === "post") {
          const qty = Math.floor(Number(qtyIn?.value));
          const price = Math.floor(Number(eachIn?.value));
          if (!(qty >= 1 && qty <= MAX_ORDER_QTY && price >= 1 && qty * price <= MAX_PRICE)) return this.host.toast("Check the numbers for your order.");
          this.room.send("orderPost", { def: defSel?.value ?? this.orderDef, qty, price });
        } else if (act === "collect") this.room.send("parcelCollect", {});
      }),
    );
  }

  /** A little shower of coins (or a parcel) over the purse. */
  private burst(symbol: string) {
    const purse = this.panel.querySelector(".purse");
    if (!purse) return;
    purse.animate([{ transform: "scale(1.35)", color: "#ffe14a" }, { transform: "scale(1)" }], { duration: 400, easing: "ease-out" });
    const r = purse.getBoundingClientRect();
    for (let i = 0; i < 8; i++) {
      const s = document.createElement("span");
      s.className = "fly-coin";
      s.textContent = symbol;
      s.style.left = `${r.left + r.width / 2}px`;
      s.style.top = `${r.top}px`;
      document.body.append(s);
      const a = (i / 8) * Math.PI * 2;
      s.animate(
        [
          { transform: "translate(0,0) scale(0.6)", opacity: 1 },
          { transform: `translate(${Math.cos(a) * 40}px, ${Math.sin(a) * 30 - 20}px) scale(1)`, opacity: 0 },
        ],
        { duration: 650, easing: "ease-out" },
      ).onfinish = () => s.remove();
    }
  }
}
