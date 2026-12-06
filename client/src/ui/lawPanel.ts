import type { Room } from "@colyseus/sdk";
import { BOUNTY_MIN_INFAMY, MIN_BOUNTY, PARDON_MAX, pardonCost, type WantedEntry } from "@talesreach/shared";
import { audio } from "../audio";

interface Host {
  toast(text: string): void;
  coins(): number;
  /** Little scenes in the world: a coin sparkle, a red flash. */
  flash(kind: "caught" | "coins" | "arrest" | "free"): void;
}

/** Friendly words for refusals from the law code. */
const REFUSALS: Record<string, string> = {
  wanted: "You're Wanted — no inn will give a criminal a bed or a chest. Clear your name first.",
  held: "You can't do that while you're held by the Watch.",
  "they're watching you": "They're watching you now — give it a minute.",
  "can't steal that": "Not from them.",
  "not a criminal": "Bounties only go on the Wanted or the infamous — never on an honest traveller.",
  "not on yourself": "You can't put a bounty on yourself!",
  "not arrested": "You're not under arrest.",
  "not in jail": "You're not in jail.",
  "too fast": "Steady — one rock at a time.",
  "doesn't know you": "The hooded figure pretends not to see you.",
  "not that infamous": "You don't have that much Infamy to forgive.",
  "unknown player": "That player isn't around.",
};

/**
 * Crime and the law on screen (task 3.4): the Wanted stars banner, the arrest choice (fine or
 * jail), the jail panel with its rock-breaking job, pickpocketing results, and the Most Wanted
 * list at the quest board with bounties and pardons. Only requests go to the server.
 */
export class LawPanel {
  private readonly banner: HTMLElement;
  private readonly panel: HTMLElement;
  private stars = 0;
  private jailUntil = 0;
  private arrestUntil = 0;
  private tick = 0;

  constructor(
    root: HTMLElement,
    private readonly room: Room,
    private readonly host: Host,
  ) {
    this.banner = document.createElement("div");
    this.banner.className = "wanted-banner";
    this.banner.hidden = true;
    this.banner.setAttribute("role", "status");
    this.panel = document.createElement("div");
    this.panel.className = "panel law-panel";
    this.panel.setAttribute("role", "dialog");
    this.panel.hidden = true;
    root.append(this.banner, this.panel);

    room.onMessage("wanted", (m: { stars: number; fine: number; crime?: boolean; faded?: boolean }) => this.setWanted(m.stars, m.fine, !!m.crime, !!m.faded));
    room.onMessage("pickpocketed", (m: { ok: boolean; coins: number; seen: boolean }) => {
      if (m.ok) {
        audio.play("coins", { volume: 0.5 });
        host.flash("coins");
        host.toast(m.seen ? `🤏 You lifted ${m.coins} coins — but the Watch saw you!` : `🤏 You lifted ${m.coins} coins. Nobody noticed…`);
      } else {
        audio.play("error", { volume: 0.5 });
        host.flash("caught");
        host.toast("✋ Caught red-handed! “Thief! THIEF!”");
      }
    });
    room.onMessage("arrested", (m: { stars: number; fine: number; jailMs: number; until: number }) => this.arrested(m));
    room.onMessage("jailed", (m: { until: number; stars: number }) => this.jailed(m.until));
    room.onMessage("lawFree", (m: { how: "fine" | "jail"; fine?: number }) => {
      this.arrestUntil = 0;
      this.jailUntil = 0;
      this.setWanted(0, 0, false, false);
      this.closePanel();
      host.flash("free");
      audio.play("jingleWelcome", { volume: 0.4 });
      host.toast(m.how === "fine" ? `You paid the ${m.fine} coin fine. Your name is clear.` : "The cell door swings open. You've served your time — your name is clear.");
    });
    room.onMessage("bountyClaimed", (m: { name: string; coins: number }) => {
      host.flash("coins");
      host.toast(`🎯 You brought ${m.name} to justice — ${m.coins} coins of bounty are yours!`);
    });
    room.onMessage("mostWanted", (m: { entries: WantedEntry[]; mine: { stars: number; infamy: number } }) => this.showWanted(m.entries, m.mine));
    room.onMessage("rejected", (m: { reason: string }) => {
      const text = REFUSALS[m.reason];
      if (text) host.toast(text);
    });
    this.tick = window.setInterval(() => this.refreshTimers(), 500);
  }

