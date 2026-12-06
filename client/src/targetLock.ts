import Phaser from "phaser";
import type { Vec2 } from "@talesreach/shared";
import { audio } from "./audio";

export type LockKind = "mob" | "player" | "npc";

/** What the lock-on needs to know about a character right now (null = gone). */
export interface LockInfo {
  name: string;
  /** A short line under the name ("Wolf", "Innkeeper", "Lawless — can fight"). */
  sub?: string;
  hp?: number;
  maxHp?: number;
  /** Where their feet are drawn. */
  pos: Vec2;
  /** Can I hurt them? (Monsters yes; players only in lawless land; villagers never.) */
  hurtable: boolean;
  /** Knocked down or dying: let go shortly. */
  down?: boolean;
}

export interface LockHost {
  myPosition(): Vec2 | null;
  resolve(kind: LockKind, id: string): LockInfo | null;
  /** Monsters near me, nearest first (Tab cycles). */
  enemiesNear(me: Vec2, range: number): string[];
}

/** Let go when they get this far away (world pixels). */
const LOCK_DROP_RANGE = 320;
const TAB_RANGE = 200;
const GOLD = 0xffd34d;
const FRIEND = 0x9fd8ff;

/**
 * Lock-on (owner request): tap or click a character to lock onto them. A ring turns under their
 * feet and a little marker bobs over their head; a card at the top shows their name and health.
 * While locked onto someone you can hurt, attacks and specials aim at them (the client only aims:
 * the server still decides every hit). Tab picks the next monster, Esc (or ✕) lets go.
 */
export class TargetLock {
  private target: { kind: LockKind; id: string } | null = null;
  private readonly ring: Phaser.GameObjects.Graphics;
  private readonly marker: Phaser.GameObjects.Graphics;
  private readonly card: HTMLElement;
  private readonly nameEl: HTMLElement;
  private readonly subEl: HTMLElement;
  private readonly fill: HTMLElement;
  private readonly track: HTMLElement;
  private spin = 0;
  private downFor = 0;
  private lastHp = -1;

