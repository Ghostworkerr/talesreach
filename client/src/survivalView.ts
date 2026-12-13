import Phaser from "phaser";
import type { Room } from "@colyseus/sdk";
import {
  FIRE_WARM_RANGE,
  ITEMS,
  NEED_LABELS,
  RECIPES_COOK,
  isBagPlace,
  needStates,
  type GameMap,
  type ItemView,
  type NeedState,
  type Vec2,
} from "@talesreach/shared";
import { audio, type SfxName } from "./audio";
import type { CharacterView } from "./character";
import { drawCampTent, drawCampfire } from "./monsterArt";
import type { LightSource } from "./lighting";

/** A camp as the server shares it. */
interface CampView {
  owner: string;
  map: string;
  x: number;
  y: number;
  until: number;
}

export interface SurvivalHost {
  room: Room;
  map(): GameMap;
  mapName(): string;
  myPosition(): Vec2 | null;
  avatar(sessionId: string): CharacterView | undefined;
  /** What's in your bags (from the bag panel). */
  items(): ItemView[];
  /** The box the health bars live in (needs go underneath). */
  vitals(): HTMLElement | null;
  /** Lights that come and go (camp fires). */
  setExtraLights(lights: LightSource[]): void;
  toast(text: string): void;
  /** Hammering at the anvil (drawn by the gathering view). */
  smith?(sessionId: string): void;
}

/** Same reach the server allows (a little less, so the button never lies). */
const DRINK_REACH = 28;
const FIRE_REACH = FIRE_WARM_RANGE - 4;
const CAMP_FIRE_OFFSET = { x: 16, y: 2 };

/** Friendly words for refusals from the survival code. */
const REFUSALS: Record<string, string> = {
  "no water": "There's no water here — find the well on the market square or a pond.",
  "not thirsty": "You're not thirsty right now.",
  "not hungry": "You're full — save it for later.",
  "no fire": "Cooking needs a fire — a campfire, the inn's hearth, or your own camp.",
  "can't cook": "That can't be cooked.",
  "cooking spoiled": "You were hit — the meat fell in the ashes. Try again.",
  "not in town": "No camping in town — head out into the wilds.",
  "not indoors": "You can't pitch a tent indoors!",
  "camp too close": "There's already a camp right here.",
  "bags full": "Your bags are full.",
  "can't use": "You can't use that.",
};

/**
 * Survival on screen (task 2.8): hunger, thirst and warmth bars under your health, a big
 * Drink / Cook button when you stand at water or a fire (F on PC), camps with tents and
 * fires, and the little animations: eating, drinking, cooking, pitching a tent, shivering.
 * Only requests go to the server; it decides what happens.
 */
