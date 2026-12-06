import type { Room } from "@colyseus/sdk";
import {
  BAG_SIZE,
  EQUIP_SLOTS,
  EQUIP_SLOT_NAMES,
  INTERACT_RANGE,
  ITEMS,
  RECIPES_COOK,
  armourFactor,
  repairCost,
  type EquipSlot,
  type GameMap,
  type ItemView,
  type Vec2, itemLabel, qualityOf } from "@talesreach/shared";
import { audio } from "../audio";

interface Host {
  myPosition(): Vec2 | null;
  map(): GameMap;
  /** Standing at a fire (you can cook). */
  nearFire?(): boolean;
}

/**
 * Bags and equipment (🎒, I key). Tap an item to see it; then Equip / Take off / Mend / Throw
 * away, or tap an empty space to move it there. Everything is only a request: the server
 * moves the items and sends back the real inventory.
 */
export class InventoryPanel {
  private readonly button: HTMLButtonElement;
  private readonly badge: HTMLElement;
  private readonly panel: HTMLElement;
  private items: ItemView[] = [];
  /** What's in your bags right now (the Drink / Cook button looks for raw food). */
  get contents(): ItemView[] {
    return this.items;
  }
  private selected: string | null = null;
  private open = false;
  /** Items that just arrived (they pop in). */
  private fresh = new Set<string>();
  private known = new Set<string>();

  constructor(
    private readonly root: HTMLElement,
    private readonly room: Room,
    private readonly host: Host,
  ) {
    this.button = document.createElement("button");
    this.button.type = "button";
    this.button.className = "btn square icon-btn bag-btn";
    this.button.textContent = "🎒";
    this.button.setAttribute("aria-label", "Bags (I)");
    this.button.title = "Bags (I)";
    this.button.addEventListener("click", () => this.toggle());
    this.badge = document.createElement("span");
    this.badge.className = "bag-badge";
    this.badge.hidden = true;
    this.button.append(this.badge);
    this.panel = document.createElement("div");
    this.panel.className = "panel bag-panel";
    this.panel.setAttribute("role", "dialog");
    this.panel.setAttribute("aria-label", "Bags and equipment");
    this.panel.hidden = true;
    root.append(this.button, this.panel);

    room.onMessage("inventory", (m: { items: ItemView[] }) => {
      for (const it of m.items) if (this.known.size && !this.known.has(it.id)) this.fresh.add(it.id);
      this.known = new Set(m.items.map((i) => i.id));
      this.items = m.items;
      if (this.selected && !this.items.some((i) => i.id === this.selected)) this.selected = null;
      if (this.open) this.render();
    });
    room.onMessage("wear", (m: { id: string; dur: number }) => {
      const it = this.items.find((i) => i.id === m.id);
      if (it) it.dur = m.dur;
      if (this.open) this.render();
    });
    room.onMessage("itemsGained", (m: { given: { def: string; qty: number }[]; lost: { def: string; qty: number }[] }) => this.gained(m.given, m.lost));
    room.onMessage("repaired", (m: { cost: number }) => {
      audio.play("confirm", { volume: 0.6 });
      this.flash(`Mended for ${m.cost} coins.`);
    });
    room.onMessage("openInventory", () => {
      if (!this.open) this.toggle();
    });
    room.onMessage("broke", (m: { id: string }) => {
      if (m.id === room.sessionId) audio.play("hitHeavy", { volume: 0.5, detune: 900 });
    });
    document.addEventListener("keydown", (e) => {
      const a = document.activeElement;
      if (a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement || a instanceof HTMLSelectElement) return;
      if (e.key === "i" || e.key === "I") this.toggle();
      if (e.key === "Escape" && this.open) this.toggle();
    });
    // Ask once at the start so new loot can be told apart.
    setTimeout(() => room.send("inventory", {}), 1500);
  }

  /** Open the bag (if it isn't already). */
  show() {
    if (!this.open) this.toggle();
  }

  toggle() {
    this.open = !this.open;
    audio.play(this.open ? "open" : "close", { volume: 0.4 });
    this.panel.hidden = !this.open;
    if (this.open) {
      this.badge.hidden = true;
      this.room.send("inventory", {});
      this.render();
      this.panel.animate([{ opacity: 0, transform: "translateY(-6px) scale(0.97)" }, { opacity: 1, transform: "none" }], { duration: 160, easing: "ease-out" });
    } else this.selected = null;
  }

  private nearAnvil(): boolean {
    const me = this.host.myPosition();
    if (!me) return false;
    return this.host.map().points.some((p) => p.type === "anvil" && Math.hypot(p.x - me.x, p.y - me.y) <= INTERACT_RANGE + 6);
  }

