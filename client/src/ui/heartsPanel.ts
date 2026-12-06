import type { Room } from "@colyseus/sdk";
import {
  COURT_HEARTS, ITEMS, MAX_HEARTS, PROPOSE_HEARTS, WEDDING_FEE, isBagPlace, isVillager,
  type GiftTaste, type HeartsView, type ItemView, type RomanceAct, type VillagerHearts,
} from "@talesreach/shared";
import { audio } from "../audio";

interface Host {
  toast(text: string): void;
  bag(): ItemView[];
  /** Hearts over a villager's head and the like (the scene draws them). */
  reaction(npc: string, taste: GiftTaste): void;
}

/** Friendly words for refusals. */
const REFUSALS: Record<string, string> = {
  "gifted today": "You've already given them something today — try again tomorrow.",
  "adults only": "Courting and marriage are for adult accounts. Friendship is for everyone!",
  "already courting": "You're already courting someone (or married).",
  "not close enough": "You need to be closer friends first.",
  "needs a home": "You'll need a home of your own before you propose — see the Hearthside Ward.",
  "needs a ring": "You'll need a silver ring to propose. Gareth sells them at the smithy.",
  "not engaged": "You're not engaged to them.",
  "not courting": "You need to be courting them first.",
  "not married": "You're not married to them.",
};

const STATUS: Record<string, string> = { courting: "🌹 Courting", engaged: "💍 Engaged", spouse: "💒 Married" };

/**
 * Friendship and romance on screen (task 3.7a). The 💞 button (P) lists every villager with their
 * hearts, what you've learned they like, and whether you can chat or give a gift today. The gift
 * picker opens from a villager's conversation. Reactions, the proposal and the daily note from a
 * spouse pop up here; the scene draws the hearts and the wedding.
 */
export class HeartsPanel {
  private readonly button: HTMLButtonElement;
  private readonly panel: HTMLElement;
  private readonly picker: HTMLElement;
  private view: HeartsView | null = null;
  private open = false;

