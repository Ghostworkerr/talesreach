import type { Room } from "@colyseus/sdk";
import { ADULT_ONLY_ITEMS, ITEMS, TABLE_MENUS } from "@talesreach/shared";
import { isMinorHere } from "../account";
import { audio } from "../audio";

interface Host {
  toast(text: string): void;
  coins(): number;
  /** Map I'm on, and am I sitting on a chair? */
  mapName(): string;
  sittingOnChair(): boolean;
  /** The waiter's name on this map. */
  waiterName(): string;
  /** Is the waiter on shift (not resting or asleep)? */
  kitchenOpen(): boolean;
}

const REFUSALS: Record<string, string> = {
  "sit at a table": "Sit down at a table first, then order.",
  "not on the menu": "That's not on the menu here.",
  "kitchen closed": "The kitchen's closed for the night — the bar still sells food.",
  "table full": "Your table's full! Eat something first.",
  "not yours": "That's someone else's dinner!",
  "empty plate": "Nothing left on that plate.",
};

/**
 * The 🍽️ Order button (owner request): appears while you sit at an inn table. It opens the menu;
 * pick a dish and the waiter brings it to your table.
 */
export class MealPanel {
  private readonly button: HTMLButtonElement;
  private readonly panel: HTMLElement;
  private shown = false;

  constructor(
    private readonly root: HTMLElement,
    private readonly room: Room,
    private readonly host: Host,
  ) {
    this.button = document.createElement("button");
    this.button.type = "button";
    this.button.className = "btn meal-btn";
    this.button.textContent = "🍽️ Order";
    this.button.hidden = true;
    this.button.addEventListener("click", () => this.toggle());
    this.panel = document.createElement("div");
    this.panel.className = "panel meal-panel";
    this.panel.setAttribute("role", "dialog");
    this.panel.setAttribute("aria-label", "Menu");
    this.panel.hidden = true;
    root.append(this.button, this.panel);
    room.onMessage("rejected", (m: { reason: string }) => {
      const t = REFUSALS[m.reason];
      if (t) host.toast(t);
    });
  }

  /** Every frame: show the button only while sitting at a table where there's service. */
  update() {
    // Play-test: the menu opened at night only to say "kitchen's closed". No waiter, no menu.
    const show = this.host.sittingOnChair() && !!TABLE_MENUS[this.host.mapName()] && this.host.kitchenOpen();
    if (show === this.shown) return;
    this.shown = show;
    this.button.hidden = !show;
    if (show) this.button.animate([{ transform: "scale(0.6)", opacity: 0 }, { transform: "scale(1)", opacity: 1 }], { duration: 220, easing: "ease-out" });
    else this.panel.hidden = true;
  }

  private toggle() {
    const open = this.panel.hidden;
    this.panel.hidden = !open;
    audio.play(open ? "open" : "close", { volume: 0.4 });
    if (open) this.render();
  }

  private render() {
    const menu = TABLE_MENUS[this.host.mapName()];
    if (!menu) return;
    const coins = this.host.coins();
    const rows = Object.entries(menu.dishes)
      .filter(([def]) => !(isMinorHere() && ADULT_ONLY_ITEMS.includes(def)))
      .map(([def, price]) => {
        const item = ITEMS[def];
        if (!item) return "";
        const f = item.food ?? {};
        const what = [f.hunger ? `🍖 +${f.hunger}` : "", f.thirst ? `💧 +${f.thirst}` : "", f.warmth ? `🔥 +${f.warmth}` : ""].filter(Boolean).join(" ");
        return `<li><button type="button" class="btn dish" data-def="${def}" ${coins < price ? "disabled" : ""}>
          <span class="icon">${item.icon}</span><span class="name">${item.name}<small>${what}</small></span><span class="price">🪙 ${price}</span></button></li>`;
      })
      .join("");
    this.panel.innerHTML = `<div class="head"><h2>🍽️ Menu</h2><button type="button" class="close" aria-label="Close">✕</button></div>
      <p class="note">${this.host.waiterName()} will bring it to your table.</p><ul class="dishes">${rows}</ul>`;
    this.panel.querySelector(".close")!.addEventListener("click", () => this.toggle());
    this.panel.querySelectorAll<HTMLButtonElement>("[data-def]").forEach((b) =>
      b.addEventListener("click", () => {
        audio.play("click", { volume: 0.5 });
        this.room.send("orderMeal", { dish: b.dataset.def! });
        this.panel.hidden = true;
      }),
    );
  }
}
