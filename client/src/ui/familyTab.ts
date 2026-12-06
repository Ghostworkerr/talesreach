import type { Room } from "@colyseus/sdk";
import {
  ADOPT_FEE, CREST_COLOURS, CREST_COLOUR_NAMES, CREST_EMBLEMS, CREST_SHAPES, DEFAULT_CREST, EMBLEM_ICONS, FAMILY_NAME_FEE, ITEMS, MAX_CHILDREN, STAGE_NAMES,
  type Appearance, type Crest, type FamilyView, type OrphanView,
} from "@talesreach/shared";
import { drawDoll } from "../doll";
import { audio } from "../audio";

export interface FamilyHost {
  toast(text: string): void;
  banner(title: string, text: string, cls: string): void;
  /** The character sheet image, for portraits (null until loaded). */
  sheet(): CanvasImageSource | null;
  rerender(): void;
}

/** Friendly words for refusals (task 3.7c). */
export const FAMILY_REFUSALS: Record<string, string> = {
  "no home for a child": "You'll need a home to raise a child — a cottage of your own, or your spouse's. See the Hearthside Ward.",
  "family full": `Your family is full (up to ${MAX_CHILDREN} children).`,
  "bad name": "That name won't do — 3 to 16 letters, and nothing rude.",
  "renamed lately": "You changed your family name recently. Try again in a few days.",
  "no family name": "Choose a family name first.",
  "played today": "You've already spent time with them today. They loved it!",
  "not at home": "Go home to spend time with your children.",
};

/** A crest as HTML: the shield shape in its colour, a stripe, and the emblem. */
export function crestHtml(c: Crest | null, size = 44): string {
  if (!c) return "";
  const field = CREST_COLOURS[c.field] ?? "#555";
  const stripe = CREST_COLOURS[c.stripe] ?? "#999";
  return `<span class="crest crest-${c.shape}" style="width:${size}px;height:${Math.round(size * 1.15)}px;font-size:${Math.round(size * 0.48)}px;background:linear-gradient(135deg, ${field} 0 38%, ${stripe} 38% 56%, ${field} 56%)" aria-label="Family crest">${EMBLEM_ICONS[c.emblem]}</span>`;
}

/** A small portrait of a character look (pixel-art, scaled up). */
export function portrait(sheet: CanvasImageSource | null, look: Appearance, scale = 4): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = c.height = 16;
  c.className = "portrait";
  c.style.width = c.style.height = `${16 * scale}px`;
  const ctx = c.getContext("2d");
  if (ctx && sheet) drawDoll(ctx, sheet, look);
  return c;
}

/**
 * The 🏡 Family tab of the 💞 sheet, the orphanage picker, and the children's daily notes
 * (task 3.7c). The server checks every rule; this only asks.
 */
export class FamilyUi {
  view: FamilyView | null = null;
  private draft: Crest = { ...DEFAULT_CREST };
  private readonly picker: HTMLElement;

  constructor(
    private readonly root: HTMLElement,
    private readonly room: Room,
    private readonly host: FamilyHost,
  ) {
    this.picker = document.createElement("div");
    this.picker.className = "panel chest-panel orphanage";
    this.picker.setAttribute("role", "dialog");
    this.picker.setAttribute("aria-label", "The orphanage");
    this.picker.hidden = true;
    root.append(this.picker);
    room.onMessage("family", (v: FamilyView) => {
      this.view = v;
      if (v.crest && !v.sharedName) this.draft = { ...v.crest };
      host.rerender();
    });
    room.onMessage("orphans", (m: { orphans: OrphanView[]; fee: number; refusal: string }) => this.openOrphanage(m));
    room.onMessage("familyEvent", (m: { kind: string; name: string; text?: string }) => {
      if (m.kind === "adopted") {
        this.closeOrphanage(true);
        host.banner("🧸 Welcome home!", `${m.name} is part of your family now. They'll be waiting at your cottage.`, "family");
        audio.play("jingleQuest", { volume: 0.5 });
      } else if (m.kind === "name") {
        host.banner("🛡️ A new family name", `From this day on: the ${m.name} family.`, "family");
        audio.play("jingleQuest", { volume: 0.5 });
      } else if (m.kind === "crest") {
        host.toast(`🛡️ The ${m.name} crest is set.`);
        audio.play("coins", { volume: 0.4 });
      } else if (m.kind === "play") {
        host.toast(`🤗 ${m.text ?? ""}`);
        audio.play("jingleQuest", { volume: 0.35 });
      }
    });
    room.onMessage("childNote", (m: { name: string; text: string; item: string; coins: number }) => {
      const gift = [m.item && ITEMS[m.item] ? `${ITEMS[m.item]!.icon} ${ITEMS[m.item]!.name}` : "", m.coins ? `🪙 ${m.coins} coins` : ""].filter(Boolean).join(" and ");
      host.toast(`🧒 ${m.text}${gift ? ` (${gift})` : ""}`);
      audio.play("coins", { volume: 0.4 });
    });
  }