  private render() {
    const at = (place: string) => this.items.find((i) => i.place === place);
    const slotHtml = (it: ItemView | undefined, place: string, label?: string) => {
      const def = it ? ITEMS[it.def] : undefined;
      const max = def?.durability ?? 0;
      const broken = it && max > 0 && it.dur <= 0;
      const pct = it && max ? Math.round((it.dur / max) * 100) : 0;
      return `<button type="button" class="slot ${it ? "full" : "empty"} ${this.selected && it?.id === this.selected ? "sel" : ""} ${broken ? "broken" : ""} ${it && this.fresh.has(it.id) ? "fresh" : ""}"
        data-place="${place}" ${it ? `data-id="${it.id}"` : ""} aria-label="${def ? def.name : label ?? "Empty"}" title="${def ? def.name : label ?? ""}">
        ${def ? `<span class="ic">${def.icon}</span>` : `<span class="lbl">${label ?? ""}</span>`}
        ${it && it.qty > 1 ? `<span class="qty">${it.qty}</span>` : ""}
        ${it && max ? `<span class="dur"><i style="width:${pct}%" class="${pct < 20 ? "low" : ""}"></i></span>` : ""}
      </button>`;
    };
    const armour = EQUIP_SLOTS.filter((s) => s !== "weapon").reduce((n, s) => {
      const it = at(s);
      const def = it ? ITEMS[it.def] : undefined;
      return n + (it && def && it.dur > 0 ? (def.armour ?? 0) : 0);
    }, 0);
    const equip = EQUIP_SLOTS.map((s) => `<div class="eq">${slotHtml(at(s), s, EQUIP_SLOT_NAMES[s])}</div>`).join("");
    const bag = Array.from({ length: BAG_SIZE }, (_, i) => slotHtml(at(`b${i}`), String(i))).join("");
    this.panel.innerHTML = `
      <div class="head"><h2>Bags</h2><button type="button" class="close" aria-label="Close">✕</button></div>
      <div class="equip">${equip}</div>
      <p class="note">Armour ${armour} — hits hurt ${Math.round((1 - armourFactor(armour)) * 100)}% less.${this.nearAnvil() ? " <b>At the anvil: worn gear can be mended.</b>" : ""}</p>
      <div class="bag">${bag}</div>
      <div class="detail">${this.detail()}</div>`;
    this.fresh.clear();
    this.panel.querySelector(".close")!.addEventListener("click", () => this.toggle());
    this.panel.querySelectorAll<HTMLButtonElement>(".slot").forEach((b) => b.addEventListener("click", () => this.tap(b)));
    this.panel.querySelectorAll<HTMLButtonElement>("[data-act]").forEach((b) => b.addEventListener("click", () => this.act(b.dataset.act!)));
  }

  private detail(): string {
    const it = this.items.find((i) => i.id === this.selected);
    if (!it) return `<p class="note">Tap an item to look at it. Tap it, then an empty space, to move it.</p>`;
    const def = ITEMS[it.def];
    if (!def) return "";
    const max = def.durability ?? 0;
    const equipped = (EQUIP_SLOTS as readonly string[]).includes(it.place);
    const cost = repairCost(def, it.dur);
    const f = def.food;
    const stats = [
      f ? `Eat: ${[f.hunger ? `🍗 +${f.hunger}` : "", f.thirst ? `💧 +${f.thirst}` : "", f.warmth ? `🔥 +${f.warmth}` : ""].filter(Boolean).join(" ")}` : "",
      def.warmth ? `Warmth +${def.warmth}` : "",
      def.weapon ? `Weapon: fights like the ${def.weapon === "sword" ? "sword & shield" : def.weapon === "bow" ? "bow" : "fire staff"}` : "",
      def.armour ? `Armour ${def.armour}` : "",
      max ? `Condition ${it.dur}/${max}${it.dur <= 0 ? " — broken" : ""}` : "",
      `Worth about ${def.value} coins${it.qty > 1 ? " each" : ""}`,
    ].filter(Boolean);
    const atFire = this.host.nearFire?.() ?? false;
    const buttons = [
      f ? `<button type="button" class="btn small" data-act="use">Eat</button>` : "",
      def.use === "camp" ? `<button type="button" class="btn small" data-act="use">Pitch camp</button>` : "",
      def.use === "homeward" ? `<button type="button" class="btn small" data-act="use">🧿 Go home</button>` : "",
      RECIPES_COOK[it.def] ? `<button type="button" class="btn small" data-act="cook" ${atFire ? "" : "disabled"} title="${atFire ? "" : "Stand by a fire"}">Cook</button>` : "",
      def.slot && !equipped ? `<button type="button" class="btn small" data-act="equip">${def.kind === "weapon" ? "Wield" : "Wear"}</button>` : "",
      equipped ? `<button type="button" class="btn small" data-act="unequip">Take off</button>` : "",
      cost > 0 ? `<button type="button" class="btn small" data-act="repair" ${this.nearAnvil() ? "" : "disabled"} title="${this.nearAnvil() ? "" : "Stand at the anvil by the inn"}">Mend (${cost} 🪙)</button>` : "",
      `<button type="button" class="btn small danger" data-act="discard">Throw away</button>`,
    ].join("");
    const q = qualityOf(it);
    const made = it.maker ? `<p class="note maker">Made by ${escapeText(it.maker)}</p>` : "";
    return `<div class="card"><span class="big">${def.icon}</span><div><b class="q${q}">${itemLabel(it)}${it.qty > 1 ? ` ×${it.qty}` : ""}</b>${made}<p>${def.blurb}</p><p class="note">${stats.join(" · ")}</p></div></div><div class="acts">${buttons}</div>`;
  }

