import type { Room } from "@colyseus/sdk";
import { MAP_TITLES, WAYSTONES, policy } from "@talesreach/shared";
import { audio } from "../audio";

interface Host {
  toast(text: string): void;
  coins(): number;
  found(): Set<string>;
}

const REFUSALS: Record<string, string> = {
  "no waystone here": "Stand right by a waystone to travel.",
  "waystone unknown": "You haven't found that waystone yet — walk there once first.",
  "already here": "You're already here!",
  wanted: "The waystones won't carry someone the Watch is hunting.",
  "in a fight": "Not in the middle of a fight!",
  downed: "You can't travel while you're down.",
};

/**
 * Waystone travel (owner request): tap a waystone you're standing at; pick any other waystone
 * you've found. A short glow, then you're there.
 */
export class WaystonePanel {
  private readonly panel: HTMLElement;

  constructor(
    root: HTMLElement,
    private readonly room: Room,
    private readonly host: Host,
  ) {
    this.panel = document.createElement("div");
    this.panel.className = "panel waystone-panel";
    this.panel.setAttribute("role", "dialog");
    this.panel.setAttribute("aria-label", "Waystone");
    this.panel.hidden = true;
    root.append(this.panel);
    room.onMessage("rejected", (m: { reason: string }) => {
      const t = REFUSALS[m.reason];
      if (t) host.toast(t);
    });
  }

  open(here: string) {
    const found = this.host.found();
    const rows = WAYSTONES.filter((w) => w.id !== here)
      .map((w) => {
        const known = found.has(w.id);
        return `<li class="${known ? "" : "unknown"}"><span>${known ? "🔷" : "◇"} <b>${w.name}</b><small>${MAP_TITLES[w.map as keyof typeof MAP_TITLES] ?? ""}</small></span>
          ${known ? `<button type="button" class="btn small" data-to="${w.id}" ${this.host.coins() < policy.waystoneFee ? "disabled" : ""}>Travel 🪙 ${policy.waystoneFee}</button>` : `<em>Not found yet</em>`}</li>`;
      })
      .join("");
    const name = WAYSTONES.find((w) => w.id === here)?.name ?? "Waystone";
    this.panel.innerHTML = `<div class="head"><h2>🔷 ${name}</h2><button type="button" class="close" aria-label="Close">✕</button></div>
      <p class="note">The stone hums. Touch it and think of another waystone you've stood beside.</p><ul class="stones">${rows}</ul>`;
    this.panel.hidden = false;
    audio.play("open", { volume: 0.4 });
    this.panel.animate([{ opacity: 0, transform: "translate(-50%, -46%)" }, { opacity: 1, transform: "translate(-50%, -50%)" }], { duration: 200, easing: "ease-out" });
    this.panel.querySelector(".close")!.addEventListener("click", () => this.close());
    this.panel.querySelectorAll<HTMLButtonElement>("[data-to]").forEach((b) =>
      b.addEventListener("click", () => {
        audio.play("click", { volume: 0.5 });
        this.room.send("waystoneTravel", { to: b.dataset.to! });
        this.close();
      }),
    );
  }

  close() {
    this.panel.hidden = true;
  }
}