  /** `orphanage:open` from Sister Ama's conversation. */
  choose(id: string): boolean {
    if (id !== "orphanage:open") return false;
    this.room.send("orphanage", {});
    return true;
  }

  html(): string {
    const v = this.view;
    if (!v) return `<p class="note">Gathering the family…</p>`;
    const crest = v.crest ? crestHtml(v.crest, 48) : `<span class="crest crest-none">?</span>`;
    const title = v.name ? `The <b>${esc(v.name)}</b> family` : "No family name yet";
    const shared = v.sharedName ? `<p class="note">You share your spouse's family name and crest.</p>` : "";
    const renameLeft = v.renameAt > Date.now() ? Math.ceil((v.renameAt - Date.now()) / 86_400_000) : 0;
    const nameForm = `<form class="fam-name"><label>Family name <input name="n" maxlength="16" autocomplete="off" placeholder="e.g. Ashford" value="${esc(v.sharedName ? "" : v.name)}"></label>
      <button class="btn small" ${renameLeft ? "disabled" : ""}>${v.name && !v.sharedName ? "Change" : "Take this name"} (${FAMILY_NAME_FEE} 🪙)</button>
      ${renameLeft ? `<span class="note">Can change again in ${renameLeft} day${renameLeft === 1 ? "" : "s"}.</span>` : ""}</form>`;
    const d = this.draft;
    const crestForm = v.name && !v.sharedName
      ? `<div class="crest-maker"><div class="preview">${crestHtml(d, 56)}</div><div class="opts">
          <div class="row">${CREST_SHAPES.map((s) => `<button type="button" class="btn small${d.shape === s ? " on" : ""}" data-shape="${s}">${crestHtml({ ...d, shape: s }, 18)}</button>`).join("")}</div>
          <div class="row">Field ${CREST_COLOURS.map((c, i) => `<button type="button" class="swatch${d.field === i ? " on" : ""}" data-field="${i}" style="background:${c}" title="${CREST_COLOUR_NAMES[i]}"></button>`).join("")}</div>
          <div class="row">Stripe ${CREST_COLOURS.map((c, i) => `<button type="button" class="swatch${d.stripe === i ? " on" : ""}" data-stripe="${i}" style="background:${c}" title="${CREST_COLOUR_NAMES[i]}"></button>`).join("")}</div>
          <div class="row emblems">${CREST_EMBLEMS.map((e) => `<button type="button" class="btn small${d.emblem === e ? " on" : ""}" data-emblem="${e}" title="${e}">${EMBLEM_ICONS[e]}</button>`).join("")}</div>
          <button type="button" class="btn small" data-save-crest>Save crest</button></div></div>`
      : "";
    const kids = v.children
      .map((c) => `<li><span class="pic" data-look='${JSON.stringify(c.look)}' data-stage="${c.stage}"></span><div><b>${esc(c.name)}</b> <span class="chip">${STAGE_NAMES[c.stage]}</span>
          <div class="note">${c.days} day${c.days === 1 ? "" : "s"} with you${c.nextIn ? ` · grows up a little in ${c.nextIn} day${c.nextIn === 1 ? "" : "s"}` : ""}${c.spouses ? " · adopted by your spouse" : ""}</div></div>
          <button class="btn small" data-play="${c.id}" ${c.playReady ? "" : "disabled"}>${c.playReady ? "🤗 Spend time" : "🤗 Tomorrow"}</button></li>`)
      .join("");
    const how = v.adult
      ? `Sister Ama looks after the chapel orphanage. With a home to raise them in, you can adopt up to ${MAX_CHILDREN} children (${ADOPT_FEE} coins to the orphanage). They grow up over a few weeks; spend time with them at home and, once they're old enough, they'll help out each day.`
      : "When you're an adult you'll be able to adopt children from the chapel orphanage. You can take a family name and crest now.";
    return `<div class="family-head">${crest}<div><h3>${title}</h3>${shared}</div></div>${nameForm}${crestForm}
      <h3>🧸 Children</h3><p class="note">${how}</p><ul class="children">${kids || "<li class='note'>No children yet.</li>"}</ul>`;
  }