  private tap(b: HTMLButtonElement) {
    const id = b.dataset.id;
    const place = b.dataset.place!;
    if (this.selected && (!id || id !== this.selected)) {
      // Move the selected item here (an empty space, a stack to join, a swap, or an equip slot).
      const to = (EQUIP_SLOTS as readonly string[]).includes(place) ? (place as EquipSlot) : Number(place);
      this.room.send("moveItem", { id: this.selected, to });
      this.selected = null;
      b.animate([{ transform: "scale(1.15)" }, { transform: "scale(1)" }], { duration: 180, easing: "ease-out" });
      return;
    }
    this.selected = id && id !== this.selected ? id : null;
    audio.play("select", { volume: 0.35 });
    this.render();
  }

  private act(action: string) {
    const it = this.items.find((i) => i.id === this.selected);
    if (!it) return;
    const def = ITEMS[it.def];
    if (action === "equip" && def?.slot) this.room.send("moveItem", { id: it.id, to: def.slot });
    else if (action === "unequip") {
      const free = Array.from({ length: BAG_SIZE }, (_, i) => i).find((i) => !this.items.some((x) => x.place === `b${i}`));
      if (free === undefined) return this.flash("Your bags are full.");
      this.room.send("moveItem", { id: it.id, to: free });
    } else if (action === "repair") this.room.send("repairItem", { id: it.id });
    else if (action === "use") {
      this.room.send("useItem", { id: it.id });
      // Pitching a camp: close the bag so you can watch.
      if (def?.use === "camp" || def?.use === "homeward") this.toggle();
    } else if (action === "cook") this.room.send("cook", { id: it.id });
    else if (action === "discard") {
      if (!confirm(`Throw away ${def?.name ?? "this"}${it.qty > 1 ? ` ×${it.qty}` : ""}? It's gone for good.`)) return;
      this.room.send("discardItem", { id: it.id, qty: it.qty });
      audio.play("cloth", { volume: 0.4, detune: -400 });
      this.selected = null;
    }
  }

  /** New things in your bags: icons fly to the bag button and a note says what. */
  private gained(given: { def: string; qty: number }[], lost: { def: string; qty: number }[]) {
    const names = given.map((g) => `${ITEMS[g.def]?.icon ?? ""} ${ITEMS[g.def]?.name ?? g.def}${g.qty > 1 ? ` ×${g.qty}` : ""}`);
    if (names.length) this.flash(`Into your bag: ${names.join(", ")}`);
    if (lost.length) setTimeout(() => this.flash("Your bags are full — some loot was left behind."), 700);
    given.forEach((g, i) => {
      const icon = document.createElement("div");
      icon.className = "fly-item";
      icon.textContent = ITEMS[g.def]?.icon ?? "✨";
      this.root.append(icon);
      const to = this.button.getBoundingClientRect();
      const anim = icon.animate(
        [
          { left: "50%", top: "45%", transform: "translate(-50%,-50%) scale(0.4)", opacity: 0 },
          { left: "50%", top: "38%", transform: "translate(-50%,-50%) scale(1.3)", opacity: 1, offset: 0.3 },
          { left: `${to.left + to.width / 2}px`, top: `${to.top + to.height / 2}px`, transform: "translate(-50%,-50%) scale(0.5)", opacity: 0.6 },
        ],
        { duration: 900, delay: i * 140, easing: "cubic-bezier(.5,0,.6,1)", fill: "both" },
      );
      anim.onfinish = () => {
        icon.remove();
        this.button.animate([{ transform: "scale(1.2)" }, { transform: "scale(1)" }], { duration: 200 });
      };
    });
    if (given.length) {
      audio.play("cloth", { volume: 0.5 });
      if (!this.open) {
        this.badge.hidden = false;
        this.badge.textContent = "!";
      }
    }
  }

  private flash(text: string) {
    const t = document.createElement("div");
    t.className = "combat-toast";
    t.textContent = text;
    this.root.append(t);
    setTimeout(() => {
      t.classList.add("leaving");
      setTimeout(() => t.remove(), 400);
    }, 2600);
  }
}

function escapeText(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
