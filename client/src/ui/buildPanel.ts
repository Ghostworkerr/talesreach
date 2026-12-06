import Phaser from "phaser";
import type { Room } from "@colyseus/sdk";
import { CHEST_RANGE, ITEMS, MAX_PLACED, TILE_SIZE, isBagPlace, pieceOf, type FurniturePiece, type ItemView, type MapPoint, type Vec2 } from "@talesreach/shared";
import { audio } from "../audio";
import type { FurnitureView } from "../furnitureView";

interface Host {
  toast(text: string): void;
  bag(): ItemView[];
  points(): MapPoint[];
  myPosition(): Vec2 | undefined;
  walkTo(p: Vec2): void;
  path(): number;
  stopWalking(): void;
}

const REFUSALS: Record<string, string> = {
  "not your home": "You can only build in your own home.",
  "can't place there": "That doesn't fit there.",
  "home full": `Your home is full (${MAX_PLACED} pieces). Pick something up first.`,
  "not furniture": "That can't be placed.",
  "bags full": "Your bags are full.",
  "chest full": "That chest is full.",
  "chest not empty": "Empty the storage barrel before you pick it up.",
  "no chest here": "Stand by your storage barrel.",
  "no house": "You don't have a home yet — buy a cottage in the Hearthside Ward.",
  "house dormant": "Your home is locked up (upkeep unpaid). Wake it at its door.",
  "already home": "You're already home!",
};

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const T = TILE_SIZE;

/**
 * Build mode, the storage barrel and Rested (task 3.6c). At home a 🔨 Build button appears: pick a
 * piece from your bags and tap where it goes (a green outline shows where it fits), or switch to
 * ✋ to pick pieces back up. Tap your storage barrel to open it.
 */
export class HomeUi {
  private readonly button: HTMLButtonElement;
  private readonly panel: HTMLElement;
  private readonly bar: HTMLElement;
  private readonly chest: HTMLElement;
  private readonly restedChip: HTMLElement;
  private home = false;
  /** In my spouse's cottage (task 3.7b): the barrel is ours too. */
  private shared = false;
  private mode: "off" | "list" | "place" | "pickup" = "off";
  private placing: ItemView | null = null;
  private ghost: Phaser.GameObjects.Container | null = null;
  private ghostTile: { x: number; y: number } | null = null;
  private pendingChest: Vec2 | null = null;
  private chestItems: ItemView[] = [];
  private restedUntil = 0;

  constructor(
    root: HTMLElement,
    private readonly scene: Phaser.Scene,
    private readonly room: Room,
    private readonly furniture: FurnitureView,
    private readonly host: Host,
  ) {
    this.button = document.createElement("button");
    this.button.type = "button";
    this.button.className = "btn build-btn";
    this.button.textContent = "🔨 Build";
    this.button.hidden = true;
    this.button.addEventListener("click", () => (this.mode === "off" ? this.openList() : this.stop()));
    this.panel = document.createElement("div");
    this.panel.className = "panel build-panel";
    this.panel.setAttribute("role", "dialog");
    this.panel.setAttribute("aria-label", "Build");
    this.panel.hidden = true;
    this.bar = document.createElement("div");
    this.bar.className = "build-bar";
    this.bar.hidden = true;
    this.chest = document.createElement("div");
    this.chest.className = "panel chest-panel";
    this.chest.setAttribute("role", "dialog");
    this.chest.setAttribute("aria-label", "Storage barrel");
    this.chest.hidden = true;
    this.restedChip = document.createElement("span");
    this.restedChip.className = "rested-chip";
    this.restedChip.hidden = true;
    this.restedChip.title = "Rested: your skills improve 15% faster.";
    root.append(this.button, this.panel, this.bar, this.chest, this.restedChip);

    room.onMessage("atHome", (m: { home: boolean; shared?: boolean }) => {
      this.shared = !!m.shared;
      this.setHome(m.home);
    });
    room.onMessage("houseChest", (m: { items: ItemView[] }) => {
      this.chestItems = m.items;
      this.renderChest();
    });
    room.onMessage("inventory", () => {
      if (!this.chest.hidden) this.scene.time.delayedCall(0, () => this.renderChest());
      if (this.mode === "list") this.scene.time.delayedCall(0, () => this.renderList());
      if (this.mode === "place" && this.placing) {
        // Placed the last one of a stack: back to the list.
        this.scene.time.delayedCall(0, () => {
          const still = this.host.bag().find((i) => i.def === this.placing?.def && isBagPlace(i.place));
          if (still) this.placing = still;
          else this.openList();
        });
      }
    });
    room.onMessage("rejected", (m: { reason: string }) => {
      const t = REFUSALS[m.reason];
      if (t) host.toast(t);
    });
    room.onMessage("rested", (m: { until: number }) => {
      const fresh = this.restedUntil < Date.now();
      this.restedUntil = m.until;
      if (fresh) {
        host.toast("😴 You wake up Rested: your skills improve 15% faster for the next hour.");
        audio.play("jingleWelcome", { volume: 0.35 });
      }
    });
    room.onMessage("homewardWait", (m: { ms: number }) => host.toast(`🧿 The charm is still dim — ready in ${Math.max(1, Math.ceil(m.ms / 60_000))} min.`));

    scene.input.on("pointermove", (p: Phaser.Input.Pointer) => {
      if (this.mode === "place") this.moveGhost(p.worldX, p.worldY);
    });
  }

