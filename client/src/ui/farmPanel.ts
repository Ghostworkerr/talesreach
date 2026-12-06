import type { Room } from "@colyseus/sdk";
import { CROPS, CROP_IDS, ITEMS, policy, PLOT_RENT_MS, RIPE, inSeason, isBagPlace, parseTiles, type CropId, type ItemView, type Season } from "@talesreach/shared";
import { audio } from "../audio";
import type { PlotView } from "../farmView";

interface Host {
  plot(id: string): PlotView | undefined;
  items(): ItemView[];
  myName(): string;
  season(): Season;
  serverNow(): number;
}

const STAGE_NAMES = ["Seed", "Sprout", "Growing", "Ripe!"];

/**
 * Your farm plot (task 2.11): rent it, see the six squares, tap an empty one to sow, water
 * everything, pick what's ripe. The server decides it all; this asks and shows.
 */
export class FarmPanel {
  private readonly panel: HTMLElement;
  private plotId: string | null = null;
  private picking: number | null = null;
  private timer = 0;

  constructor(
    root: HTMLElement,
    private readonly room: Room,
    private readonly host: Host,
  ) {
    this.panel = document.createElement("div");
    this.panel.className = "panel farm-panel";
    this.panel.setAttribute("role", "dialog");
    this.panel.setAttribute("aria-label", "Farm plot");
    this.panel.hidden = true;
    root.append(this.panel);
    room.onMessage("openPlot", (m: { plot: string }) => this.open(m.plot));
    room.onMessage("inventory", () => setTimeout(() => this.render(), 0));
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.plotId) this.close();
    });
  }

  open(id: string) {
    this.plotId = id;
    this.picking = null;
    this.panel.hidden = false;
    audio.play("open", { volume: 0.4 });
    this.render();
    this.panel.animate([{ opacity: 0, transform: "translate(-50%, -6px)" }, { opacity: 1, transform: "translate(-50%, 0)" }], { duration: 160, easing: "ease-out" });
    // Crops change as they grow: refresh while open.
    clearInterval(this.timer);
    this.timer = window.setInterval(() => this.render(), 1500);
  }

  close() {
    this.plotId = null;
    this.panel.hidden = true;
    clearInterval(this.timer);
    audio.play("close", { volume: 0.4 });
  }

  private seeds(crop: CropId): number {
    return this.host
      .items()
      .filter((i) => i.def === CROPS[crop].seed && isBagPlace(i.place))
      .reduce((n, i) => n + i.qty, 0);
  }

  private render() {
    const id = this.plotId;
    if (!id) return;
    const p = this.host.plot(id);
    if (!p) return this.close();
    const now = this.host.serverNow();
    const rented = p.owner !== "" && p.until > now;
    const mine = rented && p.owner === this.host.myName();
    const season = this.host.season();
    let body: string;
    if (!rented) {
      body = `<p>Six squares of good earth in Brightfield Farms. Grow carrots, cabbages, potatoes, wheat, barley, hops or flax — each in its season.</p>
        <p class="note">Rent: <b>🪙 ${policy.plotRent}</b> a week. Comes with a watering can. One plot each.</p>
        <button type="button" class="btn" data-act="rent">Rent this plot (🪙 ${policy.plotRent})</button>`;
    } else if (!mine) {
      body = `<p>This is <b>${p.owner}</b>'s plot. Best not to trample it.</p>`;
    } else {
      const tiles = parseTiles(p.crops);
      const left = p.until - now;
      const days = Math.floor(left / 86_400_000);
      const hours = Math.floor((left % 86_400_000) / 3_600_000);
      const ripe = tiles.filter((t) => t.crop && t.stage >= RIPE).length;
      const thirsty = tiles.filter((t) => t.crop && t.stage < RIPE && !t.wet).length;
      const grid = tiles
        .map((t, i) => {
          if (!t.crop) return `<button type="button" class="sq empty ${this.picking === i ? "on" : ""}" data-sq="${i}" aria-label="Empty square: sow here">＋</button>`;
          const c = CROPS[t.crop];
          const icon = t.stage >= RIPE ? ITEMS[c.produce]?.icon : "🌱";
          return `<div class="sq ${t.wet ? "wet" : ""} ${t.stage >= RIPE ? "ripe" : ""}" title="${c.name}"><span class="big">${icon}</span><small>${c.name}</small><i class="bar"><b style="width:${(t.stage / RIPE) * 100}%"></b></i><small>${STAGE_NAMES[t.stage]}${t.wet ? " 💧" : t.stage < RIPE ? " · dry" : ""}</small></div>`;
        })
        .join("");
      const picker =
        this.picking !== null
          ? `<div class="picker"><b>Sow in this square:</b>${CROP_IDS.map((c) => {
              const n = this.seeds(c);
              const ok = inSeason(c, season);
              return `<button type="button" class="btn small" data-sow="${c}" ${n > 0 && ok ? "" : "disabled"}>${ITEMS[CROPS[c].seed]?.icon} ${CROPS[c].name} (${n})${ok ? "" : " — not in " + season.toLowerCase()}</button>`;
            }).join("")}</div>`
          : "";
      body = `<div class="plot-grid">${grid}</div>${picker}
        <div class="farm-acts">
          <button type="button" class="btn small" data-act="water" ${thirsty ? "" : "disabled"}>💧 Water${thirsty ? ` (${thirsty})` : ""}</button>
          <button type="button" class="btn small" data-act="harvest" ${ripe ? "" : "disabled"}>🧺 Harvest${ripe ? ` (${ripe})` : ""}</button>
        </div>
        <p class="note">${season}. Crops grow only while you're in the world and watered — rain waters them for you.${p.resting ? " <b>Resting:</b> out of season or you're away." : ""}</p>
        <p class="note">Rent left: ${days}d ${hours}h. ${left <= PLOT_RENT_MS ? `<button type="button" class="btn small" data-act="rent">Pay another week (🪙 ${policy.plotRent})</button>` : ""}</p>`;
    }
    this.panel.innerHTML = `<div class="head"><h2>🌾 Farm plot</h2><button type="button" class="close" aria-label="Close">✕</button></div>${body}`;
    this.panel.querySelector(".close")!.addEventListener("click", () => this.close());
    this.panel.querySelectorAll<HTMLButtonElement>("[data-act]").forEach((b) =>
      b.addEventListener("click", () => {
        const act = b.dataset.act!;
        audio.play("click", { volume: 0.5 });
        if (act === "rent") this.room.send("plotRent", { plot: id });
        else if (act === "water") this.room.send("water", { plot: id });
        else if (act === "harvest") this.room.send("harvest", { plot: id });
        b.animate([{ transform: "scale(0.9)" }, { transform: "scale(1)" }], { duration: 140 });
      }),
    );
    this.panel.querySelectorAll<HTMLButtonElement>("[data-sq]").forEach((b) =>
      b.addEventListener("click", () => {
        const i = Number(b.dataset.sq);
        this.picking = this.picking === i ? null : i;
        audio.play("select", { volume: 0.35 });
        this.render();
      }),
    );
    this.panel.querySelectorAll<HTMLButtonElement>("[data-sow]").forEach((b) =>
      b.addEventListener("click", () => {
        if (this.picking === null) return;
        this.room.send("plant", { plot: id, tile: this.picking, crop: b.dataset.sow as CropId });
        this.picking = null;
        audio.play("click", { volume: 0.5 });
      }),
    );
  }
}
