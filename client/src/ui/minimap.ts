import { MAP_TITLES, type MapPoint, type MapZone } from "@talesreach/shared";
import { ASSET_BASE } from "../portal";
import { audio } from "../audio";

export interface MinimapHost {
  mapName(): string;
  me(): { x: number; y: number; faceX: number; faceY: number } | undefined;
  points(): MapPoint[];
  zones(): MapZone[];
  /** Other players you can see (party members flagged). */
  players(): { x: number; y: number; party: boolean }[];
  /** Townsfolk you can see, with a quest mark if they have one for you. */
  npcs(): { x: number; y: number; name: string; mark: "" | "!" | "?" }[];
  mobs(): { x: number; y: number }[];
  /** Waystones you've found on this map (task: waypoints). */
  waystones(): { x: number; y: number; name: string; found: boolean }[];
  /** Where the quest arrow points on this map (null: no tracked quest / arrow off). */
  questTarget(): { x: number; y: number; label: string } | null;
}

interface Picture {
  w: number;
  h: number;
  canvas: HTMLCanvasElement;
}

/** Map point types worth an icon, and what they mean (also the legend). */
const POINT_ICONS: Record<string, { icon: string; label: string }> = {
  quest_board: { icon: "📜", label: "Notice board" },
  well: { icon: "💧", label: "Well" },
  market: { icon: "⚖️", label: "Trading Post" },
  anvil: { icon: "⚒️", label: "Anvil" },
  workbench: { icon: "🪚", label: "Workbench" },
  loom: { icon: "🧵", label: "Loom" },
  campfire: { icon: "🔥", label: "Campfire" },
  altar: { icon: "✨", label: "Altar" },
  jail: { icon: "⛓️", label: "Jail" },
};
const TILE = 16;
/** Corner view: pixels per tile. */

/**
 * The map (owner request): a 🗺️ button beside the bags; tap it (or press M) for the whole map — the land itself
 * (a colour picture of each map made when maps are built), doors and exits, places, townsfolk with
 * quest marks, other players, monsters, waystones and the quest target — with a legend and names
 * of where each exit leads. It keeps updating live while open.
 */
export class Minimap {
  private readonly box: HTMLButtonElement;
  private readonly big: HTMLElement;
  private readonly bigCanvas: HTMLCanvasElement;
  private readonly pictures = new Map<string, Picture | "loading">();
  private timer = 0;
  private open = false;

