import type { Room } from "@colyseus/sdk";
import {
  GUILD_FOUND_COST, GUILD_MAX_MEMBERS, GUILD_MOTD_MAX, GUILD_NAME_MAX, GUILD_RANK_NAMES, canInvite, canKick, cleanGuildName, cleanGuildTag,
  type GuildHallView, type GuildView, type ItemView,
} from "@talesreach/shared";
import { audio } from "../audio";
import { GuildChestPanel, HALL_REFUSALS, renderHallTab } from "./guildHallUi";

interface Host {
  toast(text: string): void;
  coins(): number;
  /** Is this public id me? */
  isMe(pid: string): boolean;
  bag(): ItemView[];
}

/** Friendly words for guild refusals. */
const REFUSALS: Record<string, string> = {
  "in a guild": "You're already in a guild — leave it first.",
  "already in a guild": "They already belong to a guild.",
  "bad guild name": "Guild names are 3–24 letters (spaces and ' allowed) and must be polite.",
  "bad guild tag": "Tags are 2–4 capital letters or numbers.",
  "name taken": "Another guild already has that name.",
  "tag taken": "Another guild already uses that tag.",
  "not in a guild": "You're not in a guild.",
  "not allowed": "Your rank can't do that.",
  "not in your guild": "They aren't in your guild.",
  "guild is full": `A guild can have up to ${GUILD_MAX_MEMBERS} members.`,
  "no invite": "That invitation has expired.",
  ...HALL_REFUSALS,
};

/**
 * Guilds on screen (task 3.5): the 🛡️ button (G) opens your guild sheet — name, tag, message
 * of the day, members with their ranks and who's online — with buttons for what your rank
 * allows. Without a guild it offers to found one (at the notice board). Guild invites pop up.
 */
export class GuildPanel {
  private readonly button: HTMLButtonElement;
  private readonly panel: HTMLElement;
  private guild: GuildView | null = null;
  private hall: GuildHallView | null = null;
  private tab: "members" | "hall" = "members";
  private open = false;
  readonly chest: GuildChestPanel;

