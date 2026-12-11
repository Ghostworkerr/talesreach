import type Phaser from "phaser";
import type { QuestTarget } from "@talesreach/shared";

/**
 * The quest arrow on screen (owner request, optional). When the target is off screen a gold arrow
 * sits at the edge pointing the way, with how far it is; when it's on screen a bouncing marker
 * hangs over the spot. Drawn in HTML over the game so it stays crisp at any zoom.
 */
export class QuestArrow {
  private readonly edge: HTMLElement;
  private readonly over: HTMLElement;
  private target: QuestTarget | null = null;

  constructor(root: HTMLElement) {
    this.edge = document.createElement("div");
    this.edge.className = "quest-arrow";
    this.edge.innerHTML = `<span class="tip">➤</span><span class="dist"></span>`;
    this.edge.hidden = true;
    this.over = document.createElement("div");
    this.over.className = "quest-marker";
    this.over.innerHTML = `<span class="pin">▼</span><span class="what"></span>`;
    this.over.hidden = true;
    root.append(this.edge, this.over);
  }

  set(target: QuestTarget | null) {
    const fresh = !!target && (!this.target || this.target.quest !== target.quest || this.target.label !== target.label);
    this.target = target;
    // (The marker over the spot keeps it short: the "how to" in brackets is already in the quest list.)
    const label = target ? target.label.replace(/\s*\([^)]*\)/g, "") : "";
    (this.over.querySelector(".what") as HTMLElement).textContent = target ? (target.door ? `🚪 ${label}` : label) : "";
    if (fresh) this.edge.animate([{ opacity: 0, scale: "0.4" }, { opacity: 1, scale: "1" }], { duration: 300, easing: "ease-out" });
  }

  /** Every frame: place the arrow from the camera and where I stand. */
  update(
    camera: Phaser.Cameras.Scene2D.Camera,
    canvas: HTMLCanvasElement,
    me: { x: number; y: number } | undefined,
    /** In the 3D view: where a world point shows on screen (the 2D camera isn't what you see). */
    project?: (x: number, y: number) => { x: number; y: number; behind: boolean },
  ) {
    const t = this.target;
    if (!t || !me) {
      this.edge.hidden = true;
      this.over.hidden = true;
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const k = (camera.zoom * rect.width) / canvas.width * (canvas.width / camera.width);
    let sx = rect.left + (t.x - camera.worldView.x) * k;
    let sy = rect.top + (t.y - camera.worldView.y) * k;
    // Play-test bug: in 3D the arrow followed the hidden 2D camera and could point the wrong way.
    if (project) {
      const p = project(t.x, t.y);
      sx = p.x;
      sy = p.y;
      if (p.behind) {
        // Behind the camera: mirror through the centre so the arrow still points the right way.
        sx = rect.left + rect.width - (sx - rect.left);
        sy = rect.top + rect.height + Math.abs(sy - rect.top);
      }
    }
    const pad = 44;
    // Play-test: a spot under the row of buttons along the top counts as off screen (its marker and
    // label would hide behind them), so the arrow shows instead, just below the buttons.
    const topBand = rect.top < 1 ? 100 : 10;
    // Standing right at the spot (the Talk / Use button takes over): the marker would only cover them.
    const arrived = !t.door && Math.hypot(t.x - me.x, t.y - me.y) < 56;
    const onScreen = sx > rect.left + 10 && sx < rect.right - 10 && sy > rect.top + topBand && sy < rect.bottom - 10;
    this.over.hidden = !onScreen || arrived;
    this.edge.hidden = onScreen || arrived;
    if (onScreen) {
      this.over.style.transform = `translate(${sx}px, ${sy - (project ? 18 : 14 * camera.zoom)}px)`;
      return;
    }
    // Off screen: clamp to a rectangle just inside the edges, along the line from the centre.
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = sx - cx;
    const dy = sy - cy;
    // (Keep clear of the row of buttons along the top: the arrow stops just under it.)
    const top = rect.top < 1 ? 70 : pad;
    // (…and clear of the Talk / Use button along the bottom.)
    const bottom = rect.top < 1 ? 100 : pad;
    const scale = Math.min((rect.width / 2 - pad) / Math.max(1e-6, Math.abs(dx)), (rect.height / 2 - (dy < 0 ? top : bottom)) / Math.max(1e-6, Math.abs(dy)));
    const ax = cx + dx * scale;
    const ay = cy + dy * scale;
    const angle = Math.atan2(dy, dx);
    this.edge.style.transform = `translate(${ax}px, ${ay}px)`;
    (this.edge.querySelector(".tip") as HTMLElement).style.transform = `rotate(${angle}rad)`;
    const metres = Math.round(Math.hypot(t.x - me.x, t.y - me.y) / 16);
    (this.edge.querySelector(".dist") as HTMLElement).textContent = t.door ? `🚪 ${metres}m` : `${metres}m`;
    this.edge.title = t.label;
  }
}