export class SurvivalView {
  private readonly box: HTMLElement;
  private readonly bars: Record<"hunger" | "thirst" | "warmth", HTMLElement>;
  private readonly feelings: HTMLElement;
  private readonly chore: HTMLButtonElement;
  private choreKind: "drink" | "cook" | null = null;
  private feelingKey = "";
  private readonly warned = new Set<NeedState>();
  private readonly camps = new Map<string, { art: Phaser.GameObjects.Container; fire: Phaser.GameObjects.Container; label: Phaser.GameObjects.Text; state: CampView }>();
  /** Per player: last needs and a clock for shivers and breath puffs. */
  private readonly feels = new Map<string, { needs: string; t: number; seq: number; action: string }>();
  private choreTimer = 0;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly host: SurvivalHost,
    private readonly root: HTMLElement,
  ) {
    this.box = el("div", "needs");
    this.box.innerHTML = `
      <div class="need hunger" title="Hunger"><span class="ic">🍗</span><div class="track"><i></i></div></div>
      <div class="need thirst" title="Thirst"><span class="ic">💧</span><div class="track"><i></i></div></div>
      <div class="need warmth" title="Warmth"><span class="ic">🔥</span><div class="track"><i></i></div><span class="trend"></span></div>
      <div class="feelings" aria-live="polite"></div>`;
    this.bars = {
      hunger: this.box.querySelector(".hunger")!,
      thirst: this.box.querySelector(".thirst")!,
      warmth: this.box.querySelector(".warmth")!,
    };
    this.feelings = this.box.querySelector(".feelings")!;
    (host.vitals() ?? root).append(this.box);

    this.chore = document.createElement("button");
    this.chore.type = "button";
    this.chore.className = "btn chore-btn";
    this.chore.hidden = true;
    this.chore.addEventListener("click", () => this.doChore());
    root.append(this.chore);
    document.addEventListener("keydown", (e) => {
      const a = document.activeElement;
      if (a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement || e.repeat) return;
      if ((e.key === "f" || e.key === "F") && !this.chore.hidden) this.doChore();
    });

    const room = host.room;
    room.onMessage("needs", (m: { hunger: number; thirst: number; warmth: number; target: number; fire: boolean; water: boolean }) => this.setNeeds(m));
    room.onMessage("cooked", (m: { def: string }) => {
      const d = ITEMS[m.def];
      host.toast(`${d?.icon ?? "🍖"} ${d?.name ?? "Food"} is ready! It's in your bag.`);
      this.popAbove(room.sessionId, d?.icon ?? "🍖");
    });
    room.onMessage("ate", (m: { id: string; def: string }) => this.onAte(m.id, m.def));
    room.onMessage("drank", (m: { id: string }) => this.onDrank(m.id));
    room.onMessage("campPitched", (m: { id: string; by: string }) => {
      if (m.by === room.sessionId) host.toast("Camp pitched! Its fire keeps you warm and cooks food — and if you fall nearby, you'll wake here.");
    });
    room.onMessage("rejected", (m: { reason: string }) => {
      const text = REFUSALS[m.reason];
      if (text) host.toast(text);
    });
  }

  /** Every server update: camps in view; who is eating, drinking, cooking or shivering. */
  sync(state: { camps?: { forEach(cb: (c: CampView, id: string) => void): void }; players: { forEach(cb: (p: { action: string; actionSeq: number; needs?: string }, id: string) => void): void } }) {
    const mapName = this.host.mapName();
    const seen = new Set<string>();
    state.camps?.forEach((c, id) => {
      if (c.map !== mapName) return;
      seen.add(id);
      if (!this.camps.has(id)) this.addCamp(id, c);
    });
    for (const [id, c] of this.camps) {
      if (seen.has(id)) continue;
      this.camps.delete(id);
      c.label.destroy();
      // The fire dies down and the tent folds away.
      this.smoke(c.fire.x, c.fire.y - 6, 6);
      this.scene.tweens.add({ targets: [c.art, c.fire], alpha: 0, scaleY: 0.2, duration: 500, ease: "Quad.easeIn", onComplete: () => (c.art.destroy(), c.fire.destroy()) });
    }
    this.updateLights();
    const alive = new Set<string>();
    state.players.forEach((p, id) => {
      alive.add(id);
      let f = this.feels.get(id);
      if (!f) {
        f = { needs: p.needs ?? "", t: Math.random() * 1000, seq: p.actionSeq, action: p.action };
        this.feels.set(id, f);
      }
      f.needs = p.needs ?? "";
      if (p.actionSeq !== f.seq) {
        f.seq = p.actionSeq;
        if (p.action !== f.action) this.choreAnim(id, p.action);
      }
      f.action = p.action;
    });
    for (const id of this.feels.keys()) if (!alive.has(id)) this.feels.delete(id);
  }

  /** Every frame: shivers and frosty breath for the cold, the Drink / Cook button, camp labels. */
  update(deltaMs: number) {
    for (const [id, f] of this.feels) {
      const view = this.host.avatar(id);
      if (!view) continue;
      f.t += deltaMs;
      const cold = f.needs.includes("freezing") ? 2 : f.needs.includes("cold") ? 1 : 0;
      if (cold && f.t > (cold === 2 ? 700 : 1400)) {
        f.t = 0;
        view.lunge(cold === 2 ? 0.8 : 0.5, 0, 45);
        this.breath(view.feet.x, view.feet.y - 18);
      } else if (!cold && (f.needs.includes("starving") || f.needs.includes("parched")) && f.t > 3500) {
        f.t = 0;
        this.popAbove(id, f.needs.includes("starving") ? "🦴" : "💧", 0.7);
      }
      if (f.action === "cooking" && f.t > 260) {
        f.t = 0;
        this.smoke(view.feet.x + 12 * (Math.random() < 0.5 ? 1 : -1), view.feet.y - 6, 1);
      }
    }
    const me = this.host.myPosition();
    for (const c of this.camps.values()) {
      const d = me ? Math.hypot(c.state.x - me.x, c.state.y - me.y) : 999;
      c.label.setAlpha(Phaser.Math.Linear(c.label.alpha, d < 50 ? 1 : 0, 0.12));
    }
    this.choreTimer -= deltaMs;
    if (this.choreTimer <= 0) {
      this.choreTimer = 250;
      this.updateChore(me);
    }
  }

  /** A new map: camps from the old one go. */
  clear() {
    for (const c of this.camps.values()) {
      c.art.destroy();
      c.fire.destroy();
      c.label.destroy();
    }
    this.camps.clear();
    this.updateLights();
  }

  // ---------------------------------------------------------------- HUD
  private setNeeds(m: { hunger: number; thirst: number; warmth: number; target: number; fire: boolean }) {
    for (const k of ["hunger", "thirst", "warmth"] as const) {
      const v = Math.max(0, Math.min(100, m[k]));
      const bar = this.bars[k];
      bar.querySelector<HTMLElement>("i")!.style.width = `${v}%`;
      bar.classList.toggle("low", v < 25);
      bar.setAttribute("aria-label", `${k} ${v}%`);
    }
    const arrow = this.bars.warmth.querySelector<HTMLElement>(".trend")!;
    arrow.textContent = m.fire ? "🔥" : m.target > m.warmth + 2 ? "▲" : m.target < m.warmth - 2 ? "▼" : "";
    arrow.className = `trend ${m.target > m.warmth + 2 ? "up" : "down"}`;
    const states = needStates(m);
    const key = states.join(",");
    if (key === this.feelingKey) return;
    this.feelingKey = key;
    this.feelings.replaceChildren(
      ...states.map((s) => {
        const chip = el("span", `feeling ${s}`);
        chip.textContent = `${NEED_LABELS[s].icon} ${NEED_LABELS[s].text}`;
        chip.title = NEED_LABELS[s].hint;
        chip.animate([{ transform: "scale(0.6)", opacity: 0 }, { transform: "scale(1)", opacity: 1 }], { duration: 160, easing: "ease-out" });
        return chip;
      }),
    );
    // The first time each bad feeling shows up, say what to do about it.
    for (const s of states) {
      if (s === "fed" || this.warned.has(s)) continue;
      this.warned.add(s);
      this.host.toast(`${NEED_LABELS[s].icon} ${NEED_LABELS[s].text}: ${NEED_LABELS[s].hint}`);
      audio.play("error", { volume: 0.25, detune: -600 });
    }
    for (const s of [...this.warned]) if (!states.includes(s)) this.warned.delete(s);
  }

  /** Show "Drink" at water and "Cook" at a fire (when you have something raw). */
  private updateChore(me: Vec2 | null) {
    let kind: "drink" | "cook" | null = null;
    let label = "";
    if (me) {
      const raw = this.rawItem();
      if (raw && this.fireNear(me)) {
        kind = "cook";
        label = `🍳 Cook ${ITEMS[raw.def]?.name.toLowerCase() ?? ""}`;
      } else if (this.waterNear(me)) {
        kind = "drink";
        label = "💧 Drink";
      }
    }
    if (kind === this.choreKind) return;
    this.choreKind = kind;
    this.chore.hidden = !kind;
    if (kind) {
      this.chore.textContent = label;
      this.chore.title = `${label} (F)`;
      this.chore.animate([{ transform: "translateX(-50%) scale(0.7)", opacity: 0 }, { transform: "translateX(-50%) scale(1)", opacity: 1 }], { duration: 180, easing: "ease-out" });
    }
  }

  private doChore() {
    this.chore.animate([{ transform: "translateX(-50%) scale(0.9)" }, { transform: "translateX(-50%) scale(1)" }], { duration: 140 });
    if (this.choreKind === "drink") this.host.room.send("drink", {});
    else if (this.choreKind === "cook") {
      const raw = this.rawItem();
      if (raw) this.host.room.send("cook", { id: raw.id });
    }
  }

  private rawItem(): ItemView | undefined {
    return this.host.items().find((i) => isBagPlace(i.place) && RECIPES_COOK[i.def]);
  }

  /** The closest fire you could cook at (its point name or camp id), if any is in reach. */
  nearestFire(at: Vec2): { name: string; d: number } | null {
    let best: { name: string; d: number } | null = null;
    const consider = (name: string, x: number, y: number) => {
      const d = Math.hypot(x - at.x, y - at.y);
      if (d <= FIRE_REACH && (!best || d < best.d)) best = { name, d };
    };
    for (const p of this.host.map().points) if (p.type === "campfire" || p.name === "fireplace") consider(p.name, p.x, p.y);
    for (const [id, c] of this.camps) consider(id, c.state.x + CAMP_FIRE_OFFSET.x, c.state.y + CAMP_FIRE_OFFSET.y);
    return best;
  }

  fireNear(at: Vec2): boolean {
    const near = (x: number, y: number) => Math.hypot(x - at.x, y - at.y) <= FIRE_REACH;
    if (this.host.map().points.some((p) => (p.type === "campfire" || p.name === "fireplace") && near(p.x, p.y))) return true;
    for (const c of this.camps.values()) if (near(c.state.x + CAMP_FIRE_OFFSET.x, c.state.y + CAMP_FIRE_OFFSET.y)) return true;
    return false;
  }

  private waterNear(at: Vec2): boolean {
    return this.host.map().points.some((p) => (p.type === "well" || p.type === "water") && Math.hypot(p.x - at.x, p.y - at.y) <= DRINK_REACH);
  }

  // ---------------------------------------------------------------- camps
  private addCamp(id: string, c: CampView) {
    const art = drawCampTent(this.scene, c.x, c.y + 4);
    const fire = drawCampfire(this.scene, c.x + CAMP_FIRE_OFFSET.x, c.y + CAMP_FIRE_OFFSET.y + 4);
    const label = this.scene.add
      .text(c.x + 6, c.y - 26, `${c.owner}'s camp`, { fontFamily: "system-ui, sans-serif", fontSize: "7px", color: "#ffe9c4", stroke: "#000", strokeThickness: 2, resolution: 4 })
      .setOrigin(0.5, 1)
      .setDepth(200_000)
      .setAlpha(0);
    this.camps.set(id, { art, fire, label, state: { ...c } });
    // Popping up: the tent rises, the fire catches.
    art.setScale(1, 0.1);
    this.scene.tweens.add({ targets: art, scaleY: 1, duration: 420, ease: "Back.easeOut" });
    fire.setScale(0.2);
    this.scene.tweens.add({ targets: fire, scale: 1, duration: 500, delay: 250, ease: "Back.easeOut" });
    this.smoke(c.x + CAMP_FIRE_OFFSET.x, c.y - 4, 3);
  }

  private updateLights() {
    const lights: LightSource[] = [];
    for (const c of this.camps.values()) lights.push({ x: c.state.x + CAMP_FIRE_OFFSET.x, y: c.state.y, radius: 60, strength: 1, flicker: 0.08, seed: c.state.x });
    for (const p of this.host.map().points) if (p.type === "campfire") lights.push({ x: p.x, y: p.y, radius: 56, strength: 1, flicker: 0.08, seed: p.x });
    this.host.setExtraLights(lights);
  }

  // ---------------------------------------------------------------- animations
  private choreAnim(id: string, action: string) {
    const view = this.host.avatar(id);
    if (!view) return;
    const mine = id === this.host.room.sessionId;
    if (action === "eating") {
      // Nibble, nibble, nibble.
      view.bob(3, -1.5, 160);
    } else if (action === "drinking") {
      view.crouch(1300);
      this.scene.time.addEvent({ delay: 280, repeat: 3, callback: () => this.drops(view.feet.x, view.feet.y - 4) });
      if (mine) audio.play("splash" as SfxName, { volume: 0.4 });
    } else if (action === "cooking") {
      view.crouch(1900);
      if (mine) audio.play("cloth", { volume: 0.3, detune: -800 });
    } else if (action === "smithing") {
      this.host.smith?.(id);
    } else if (action === "carpentry") {
      // Sawing: back and forth, with wood chips.
      view.crouch(2400);
      this.scene.time.addEvent({
        delay: 300,
        repeat: 6,
        callback: () => {
          view.lunge(2, 0, 120);
          this.chipsAt(view.feet.x + 8, view.feet.y - 6, 0xc9a26a);
          if (mine) audio.play("cloth", { volume: 0.25, detune: 900 });
        },
      });
    } else if (action === "tailoring") {
      // Working the loom: little nods and a flash of thread.
      view.bob(6, -1, 200);
      this.scene.time.addEvent({ delay: 400, repeat: 4, callback: () => this.chipsAt(view.feet.x + 6, view.feet.y - 10, 0x3b6ea8) });
      if (mine) audio.play("cloth", { volume: 0.35 });
    } else if (action === "alchemy" || action === "brewing") {
      // Stirring the pot: bubbles rise.
      view.crouch(2600);
      const colour = action === "alchemy" ? 0x7bc46a : 0xffd84a;
      this.scene.time.addEvent({
        delay: 260,
        repeat: 8,
        callback: () => {
          view.lunge(1, 0, 90);
          this.bubble(view.feet.x + 8, view.feet.y - 8, colour);
        },
      });
      if (mine) audio.play("splash" as SfxName, { volume: 0.3, detune: -400 });
    } else if (action === "pickpocket") {
      // A sly crouch and a quick reach.
      view.crouch(800);
      this.scene.time.delayedCall(250, () => view.lunge(3, 0, 120));
      if (mine) audio.play("cloth", { volume: 0.25, detune: 400 });
    } else if (action === "sparring") {
      // A friendly bout with a hero: feint, lunge, step back, with sparks off the blades.
      this.scene.time.addEvent({
        delay: 320,
        repeat: 6,
        callback: (() => {
          let n = 0;
          return () => {
            view.lunge(n % 2 ? -2 : 3, 0, 130);
            if (n % 2 === 0) this.chipsAt(view.feet.x + 10, view.feet.y - 12, 0xfff2b0);
            n++;
            if (mine) audio.play("cloth", { volume: 0.25, detune: 1200 });
          };
        })(),
      });
    } else if (action === "arresting") {
      // A firm grab and a tug: the cutpurse is caught.
      view.lunge(4, 0, 160);
      this.scene.time.delayedCall(300, () => view.crouch(700));
      if (mine) audio.play("cloth", { volume: 0.35, detune: -200 });
    } else if (action === "sitting") {
      // Settling onto a chair: a little creak and a puff of dust from the cushion.
      view.bob(1, 1, 180);
      this.dust(view.feet.x, view.feet.y + 1);
      if (mine) audio.play("cloth", { volume: 0.3, detune: -500 });
    } else if (action === "lying") {
      // Into bed: a sigh, then little "z"s float up for as long as they stay lying down.
      if (mine) audio.play("cloth", { volume: 0.35, detune: -900 });
      const tick = this.scene.time.addEvent({
        delay: 1400,
        loop: true,
        callback: () => {
          const v = this.host.avatar(id);
          if (!v || this.feels.get(id)?.action !== "lying") return tick.remove();
          const z = this.scene.add.text(v.feet.x + 4, v.feet.y - 10, "z", { fontFamily: "Georgia, serif", fontSize: "7px", color: "#e8f0ff", resolution: 4 }).setOrigin(0.5).setDepth(200_000);
          this.scene.tweens.add({ targets: z, x: z.x + 6, y: z.y - 12, alpha: 0, scale: 1.6, duration: 1600, ease: "Sine.easeOut", onComplete: () => z.destroy() });
        },
      });
    } else if (action === "sittingFire") {
      // Sitting by the fire: hands held out, warm sparks drifting up while they stay.
      view.bob(1, 1, 200);
      if (mine) audio.play("cloth", { volume: 0.25, detune: -300 });
      const tick = this.scene.time.addEvent({
        delay: 900,
        loop: true,
        callback: () => {
          const v = this.host.avatar(id);
          if (!v || this.feels.get(id)?.action !== "sittingFire") return tick.remove();
          const s = this.scene.add.circle(v.feet.x + (Math.random() - 0.5) * 8, v.feet.y - 8, 1, 0xffb347, 0.9).setDepth(v.feet.y + 40);
          this.scene.tweens.add({ targets: s, y: s.y - 10, alpha: 0, duration: 800, onComplete: () => s.destroy() });
        },
      });
    } else if (action === "praying") {
      // Kneeling at the altar (task 3.6a): head bowed, a slow breath, motes of light drifting up.
      view.crouch(2100);
      this.scene.time.addEvent({
        delay: 300,
        repeat: 5,
        callback: () => {
          const m = this.scene.add.circle(view.feet.x + (Math.random() - 0.5) * 14, view.feet.y - 2, 1.2, 0xffe6a0, 0.9).setDepth(view.feet.y + 50);
          this.scene.tweens.add({ targets: m, y: m.y - 18, alpha: 0, duration: 900, ease: "Sine.easeOut", onComplete: () => m.destroy() });
        },
      });
      if (mine) audio.play("jingleWelcome", { volume: 0.25, detune: -300 });
    } else if (action === "rocks") {
      // Breaking rocks in the cell: a big swing and flying chips.
      view.swingWeapon("bash", 300);
      this.scene.time.delayedCall(200, () => this.chipsAt(view.feet.x + 9, view.feet.y - 2, 0x8a8478));
      if (mine) audio.play("hit", { volume: 0.35, detune: -200 });
    } else if (action === "camping") {
      // Hammering in the tent pegs.
      view.crouch(2300);
      this.scene.time.addEvent({
        delay: 420,
        repeat: 4,
        callback: () => {
          view.lunge(0, 1.5, 70);
          this.dust(view.feet.x + 8, view.feet.y + 2);
          if (mine) audio.play("hit", { volume: 0.25, detune: 600 });
        },
      });
    }
  }

  private chipsAt(x: number, y: number, colour: number) {
    for (let i = 0; i < 3; i++) {
      const c = this.scene.add.rectangle(x, y, 1.2, 1.2, colour).setDepth(200_000);
      this.scene.tweens.add({ targets: c, x: x + (Math.random() - 0.5) * 12, y: y + 6 + Math.random() * 4, alpha: 0, duration: 380, ease: "Quad.easeIn", onComplete: () => c.destroy() });
    }
  }

  private bubble(x: number, y: number, colour: number) {
    const b = this.scene.add.circle(x + (Math.random() - 0.5) * 4, y, 1 + Math.random(), colour, 0.8).setDepth(200_000);
    this.scene.tweens.add({ targets: b, y: y - 10 - Math.random() * 6, alpha: 0, scale: 1.6, duration: 700, ease: "Sine.easeOut", onComplete: () => b.destroy() });
  }

  private onAte(id: string, def: string) {
    const icon = ITEMS[def]?.icon ?? "🍞";
    this.popAbove(id, icon);
    const view = this.host.avatar(id);
    if (view) for (let i = 0; i < 4; i++) this.crumb(view.feet.x, view.feet.y - 14);
  }

  private onDrank(id: string) {
    this.popAbove(id, "💧", 0.9);
  }

  /** An emoji that floats up from someone's head and fades. */
  private popAbove(id: string, icon: string, scale = 1) {
    const view = this.host.avatar(id);
    if (!view) return;
    const t = this.scene.add.text(view.feet.x, view.feet.y - 26, icon, { fontSize: "11px", resolution: 4 }).setOrigin(0.5).setDepth(200_001).setScale(scale * 0.4);
    this.scene.tweens.add({ targets: t, scale, y: t.y - 8, duration: 220, ease: "Back.easeOut" });
    this.scene.tweens.add({ targets: t, alpha: 0, y: t.y - 16, delay: 700, duration: 450, onComplete: () => t.destroy() });
  }

  private breath(x: number, y: number) {
    const puff = this.scene.add.circle(x + 3, y, 1.4, 0xeaf6ff, 0.7).setDepth(200_000);
    this.scene.tweens.add({ targets: puff, x: x + 8, y: y - 3, scale: 2.6, alpha: 0, duration: 700, ease: "Sine.easeOut", onComplete: () => puff.destroy() });
  }

  private smoke(x: number, y: number, n: number) {
    for (let i = 0; i < n; i++) {
      const s = this.scene.add.circle(x + (Math.random() - 0.5) * 4, y, 1.6 + Math.random(), 0x8a8a8a, 0.45).setDepth(200_000);
      this.scene.tweens.add({ targets: s, y: y - 14 - Math.random() * 8, x: s.x + (Math.random() - 0.3) * 6, scale: 2.4, alpha: 0, duration: 900 + Math.random() * 400, delay: i * 90, onComplete: () => s.destroy() });
    }
  }

  private drops(x: number, y: number) {
    const d = this.scene.add.circle(x + (Math.random() - 0.5) * 6, y, 1, 0x7fc8ff, 0.9).setDepth(200_000);
    this.scene.tweens.add({ targets: d, y: y + 4, alpha: 0, duration: 300, ease: "Quad.easeIn", onComplete: () => d.destroy() });
  }

  private crumb(x: number, y: number) {
    const c = this.scene.add.rectangle(x + (Math.random() - 0.5) * 4, y, 1, 1, 0xd8b070).setDepth(200_000);
    this.scene.tweens.add({ targets: c, y: y + 12, x: c.x + (Math.random() - 0.5) * 8, alpha: 0, duration: 500, ease: "Quad.easeIn", onComplete: () => c.destroy() });
  }

  private dust(x: number, y: number) {
    const p = this.scene.add.circle(x, y, 1.5, 0xb8a080, 0.7).setDepth(y + 1);
    this.scene.tweens.add({ targets: p, y: y - 3, scale: 2.2, alpha: 0, duration: 350, onComplete: () => p.destroy() });
  }
}

function el(tag: string, cls: string): HTMLElement {
  const e = document.createElement(tag);
  e.className = cls;
  return e;
}