  constructor(
    private readonly root: HTMLElement,
    private readonly room: Room,
    private readonly host: Host,
  ) {
    this.button = document.createElement("button");
    this.button.type = "button";
    this.button.className = "btn square icon-btn guild-btn";
    this.button.textContent = "🛡️";
    this.button.setAttribute("aria-label", "Guild (G)");
    this.button.title = "Guild (G)";
    this.button.addEventListener("click", () => this.toggle());
    this.panel = document.createElement("div");
    this.panel.className = "panel guild-panel";
    this.panel.setAttribute("role", "dialog");
    this.panel.setAttribute("aria-label", "Guild");
    this.panel.hidden = true;
    root.append(this.button, this.panel);

    room.onMessage("guild", (m: { guild: GuildView | null }) => {
      const had = this.guild;
      this.guild = m.guild;
      this.button.classList.toggle("has-guild", !!m.guild);
      if (had && !m.guild && this.open) this.render();
      else if (this.open) this.render();
    });
    this.chest = new GuildChestPanel(root, room, () => host.bag());
    room.onMessage("guildHall", (m: GuildHallView | null) => {
      this.hall = m;
      if (this.open && this.tab === "hall") this.render();
    });
    room.onMessage("hallDoor", (m: { status: string; leader?: boolean; upkeep?: number }) => {
      audio.play("error", { volume: 0.3 });
      if (m.status === "no guild") host.toast("🏰 The Guild Hall: only guilds with a hall may enter. Join or found a guild first.");
      else if (m.status === "no hall") host.toast(m.leader ? "🏰 Your guild has no hall yet — buy one in the 🛡️ Guild sheet, Hall tab." : "🏰 Your guild has no hall yet. Your Leader can buy one from the treasury.");
      else if (m.status === "closed") host.toast(`💤 Your hall is closed: put 🪙 ${m.upkeep ?? 0} in the treasury to pay the upkeep.`);
    });
    room.onMessage("guildFounded", (m: { name: string; tag: string }) => {
      audio.play("jingleQuest", { volume: 0.5 });
      this.banner(`🛡️ ${m.name} [${m.tag}]`, "Your guild is founded!");
    });
    room.onMessage("guildInvite", (m: { name: string; tag: string; from: string }) => this.showInvite(m));
    room.onMessage("rejected", (m: { reason: string }) => {
      const text = REFUSALS[m.reason];
      if (text) host.toast(text);
    });
    document.addEventListener("keydown", (e) => {
      const a = document.activeElement;
      if (a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA")) return;
      if (e.key === "g" || e.key === "G") this.toggle();
      if (e.key === "Escape" && this.open) this.toggle();
    });
    room.send("guildInfo", {});
  }

  /** Can I invite people to my guild? (The player menu asks.) */
  canInvite(): boolean {
    return !!this.guild && canInvite(this.guild.myRank);
  }

  private toggle() {
    this.open = !this.open;
    this.panel.hidden = !this.open;
    audio.play(this.open ? "open" : "close", { volume: 0.4 });
    if (this.open) {
      this.room.send("guildInfo", {});
      if (this.tab === "hall") this.room.send("guildHallInfo", {});
      this.render();
      this.panel.animate([{ opacity: 0, transform: "translateY(-8px)" }, { opacity: 1, transform: "none" }], { duration: 180, easing: "ease-out" });
    }
  }

  private render() {
    const head = `<div class="head"><h2>🛡️ ${this.guild ? `${esc(this.guild.name)} <span class="tag">[${esc(this.guild.tag)}]</span>` : "Guilds"}</h2><button type="button" class="close" aria-label="Close">✕</button></div>`;
    if (!this.guild) {
      const afford = this.host.coins() >= GUILD_FOUND_COST;
      this.panel.innerHTML = `${head}
        <p class="note">A guild is your own band of travellers: a tag by every member's name, ranks, a message of the day and a private guild chat. An Officer can invite you — or found your own.</p>
        <form class="found">
          <h3>Found a guild</h3>
          <label>Name <input name="name" maxlength="${GUILD_NAME_MAX}" placeholder="The Oak Wardens" autocomplete="off"></label>
          <label>Tag <input name="tag" maxlength="4" placeholder="OAK" autocomplete="off" style="text-transform:uppercase"></label>
          <p class="note">Costs 🪙 ${GUILD_FOUND_COST}. Register it at the notice board on the market square.</p>
          <button class="btn" type="submit" ${afford ? "" : "disabled"}>Found it (🪙 ${GUILD_FOUND_COST})</button>
        </form>`;
      this.panel.querySelector("form")!.addEventListener("submit", (e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget as HTMLFormElement);
        const name = cleanGuildName(String(data.get("name") ?? ""));
        const tag = cleanGuildTag(String(data.get("tag") ?? ""));
        if (!name) return this.host.toast(REFUSALS["bad guild name"]!);
        if (!tag) return this.host.toast(REFUSALS["bad guild tag"]!);
        audio.play("click", { volume: 0.5 });
        this.room.send("guildCreate", { name, tag });
      });
    } else {
      const g = this.guild;
      const leader = g.myRank === "leader";
      const officer = canInvite(g.myRank);
      const online = g.members.filter((m) => m.online).length;
      const rows = [...g.members]
        .sort((a, b) => Number(b.online) - Number(a.online) || rankOrder(a.rank) - rankOrder(b.rank))
        .map((m) => {
          const me = this.host.isMe(m.pid);
          const acts: string[] = [];
          if (!me && leader) {
            if (m.rank === "member") acts.push(`<button class="btn small" data-act="officer" data-pid="${m.pid}">▲ Officer</button>`);
            if (m.rank === "officer") acts.push(`<button class="btn small" data-act="member" data-pid="${m.pid}">▼ Member</button>`);
            acts.push(`<button class="btn small" data-act="leader" data-pid="${m.pid}" data-name="${esc(m.name)}">👑 Make leader</button>`);
          }
          if (!me && canKick(g.myRank, m.rank)) acts.push(`<button class="btn small danger" data-act="kick" data-pid="${m.pid}" data-name="${esc(m.name)}">Remove</button>`);
          return `<li class="${m.online ? "on" : "off"}"><span class="dot" aria-label="${m.online ? "online" : "offline"}"></span>
            <b>${esc(m.name)}</b>${me ? " (you)" : ""} <span class="rank r-${m.rank}">${GUILD_RANK_NAMES[m.rank]}</span>
            <span class="acts">${acts.join("")}</span></li>`;
        })
        .join("");
      const tabs = `<div class="tabs" role="tablist"><button type="button" role="tab" class="tab${this.tab === "members" ? " on" : ""}" data-tab="members">👥 Members</button><button type="button" role="tab" class="tab${this.tab === "hall" ? " on" : ""}" data-tab="hall">🏰 Hall &amp; treasury</button></div>`;
      if (this.tab === "hall") {
        this.panel.innerHTML = `${head}${tabs}<div class="hall-tab"></div>`;
        renderHallTab(this.panel.querySelector(".hall-tab")!, this.room, this.hall, g.myRank, this.host.coins());
        this.hookTabs();
        this.panel.querySelector(".close")!.addEventListener("click", () => this.toggle());
        return;
      }
      this.panel.innerHTML = `${head}${tabs}
        <div class="motd">${g.motd ? `📜 ${esc(g.motd)}` : `<span class="note">No message of the day.</span>`}</div>
        ${officer ? `<form class="motd-edit"><input name="motd" maxlength="${GUILD_MOTD_MAX}" value="${esc(g.motd)}" placeholder="Message of the day" aria-label="Message of the day"><button class="btn small" type="submit">Set</button></form>` : ""}
        <p class="note">${g.members.length}/${GUILD_MAX_MEMBERS} members · ${online} online · You are ${GUILD_RANK_NAMES[g.myRank]}. ${officer ? "Tap a player in the world to invite them." : ""} Talk in the <b>Guild</b> chat tab.</p>
        <ul class="members">${rows}</ul>
        <button type="button" class="btn danger leave">Leave guild</button>`;
      this.panel.querySelector(".motd-edit")?.addEventListener("submit", (e) => {
        e.preventDefault();
        const text = String(new FormData(e.currentTarget as HTMLFormElement).get("motd") ?? "").slice(0, GUILD_MOTD_MAX);
        this.room.send("guildMotd", { text });
        audio.play("page", { volume: 0.5 });
      });
      this.panel.querySelectorAll<HTMLButtonElement>("[data-act]").forEach((b) =>
        b.addEventListener("click", () => {
          const pid = b.dataset.pid!;
          const act = b.dataset.act!;
          if (act === "kick") {
            if (!confirm(`Remove ${b.dataset.name} from the guild?`)) return;
            this.room.send("guildKick", { pid });
          } else {
            if (act === "leader" && !confirm(`Hand the guild to ${b.dataset.name}? You'll become an Officer.`)) return;
            this.room.send("guildRank", { pid, rank: act as "leader" | "officer" | "member" });
          }
          audio.play("click", { volume: 0.5 });
        }),
      );
      this.hookTabs();
      this.panel.querySelector(".leave")!.addEventListener("click", () => {
        const last = g.members.length === 1;
        if (!confirm(last ? "You're the last member — leaving closes the guild for good. Leave?" : "Leave the guild?")) return;
        this.room.send("guildLeave", {});
      });
    }
    this.panel.querySelector(".close")!.addEventListener("click", () => this.toggle());
  }