  constructor(
    root: HTMLElement,
    private readonly host: MinimapHost,
  ) {
    this.box = document.createElement("button");
    this.box.type = "button";
    this.box.className = "btn square icon-btn map-btn";
    this.box.textContent = "🗺️";
    this.box.setAttribute("aria-label", "Map (M)");
    this.box.title = "Map (M)";
    this.box.addEventListener("click", () => this.toggle());

    this.big = document.createElement("div");
    this.big.className = "panel map-panel";
    this.big.setAttribute("role", "dialog");
    this.big.setAttribute("aria-label", "Map");
    this.big.hidden = true;
    this.bigCanvas = document.createElement("canvas");
    root.append(this.box, this.big);
    document.addEventListener("keydown", (e) => {
      const a = document.activeElement;
      if (a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.tagName === "SELECT")) return;
      if (e.key === "m" || e.key === "M") this.toggle();
      if (e.key === "Escape" && this.open) this.toggle();
    });
  }

  /** Every frame (cheap): redraws a few times a second. */
  update(deltaMs: number) {
    this.timer -= deltaMs;
    if (this.timer > 0) return;
    this.timer = this.open ? 60 : 400;
    // Fetch the map's picture as soon as you arrive, so it's ready the moment you open it.
    const pic = this.picture(this.host.mapName());
    if (this.open) this.drawBig(pic, false);
  }

  private picture(name: string): Picture | null {
    const p = this.pictures.get(name);
    if (p === "loading") return null;
    if (p) return p;
    this.pictures.set(name, "loading");
    void fetch(`${ASSET_BASE}maps/${name}/minimap.json`)
      .then((r) => r.json() as Promise<{ w: number; h: number; px: string }>)
      .then((m) => {
        const canvas = document.createElement("canvas");
        canvas.width = m.w;
        canvas.height = m.h;
        const ctx = canvas.getContext("2d")!;
        const img = ctx.createImageData(m.w, m.h);
        for (let i = 0; i < m.w * m.h; i++) {
          for (let k = 0; k < 3; k++) img.data[i * 4 + k] = parseInt(m.px[i * 3 + k]!, 16) * 17;
          img.data[i * 4 + 3] = 255;
        }
        ctx.putImageData(img, 0, 0);
        this.pictures.set(name, { w: m.w, h: m.h, canvas });
      })
      .catch(() => this.pictures.delete(name));
    return null;
  }

  /** Everything on top of the land, at a given scale; `k` scales icon sizes. */
  private drawMarks(ctx: CanvasRenderingContext2D, at: (x: number, y: number) => [number, number], k: number, view: { w: number; h: number }, labels = false) {
    const inView = ([x, y]: [number, number], pad = 6) => x > -pad && y > -pad && x < view.w + pad && y < view.h + pad;
    const emoji = (text: string, p: [number, number], size: number) => {
      ctx.fillStyle = "#cfefff";
      ctx.font = `${size}px system-ui, "Segoe UI Emoji", "Apple Color Emoji", sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(text, p[0], p[1]);
    };
    const dot = (p: [number, number], r: number, fill: string, stroke = "#1c140c") => {
      ctx.beginPath();
      ctx.arc(p[0], p[1], r, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = stroke;
      ctx.stroke();
    };
    // Doors and exits.
    for (const z of this.host.zones()) {
      if (z.type !== "door") continue;
      const p = at(z.x + z.width / 2, z.y + z.height / 2);
      if (!inView(p)) continue;
      const to = String(z.props.to);
      ctx.fillStyle = to === "house" ? "#c9a26a" : "#ffcf5a";
      ctx.strokeStyle = "#1c140c";
      ctx.lineWidth = 1;
      const r = (to === "house" ? 1.6 : 2.4) * k;
      ctx.fillRect(p[0] - r, p[1] - r, r * 2, r * 2);
      ctx.strokeRect(p[0] - r, p[1] - r, r * 2, r * 2);
      if (labels && to !== "house") this.label(ctx, `→ ${MAP_TITLES[to as keyof typeof MAP_TITLES] ?? to}`, p[0], p[1] - 9 * k * 0.6);
    }
    for (const pt of this.host.points()) {
      const icon = POINT_ICONS[pt.type];
      if (!icon) continue;
      const p = at(pt.x, pt.y);
      if (inView(p)) emoji(icon.icon, p, 8 * k);
    }
    for (const w of this.host.waystones()) {
      const p = at(w.x, w.y);
      if (!inView(p)) continue;
      emoji(w.found ? "🔷" : "◇", p, 9 * k);
      if (labels) this.label(ctx, w.name, p[0], p[1] + 10 * k * 0.6);
    }
    for (const m of this.host.mobs()) {
      const p = at(m.x, m.y);
      if (inView(p)) dot(p, 1.6 * k, "#e2473b");
    }
    for (const n of this.host.npcs()) {
      const p = at(n.x, n.y);
      if (!inView(p)) continue;
      dot(p, 1.8 * k, "#ffe9a8");
      if (n.mark) {
        ctx.font = `bold ${9 * k}px Georgia, serif`;
        ctx.fillStyle = "#ffd447";
        ctx.strokeStyle = "#1c140c";
        ctx.lineWidth = 2;
        ctx.strokeText(n.mark, p[0], p[1] - 5 * k);
        ctx.fillText(n.mark, p[0], p[1] - 5 * k);
      }
      if (labels) this.label(ctx, n.name, p[0], p[1] + 8 * k * 0.6);
    }
    for (const o of this.host.players()) {
      const p = at(o.x, o.y);
      if (inView(p)) dot(p, 1.8 * k, o.party ? "#6ee07a" : "#69b7ff");
    }
    const target = this.host.questTarget();
    if (target) {
      let p = at(target.x, target.y);
      // Off the corner view: pin it to the edge so you still know which way.
      const edge = !inView(p, -4);
      if (edge) p = [Math.max(6, Math.min(view.w - 6, p[0])), Math.max(6, Math.min(view.h - 6, p[1]))];
      emoji("🚩", p, (edge ? 9 : 10) * k);
    }
    const me = this.host.me();
    if (me) {
      const p = at(me.x, me.y);
      const a = Math.atan2(me.faceY, me.faceX);
      // A soft pulsing ring so you can always spot yourself, even beside a townsperson.
      const pulse = (performance.now() % 1200) / 1200;
      ctx.beginPath();
      ctx.arc(p[0], p[1], (5 + pulse * 7) * k, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(255, 211, 77, ${0.9 - pulse * 0.9})`;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.save();
      ctx.translate(p[0], p[1]);
      ctx.rotate(a);
      ctx.beginPath();
      ctx.moveTo(4.5 * k, 0);
      ctx.lineTo(-3 * k, -3 * k);
      ctx.lineTo(-1.5 * k, 0);
      ctx.lineTo(-3 * k, 3 * k);
      ctx.closePath();
      ctx.fillStyle = "#ffd34d";
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = "#1c140c";
      ctx.stroke();
      ctx.restore();
    }
  }

  private label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number) {
    ctx.font = "600 11px Georgia, serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(28,20,12,0.85)";
    ctx.strokeText(text, x, y);
    ctx.fillStyle = "#fff3c4";
    ctx.fillText(text, x, y);
  }

  private toggle() {
    this.open = !this.open;
    this.big.hidden = !this.open;
    audio.play(this.open ? "open" : "close", { volume: 0.4 });
    if (this.open) {
      this.drawBig(this.picture(this.host.mapName()), true);
      this.big.animate([{ opacity: 0, transform: "translate(-50%, -48%) scale(0.96)" }, { opacity: 1, transform: "translate(-50%, -50%) scale(1)" }], { duration: 200, easing: "ease-out" });
    }
  }

  private drawBig(pic: Picture | null, rebuild: boolean) {
    const name = this.host.mapName();
    if (rebuild) {
      const legend = [
        ["▲", "You", "me"], ["●", "Other players", "pl"], ["●", "Party", "pa"], ["●", "Townsfolk", "np"], ["!", "Quest for you", "q"], ["?", "Quest to hand in", "q"],
        ["●", "Monsters", "mo"], ["■", "Door / way out", "dr"], ["🔷", "Waystone (found)", ""], ["◇", "Waystone (not yet found)", ""], ["🚩", "Quest target", ""],
        ...Object.values(POINT_ICONS).map((p) => [p.icon, p.label, ""]),
      ]
        .map(([i, l, c]) => `<li><span class="key ${c}">${i}</span>${l}</li>`)
        .join("");
      this.big.innerHTML = `<div class="head"><h2>🗺️ ${MAP_TITLES[name as keyof typeof MAP_TITLES] ?? "Map"}</h2><button type="button" class="close" aria-label="Close">✕</button></div>
        <div class="map-body"><div class="map-frame"></div><ul class="legend">${legend}</ul></div>`;
      this.big.querySelector(".map-frame")!.append(this.bigCanvas);
      this.big.querySelector(".close")!.addEventListener("click", () => this.toggle());
    }
    if (!pic) return;
    const frame = this.big.querySelector<HTMLElement>(".map-frame");
    const maxW = Math.max(200, (frame?.clientWidth || 480) - 4);
    const maxH = Math.max(150, Math.min(window.innerHeight * 0.72, 560));
    const scale = Math.min(maxW / (pic.w * TILE), maxH / (pic.h * TILE));
    const w = Math.round(pic.w * TILE * scale);
    const h = Math.round(pic.h * TILE * scale);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (this.bigCanvas.width !== w * dpr || this.bigCanvas.height !== h * dpr) {
      this.bigCanvas.width = w * dpr;
      this.bigCanvas.height = h * dpr;
      this.bigCanvas.style.width = `${w}px`;
      this.bigCanvas.style.height = `${h}px`;
    }
    const ctx = this.bigCanvas.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(pic.canvas, 0, 0, w, h);
    this.drawMarks(ctx, (x, y) => [x * scale, y * scale], 1.5, { w, h }, true);
  }
}