  private setHome(home: boolean) {
    this.home = home;
    this.button.hidden = !home;
    if (home) this.button.animate([{ transform: "translateX(-50%) scale(0.6)", opacity: 0 }, { transform: "translateX(-50%) scale(1)", opacity: 1 }], { duration: 220, easing: "ease-out" });
    else {
      this.stop();
      this.chest.hidden = true;
    }
  }

  /** Every frame: the Rested chip, and opening the barrel once we've walked up to it. */
  update() {
    const left = this.restedUntil - Date.now();
    this.restedChip.hidden = left <= 0;
    if (left > 0) this.restedChip.textContent = `😴 Rested ${Math.ceil(left / 60_000)}m`;
    const c = this.pendingChest;
    const me = this.host.myPosition();
    if (c && me) {
      const close = Math.hypot(me.x - c.x, me.y - c.y) <= CHEST_RANGE - 8;
      if (close || this.host.path() === 0) {
        this.pendingChest = null;
        this.host.stopWalking();
        if (close) this.room.send("chestOpen", {});
      }
    }
  }

  /** A tap in the world. True if build mode (or the barrel) used it. */
  tap(p: Vec2): boolean {
    if (this.mode === "place" && this.placing) {
      const tx = Math.floor(p.x / T);
      const ty = Math.floor(p.y / T);
      const piece = pieceOf(this.placing.def)!;
      const at = this.anchor(piece, tx, ty);
      if (!this.fits(piece, at.x, at.y)) {
        audio.play("error", { volume: 0.3 });
        this.flashGhost();
        return true;
      }
      this.room.send("furniturePlace", { item: this.placing.id, x: at.x, y: at.y });
      return true;
    }
    if (this.mode === "pickup") {
      const hit = this.furniture.at(p);
      if (hit) this.room.send("furniturePickup", { id: hit.key });
      return true;
    }
    if (this.mode === "list") return false;
    if (!this.home && !this.shared) return false;
    const c = this.furniture.chestAt(p);
    if (!c) return false;
    const me = this.host.myPosition();
    if (me && Math.hypot(me.x - c.x, me.y - c.y) <= CHEST_RANGE - 6) this.room.send("chestOpen", {});
    else {
      this.pendingChest = c;
      this.host.walkTo({ x: c.x, y: c.y + 16 });
    }
    return true;
  }

  // ------------------------------------------------------------------ build mode
  private placeable(): ItemView[] {
    return this.host.bag().filter((i) => isBagPlace(i.place) && pieceOf(i.def));
  }

  private openList() {
    this.clearGhost();
    this.mode = "list";
    this.placing = null;
    this.bar.hidden = true;
    this.panel.hidden = false;
    this.button.textContent = "✓ Done";
    this.renderList();
    audio.play("open", { volume: 0.4 });
  }