  private hookTabs() {
    this.panel.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((b) =>
      b.addEventListener("click", () => {
        const tab = b.dataset.tab as "members" | "hall";
        if (tab === this.tab) return;
        this.tab = tab;
        audio.play("page", { volume: 0.4 });
        if (tab === "hall") this.room.send("guildHallInfo", {});
        this.render();
      }),
    );
  }

  /** Open straight on the Hall tab (tapping the hall banner). */
  openHall() {
    this.tab = "hall";
    if (!this.open) this.toggle();
    else {
      this.room.send("guildHallInfo", {});
      this.render();
    }
  }

  private showInvite(m: { name: string; tag: string; from: string }) {
    const toast = document.createElement("div");
    toast.className = "invite panel guild-invite";
    toast.innerHTML = `<p>🛡️ <b>${esc(m.from)}</b> invites you to join <b>${esc(m.name)}</b> [${esc(m.tag)}].</p>
      <div class="row"><button class="btn" type="button" data-a="no">Decline</button><button class="btn" type="button" data-a="yes">Join</button></div>`;
    this.root.append(toast);
    audio.play("jingleQuest", { volume: 0.4 });
    toast.animate([{ transform: "translate(-50%, -20px)", opacity: 0 }, { transform: "translate(-50%, 0)", opacity: 1 }], { duration: 250, easing: "ease-out" });
    const answer = (accept: boolean) => {
      this.room.send("guildRespond", { accept });
      toast.remove();
    };
    toast.querySelector('[data-a="yes"]')!.addEventListener("click", () => answer(true));
    toast.querySelector('[data-a="no"]')!.addEventListener("click", () => answer(false));
    setTimeout(() => toast.isConnected && toast.remove(), 55_000);
  }

  private banner(title: string, sub: string) {
    const b = document.createElement("div");
    b.className = "guild-banner";
    b.innerHTML = `<div class="crest">🛡️</div><h2>${esc(title)}</h2><p>${esc(sub)}</p>`;
    this.root.append(b);
    b.animate(
      [
        { opacity: 0, transform: "translate(-50%, -50%) scale(0.6) rotate(-4deg)" },
        { opacity: 1, transform: "translate(-50%, -50%) scale(1.08)", offset: 0.25 },
        { opacity: 1, transform: "translate(-50%, -50%) scale(1)", offset: 0.85 },
        { opacity: 0, transform: "translate(-50%, -60%) scale(1)" },
      ],
      { duration: 3200, easing: "ease-out" },
    ).onfinish = () => b.remove();
  }
}

function rankOrder(r: string) {
  return r === "leader" ? 0 : r === "officer" ? 1 : 2;
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
