import type { Room } from "@colyseus/sdk";
import { whenClear } from "./whenClear";
import {
  GRANT_MAX, GRANT_NOTE_MAX, PEACE_COST, RAIDER_BOUNTY, WAR_CHEST, WAR_HERO_KILLS, WAR_PLUNDER, WAR_REPARATIONS, treasuryReason,
  CHALLENGE_FEE, CLAIM_FAME, CLAIM_FEE, DECLINE_FAME, KNIGHT_MAX, OFFICE_ICONS, POLICIES, PROCLAMATION_MAX, REBEL_FEE, REBEL_MIN, STAND_FEE, STYLES, setPolicies,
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
  barred: "You're barred from office after a failed rebellion.",
  "no election": "There's no election right now.",
  "already standing": "You're already a candidate.",
  "candidates full": "The ballot is full.",
  "too new": "Your account is too new to vote or pledge (3 days).",
  "not a candidate": "That person isn't standing.",
  "no monarch": "There's no player monarch to oppose.",
  "you are the monarch": "You are the monarch!",
  "rebellion under way": "A rebellion is already under way.",
  "too soon": "The realm needs some peace before another rebellion.",
  "no rebellion": "There's no rebellion to join.",
  "you lead it": "You lead the rebellion already.",
  "challenge under way": "A trial of arms is already pending.",
  "no challenge": "There's no challenge to answer.",
  "champion not found": "Your champion must be a knight who's online.",
  "treasury too poor": "The treasury can't afford that.",
  "grant limit": "That's more than you may grant today.",
  "not yourself": "A monarch may not grant coins to themself.",
  "at war": "The Vale is already at war.",
  "at peace": "The Vale is at peace.",
};
/** Why the succession buttons are missing. */
const WHY: Record<string, string> = {
  "adults only": "This is for adult accounts.",
  barred: "You're barred from office for now.",
  wanted: "Not while you're Wanted.",
  infamous: "Your Infamy is too high.",
  "not famous": `You need Fame ${CLAIM_FAME}+.`,
  "too new": "Your account must be 3 days old to vote or pledge.",
  "candidates full": "The ballot is full.",
  "you lead it": "You lead this rebellion.",
  "you are the monarch": "You are the one they rebel against!",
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
    room.onMessage("realmBanner", (m: { kind: string; text: string }) => {
      const titles: Record<string, string> = { election: "🗳️ The Vale votes", rebellion: "🚩 Rebellion!", challenged: "🧤 You are challenged", trial: "⚔️ Trial of arms", voted: "🗳️ Vote cast", grant: "💰 A royal grant", war: "⚔️ War!", victory: "🏆 Victory!", peace: "🕊️ The war is over" };
      if (m.kind === "voted") host.toast(m.text);
      else this.banner(titles[m.kind] ?? "👑 The realm", m.text);
      audio.play(m.kind === "voted" ? "click" : "jingleQuest", { volume: 0.5 });
      if (this.open) this.room.send("realmInfo", {});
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
        const regent = v.regents[o.id];
        const who = o.holder ? `<b>${esc(o.holder.name)}</b> <span class="note">since ${new Date(o.holder.since).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</span>` : `<span class="note">empty — ${regent ? `${esc(regent)} acts in the meantime` : "vacant"}</span>`;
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
    this.panel.innerHTML = `${head}${claim}<ul class="offices">${offices}</ul>${mineLine}${this.successionHtml(v)}${this.treasuryHtml(v)}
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
    this.panel.querySelector("[data-stand]")?.addEventListener("click", () => {
      if (confirm(`Stand for the crown? It costs ${STAND_FEE} coins, and you must be beside Captain Orla.`)) this.room.send("standForCrown", {});
    });
    q<HTMLButtonElement>("[data-vote]").forEach((b) => b.addEventListener("click", () => this.room.send("vote", { pid: b.dataset.vote! })));
    q<HTMLButtonElement>("[data-pledge]").forEach((b) =>
      b.addEventListener("click", () => this.room.send("pledge", { side: b.dataset.pledge as "rebel" | "crown" })),
    );
    this.panel.querySelector("[data-rebel]")?.addEventListener("click", () => {
      if (confirm(`Raise a rebellion? It costs ${REBEL_FEE} coins. If it fails you gain Infamy and are barred from office for a week.`)) this.room.send("rebel", {});
    });
    this.panel.querySelector("[data-challenge]")?.addEventListener("click", () => {
      if (confirm(`Challenge the monarch to a trial of arms? It costs ${CHALLENGE_FEE} coins, and you must be beside Captain Orla.`)) this.room.send("challenge", {});
    });
    q<HTMLButtonElement>("[data-answer]").forEach((b) =>
      b.addEventListener("click", () => {
        const fight = b.dataset.answer === "fight";
        const champion = pick("champion");
        if (!confirm(fight ? "Accept the trial of arms? The fight happens in the watch house." : `Decline? You lose ${DECLINE_FAME} Fame.`)) return;
        this.room.send("answerChallenge", fight && champion ? { fight, champion } : { fight });
      }),
    );
    this.panel.querySelector<HTMLFormElement>(".grant")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const f = new FormData(e.target as HTMLFormElement);
      const pid = pick("grant");
      const coins = Math.floor(Number(f.get("coins")));
      const note = String(f.get("note") ?? "").slice(0, GRANT_NOTE_MAX);
      if (!pid) return this.host.toast("Choose who to grant coins to.");
      if (!(coins >= 1 && coins <= GRANT_MAX)) return this.host.toast(`Grant 1–${GRANT_MAX} coins.`);
      if (confirm(`Grant ${coins} coins from the treasury?`)) this.room.send("grant", { pid, coins, note });
    });
    this.panel.querySelector("[data-war]")?.addEventListener("click", () => {
      if (confirm(`Declare war on the Thornmarch? It costs ${WAR_CHEST} coins from the treasury.`)) this.room.send("declareWar", {});
    });
    this.panel.querySelector("[data-peace]")?.addEventListener("click", () => {
      if (confirm(`Sue for peace? The treasury pays ${PEACE_COST} coins.`)) this.room.send("suePeace", {});
    });
    this.panel.querySelector<HTMLFormElement>(".proclaim")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const text = (new FormData(e.target as HTMLFormElement).get("t") as string).trim();
      if (text && confirm("Proclaim this to the whole realm? (Once a day.)")) this.room.send("proclaim", { text });
    });
  }

  /** Elections, rebellion and trials of arms (task 4.2). */
  private successionHtml(v: RealmView): string {
    const s = v.succession;
    const me = v.mine;
    const isMonarch = me.office === "monarch";
    const left = (t: number) => {
      const ms = Math.max(0, t - Date.now());
      return ms >= 3_600_000 ? `${Math.ceil(ms / 3_600_000)}h` : `${Math.ceil(ms / 60_000)} min`;
    };
    const parts: string[] = [];
    if (s.barredUntil > Date.now()) parts.push(`<p class="note">⛓️ You are barred from office for ${left(s.barredUntil)} after a failed rebellion.</p>`);
    if (s.election) {
      const e = s.election;
      const rows = e.candidates
        .map((c) => {
          const mineVote = e.myVote === c.pid;
          const btn = e.canVote ? "" : `<button class="btn small${mineVote ? " on" : ""}" data-vote="${esc(c.pid)}">${mineVote ? "✔ Your vote" : "Vote"}</button>`;
          return `<li><span class="icon">🗳️</span><div><b>${esc(c.name)}</b> <span class="note">${c.votes} vote${c.votes === 1 ? "" : "s"}</span></div><span class="acts">${btn}</span></li>`;
        })
        .join("");
      parts.push(`<div class="succ election"><p>🗳️ <b>The Vale is voting for its monarch.</b> Polls close in ${left(e.closesAt)}. One vote each; you may change it until then.</p>
        <ul class="offices">${rows}</ul>
        ${e.canVote ? `<p class="note">${esc(WHY[e.canVote] ?? "You can't vote just now.")}</p>` : ""}
        ${e.canStand ? (e.canStand === "already standing" ? "" : `<p class="note">To stand: ${esc(WHY[e.canStand] ?? e.canStand)}</p>`) : `<button class="btn small" data-stand>🗳️ Stand for the crown (${STAND_FEE} 🪙)</button> <span class="note">Beside Captain Orla.</span>`}</div>`);
    } else if (s.termEndsAt) {
      parts.push(`<p class="note">🗳️ The monarch's term ends in ${left(s.termEndsAt)}, then the realm votes.</p>`);
    }
    if (s.rebellion) {
      const r = s.rebellion;
      const pct = Math.round((100 * r.rebels) / Math.max(1, r.rebels + r.loyal));
      const pledge = r.canPledge
        ? `<p class="note">${esc(WHY[r.canPledge] ?? "")}</p>`
        : `<p><button class="btn small danger${r.mySide === "rebel" ? " on" : ""}" data-pledge="rebel">🚩 Join the rebels</button> <button class="btn small${r.mySide === "crown" ? " on" : ""}" data-pledge="crown">👑 Stand with the crown</button></p>`;
      parts.push(`<div class="succ rebellion"><p>⚔️ <b>${esc(r.leader)} leads a rebellion!</b> Ends in ${left(r.endsAt)}. It needs ${REBEL_MIN}+ rebels and more rebels than loyalists.</p>
        <div class="tug" aria-label="${r.rebels} rebels, ${r.loyal} loyal"><span class="reb" style="width:${pct}%">🚩 ${r.rebels}</span><span class="loy">${r.loyal} 👑</span></div>${pledge}</div>`);
    }
    if (s.challenge) {
      const c = s.challenge;
      let body = c.accepted
        ? `<p>🛡️ <b>Trial of arms:</b> ${esc(c.challenger)} faces ${esc(c.champion)} in the watch house — ${left(c.duelUntil)} left. Whoever is downed loses.</p>`
        : `<p>🛡️ <b>${esc(c.challenger)} has challenged the crown</b> to a trial of arms. The monarch has ${left(c.expiresAt)} to answer.</p>`;
      if (isMonarch && !c.accepted) {
        const champs = v.knights.map((k) => `<option value="${esc(k.pid)}">${esc(k.name)}</option>`).join("");
        body += `<p><select data-pick="champion"><option value="">Fight it myself</option>${champs}</select> <button class="btn small" data-answer="fight">⚔️ Accept</button> <button class="btn small danger" data-answer="decline">Decline (−${DECLINE_FAME} Fame)</button></p>`;
      }
      parts.push(`<div class="succ challenge">${body}</div>`);
    }
    if (v.offices[0]!.holder && !isMonarch && me.adult) {
      const acts: string[] = [];
      if (!s.canRebel) acts.push(`<button class="btn small danger" data-rebel>🚩 Raise a rebellion (${REBEL_FEE} 🪙)</button>`);
      if (!s.canChallenge) acts.push(`<button class="btn small" data-challenge>🧤 Challenge to a trial of arms (${CHALLENGE_FEE} 🪙)</button>`);
      if (acts.length) parts.push(`<p class="succ-acts">${acts.join(" ")}</p>`);
    }
    return parts.length ? `<h3>⚖️ Succession</h3>${parts.join("")}` : "";
  }

  /** The treasury and the war with the Thornmarch (task 4.3). */
  private treasuryHtml(v: RealmView): string {
    const t = v.treasury;
    const w = v.war;
    const isMonarch = v.mine.office === "monarch";
    const log = t.log
      .slice(0, 8)
      .map((l) => `<li><time>${new Date(l.at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</time> ${esc(treasuryReason(l.reason))} <b class="${l.delta >= 0 ? "in" : "out"}">${l.delta >= 0 ? "+" : ""}${l.delta}</b></li>`)
      .join("");
    const grant = isMonarch
      ? `<form class="grant"><select data-pick="grant"><option value="">Grant to…</option>${v.candidates.map((c) => `<option value="${esc(c.pid)}">${esc(c.name)}</option>`).join("")}</select>
          <input type="number" name="coins" min="1" max="${Math.min(GRANT_MAX, t.grantLeft)}" value="${Math.min(50, t.grantLeft)}" aria-label="Coins">
          <input name="note" maxlength="${GRANT_NOTE_MAX}" placeholder="For services to the realm" aria-label="Reason">
          <button class="btn small" ${t.grantLeft > 0 ? "" : "disabled"}>💰 Grant</button></form>
          <p class="note">You may grant up to ${t.grantLeft} more coins today (never to yourself). Every grant is announced.</p>`
      : "";
    const left = Math.max(0, w.endsAt - Date.now());
    const pct = Math.min(100, Math.round((100 * w.score) / Math.max(1, w.target)));
    const war = w.endsAt
      ? `<div class="succ war"><p>${w.banner} <b>At war with ${esc(w.foe)}!</b> ${Math.ceil(left / 3_600_000)}h left. Down raiders on the eastern road and Millbrook's west road.</p>
          <div class="tug war-bar" aria-label="${w.score} of ${w.target} raiders downed"><span class="reb" style="width:${pct}%">⚔️ ${w.score}</span><span class="loy">${w.target} 🏆</span></div>
          <p class="note">You've downed ${w.myKills}. ${w.myKills >= WAR_HERO_KILLS ? "You're a hero of this war!" : `${WAR_HERO_KILLS} makes you a hero of the war.`} The crown pays 🪙 ${RAIDER_BOUNTY} a raider while the treasury lasts.</p>
          ${isMonarch ? `<button class="btn small" data-peace>🕊️ Sue for peace (🪙 ${PEACE_COST} from the treasury)</button>` : ""}</div>`
      : `<p class="note">${w.banner} The Vale is at peace with ${esc(w.foe)}.${w.nextAt > Date.now() ? ` War can't be declared again for ${Math.ceil((w.nextAt - Date.now()) / 3_600_000)}h.` : ""}</p>
         ${isMonarch && !(w.nextAt > Date.now()) ? `<button class="btn small danger" data-war ${t.coins >= WAR_CHEST ? "" : "disabled"}>${w.banner} Declare war (🪙 ${WAR_CHEST} war chest)</button> <span class="note">Win: 🪙 ${WAR_PLUNDER} plunder. Lose: up to 🪙 ${WAR_REPARATIONS} reparations.</span>` : ""}`;
    return `<h3>💰 The royal treasury: 🪙 ${t.coins}</h3>
      <p class="note">Half of every tax, toll, rent and fee comes here.</p>
      ${grant}<ul class="decrees treasury-log">${log || "<li class='note'>Nothing yet.</li>"}</ul>
      <h3>⚔️ War</h3>${war}`;
  }

  private banner(title: string, text: string) {
    whenClear(() => this.showBanner(title, text));
  }

  private showBanner(title: string, text: string) {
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