  constructor(
    private readonly root: HTMLElement,
    private readonly room: Room,
    private readonly host: Host,
  ) {
    this.button = document.createElement("button");
    this.button.type = "button";
    this.button.className = "btn square icon-btn hearts-btn";
    this.button.textContent = "💞";
    this.button.setAttribute("aria-label", "Friends & family (P)");
    this.button.title = "Friends & family (P)";
    this.button.addEventListener("click", () => this.toggle());
    this.panel = document.createElement("div");
    this.panel.className = "panel hearts-panel";
    this.panel.setAttribute("role", "dialog");
    this.panel.setAttribute("aria-label", "Friends and family");
    this.panel.hidden = true;
    this.picker = document.createElement("div");
    this.picker.className = "panel chest-panel gift-picker";
    this.picker.setAttribute("role", "dialog");
    this.picker.setAttribute("aria-label", "Give a gift");
    this.picker.hidden = true;
    root.append(this.button, this.panel, this.picker);

    room.onMessage("hearts", (v: HeartsView) => {
      this.view = v;
      if (this.open) this.render();
    });
    room.onMessage("giftReaction", (m: { npc: string; taste: GiftTaste; text: string; hearts: number; up: boolean; item: string }) => {
      const name = this.nameOf(m.npc);
      host.toast(`${name}: “${m.text}”${m.up ? ` ❤ ${m.hearts}/${MAX_HEARTS}` : ""}`);
      audio.play(m.taste === "disliked" ? "error" : m.up ? "jingleQuest" : "coins", { volume: 0.4 });
      host.reaction(m.npc, m.taste);
    });
    room.onMessage("romanceEvent", (m: { kind: string; npc: string; text: string }) => {
      const title = m.kind === "court" ? "🌹 Courting" : m.kind === "propose" ? "💍 Engaged!" : "💔 Parted ways";
      this.banner(title, m.text, m.kind === "divorce" ? "sad" : "");
      audio.play(m.kind === "divorce" ? "close" : "jingleQuest", { volume: 0.5 });
    });
    room.onMessage("spouseNote", (m: { name: string; text: string; gift: string }) => this.note(m));
    room.onMessage("rejected", (m: { reason: string }) => {
      const t = REFUSALS[m.reason];
      if (t) host.toast(t);
    });
    document.addEventListener("keydown", (e) => {
      const a = document.activeElement;
      if (a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA")) return;
      if (e.key === "p" || e.key === "P") this.toggle();
      if (e.key === "Escape") {
        if (!this.picker.hidden) this.closePicker();
        else if (this.open) this.toggle();
      }
    });
    room.send("heartsInfo", {});
  }

  /** My spouse's villager id (the scene draws them at home). */
  spouse(): string {
    return this.view?.spouse?.id ?? "";
  }

  private nameOf(npc: string) {
    return this.view?.villagers.find((v) => v.id === npc)?.name ?? "They";
  }

  /** A dialog choice: `gift:<npc>` or `romance:<act>:<npc>`. True if it was ours. */
  choose(id: string): boolean {
    if (id.startsWith("gift:")) {
      const npc = id.slice(5);
      if (isVillager(npc)) this.openPicker(npc);
      return true;
    }
    const m = /^romance:(court|propose|wed|divorce):([a-z_0-9]+)$/.exec(id);
    if (!m) return false;
    const act = m[1] as RomanceAct;
    const npc = m[2]!;
    if (!isVillager(npc)) return true;
    const name = this.nameOf(npc);
    if (act === "propose" && !confirm(`Kneel and offer ${name} your silver ring?`)) return true;
    if (act === "wed" && !confirm(`Hold the wedding with ${name}? Sister Ama asks ${WEDDING_FEE} coins for the chapel and the bells.`)) return true;
    if (act === "divorce" && !confirm(`End your marriage to ${name}? They'll move out, and your friendship will cool.`)) return true;
    this.room.send("romance", { npc, act });
    return true;
  }

  private toggle() {
    this.open = !this.open;
    this.panel.hidden = !this.open;
    audio.play(this.open ? "open" : "close", { volume: 0.4 });
    if (this.open) {
      this.room.send("heartsInfo", {});
      this.render();
      this.panel.animate([{ opacity: 0, transform: "translateY(-8px)" }, { opacity: 1, transform: "none" }], { duration: 180, easing: "ease-out" });
    }
  }

  private render() {
    const v = this.view;
    const head = `<div class="head"><h2>💞 Friends &amp; family</h2><button type="button" class="close" aria-label="Close">✕</button></div>`;
    if (!v) {
      this.panel.innerHTML = `${head}<p class="note">Remembering everyone…</p>`;
    } else {
      const spouse = v.spouse
        ? `<div class="spouse">💒 Married to <b>${esc(v.spouse.name)}</b> since ${new Date(v.spouse.since).toLocaleDateString(undefined, { day: "numeric", month: "short" })}. They live at your cottage and leave you a note each day.</div>`
        : "";
      const how = v.adult
        ? `Chat once a day and give one gift a day to grow closer. At ${COURT_HEARTS} ❤ you can ask to court someone; at ${PROPOSE_HEARTS} ❤, with a home of your own and a silver ring, you can propose — then Sister Ama weds you at the chapel.`
        : "Chat once a day and give one gift a day to grow closer. Learn what everyone loves!";
      const rows = [...v.villagers].sort((a, b) => order(a) - order(b) || b.hearts - a.hearts || b.next - a.next).map((x) => this.row(x)).join("");
      this.panel.innerHTML = `${head}${spouse}<p class="note">${how}</p><ul class="villagers">${rows}</ul>`;
    }
    this.panel.querySelector(".close")!.addEventListener("click", () => this.toggle());
  }

  private row(x: VillagerHearts) {
    const full = "❤".repeat(x.hearts);
    const emptyH = "♡".repeat(MAX_HEARTS - x.hearts);
    const taste = (list: string[], mark: string) => (list.length ? `${mark}${list.map((d) => `<span title="${esc(ITEMS[d]?.name ?? d)}">${ITEMS[d]?.icon ?? "?"}</span>`).join("")}` : "");
    const tastes = [taste(x.loves, "😍"), taste(x.likes, "🙂"), taste(x.dislikes, "😖")].filter(Boolean).join(" ");
    return `<li class="${x.status}">
      <div class="who"><b>${esc(x.name)}</b> <span class="note">${esc(x.title)}</span>${STATUS[x.status] ? ` <span class="chip">${STATUS[x.status]}</span>` : ""}</div>
      <div class="hearts" aria-label="${x.hearts} of ${MAX_HEARTS} hearts"><span class="full">${full}</span><span class="empty">${emptyH}</span>
        <span class="bar"><span style="width:${Math.round(x.next * 100)}%"></span></span></div>
      <div class="today">${x.talkReady ? "💬" : "<s>💬</s>"} ${x.giftReady ? "💝" : "<s>💝</s>"} ${tastes ? `<span class="tastes">${tastes}</span>` : `<span class="note">Gifts teach you what they like.</span>`}</div>
    </li>`;
  }

  // ------------------------------------------------------------------ gifts
  private openPicker(npc: string) {
    const bag = this.host.bag().filter((i) => isBagPlace(i.place));
    const name = this.nameOf(npc);
    this.picker.innerHTML = `<div class="head"><h2>💝 A gift for ${esc(name)}</h2><button type="button" class="close" aria-label="Close">✕</button></div>
      <p class="note">Pick one thing from your bags. Everyone loves, likes and dislikes different things.</p>
      <ul class="slots">${bag.map((i) => `<li><button type="button" class="btn slot" data-item="${esc(i.id)}" title="${esc(ITEMS[i.def]?.name ?? i.def)}"><span class="icon">${ITEMS[i.def]?.icon ?? "?"}</span>${i.qty > 1 ? `<b>${i.qty}</b>` : ""}</button></li>`).join("") || "<li class='empty'>Your bags are empty.</li>"}</ul>`;
    this.picker.hidden = false;
    audio.play("open", { volume: 0.4 });
    this.picker.animate([{ opacity: 0, transform: "translate(-50%, -46%)" }, { opacity: 1, transform: "translate(-50%, -50%)" }], { duration: 180, easing: "ease-out" });
    this.picker.querySelector(".close")!.addEventListener("click", () => this.closePicker());
    this.picker.querySelectorAll<HTMLButtonElement>("[data-item]").forEach((b) =>
      b.addEventListener("click", () => {
        this.room.send("npcGift", { npc, item: b.dataset.item! });
        this.closePicker(true);
      }),
    );
  }

  private closePicker(quiet = false) {
    this.picker.hidden = true;
    if (!quiet) audio.play("close", { volume: 0.4 });
  }

  // ------------------------------------------------------------------ pop-ups
  private banner(title: string, text: string, cls: string) {
    const b = document.createElement("div");
    b.className = `romance-banner ${cls}`;
    b.innerHTML = `<h2>${esc(title)}</h2><p>${esc(text)}</p>`;
    this.root.append(b);
    b.animate(
      [
        { opacity: 0, transform: "translate(-50%, -50%) scale(0.7)" },
        { opacity: 1, transform: "translate(-50%, -50%) scale(1.05)", offset: 0.15 },
        { opacity: 1, transform: "translate(-50%, -50%) scale(1)", offset: 0.88 },
        { opacity: 0, transform: "translate(-50%, -56%) scale(1)" },
      ],
      { duration: 5200, easing: "ease-out" },
    ).onfinish = () => b.remove();
  }

  /** The spouse's daily note: a folded letter that opens. */
  private note(m: { name: string; text: string; gift: string }) {
    const n = document.createElement("div");
    n.className = "panel spouse-note";
    n.setAttribute("role", "dialog");
    n.setAttribute("aria-label", `A note from ${m.name}`);
    const gift = m.gift && ITEMS[m.gift] ? `<p class="gift">${ITEMS[m.gift]!.icon} They left you: <b>${esc(ITEMS[m.gift]!.name)}</b> (in your bags)</p>` : "";
    n.innerHTML = `<h2>💌 A note from ${esc(m.name)}</h2><p class="letter">${esc(m.text)}</p>${gift}<button type="button" class="btn">❤ Thank you</button>`;
    this.root.append(n);
    audio.play("page", { volume: 0.5 });
    n.animate([{ opacity: 0, transform: "translate(-50%, -40%) rotateX(70deg)" }, { opacity: 1, transform: "translate(-50%, -50%) rotateX(0)" }], { duration: 450, easing: "ease-out" });
    n.querySelector("button")!.addEventListener("click", () => {
      n.animate([{ opacity: 1 }, { opacity: 0, transform: "translate(-50%, -60%)" }], { duration: 220 }).onfinish = () => n.remove();
    });
  }
}

function order(x: VillagerHearts) {
  return x.status === "spouse" ? 0 : x.status === "engaged" ? 1 : x.status === "courting" ? 2 : 3;
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