  /** Try to pick an NPC's pocket (from their conversation). */
  pickpocket(npc: string) {
    this.room.send("pickpocket", { npc });
  }

  private setWanted(stars: number, fine: number, crime: boolean, faded: boolean) {
    const before = this.stars;
    this.stars = stars;
    if (stars <= 0) {
      if (before > 0 && faded) this.host.toast("The Watch has stopped looking for you.");
      this.banner.hidden = true;
      return;
    }
    this.banner.hidden = false;
    this.banner.innerHTML = `<span class="stars">${"★".repeat(stars)}<span class="off">${"★".repeat(5 - stars)}</span></span> <b>Wanted</b> <span class="fine">fine 🪙 ${fine}</span>`;
    if (crime || stars > before) {
      this.banner.animate([{ transform: "translateX(-50%) scale(1.4)", filter: "brightness(1.8)" }, { transform: "translateX(-50%) scale(1)", filter: "none" }], { duration: 500, easing: "ease-out" });
      audio.play("error", { volume: 0.4, detune: -300 });
      if (crime) this.host.toast("The Watch is after you! Lie low, pay the fine — or run.");
    }
    if (faded) this.host.toast("A Wanted star fades — the Watch is losing interest.");
  }

  private arrested(m: { stars: number; fine: number; jailMs: number; until: number }) {
    this.arrestUntil = Date.now() + (m.until - Date.now());
    this.host.flash("arrest");
    audio.play("block", { volume: 0.6, detune: -600 });
    const afford = this.host.coins() >= m.fine;
    this.panel.hidden = false;
    this.panel.innerHTML = `
      <h2>⛓️ Under arrest!</h2>
      <p>“In the name of the Crossroads — you're coming with me.” (${"★".repeat(m.stars)})</p>
      <div class="choices">
        <button type="button" class="btn" data-choice="fine" ${afford ? "" : "disabled"}>Pay the fine (🪙 ${m.fine})</button>
        <button type="button" class="btn" data-choice="jail">Go to jail (${Math.round(m.jailMs / 1000)}s)</button>
      </div>
      <p class="note countdown"></p>`;
    this.panel.querySelectorAll<HTMLButtonElement>("[data-choice]").forEach((b) =>
      b.addEventListener("click", () => {
        audio.play("click", { volume: 0.5 });
        this.room.send("arrestChoice", { choice: b.dataset.choice as "fine" | "jail" });
      }),
    );
    this.panel.animate([{ transform: "translate(-50%, -50%) scale(0.8)", opacity: 0 }, { transform: "translate(-50%, -50%) scale(1.05)", opacity: 1 }, { transform: "translate(-50%, -50%) scale(1)" }], { duration: 320, easing: "ease-out" });
    this.refreshTimers();
  }

  private jailed(until: number) {
    const fresh = this.jailUntil === 0;
    this.arrestUntil = 0;
    this.jailUntil = until;
    this.panel.hidden = false;
    if (fresh || !this.panel.querySelector(".rock")) {
      this.panel.innerHTML = `
        <h2>🔒 In jail</h2>
        <p>Break rocks for the Watch to shorten your sentence.</p>
        <p class="timer"></p>
        <button type="button" class="btn rock">⛏️ Break a rock (−5s)</button>`;
      this.panel.querySelector<HTMLButtonElement>(".rock")!.addEventListener("click", (e) => {
        this.room.send("breakRock", {});
        (e.currentTarget as HTMLElement).animate([{ transform: "rotate(-6deg) scale(0.94)" }, { transform: "none" }], { duration: 160 });
      });
      if (fresh) audio.play("doorOpen", { volume: 0.5, detune: -500 });
    }
    this.refreshTimers();
  }

