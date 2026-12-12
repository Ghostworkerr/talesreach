import type { Room } from "@colyseus/sdk";
import { INDOOR_MAPS, MOUNTS, isMountKind, mountSpeed, type MountKind } from "@talesreach/shared";
import { audio } from "../audio";

interface Host {
  toast(text: string): void;
  coins(): number;
  /** The map you're on (no riding indoors). */
  mapName(): string;
  /** Am I riding right now (from the server's state)? */
  riding(): string;
  ridingLevel(): number;
}

const REFUSALS: Record<string, string> = {
  "not your mount": "That mount isn't yours.",
  "already riding": "You're already in the saddle.",
  indoors: "Lead your mount outside first — no horses in here!",
  "already owned": "You already own that one.",
  "not for sale": "That one can't be bought — it has to be befriended.",
  sitting: "Stand up first.",
  "not riding": "You're on foot.",
};

/**
 * The stable (Marta at the Crossroads Inn, Rowan at Millbrook) and the saddle button.
 * Buying, riding and getting down are all asked of the server; it decides.
 */
export class StablePanel {
  private readonly panel: HTMLElement;
  private readonly saddle: HTMLButtonElement;
  private owned: MountKind[] = [];
  private forSale: { kind: MountKind; price: number }[] = [];
  /** The one you rode last (the saddle button picks it). */
  private favourite: MountKind | null = null;

  constructor(
    root: HTMLElement,
    private readonly room: Room,
    private readonly host: Host,
  ) {
    this.panel = document.createElement("div");
    this.panel.className = "panel stable-panel";
    this.panel.setAttribute("role", "dialog");
    this.panel.setAttribute("aria-label", "Stable");
    this.panel.hidden = true;
    this.saddle = document.createElement("button");
    this.saddle.type = "button";
    this.saddle.className = "btn square icon-btn saddle-btn";
    this.saddle.textContent = "🐴";
    this.saddle.title = "Ride (R)";
    this.saddle.setAttribute("aria-label", "Ride your mount");
    this.saddle.hidden = true;
    this.saddle.addEventListener("click", () => this.toggleRide());
    root.append(this.panel, this.saddle);
    try {
      const fav = localStorage.getItem("talesreach.mount");
      if (fav && isMountKind(fav)) this.favourite = fav;
    } catch {
      /* private mode */
    }
    room.onMessage("mounts", (m: { owned: MountKind[] }) => this.setOwned(m.owned));
    room.onMessage("stable", (m: { owned: MountKind[]; forSale: { kind: MountKind; price: number }[] }) => {
      this.setOwned(m.owned);
      this.forSale = m.forSale;
      if (!this.panel.hidden) this.render();
      else this.show();
    });
    room.onMessage("mountBought", (m: { kind: MountKind }) => {
      audio.play("jingleQuest", { volume: 0.5 });
      this.favourite = m.kind;
      this.save();
      host.toast(`🐴 ${MOUNTS[m.kind].name} is yours! Tap the horse button (or press R) outside to ride.`);
    });
    room.onMessage("rejected", (m: { reason: string }) => {
      const t = REFUSALS[m.reason];
      if (t) host.toast(t);
    });
    window.addEventListener("keydown", (ev) => {
      if (ev.key !== "r" && ev.key !== "R") return;
      const tag = (ev.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (!this.saddle.hidden) this.toggleRide();
    });
  }

  private setOwned(list: MountKind[]) {
    this.owned = list.filter(isMountKind);
    this.saddle.hidden = this.owned.length === 0;
    if (this.favourite && !this.owned.includes(this.favourite)) this.favourite = null;
  }

  private save() {
    try {
      if (this.favourite) localStorage.setItem("talesreach.mount", this.favourite);
    } catch {
      /* private mode */
    }
  }

  /** The saddle button: get on your favourite mount, or get down. */
  toggleRide(kind?: MountKind) {
    if (this.host.riding()) {
      this.room.send("mountDown", {});
      return;
    }
    if (INDOOR_MAPS.includes(this.host.mapName())) {
      this.host.toast(REFUSALS.indoors!);
      return;
    }
    const pick = kind ?? (this.favourite && this.owned.includes(this.favourite) ? this.favourite : this.owned[0]);
    if (!pick) return;
    this.favourite = pick;
    this.save();
    audio.play("click", { volume: 0.4 });
    this.room.send("mountUp", { kind: pick });
  }

  /** Ask the stablekeeper what's on offer (from their talk menu). */
  open() {
    this.room.send("stableOpen", {});
  }

  private show() {
    this.panel.hidden = false;
    this.render();
    audio.play("open", { volume: 0.4 });
    this.panel.animate([{ opacity: 0, transform: "translate(-50%, -46%)" }, { opacity: 1, transform: "translate(-50%, -50%)" }], { duration: 200, easing: "ease-out" });
  }

  private render() {
    const lvl = this.host.ridingLevel();
    const coins = this.host.coins();
    const card = (k: MountKind, price: number | null) => {
      const d = MOUNTS[k];
      const have = this.owned.includes(k);
      const pct = Math.round((mountSpeed(k, lvl) - 1) * 100);
      const action = have
        ? `<button type="button" class="btn small" data-ride="${k}">Ride</button>`
        : price
          ? coins < price
            ? `<span class="need" title="You have ${coins} coins">🪙 ${price} · need ${price - coins} more</span>`
            : `<button type="button" class="btn small" data-buy="${k}">Buy 🪙 ${price}</button>`
          : "";
      return `<li><span class="swatch" style="--coat:#${d.coat.toString(16).padStart(6, "0")};--mane:#${d.mane.toString(16).padStart(6, "0")}"></span>
        <span class="info"><b>${d.name}</b> <em>+${pct}% speed</em><small>${d.blurb}</small></span>${have ? '<span class="tag">Yours</span>' : ""}${action}</li>`;
    };
    const sale = this.forSale.map((s) => card(s.kind, s.price)).join("");
    const grown = this.owned.filter((k) => MOUNTS[k].price === 0).map((k) => card(k, null)).join("");
    this.panel.innerHTML = `<div class="head"><h2>🐴 The Stable</h2><button type="button" class="close" aria-label="Close">✕</button></div>
      <p class="note">Fed, brushed and saddled. Ride anywhere outdoors; you'll hop down if you're hit, swing a weapon or go inside. Riding skill: ${lvl} (rides add practice).</p>
      <ul class="mounts">${sale}${grown}</ul>`;
    this.panel.querySelector(".close")!.addEventListener("click", () => this.close());
    this.panel.querySelectorAll<HTMLButtonElement>("[data-buy]").forEach((b) =>
      b.addEventListener("click", () => {
        audio.play("coins", { volume: 0.5 });
        this.room.send("buyMount", { kind: b.dataset.buy as MountKind });
      }),
    );
    this.panel.querySelectorAll<HTMLButtonElement>("[data-ride]").forEach((b) =>
      b.addEventListener("click", () => {
        const k = b.dataset.ride as MountKind;
        this.favourite = k;
        this.save();
        this.close();
        if (INDOOR_MAPS.includes(this.host.mapName())) this.host.toast(`${MOUNTS[k].name} is saddled — step outside and tap 🐴 to ride.`);
        else this.toggleRide(k);
      }),
    );
  }

  close() {
    this.panel.hidden = true;
  }
}
