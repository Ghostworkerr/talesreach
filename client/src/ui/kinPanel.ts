import type { Room } from "@colyseus/sdk";
import {
  ITEMS, KIN, KIN_LEVEL_MAX, KIN_SPECIES, MOUNTS, MOUNT_LEVEL, isBagPlace, isKinSpecies, kinXpToNext, traitText,
  type ItemView, type KinRecord, type KinSpecies,
} from "@talesreach/shared";
import { audio } from "../audio";

interface Host {
  toast(text: string): void;
}

const REFUSALS: Record<string, string> = {
  gone: "It wandered off.",
  "get down first": "Get off your mount first — you'll scare it!",
  "stable full": "Your stable is full (30 Wildkin). Release one to make room.",
  "not a treat": "That's not something it would eat.",
  "not your kin": "That Wildkin isn't yours.",
  "bad name": "Pick a different name (3–16 letters).",
};

const RARITY_STARS = { common: "★", uncommon: "★★", rare: "★★★", mythic: "✦✦✦✦" } as const;

const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;

/**
 * The Wildkin Journal (docs/MOUNTS_AND_KIN.md): every species (unseen as a silhouette, seen,
 * befriended), your kin with their levels, who follows you, renaming and releasing; plus the
 * "offer a treat" picker you get when standing by a wild one.
 */
export class KinPanel {
  private readonly panel: HTMLElement;
  private readonly offer: HTMLElement;
  private readonly button: HTMLButtonElement;
  private kin: KinRecord[] = [];
  private companion = "";
  private seen = new Set<string>();
  private max = 30;
  private tab: "journal" | "mine" = "mine";
  /** Your bags, as last sent by the server (for the treat picker). */
  private items: ItemView[] = [];

