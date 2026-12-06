import type { Room } from "@colyseus/sdk";
import { ITEMS, RECIPES, SKILL_NAMES, STATION_NAMES, failChance, isBagPlace, levelFromXp, type ItemView, type SkillId, type Station } from "@talesreach/shared";
import { audio } from "../audio";

interface Host {
  /** What's in your bags (from the bag panel). */
  items(): ItemView[];
  /** Open the bag (the anvil's "Mend gear"). */
  openBag(): void;
}

const STATION_ICONS: Record<Station, string> = { fire: "🔥", anvil: "⚒️", workbench: "🪚", loom: "🧵", alchemy: "⚗️", brewery: "🍺" };

/**
 * Crafting at a station (task 2.9): the anvil & forge (smelting, smithing) or a fire (cooking).
 * Shows each recipe with what it needs (what you have / need), the skill level it takes and how
 * likely it is to go wrong; "Make" only asks — the server checks and decides.
 */
export class CraftPanel {
  private readonly panel: HTMLElement;
  private station: Station | null = null;
  private xp: Partial<Record<SkillId, number>> = {};

  constructor(
    root: HTMLElement,
    private readonly room: Room,
    private readonly host: Host,
  ) {
    this.panel = document.createElement("div");
    this.panel.className = "panel craft-panel";
    this.panel.setAttribute("role", "dialog");
    this.panel.setAttribute("aria-label", "Crafting");
    this.panel.hidden = true;
    root.append(this.panel);
    room.onMessage("openCraft", (m: { station: Station }) => this.open(m.station));
    room.onMessage("skills", (s: { xp: Partial<Record<SkillId, number>> }) => {
      this.xp = s.xp ?? {};
      if (this.station) this.render();
    });
    room.onMessage("inventory", () => {
      if (this.station) setTimeout(() => this.render(), 0);
    });
    room.onMessage("crafted", () => room.send("skills", {}));
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.station) this.close();
    });
  }

  open(station: Station) {
    this.station = station;
    this.panel.hidden = false;
    audio.play("open", { volume: 0.4 });
    this.room.send("skills", {});
    this.room.send("inventory", {});
    this.render();
    this.panel.animate([{ opacity: 0, transform: "translateY(-6px) scale(0.97)" }, { opacity: 1, transform: "none" }], { duration: 160, easing: "ease-out" });
  }

  close() {
    this.station = null;
    this.panel.hidden = true;
    audio.play("close", { volume: 0.4 });
  }

  private have(def: string): number {
    return this.host
      .items()
      .filter((i) => i.def === def && isBagPlace(i.place))
      .reduce((n, i) => n + i.qty, 0);
  }

  private render() {
    if (!this.station) return;
    const station = this.station;
    const rows = RECIPES.filter((r) => r.station === station)
      .map((r) => {
        const level = levelFromXp(this.xp[r.skill] ?? 0);
        const skilled = level >= r.level;
        const parts = Object.entries(r.inputs).map(([def, qty]) => {
          const got = this.have(def);
          return `<span class="need ${got >= qty ? "ok" : "short"}" title="${ITEMS[def]?.name ?? def}">${ITEMS[def]?.icon ?? "?"} ${Math.min(got, 99)}/${qty}</span>`;
        });
        const ready = skilled && Object.entries(r.inputs).every(([def, qty]) => this.have(def) >= qty);
        const out = ITEMS[r.output.def];
        const risk = Math.round(failChance(level, r) * 100);
        return `<div class="recipe ${ready ? "ready" : ""}">
          <span class="big">${out?.icon ?? "?"}</span>
          <div class="info"><b>${r.name}</b>
            <div class="needs-row">${parts.join(" ")}</div>
            <span class="note">${skilled ? `${SKILL_NAMES[r.skill]} ${r.level}+${risk ? ` · ${risk}% chance it goes wrong` : ""}` : `<span class="lock">🔒 Needs ${SKILL_NAMES[r.skill]} ${r.level} (you: ${level})</span>`}</span>
          </div>
          <button type="button" class="btn small" data-make="${r.id}" ${ready ? "" : "disabled"}>Make</button>
        </div>`;
      })
      .join("");
    this.panel.innerHTML = `
      <div class="head"><h2>${STATION_ICONS[station]} ${STATION_NAMES[station]}</h2><button type="button" class="close" aria-label="Close">✕</button></div>
      <div class="recipes">${rows}</div>
      ${station === "anvil" ? `<button type="button" class="btn small mend">🔧 Mend worn gear…</button>` : station === "fire" ? `<p class="note">Tip: raw meat and fish cook with one tap — use the Cook button by the fire.</p>` : ""}
      ${station === "fire" ? "" : `<p class="note">Skilled hands make finer gear: Crude, Common, Fine or Masterwork.</p>`}`;
    this.panel.querySelector(".close")!.addEventListener("click", () => this.close());
    this.panel.querySelector(".mend")?.addEventListener("click", () => {
      this.close();
      this.host.openBag();
    });
    this.panel.querySelectorAll<HTMLButtonElement>("[data-make]").forEach((b) =>
      b.addEventListener("click", () => {
        audio.play("click", { volume: 0.5 });
        this.room.send("craft", { recipe: b.dataset.make! });
        b.animate([{ transform: "scale(0.9)" }, { transform: "scale(1)" }], { duration: 140 });
        // Close so you can watch yourself work.
        this.close();
      }),
    );
  }
}
