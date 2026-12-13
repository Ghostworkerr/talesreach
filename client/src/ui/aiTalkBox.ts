import type { Room } from "@colyseus/sdk";
import { AI_ASK_MAX, AI_PRESETS } from "@talesreach/shared";
import { audio } from "../audio";
import { isMinorHere } from "../account";

interface Host {
  toast(text: string): void;
  /** While typing, movement keys don't move you. */
  typing(on: boolean): void;
}

const REFUSALS: Record<string, string> = {
  "presets only": "Pick one of the questions to ask.",
  "talked out": "You've talked a lot today — villagers need their rest! Come back tomorrow.",
  "not that": "Let's talk about something else.",
  "slow down": "Give them a moment to think.",
};

/**
 * Talking freely with a villager (a language model answers in their own words, when the server has
 * one). Adults can type a question or pick one; under-18 players pick from the questions offered.
 */
export class AiTalkBox {
  private readonly box: HTMLElement;
  private npc = "";
  private waiting = false;

  constructor(
    root: HTMLElement,
    private readonly room: Room,
    private readonly host: Host,
  ) {
    this.box = document.createElement("div");
    this.box.className = "panel ai-talk";
    this.box.setAttribute("role", "dialog");
    this.box.hidden = true;
    root.append(this.box);
    room.onMessage("npcSay", (m: { npc: string; speaker: string; text: string }) => {
      if (m.npc !== this.npc || this.box.hidden) return;
      this.waiting = false;
      this.line(m.speaker, m.text, "them");
      this.box.querySelector(".thinking")?.remove();
      audio.play("click", { volume: 0.3 });
    });
    room.onMessage("rejected", (m: { reason: string }) => {
      if (this.box.hidden) return;
      const t = REFUSALS[m.reason];
      if (!t) return;
      this.waiting = false;
      this.box.querySelector(".thinking")?.remove();
      if (this.npc && m.reason === "not that") this.line("", t, "note");
      else host.toast(t);
    });
  }

  open(npc: string, speaker: string) {
    this.npc = npc;
    this.waiting = false;
    const minor = isMinorHere();
    this.box.innerHTML = `<div class="head"><h2></h2><button type="button" class="close" aria-label="Close">✕</button></div>
      <div class="log" aria-live="polite"></div>
      <div class="presets">${AI_PRESETS.map((q, i) => `<button type="button" class="btn small" data-q="${i}">${q}</button>`).join("")}</div>
      ${minor ? "" : `<form class="ask"><input type="text" maxlength="${AI_ASK_MAX}" placeholder="Ask ${speaker.replace(/"/g, "")} anything…" /><button type="submit" class="btn small">Ask</button></form>`}`;
    this.box.querySelector("h2")!.textContent = `💬 ${speaker}`;
    this.box.hidden = false;
    this.box.querySelector(".close")!.addEventListener("click", () => this.close());
    this.box.querySelectorAll<HTMLButtonElement>("[data-q]").forEach((b) => b.addEventListener("click", () => this.ask(AI_PRESETS[Number(b.dataset.q)]!)));
    const form = this.box.querySelector<HTMLFormElement>(".ask");
    const input = form?.querySelector("input");
    input?.addEventListener("focus", () => this.host.typing(true));
    input?.addEventListener("blur", () => this.host.typing(false));
    input?.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape") this.close();
    });
    form?.addEventListener("submit", (e) => {
      e.preventDefault();
      const text = input!.value.trim();
      if (text) this.ask(text);
      input!.value = "";
    });
    audio.play("open", { volume: 0.35 });
  }

  private ask(text: string) {
    if (this.waiting) return;
    this.waiting = true;
    this.line("You", text, "you");
    const t = document.createElement("p");
    t.className = "thinking";
    t.textContent = "…";
    this.box.querySelector(".log")!.append(t);
    this.room.send("npcAsk", { npc: this.npc, text });
  }

  private line(who: string, text: string, cls: string) {
    const log = this.box.querySelector(".log")!;
    const p = document.createElement("p");
    p.className = cls;
    if (who) {
      const b = document.createElement("b");
      b.textContent = `${who}: `;
      p.append(b);
    } else p.style.opacity = "0.75";
    p.append(document.createTextNode(text));
    log.append(p);
    log.scrollTop = log.scrollHeight;
  }

  close() {
    this.box.hidden = true;
    this.host.typing(false);
  }
}
