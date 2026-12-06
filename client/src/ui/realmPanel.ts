import type { Room } from "@colyseus/sdk";
import {
  CLAIM_FAME, CLAIM_FEE, KNIGHT_MAX, OFFICE_ICONS, POLICIES, PROCLAMATION_MAX, STYLES, setPolicies,
  type OfficeId, type PolicyId, type RealmView,
} from "@talesreach/shared";
import { audio } from "../audio";

interface Host {
  toast(text: string): void;
}

/** Friendly words for refusals (task 4.1). */
const REFUSALS: Record<string, string> = {
  "throne taken": "The Vale already has a monarch.",
  "has office": "They already hold an office (one each).",
  wanted: "The Watch won't crown someone who is Wanted.",
  infamous: "Your Infamy is too high — seek a pardon first.",
  "not famous": `Only someone well known may claim the crown (Fame ${CLAIM_FAME}+). Help the realm first!`,
  "not the monarch": "Only the Monarch can do that.",
  "seat taken": "That seat is filled — dismiss them first.",
  "seat empty": "That seat is already empty.",
  "not your power": "That isn't your office's to decide.",
  "out of bounds": "That's outside what the law allows.",
  "knights full": `The Vale has all ${KNIGHT_MAX} of its knights.`,
  "already a knight": "They're already a knight.",
  "not a knight": "They aren't a knight.",
  "no office": "You don't hold an office.",
};
const CLAIM_WHY: Record<string, string> = {
  "adults only": "Offices of the realm are for adult accounts.",
  "throne taken": "The throne is taken.",
  "has office": "You already hold an office.",
  wanted: "You're Wanted — the Watch won't crown you.",
  infamous: "Your Infamy is too high.",
  "not famous": `You need Fame ${CLAIM_FAME}+ (do quests and good deeds).`,
};

/**
 * The 👑 Realm sheet (task 4.1, key O): who rules the Vale, the laws in force and who set them,
 * knights, recent decrees — and, for office holders, the controls for their powers. The server
 * checks everything; this only asks.
 */
export class RealmPanel {
  private readonly button: HTMLButtonElement;
  private readonly panel: HTMLElement;
  private view: RealmView | null = null;
  private open = false;