  constructor(
    root: HTMLElement,
    private readonly room: Room,
    private readonly host: Host,
  ) {
    this.button = document.createElement("button");
    this.button.type = "button";
    this.button.className = "btn square icon-btn kin-btn";
    this.button.textContent = "🐾";
    this.button.title = "Wildkin Journal (K)";
    this.button.setAttribute("aria-label", "Wildkin Journal");
    this.button.addEventListener("click", () => (this.panel.hidden ? this.open() : this.close()));
    this.panel = document.createElement("div");
    this.panel.className = "panel kin-panel";
    this.panel.setAttribute("role", "dialog");
    this.panel.setAttribute("aria-label", "Wildkin Journal");
    this.panel.hidden = true;
    this.offer = document.createElement("div");
    this.offer.className = "panel kin-offer";
    this.offer.setAttribute("role", "dialog");
    this.offer.hidden = true;
    root.append(this.button, this.panel, this.offer);

    room.onMessage("inventory", (m: { items: ItemView[] }) => {
      this.items = m.items;
    });
    room.onMessage("kinJournal", (m: { kin: KinRecord[]; companion: string; seen: string[]; max: number }) => {
      this.kin = m.kin;
      this.companion = m.companion;
      this.seen = new Set(m.seen);
      this.max = m.max;
      if (!this.panel.hidden) this.render();
    });
    room.onMessage("kinSeen", (m: { species: string }) => {
      if (this.seen.has(m.species) || !isKinSpecies(m.species)) return;
      this.seen.add(m.species);
      host.toast(`🐾 A ${KIN[m.species].name}! New page in your Wildkin Journal. Offer it a treat to befriend it.`);
    });
    room.onMessage("kinBefriended", (m: { kin: KinRecord; favourite: boolean; first: boolean }) => {
      audio.play("jingleQuest", { volume: 0.6 });
      const def = isKinSpecies(m.kin.species) ? KIN[m.kin.species] : null;
      host.toast(`💛 ${def?.name ?? "It"} trusts you!${m.favourite ? " It loved that treat." : ""} It will follow you — see your Wildkin (🐾).`);
      this.closeOffer();
    });
    room.onMessage("kinRefused", (m: { species: string; favourite: boolean; chance: number }) => {
      const def = isKinSpecies(m.species) ? KIN[m.species] : null;
      host.toast(`${def?.name ?? "It"} ate the treat but isn't sure about you yet.${m.favourite ? "" : " Maybe a food it likes more?"} Stand still and try again.`);
      this.closeOffer();
    });
    room.onMessage("kinGrew", (m: { id: string; level: number; rideable: boolean }) => {
      const k = this.kin.find((x) => x.id === m.id);
      if (k) k.level = m.level;
      const def = k && isKinSpecies(k.species) ? KIN[k.species] : null;
      audio.play("jingleQuest", { volume: 0.4 });
      if (m.rideable && def && "mount" in def) host.toast(`🐾 ${k!.name} has grown into a ${MOUNTS[def.mount].name}! You can ride it now (🐴).`);
      else host.toast(`🐾 ${k?.name ?? "Your Wildkin"} grew to level ${m.level}!`);
      if (!this.panel.hidden) this.render();
    });
    room.onMessage("rejected", (m: { reason: string }) => {
      const t = REFUSALS[m.reason];
      if (t) host.toast(t);
    });
    window.addEventListener("keydown", (ev) => {
      if (ev.key !== "k" && ev.key !== "K") return;
      const tag = (ev.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (this.panel.hidden) this.open();
      else this.close();
    });
  }

  open() {
    this.room.send("kinJournal", {});
    this.panel.hidden = false;
    this.render();
    audio.play("open", { volume: 0.4 });
  }

  close() {
    this.panel.hidden = true;
  }

  /** Standing by a wild one: choose a treat from your bags. */
  offerTo(wildId: string, species: string) {
    if (!isKinSpecies(species)) return;
    const def = KIN[species];
    const foods = this.items.filter((i) => ITEMS[i.def]?.food && isBagPlace(i.place));
    const known = this.kin.some((k) => k.species === species);
    const rows = foods
      .map((i) => {
        const fav = known && i.def === def.favourite;
        return `<button type="button" class="btn small treat ${fav ? "fav" : ""}" data-item="${i.id}">${ITEMS[i.def]!.icon} ${ITEMS[i.def]!.name} ×${i.qty}${fav ? " 💛" : ""}</button>`;
      })
      .join("");
    this.offer.innerHTML = `<div class="head"><h2>🐾 ${def.name}</h2><button type="button" class="close" aria-label="Close">✕</button></div>
      <p class="note">${RARITY_STARS[def.rarity]} · ${def.blurb}<br>Offer a treat from your bag. Stand still — rushing up scares it.${known ? ` It loves <b>${ITEMS[def.favourite]?.name ?? def.favourite}</b>.` : ""}</p>
      <div class="treats">${rows || '<em>You have no food to offer. Berries, apples, carrots, fish or meat all work.</em>'}</div>`;
    this.offer.hidden = false;
    audio.play("open", { volume: 0.3 });
    this.offer.querySelector(".close")!.addEventListener("click", () => this.closeOffer());
    this.offer.querySelectorAll<HTMLButtonElement>("[data-item]").forEach((b) =>
      b.addEventListener("click", () => {
        audio.play("click", { volume: 0.5 });
        this.room.send("befriend", { wild: wildId, item: b.dataset.item! });
        this.offer.querySelectorAll("button").forEach((x) => ((x as HTMLButtonElement).disabled = true));
      }),
    );
  }

  closeOffer() {
    this.offer.hidden = true;
  }

  private render() {
    const tabs = `<div class="tabs"><button type="button" class="btn small ${this.tab === "mine" ? "on" : ""}" data-tab="mine">My Wildkin (${this.kin.length}/${this.max})</button>
      <button type="button" class="btn small ${this.tab === "journal" ? "on" : ""}" data-tab="journal">Journal (${new Set(this.kin.map((k) => k.species)).size}/${KIN_SPECIES.length})</button></div>`;
    const body = this.tab === "mine" ? this.renderMine() : this.renderJournal();
    this.panel.innerHTML = `<div class="head"><h2>🐾 Wildkin</h2><button type="button" class="close" aria-label="Close">✕</button></div>${tabs}${body}`;
    this.panel.querySelector(".close")!.addEventListener("click", () => this.close());
    this.panel.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((b) =>
      b.addEventListener("click", () => {
        this.tab = b.dataset.tab as "mine" | "journal";
        this.render();
      }),
    );
    this.panel.querySelectorAll<HTMLButtonElement>("[data-follow]").forEach((b) =>
      b.addEventListener("click", () => {
        audio.play("click", { volume: 0.5 });
        this.room.send("kinCompanion", { id: b.dataset.follow === this.companion ? "" : b.dataset.follow! });
      }),
    );
    this.panel.querySelectorAll<HTMLButtonElement>("[data-rename]").forEach((b) =>
      b.addEventListener("click", () => {
        const k = this.kin.find((x) => x.id === b.dataset.rename);
        const name = window.prompt("A new name (3–16 letters):", k?.name ?? "");
        if (name && name.trim()) this.room.send("kinRename", { id: b.dataset.rename!, name: name.trim().slice(0, 16) });
      }),
    );
    this.panel.querySelectorAll<HTMLButtonElement>("[data-release]").forEach((b) =>
      b.addEventListener("click", () => {
        const k = this.kin.find((x) => x.id === b.dataset.release);
        if (k && window.confirm(`Release ${k.name} back to the wild? This can't be undone.`)) this.room.send("kinRelease", { id: k.id });
      }),
    );
  }

  private renderMine(): string {
    if (!this.kin.length)
      return `<p class="note">No Wildkin yet. Peaceful creatures roam the meadows, woods, marsh, mountains, coast and ruins. Walk up slowly, stand still, and offer a treat from your bag — each one has a favourite food.</p>`;
    const sorted = [...this.kin].sort((a, b) => (a.id === this.companion ? -1 : b.id === this.companion ? 1 : b.level - a.level));
    return `<ul class="kin-list">${sorted
      .map((k) => {
        if (!isKinSpecies(k.species)) return "";
        const def = KIN[k.species];
        const following = k.id === this.companion;
        const next = k.level >= KIN_LEVEL_MAX ? "max level" : `${k.xp}/${kinXpToNext(k.level)} xp`;
        const grows = "mount" in def ? (k.level >= MOUNT_LEVEL ? ` · rideable as ${MOUNTS[def.mount].name}` : ` · rideable at level ${MOUNT_LEVEL}`) : "";
        return `<li class="${following ? "following" : ""}"><span class="dot" style="--c:${hex(def.colour)};--c2:${hex(def.colour2)}"></span>
          <span class="info"><b>${k.name}</b> <small>${def.name} · Lv ${k.level} · ${next}${grows}</small><small>${traitText(def.trait, k.level)}</small></span>
          <span class="acts"><button type="button" class="btn small" data-follow="${k.id}">${following ? "Following ✓" : "Follow me"}</button>
          <button type="button" class="btn small" data-rename="${k.id}" aria-label="Rename">✏️</button>
          <button type="button" class="btn small" data-release="${k.id}" aria-label="Release">🕊️</button></span></li>`;
      })
      .join("")}</ul>`;
  }

  private renderJournal(): string {
    const have = new Map<string, number>();
    for (const k of this.kin) have.set(k.species, Math.max(have.get(k.species) ?? 0, k.level));
    return `<div class="journal">${KIN_SPECIES.map((s: KinSpecies) => {
      const def = KIN[s];
      const level = have.get(s);
      const seen = this.seen.has(s) || level !== undefined;
      if (!seen) return `<div class="page unseen"><span class="dot" style="--c:#2b2b2b;--c2:#444"></span><b>???</b><small>${RARITY_STARS[def.rarity]}</small></div>`;
      return `<div class="page ${level !== undefined ? "friend" : "seen"}"><span class="dot" style="--c:${hex(def.colour)};--c2:${hex(def.colour2)}"></span>
        <b>${def.name}</b><small>${RARITY_STARS[def.rarity]} · ${def.habitat}</small>
        <small>${level !== undefined ? `💛 Befriended (best Lv ${level}) · loves ${ITEMS[def.favourite]?.name ?? def.favourite}` : "Seen — not befriended yet"}</small></div>`;
    }).join("")}</div>`;
  }
}