  private refreshTimers() {
    const now = Date.now();
    if (this.arrestUntil) {
      const left = Math.max(0, Math.ceil((this.arrestUntil - now) / 1000));
      const el = this.panel.querySelector(".countdown");
      if (el) el.textContent = `Decide in ${left}s — or it's the cells.`;
    }
    if (this.jailUntil) {
      const left = Math.max(0, Math.ceil((this.jailUntil - now) / 1000));
      const el = this.panel.querySelector(".timer");
      if (el) el.textContent = `Time left: ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
    }
  }

  private closePanel() {
    this.panel.hidden = true;
  }

  /** The Most Wanted list (from the quest board): bounties to post, and pardons for yourself. */
  private showWanted(entries: WantedEntry[], mine: { stars: number; infamy: number }) {
    if (this.jailUntil || this.arrestUntil) return;
    const rows = entries.length
      ? entries
          .map(
            (e) => `<div class="wanted-row">
              <span class="who"><b>${esc(e.name)}</b> <span class="stars">${e.stars ? "★".repeat(e.stars) : ""}</span></span>
              <span class="note">💀 ${e.infamy} · 🎯 ${e.bounty} 🪙</span>
              <span class="add"><input type="number" min="${MIN_BOUNTY}" step="5" value="${MIN_BOUNTY * 2}" aria-label="Bounty coins for ${esc(e.name)}"><button type="button" class="btn small" data-pid="${esc(e.pid)}">+ Bounty</button></span>
            </div>`,
          )
          .join("")
      : `<p class="note">Nobody is wanted right now. The Crossroads sleeps soundly.</p>`;
    const most = Math.min(PARDON_MAX, mine.infamy);
    const pardon =
      mine.infamy > 0 && mine.stars === 0
        ? `<div class="pardon"><b>🕊️ Seek a pardon</b><p class="note">Pay the Watch to forgive some of your Infamy (${pardonCost(1)} coins a point).</p>
           <input type="number" min="1" max="${most}" value="${most}" aria-label="Infamy to forgive"><button type="button" class="btn small pardon-btn">Pay</button></div>`
        : mine.stars > 0
          ? `<p class="note">You're Wanted yourself — no pardons until your name is clear.</p>`
          : "";
    this.panel.hidden = false;
    this.panel.innerHTML = `
      <div class="head"><h2>🪧 Most Wanted</h2><button type="button" class="close" aria-label="Close">✕</button></div>
      <p class="note">Anyone may bring down a Wanted criminal outside town and claim the bounty. Bounties only go on the Wanted or those with ${BOUNTY_MIN_INFAMY}+ Infamy.</p>
      <div class="wanted-list">${rows}</div>
      ${pardon}`;
    this.panel.querySelector(".close")!.addEventListener("click", () => this.closePanel());
    this.panel.querySelectorAll<HTMLButtonElement>("[data-pid]").forEach((b) =>
      b.addEventListener("click", () => {
        const coins = Math.floor(Number(b.previousElementSibling instanceof HTMLInputElement ? b.previousElementSibling.value : 0));
        if (!(coins >= MIN_BOUNTY)) return this.host.toast(`At least ${MIN_BOUNTY} coins.`);
        audio.play("click", { volume: 0.5 });
        this.room.send("bountyPost", { pid: b.dataset.pid!, coins });
      }),
    );
    this.panel.querySelector(".pardon-btn")?.addEventListener("click", () => {
      const input = this.panel.querySelector<HTMLInputElement>(".pardon input")!;
      const points = Math.max(1, Math.min(most, Math.floor(Number(input.value))));
      if (!confirm(`Pay ${pardonCost(points)} coins to forgive ${points} Infamy?`)) return;
      this.room.send("pardon", { points });
    });
    this.panel.animate([{ opacity: 0, transform: "translate(-50%, -50%) rotate(-1deg)" }, { opacity: 1, transform: "translate(-50%, -50%)" }], { duration: 200, easing: "ease-out" });
  }

  destroy() {
    window.clearInterval(this.tick);
  }
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