  constructor(
    private readonly root: HTMLElement,
    private readonly room: Room,
    private readonly host: Host,
  ) {
    this.button = document.createElement("button");
    this.button.type = "button";
    this.button.className = "btn square icon-btn realm-btn";
    this.button.textContent = "👑";
    this.button.setAttribute("aria-label", "The realm (O)");
    this.button.title = "The realm (O)";
    this.button.addEventListener("click", () => this.toggle());
    this.panel = document.createElement("div");
    this.panel.className = "panel realm-panel";
    this.panel.setAttribute("role", "dialog");
    this.panel.setAttribute("aria-label", "The realm");
    this.panel.hidden = true;
    root.append(this.button, this.panel);

    room.onMessage("realm", (v: RealmView) => {
      this.view = v;
      setPolicies(Object.fromEntries(v.policies.map((p) => [p.id, p.value])));
      if (this.open) this.render();
    });
    room.onMessage("policies", (p: Record<string, number>) => setPolicies(p));
    room.onMessage("realmEvent", (m: { kind: string; title: string; office?: OfficeId }) => {
      if (m.kind === "appointed") this.banner(`${m.office ? OFFICE_ICONS[m.office] : "📜"} ${m.title}`, "The crown has named you to office. Open 👑 to use your powers.");
      else if (m.kind === "knighted") this.banner("⚔️ Arise, Knight of the Vale", "The crown has knighted you.");
      else if (m.kind === "dismissed") host.toast(`You were dismissed as ${m.title}.`);
      audio.play(m.kind === "dismissed" ? "close" : "jingleQuest", { volume: 0.5 });
    });
    room.onMessage("proclamation", (m: { name: string; title: string; text: string }) => {
      this.banner(`📯 ${m.title} ${m.name} proclaims`, `“${m.text}”`);
      audio.play("jingleQuest", { volume: 0.45 });
    });
    room.onMessage("rejected", (m: { reason: string }) => {
      const t = REFUSALS[m.reason];
      if (t) host.toast(t);
    });
    document.addEventListener("keydown", (e) => {
      const a = document.activeElement;
      if (a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA")) return;
      if (e.key === "o" || e.key === "O") this.toggle();
      if (e.key === "Escape" && this.open) this.toggle();
    });
  }

  /** `realm:open` from Captain Orla's conversation. */
  choose(id: string): boolean {
    if (id !== "realm:open") return false;
    if (!this.open) this.toggle();
    return true;
  }

  private toggle() {
    this.open = !this.open;
    this.panel.hidden = !this.open;
    audio.play(this.open ? "open" : "close", { volume: 0.4 });
    if (this.open) {
      this.room.send("realmInfo", {});
      this.render();
      this.panel.animate([{ opacity: 0, transform: "translateY(-8px)" }, { opacity: 1, transform: "none" }], { duration: 180, easing: "ease-out" });
    }
  }

  private render() {
    const v = this.view;
    const head = `<div class="head"><h2>👑 The Kingdom of the Vale</h2><button type="button" class="close" aria-label="Close">✕</button></div>`;
    if (!v) {
      this.panel.innerHTML = `${head}<p class="note">Unrolling the royal charter…</p>`;
      this.hookClose();
      return;
    }
    const me = v.mine;
    const isMonarch = me.office === "monarch";
    const cands = (sel: string) => `<select data-pick="${sel}"><option value="">Choose a player…</option>${v.candidates.map((c) => `<option value="${esc(c.pid)}">${esc(c.name)}</option>`).join("")}</select>`;
    const offices = v.offices
      .map((o) => {
        const who = o.holder ? `<b>${esc(o.holder.name)}</b> <span class="note">since ${new Date(o.holder.since).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</span>` : `<span class="note">empty</span>`;
        let act = "";
        if (isMonarch && o.id !== "monarch") act = o.holder ? `<button class="btn small danger" data-dismiss="${o.id}">Dismiss</button>` : `${cands(o.id)}<button class="btn small" data-appoint="${o.id}">Appoint</button>`;
        return `<li class="${o.holder ? "held" : "empty"}"><span class="icon">${OFFICE_ICONS[o.id]}</span><div><div class="t">${esc(o.title)}</div>${who}</div><span class="acts">${act}</span></li>`;
      })
      .join("");
    const claim =
      !v.offices[0]!.holder
        ? `<div class="claim"><p>👑 <b>The throne is empty.</b> A well-known adult (Fame ${CLAIM_FAME}+, not Wanted or infamous) may petition Captain Orla at the watch house to be crowned (${CLAIM_FEE} coins to the Watch).</p>
           ${me.canClaim ? `<p class="note">${esc(CLAIM_WHY[me.canClaim] ?? "")}</p>` : `<button class="btn" data-claim>👑 Petition for the crown (${CLAIM_FEE} 🪙)</button> <span class="note">Stand beside Captain Orla.</span>`}</div>`
        : "";
    const policies = v.policies
      .map((p) => {
        const d = POLICIES[p.id];
        const holderOffice = v.offices.find((o) => o.id === d.office)!;
        const mine = me.office === d.office;
        const unit = d.unit === "%" ? "%" : " 🪙";
        const wait = p.nextAt > Date.now() ? Math.ceil((p.nextAt - Date.now()) / 3_600_000) : 0;
        const ctl = mine
          ? `<span class="acts"><input type="number" min="${d.min}" max="${d.max}" value="${p.value}" data-val="${p.id}" aria-label="${esc(d.name)}"><button class="btn small" data-set="${p.id}" ${wait ? "disabled" : ""}>${wait ? `in ${wait}h` : "Decree"}</button></span>`
          : "";
        return `<li><div><b>${esc(d.name)}</b>: ${p.value}${unit} <span class="note">(${d.min}–${d.max}) · set by ${OFFICE_ICONS[d.office]} ${esc(holderOffice.title)}</span><div class="note">${esc(d.blurb)}</div></div>${ctl}</li>`;
      })
      .join("");
    const knights = `<p>${v.knights.length ? v.knights.map((k) => `⚔️ ${esc(k.name)}${isMonarch ? ` <button class="btn tiny" data-unknight="${esc(k.pid)}" aria-label="Remove knighthood">✕</button>` : ""}`).join(" · ") : "<span class='note'>No knights yet.</span>"}</p>
      ${isMonarch && v.knights.length < KNIGHT_MAX ? `<p>${cands("knight")}<button class="btn small" data-knight>⚔️ Knight them</button></p>` : ""}`;
    const styleKind = me.office === "monarch" ? "monarch" : me.office === "commander" ? "commander" : me.office ? "lord" : me.knight ? "knight" : null;
    const style =
      styleKind && styleKind !== "commander"
        ? `<p>Be addressed as: ${STYLES[styleKind].map((w, i) => `<button class="btn small${me.style === i ? " on" : ""}" data-style="${i}">${w}</button>`).join("")}</p>`
        : "";
    const proclaim = isMonarch
      ? v.proclaimAt > Date.now()
        ? `<p class="note">You may proclaim again in ${Math.ceil((v.proclaimAt - Date.now()) / 3_600_000)}h.</p>`
        : `<form class="proclaim"><textarea name="t" maxlength="${PROCLAMATION_MAX}" rows="2" placeholder="Hear ye, hear ye…"></textarea><button class="btn small">📯 Proclaim to the realm</button></form>`
      : "";
    const mineLine = me.office || me.knight
      ? `<div class="mine">${style}${proclaim}${me.office ? `<button class="btn small danger" data-abdicate>${me.office === "monarch" ? "Give up the crown" : "Step down"}</button>` : ""}</div>`
      : !me.adult
        ? `<p class="note">Offices of the realm are for adult accounts — but the laws below affect everyone.</p>`
        : "";
    const decrees = v.decrees.map((d) => `<li><time>${new Date(d.at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</time> ${esc(d.text)}</li>`).join("");
    this.panel.innerHTML = `${head}${claim}<ul class="offices">${offices}</ul>${mineLine}
      <h3>📜 Laws in force</h3><ul class="policies">${policies}</ul>
      <h3>⚔️ Knights of the Vale</h3>${knights}
      <h3>🗞️ Recent decrees</h3><ul class="decrees">${decrees || "<li class='note'>Nothing yet.</li>"}</ul>`;
    this.hookClose();
    this.hook();
  }

  private hookClose() {
    this.panel.querySelector(".close")!.addEventListener("click", () => this.toggle());
  }

  private hook() {
    const q = <T extends HTMLElement>(s: string) => [...this.panel.querySelectorAll<T>(s)];
    const pick = (sel: string) => this.panel.querySelector<HTMLSelectElement>(`[data-pick="${sel}"]`)?.value ?? "";
    this.panel.querySelector("[data-claim]")?.addEventListener("click", () => {
      if (confirm(`Petition for the crown? It costs ${CLAIM_FEE} coins, and you must stand beside Captain Orla.`)) this.room.send("claimThrone", {});
    });
    q<HTMLButtonElement>("[data-appoint]").forEach((b) =>
      b.addEventListener("click", () => {
        const pid = pick(b.dataset.appoint!);
        if (pid) this.room.send("appoint", { office: b.dataset.appoint as "lord_crossroads" | "lord_millbrook" | "commander", pid });
      }),
    );
    q<HTMLButtonElement>("[data-dismiss]").forEach((b) =>
      b.addEventListener("click", () => {
        if (confirm("Dismiss them from office?")) this.room.send("dismiss", { office: b.dataset.dismiss as "lord_crossroads" | "lord_millbrook" | "commander" });
      }),
    );
    q<HTMLButtonElement>("[data-set]").forEach((b) =>
      b.addEventListener("click", () => {
        const id = b.dataset.set as PolicyId;
        const value = Number(this.panel.querySelector<HTMLInputElement>(`[data-val="${id}"]`)?.value);
        const d = POLICIES[id];
        if (!Number.isInteger(value) || value < d.min || value > d.max) return this.host.toast(`Choose ${d.min}–${d.max}.`);
        if (confirm(`Decree: ${d.name} = ${value}${d.unit === "%" ? "%" : " coins"}? You can change it again tomorrow.`)) this.room.send("setPolicy", { id, value });
      }),
    );
    this.panel.querySelector("[data-knight]")?.addEventListener("click", () => {
      const pid = pick("knight");
      if (pid) this.room.send("knight", { pid, on: true });
    });
    q<HTMLButtonElement>("[data-unknight]").forEach((b) =>
      b.addEventListener("click", () => {
        if (confirm("Take away their knighthood?")) this.room.send("knight", { pid: b.dataset.unknight!, on: false });
      }),
    );
    q<HTMLButtonElement>("[data-style]").forEach((b) => b.addEventListener("click", () => this.room.send("setStyle", { style: Number(b.dataset.style) })));
    this.panel.querySelector("[data-abdicate]")?.addEventListener("click", () => {
      if (confirm("Really step down? Someone else may take your place.")) this.room.send("abdicate", {});
    });
    this.panel.querySelector<HTMLFormElement>(".proclaim")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const text = (new FormData(e.target as HTMLFormElement).get("t") as string).trim();
      if (text && confirm("Proclaim this to the whole realm? (Once a day.)")) this.room.send("proclaim", { text });
    });
  }

  private banner(title: string, text: string) {
    const b = document.createElement("div");
    b.className = "romance-banner realm";
    const h = document.createElement("h2");
    h.textContent = title;
    const p = document.createElement("p");
    p.textContent = text;
    b.append(h, p);
    this.root.append(b);
    b.animate(
      [
        { opacity: 0, transform: "translate(-50%, -50%) scale(0.7)" },
        { opacity: 1, transform: "translate(-50%, -50%) scale(1.05)", offset: 0.15 },
        { opacity: 1, transform: "translate(-50%, -50%) scale(1)", offset: 0.88 },
        { opacity: 0, transform: "translate(-50%, -56%) scale(1)" },
      ],
      { duration: 6000, easing: "ease-out" },
    ).onfinish = () => b.remove();
  }
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
