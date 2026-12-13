import type { Room } from "@colyseus/sdk";
import { ITEMS, isBagPlace, type ItemView, type VendorId } from "@talesreach/shared";
import { audio } from "../audio";

const coinWord = (n: number) => `${n} coin${n === 1 ? "" : "s"}`;

interface ShopMsg {
  vendor: VendorId;
  name: string;
  stock: { def: string; price: number }[];
  /** Your standing with the shop's town or guild (prices follow it, task 3.3). */
  standing?: string;
  /** What they'd pay for one of each of your items (by item id). */
  offers: Record<string, number>;
  earned: number;
  cap: number;
}

interface Host {
  items(): ItemView[];
  coins(): number;
  toast(text: string): void;
}

/**
 * A vendor's shop (task 2.9): Buy and Sell tabs. Prices come from the server, which also
 * decides every sale — this only shows them and asks.
 */
export class ShopPanel {
  private readonly panel: HTMLElement;
  private shop: ShopMsg | null = null;
  private tab: "buy" | "sell" = "buy";

  constructor(
    root: HTMLElement,
    private readonly room: Room,
    private readonly host: Host,
  ) {
    this.panel = document.createElement("div");
    this.panel.className = "panel shop-panel";
    this.panel.setAttribute("role", "dialog");
    this.panel.setAttribute("aria-label", "Shop");
    this.panel.hidden = true;
    root.append(this.panel);
    room.onMessage("shop", (m: ShopMsg) => {
      const first = !this.shop;
      this.shop = m;
      this.panel.hidden = false;
      this.render();
      if (first) {
        audio.play("open", { volume: 0.4 });
        this.panel.animate([{ opacity: 0, transform: "translateY(-6px) scale(0.97)" }, { opacity: 1, transform: "none" }], { duration: 160, easing: "ease-out" });
      }
    });
    room.onMessage("rejected", (m: { reason: string }) => {
      if (this.panel.hidden) return;
      // "won't deal with you" is explained by the shared refusal toast (gatherView); just close the stall.
      if (m.reason === "won't deal with you") return this.close();
      const t = m.reason === "too far" ? "Step closer to the shopkeeper to trade." : m.reason === "busy" ? "One moment — still counting your coins." : m.reason === "adults only" ? "That's for grown-ups only." : null;
      if (t) host.toast(t);
    });
    room.onMessage("bought", (m: { def: string; qty: number; total: number }) => {
      host.toast(`Bought ${ITEMS[m.def]?.icon ?? ""} ${ITEMS[m.def]?.name ?? m.def}${m.qty > 1 ? ` ×${m.qty}` : ""} for ${coinWord(m.total)}.`);
    });
    room.onMessage("sold", (m: { def: string; qty: number; total: number; capped: boolean }) => {
      host.toast(`Sold ${ITEMS[m.def]?.name ?? m.def}${m.qty > 1 ? ` ×${m.qty}` : ""} for ${coinWord(m.total)}.${m.capped ? " That's all the shops can pay you today." : ""}`);
      this.coinBurst();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.shop) this.close();
    });
  }

  close() {
    this.shop = null;
    this.panel.hidden = true;
    audio.play("close", { volume: 0.4 });
  }

  private render() {
    const shop = this.shop;
    if (!shop) return;
    const coins = this.host.coins();
    let body: string;
    if (this.tab === "buy") {
      const mood: Record<string, string> = {
        Liked: "😊 They like you here — a little off every price.",
        Honoured: "🏅 You're honoured here — the best prices in town.",
        Distrusted: "😒 They don't trust you — prices are higher.",
        Hated: "😠 They won't serve you.",
      };
      body = (shop.standing && mood[shop.standing] ? `<p class="note standing-note">${mood[shop.standing]}</p>` : "") + shop.stock
        .map((s) => {
          const d = ITEMS[s.def];
          const afford = coins >= s.price;
          return `<div class="ware"><span class="big">${d?.icon ?? "?"}</span><div class="info"><b>${d?.name ?? s.def}</b><span class="note">${d?.blurb ?? ""}</span></div>
            <div class="acts"><button type="button" class="btn small" data-buy="${s.def}" data-qty="1" ${afford ? "" : "disabled"}>🪙 ${s.price}</button>
            ${d && d.stack > 1 ? `<button type="button" class="btn small" data-buy="${s.def}" data-qty="5" ${coins >= s.price * 5 ? "" : "disabled"}>×5</button>` : ""}</div></div>`;
        })
        .join("");
    } else {
      const left = Math.max(0, shop.cap - shop.earned);
      const mine = this.host.items().filter((i) => isBagPlace(i.place) && shop.offers[i.id]);
      body =
        `<p class="note">The shops can pay you <b>${left}</b> more coins today. The more of something they've bought lately, the less they pay for it.</p>` +
        (mine.length
          ? mine
              .map((i) => {
                const d = ITEMS[i.def];
                const each = shop.offers[i.id]!;
                return `<div class="ware"><span class="big">${d?.icon ?? "?"}</span><div class="info"><b>${d?.name ?? i.def}${i.qty > 1 ? ` ×${i.qty}` : ""}</b><span class="note">about 🪙 ${each} each</span></div>
                  <div class="acts"><button type="button" class="btn small" data-sell="${i.id}" data-qty="1" ${left > 0 ? "" : "disabled"}>Sell 1</button>
                  ${i.qty > 1 ? `<button type="button" class="btn small" data-sell="${i.id}" data-qty="${i.qty}" ${left > 0 ? "" : "disabled"}>All</button>` : ""}</div></div>`;
              })
              .join("")
          : `<p class="note">Nothing in your bags he'd buy. (Worn gear has to come off first.)</p>`);
    }
    this.panel.innerHTML = `
      <div class="head"><h2>🛒 ${shop.name}</h2><span class="purse">🪙 ${coins}</span><button type="button" class="close" aria-label="Close">✕</button></div>
      <div class="tabs" role="tablist">
        <button type="button" role="tab" class="tab ${this.tab === "buy" ? "on" : ""}" data-tab="buy" aria-selected="${this.tab === "buy"}">Buy</button>
        <button type="button" role="tab" class="tab ${this.tab === "sell" ? "on" : ""}" data-tab="sell" aria-selected="${this.tab === "sell"}">Sell</button>
      </div>
      <div class="wares">${body}</div>`;
    this.panel.querySelector(".close")!.addEventListener("click", () => this.close());
    this.panel.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((b) =>
      b.addEventListener("click", () => {
        this.tab = b.dataset.tab as "buy" | "sell";
        audio.play("select", { volume: 0.35 });
        this.render();
      }),
    );
    this.panel.querySelectorAll<HTMLButtonElement>("[data-buy]").forEach((b) =>
      b.addEventListener("click", () => {
        this.room.send("buy", { vendor: shop.vendor, def: b.dataset.buy!, qty: Number(b.dataset.qty) });
        b.animate([{ transform: "scale(0.9)" }, { transform: "scale(1)" }], { duration: 140 });
      }),
    );
    this.panel.querySelectorAll<HTMLButtonElement>("[data-sell]").forEach((b) =>
      b.addEventListener("click", () => {
        this.room.send("sell", { vendor: shop.vendor, id: b.dataset.sell!, qty: Number(b.dataset.qty) });
        b.animate([{ transform: "scale(0.9)" }, { transform: "scale(1)" }], { duration: 140 });
      }),
    );
  }

  /** Coins tumble into the purse. */
  private coinBurst() {
    const purse = this.panel.querySelector(".purse");
    if (!purse) return;
    purse.animate([{ transform: "scale(1.35)", color: "#ffe14a" }, { transform: "scale(1)" }], { duration: 400, easing: "ease-out" });
  }
}