  private renderList() {
    const rows = this.placeable()
      .map((i) => {
        const def = ITEMS[i.def]!;
        const piece = pieceOf(i.def)!;
        const size = piece.layer === "wall" ? "on the wall" : `${piece.w}×${piece.h}`;
        return `<li><button type="button" class="btn piece" data-id="${esc(i.id)}"><span class="icon">${def.icon}</span><span class="name">${esc(def.name)}${i.qty > 1 ? ` ×${i.qty}` : ""}<small>${size}</small></span></button></li>`;
      })
      .join("");
    this.panel.innerHTML = `<div class="head"><h2>🔨 Build</h2><button type="button" class="close" aria-label="Close">✕</button></div>
      ${rows ? `<p class="note">Pick something, then tap where it goes.</p><ul class="pieces">${rows}</ul>` : `<p class="note">Nothing to place yet. Make furniture at a workbench (chairs, tables, beds, a storage barrel…), weave a rug at a loom, or buy a stool or candle at Pell's store. Monster trophies hang on the wall.</p>`}
      <div class="foot"><button type="button" class="btn small" data-pickup="1">✋ Pick things up</button></div>`;
    this.panel.querySelector(".close")!.addEventListener("click", () => this.stop());
    this.panel.querySelector("[data-pickup]")!.addEventListener("click", () => this.startPickup());
    this.panel.querySelectorAll<HTMLButtonElement>("[data-id]").forEach((b) =>
      b.addEventListener("click", () => {
        const item = this.placeable().find((i) => i.id === b.dataset.id);
        if (item) this.startPlacing(item);
      }),
    );
  }

  private startPlacing(item: ItemView) {
    this.mode = "place";
    this.placing = item;
    this.panel.hidden = true;
    const def = ITEMS[item.def]!;
    this.showBar(`${def.icon} Tap where the <b>${esc(def.name)}</b> goes.`);
    this.makeGhost(pieceOf(item.def)!, item.def);
    const me = this.host.myPosition();
    if (me) this.moveGhost(me.x, me.y - 24);
    audio.play("select", { volume: 0.4 });
  }

  private startPickup() {
    this.clearGhost();
    this.mode = "pickup";
    this.panel.hidden = true;
    this.showBar("✋ Tap a piece to pick it up.");
  }

  private showBar(html: string) {
    this.bar.innerHTML = `<span>${html}</span><button type="button" class="btn small" data-back="1">↩ Back</button>`;
    this.bar.hidden = false;
    this.bar.querySelector("[data-back]")!.addEventListener("click", () => this.openList());
  }

  private stop() {
    this.clearGhost();
    this.mode = "off";
    this.placing = null;
    this.panel.hidden = true;
    this.bar.hidden = true;
    this.button.textContent = "🔨 Build";
  }

  /** Tall and wide pieces are anchored so the tapped tile is their bottom-middle. */
  private anchor(piece: FurniturePiece, tx: number, ty: number) {
    if (piece.layer === "wall") return { x: tx, y: ty };
    return { x: tx - Math.floor((piece.w - 1) / 2), y: ty - (piece.h - 1) };
  }

  /** The same rules as the server (it decides; this is only the preview). */
  private fits(piece: FurniturePiece, x: number, y: number): boolean {
    const f = this.furniture;
    const points = this.host.points();
    const pointOn = (tx: number, ty: number) => points.some((pt) => Math.floor(pt.x / T) === tx && Math.floor(pt.y / T) === ty);
    const entry = points.find((pt) => pt.name === "house_entry");
    const ex = entry ? Math.floor(entry.x / T) : -1;
    const ey = entry ? Math.floor(entry.y / T) : -1;
    for (let ty = y; ty < y + piece.h; ty++) {
      for (let tx = x; tx < x + piece.w; tx++) {
        if (piece.layer === "wall") {
          if (!f.baseBlocked(tx, ty) || f.baseBlocked(tx, ty + 1)) return false;
        } else {
          if (f.baseBlocked(tx, ty) || pointOn(tx, ty)) return false;
          if (Math.abs(tx - ex) <= 1 && ty >= ey - 1) return false;
        }
      }
    }
    return !f.pieces().some((q) => q.piece.layer === piece.layer && x < q.x + q.piece.w && q.x < x + piece.w && y < q.y + q.piece.h && q.y < y + piece.h);
  }

  private makeGhost(piece: FurniturePiece, def: string) {
    this.clearGhost();
    const g = this.scene.add.container(0, 0).setDepth(190_000);
    const outline = this.scene.add.rectangle(0, 0, piece.w * T, piece.h * T).setOrigin(0).setStrokeStyle(1, 0x7fe07f, 1).setFillStyle(0x7fe07f, 0.18);
    g.add(outline);
    if (piece.layer === "wall") g.add(this.scene.add.text(8, 8, ITEMS[def]?.icon ?? "★", { fontSize: "9px", resolution: 4 }).setOrigin(0.5));
    else piece.frames.forEach((frame, i) => frame >= 0 && g.add(this.scene.add.image((i % piece.w) * T, Math.floor(i / piece.w) * T, "rpg", frame).setOrigin(0).setAlpha(0.75)));
    g.setData("outline", outline);
    g.setData("piece", piece);
    this.ghost = g;
    this.scene.tweens.add({ targets: outline, alpha: { from: 1, to: 0.5 }, duration: 600, yoyo: true, repeat: -1 });
  }

  private moveGhost(wx: number, wy: number) {
    const g = this.ghost;
    if (!g) return;
    const piece = g.getData("piece") as FurniturePiece;
    const at = this.anchor(piece, Math.floor(wx / T), Math.floor(wy / T));
    if (this.ghostTile && this.ghostTile.x === at.x && this.ghostTile.y === at.y) return;
    this.ghostTile = at;
    g.setPosition(at.x * T, at.y * T);
    const ok = this.fits(piece, at.x, at.y);
    const outline = g.getData("outline") as Phaser.GameObjects.Rectangle;
    outline.setStrokeStyle(1, ok ? 0x7fe07f : 0xe2473b, 1).setFillStyle(ok ? 0x7fe07f : 0xe2473b, 0.18);
  }

  private flashGhost() {
    if (this.ghost) this.scene.tweens.add({ targets: this.ghost, x: this.ghost.x + 2, duration: 50, yoyo: true, repeat: 2 });
  }

  private clearGhost() {
    this.ghost?.destroy();
    this.ghost = null;
    this.ghostTile = null;
  }

  // ------------------------------------------------------------------ the storage barrel
  private renderChest() {
    const bag = this.host.bag().filter((i) => isBagPlace(i.place));
    const row = (i: ItemView, attr: string) => {
      const def = ITEMS[i.def];
      return `<li><button type="button" class="btn slot" ${attr}="${esc(i.id)}" title="${esc(def?.name ?? i.def)}"><span class="icon">${def?.icon ?? "?"}</span>${i.qty > 1 ? `<b>${i.qty}</b>` : ""}</button></li>`;
    };
    this.chest.innerHTML = `<div class="head"><h2>🛢️ Storage barrel</h2><button type="button" class="close" aria-label="Close">✕</button></div>
      <p class="note">Tap to move things. Only you can open it; nothing in here is lost if you fall.</p>
      <h3>In the barrel (${this.chestItems.length}/30)</h3><ul class="slots">${this.chestItems.map((i) => row(i, "data-take")).join("") || "<li class='empty'>Empty</li>"}</ul>
      <h3>Your bags</h3><ul class="slots">${bag.map((i) => row(i, "data-put")).join("") || "<li class='empty'>Empty</li>"}</ul>`;
    if (this.chest.hidden) {
      this.chest.hidden = false;
      audio.play("doorOpen", { volume: 0.25, detune: 800 });
      this.chest.animate([{ opacity: 0, transform: "translate(-50%, -46%)" }, { opacity: 1, transform: "translate(-50%, -50%)" }], { duration: 180, easing: "ease-out" });
    }
    this.chest.querySelector(".close")!.addEventListener("click", () => {
      this.chest.hidden = true;
      audio.play("close", { volume: 0.4 });
    });
    this.chest.querySelectorAll<HTMLButtonElement>("[data-take]").forEach((b) => b.addEventListener("click", () => this.room.send("chestTake", { item: b.dataset.take! })));
    this.chest.querySelectorAll<HTMLButtonElement>("[data-put]").forEach((b) => b.addEventListener("click", () => this.room.send("chestPut", { item: b.dataset.put! })));
  }
}