  constructor(
    private readonly scene: Phaser.Scene,
    root: HTMLElement,
    private readonly host: LockHost,
  ) {
    this.ring = scene.add.graphics().setVisible(false);
    this.marker = scene.add.graphics().setVisible(false);
    this.card = document.createElement("div");
    this.card.className = "target-card";
    this.card.hidden = true;
    this.card.innerHTML = `<div class="row"><span class="tname"></span><button type="button" class="tclose" aria-label="Stop targeting">✕</button></div>
      <div class="tsub"></div><div class="ttrack"><div class="tfill"></div></div>`;
    this.nameEl = this.card.querySelector(".tname")!;
    this.subEl = this.card.querySelector(".tsub")!;
    this.track = this.card.querySelector(".ttrack")!;
    this.fill = this.card.querySelector(".tfill")!;
    this.card.querySelector(".tclose")!.addEventListener("click", () => this.clear(true));
    root.append(this.card);

    document.addEventListener("keydown", (e) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (e.key === "Tab") {
        e.preventDefault();
        this.cycle();
      } else if (e.key === "Escape" && this.target) this.clear(true);
    });
  }

  /** Lock onto a character (tapping the same one again keeps the lock). */
  set(kind: LockKind, id: string) {
    if (this.target?.kind === kind && this.target.id === id) return;
    const info = this.host.resolve(kind, id);
    if (!info) return;
    this.target = { kind, id };
    this.downFor = 0;
    this.lastHp = -1;
    audio.play("click", { volume: 0.35, detune: info.hurtable ? -300 : 300 });
    this.card.hidden = false;
    this.card.classList.toggle("friendly", !info.hurtable);
    this.card.animate([{ opacity: 0, transform: "translate(-50%, -6px) scale(0.92)" }, { opacity: 1, transform: "translate(-50%, 0) scale(1)" }], { duration: 180, easing: "ease-out" });
    // The ring snaps in from big to small.
    this.ring.setVisible(true).setScale(1.8).setAlpha(0);
    this.scene.tweens.add({ targets: this.ring, scale: 1, alpha: 1, duration: 200, ease: "Back.easeOut" });
    this.marker.setVisible(true);
  }

  clear(byHand = false) {
    if (!this.target) return;
    this.target = null;
    if (byHand) audio.play("close", { volume: 0.3 });
    this.card.hidden = true;
    this.scene.tweens.killTweensOf(this.ring);
    this.ring.setVisible(false);
    this.marker.setVisible(false);
  }

  /** Who I'm locked onto (or null). */
  current(): { kind: LockKind; id: string } | null {
    return this.target;
  }

  /** Where to aim: the locked character, only if I could hurt them. */
  aim(): Vec2 | null {
    if (!this.target) return null;
    const info = this.host.resolve(this.target.kind, this.target.id);
    if (!info || !info.hurtable || info.down) return null;
    return { x: info.pos.x, y: info.pos.y - 6 };
  }

  /** Tab: the next monster, nearest first. */
  private cycle() {
    const me = this.host.myPosition();
    if (!me) return;
    const ids = this.host.enemiesNear(me, TAB_RANGE);
    if (ids.length === 0) return;
    const at = this.target?.kind === "mob" ? ids.indexOf(this.target.id) : -1;
    const next = ids[(at + 1) % ids.length]!;
    if (this.target?.id !== next) this.target = null;
    this.set("mob", next);
  }

  /** Every frame: follow the target, update the card, let go when they're gone. */
  update(deltaMs: number) {
    if (!this.target) return;
    const info = this.host.resolve(this.target.kind, this.target.id);
    const me = this.host.myPosition();
    if (!info || (me && Math.hypot(info.pos.x - me.x, info.pos.y - me.y) > LOCK_DROP_RANGE)) return this.clear();
    if (info.down) {
      this.downFor += deltaMs;
      if (this.downFor > 900) return this.clear();
    } else this.downFor = 0;

    const colour = info.hurtable ? GOLD : FRIEND;
    this.spin += deltaMs / 1000;
    // A dashed ring that turns slowly under their feet.
    const g = this.ring;
    g.clear().setPosition(info.pos.x, info.pos.y + 1).setDepth(info.pos.y - 1);
    g.lineStyle(1.2, colour, 0.95);
    const dashes = 8;
    for (let i = 0; i < dashes; i++) {
      const a0 = this.spin * 1.4 + (i / dashes) * Math.PI * 2;
      const a1 = a0 + (Math.PI * 2) / dashes / 1.8;
      g.beginPath();
      for (let k = 0; k <= 4; k++) {
        const a = a0 + ((a1 - a0) * k) / 4;
        const x = Math.cos(a) * 9;
        const y = Math.sin(a) * 4;
        if (k === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.strokePath();
    }
    g.fillStyle(colour, 0.14).fillEllipse(0, 0, 18, 8);
    // A small bobbing marker over their head.
    const bob = Math.sin(this.spin * 5) * 1.5;
    const m = this.marker;
    m.clear().setPosition(info.pos.x, info.pos.y - 30 + bob).setDepth(200_000);
    m.fillStyle(0x000000, 0.6).fillTriangle(-3.5, -0.5, 3.5, -0.5, 0, 4.5);
    m.fillStyle(colour, 1).fillTriangle(-2.5, 0, 2.5, 0, 0, 3.5);

    // The card.
    if (this.nameEl.textContent !== info.name) this.nameEl.textContent = info.name;
    const sub = info.sub ?? "";
    if (this.subEl.textContent !== sub) this.subEl.textContent = sub;
    this.card.classList.toggle("friendly", !info.hurtable);
    const hasHp = info.hp !== undefined && !!info.maxHp;
    this.track.hidden = !hasHp;
    if (hasHp) {
      const hp = Math.max(0, info.hp!);
      if (hp !== this.lastHp) {
        if (this.lastHp > hp) this.card.animate([{ transform: "translate(calc(-50% - 2px), 0)" }, { transform: "translate(calc(-50% + 2px), 0)" }, { transform: "translate(-50%, 0)" }], { duration: 140 });
        this.lastHp = hp;
        this.fill.style.width = `${Math.round((hp / info.maxHp!) * 100)}%`;
      }
    }
  }

  destroy() {
    this.ring.destroy();
    this.marker.destroy();
    this.card.remove();
  }
}