  hook(panel: HTMLElement) {
    panel.querySelector<HTMLFormElement>(".fam-name")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const name = (new FormData(e.target as HTMLFormElement).get("n") as string).trim();
      if (!name) return;
      if (!confirm(`Take the family name “${name}” for ${FAMILY_NAME_FEE} coins?`)) return;
      this.room.send("familyName", { name });
    });
    const redraw = () => {
      audio.play("click", { volume: 0.35 });
      this.host.rerender();
    };
    panel.querySelectorAll<HTMLButtonElement>("[data-shape]").forEach((b) => b.addEventListener("click", () => ((this.draft.shape = b.dataset.shape as Crest["shape"]), redraw())));
    panel.querySelectorAll<HTMLButtonElement>("[data-field]").forEach((b) => b.addEventListener("click", () => ((this.draft.field = Number(b.dataset.field)), redraw())));
    panel.querySelectorAll<HTMLButtonElement>("[data-stripe]").forEach((b) => b.addEventListener("click", () => ((this.draft.stripe = Number(b.dataset.stripe)), redraw())));
    panel.querySelectorAll<HTMLButtonElement>("[data-emblem]").forEach((b) => b.addEventListener("click", () => ((this.draft.emblem = b.dataset.emblem as Crest["emblem"]), redraw())));
    panel.querySelector("[data-save-crest]")?.addEventListener("click", () => this.room.send("familyCrest", { ...this.draft }));
    panel.querySelectorAll<HTMLButtonElement>("[data-play]").forEach((b) => b.addEventListener("click", () => this.room.send("childPlay", { child: b.dataset.play! })));
    panel.querySelectorAll<HTMLElement>(".children .pic").forEach((el) => {
      try {
        el.append(portrait(this.host.sheet(), JSON.parse(el.dataset.look!) as Appearance, el.dataset.stage === "grown" ? 3 : 2.5));
      } catch {
        /* no picture */
      }
    });
  }

  // ------------------------------------------------------------------ the orphanage
  private openOrphanage(m: { orphans: OrphanView[]; fee: number; refusal: string }) {
    const why = m.refusal ? (FAMILY_REFUSALS[m.refusal] ?? (m.refusal === "adults only" ? "Adoption is for adult accounts." : "")) : "";
    this.picker.innerHTML = `<div class="head"><h2>🧸 The chapel orphanage</h2><button type="button" class="close" aria-label="Close">✕</button></div>
      <p class="note">“These little ones are waiting for a family,” says Sister Ama. “A gift of ${m.fee} coins keeps the orphanage warm.” You may give them a new name, or keep their own.</p>
      ${why ? `<p class="warn">${esc(why)}</p>` : ""}
      <ul class="orphans">${m.orphans
        .map((o, i) => `<li><span class="pic" data-i="${i}"></span><b>${esc(o.name)}</b><span class="note">${esc(o.blurb)}</span>
          ${why ? "" : `<input data-name="${i}" maxlength="16" placeholder="Keep “${esc(o.name)}”" aria-label="New name (optional)"><button class="btn small" data-adopt="${i}">🏡 Adopt (${m.fee} 🪙)</button>`}</li>`)
        .join("")}</ul>`;
    this.picker.querySelectorAll<HTMLElement>(".orphans .pic").forEach((el) => el.append(portrait(this.host.sheet(), m.orphans[Number(el.dataset.i)]!.look, 3)));
    this.picker.hidden = false;
    audio.play("open", { volume: 0.4 });
    this.picker.animate([{ opacity: 0, transform: "translate(-50%, -46%)" }, { opacity: 1, transform: "translate(-50%, -50%)" }], { duration: 180, easing: "ease-out" });
    this.picker.querySelector(".close")!.addEventListener("click", () => this.closeOrphanage());
    this.picker.querySelectorAll<HTMLButtonElement>("[data-adopt]").forEach((b) =>
      b.addEventListener("click", () => {
        const i = Number(b.dataset.adopt);
        const name = this.picker.querySelector<HTMLInputElement>(`[data-name="${i}"]`)?.value.trim() ?? "";
        const shown = name || m.orphans[i]!.name;
        if (!confirm(`Adopt ${shown}? They'll come home with you and grow up in your family.`)) return;
        this.room.send("adopt", name ? { orphan: i, name } : { orphan: i });
      }),
    );
  }

  private closeOrphanage(quiet = false) {
    if (this.picker.hidden) return;
    this.picker.hidden = true;
    if (!quiet) audio.play("close", { volume: 0.4 });
  }

  /** Escape closes the orphanage first. */
  escape(): boolean {
    if (this.picker.hidden) return false;
    this.closeOrphanage();
    return true;
  }
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
