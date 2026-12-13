import type { Room } from "@colyseus/sdk";
import { whenClear } from "./whenClear";
import {
  BOND_ICONS, BOND_NAMES, MARRY_FRIEND_DAYS, PLAYER_WEDDING_FEE, type BondKind, type FriendsView,
  COURT_HEARTS, ITEMS, MAX_HEARTS, PROPOSE_HEARTS, WEDDING_FEE, isBagPlace, isGiftableId, isSuitorId,
  type GiftTaste, type HeartsView, type ItemView, type RomanceAct, type VillagerHearts,
} from "@talesreach/shared";
import { audio } from "../audio";
import { FAMILY_REFUSALS, FamilyUi } from "./familyTab";

interface Host {
  toast(text: string): void;
  bag(): ItemView[];
  /** Hearts over a villager's head and the like (the scene draws them). */
  reaction(npc: string, taste: GiftTaste): void;
  /** The character sheet image, for children's portraits (task 3.7c). */
  sheet(): CanvasImageSource | null;
}

/** Friendly words for refusals. */
const REFUSALS: Record<string, string> = {
  "gifted today": "You've already given them something today — try again tomorrow.",
  "adults only": "Courting, marriage and adoption are for adult accounts. Friendship is for everyone!",
  "already courting": "You're already courting someone (or married).",
  "not close enough": "You need to be closer friends first.",
  "needs a home": "You'll need a home of your own before you propose — see the Hearthside Ward.",
  "needs a ring": "You'll need a silver ring to propose. Gareth sells them at the smithy.",
  "not engaged": "You're not engaged to them.",
  "not courting": "You need to be courting them first.",
  "not married": "You're not married to them.",
  "not courtable": "They're not someone you can court — but you can still be friends.",
  "spoken for": "They're already spoken for — walking out with (or married to) someone else.",
  "can't give that": "They can't take a gift from you.",
  // Friends and bonds between players (task 3.7b).
  "already friends": "You're already friends.",
  "friends full": "Your friends list is full.",
  "not friends": "Become friends first.",
  "has bond": "You already share a bond.",
  "age groups": "Best friends and sworn siblings are for players of the same age group.",
  "too soon": `You need to have been friends for ${MARRY_FRIEND_DAYS} days first.`,
  "already married": "One of you is already married (or engaged).",
  "go to the chapel": "Stand together beside Sister Ama at the chapel to marry.",
  "married": "End the marriage first.",
  "no bond": "You don't share a bond.",
  ...FAMILY_REFUSALS,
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
  private friends: FriendsView | null = null;
  private tab: "villagers" | "friends" | "family" = "villagers";
  private readonly family: FamilyUi;
  private open = false;
  private readonly chip: HTMLElement;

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
    this.chip = document.createElement("span");
    this.chip.className = "together-chip";
    this.chip.hidden = true;
    root.append(this.button, this.panel, this.picker, this.chip);
    this.family = new FamilyUi(root, room, {
      toast: (t) => host.toast(t),
      banner: (t, x, c) => this.banner(t, x, c),
      sheet: () => host.sheet(),
      rerender: () => {
        if (this.open && this.tab === "family") this.render();
      },
      openFamily: () => {
        this.tab = "family";
        if (!this.open) this.toggle();
        else this.render();
      },
    });

    // Friends and bonds between players (task 3.7b).
    room.onMessage("friends", (v: FriendsView) => {
      this.friends = v;
      if (this.open && this.tab === "friends") this.render();
    });
    room.onMessage("friendInvite", (m: { pid: string; name: string }) =>
      this.invite(`🤝 <b>${esc(m.name)}</b> would like to be friends.`, (yes) => this.room.send("friendRespond", { pid: m.pid, accept: yes })),
    );
    room.onMessage("bondInvite", (m: { pid: string; name: string; kind: BondKind }) => {
      const text =
        m.kind === "married"
          ? `💍 <b>${esc(m.name)}</b> kneels and asks: will you marry me?`
          : `${BOND_ICONS[m.kind]} <b>${esc(m.name)}</b> asks you to be ${m.kind === "best" ? "best friends" : "sworn siblings"}.`;
      this.invite(text, (yes) => this.room.send("bondRespond", { pid: m.pid, accept: yes }), m.kind === "married" ? "I do 💍" : "Yes!");
    });
    room.onMessage("bondEvent", (m: { kind: string; name: string; items?: number; coins?: number }) => {
      if (m.kind === "friend") host.toast(`🤝 You and ${m.name} are now friends!`);
      else if (m.kind === "best" || m.kind === "sibling") this.banner(`${BOND_ICONS[m.kind]} ${BOND_NAMES[m.kind]}`, `You and ${m.name} — ${m.kind === "best" ? "best friends, for good." : "sworn siblings, through thick and thin."}`, "");
      else if (m.kind === "end:married") this.banner("💔 Parted ways", `You and ${m.name} are no longer married. The cottage stays with its owner; the barrel and strongbox were split evenly${m.items ? ` (${m.items} things went to the Trading Post parcels)` : ""}.`, "sad");
      else if (m.kind.startsWith("end:")) host.toast(`You and ${m.name} ended your bond.`);
      audio.play(m.kind.startsWith("end:") ? "close" : "jingleQuest", { volume: 0.45 });
    });
    room.onMessage("together", (m: { bonus: number }) => {
      const on = m.bonus > 1;
      this.chip.hidden = !on;
      if (on) {
        this.chip.textContent = `💞 Together +${Math.round((m.bonus - 1) * 100)}%`;
        this.chip.title = "Near your spouse (or best friend / sworn sibling): your skills improve a little faster.";
      }
    });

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
    // A friend pressed a little gift on you (society opinions: they like you).
    room.onMessage("friendGift", (m: { npc: string; name: string; def: string; text: string }) => {
      const it = ITEMS[m.def];
      host.toast(`🎁 ${m.name}: “${m.text}” — you got ${it?.icon ?? ""} ${it?.name ?? m.def}.`);
      audio.play("jingleQuest", { volume: 0.4 });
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
        if (this.family.escape()) return;
        if (!this.picker.hidden) this.closePicker();
        else if (this.open) this.toggle();
      }
    });
    room.send("heartsInfo", {});
    room.send("friendsInfo", {});
    room.send("familyInfo", {});
  }

  /** Are we friends (the player menu asks)? */
  isFriend(pid: string): boolean {
    return !!this.friends?.friends.some((f) => f.pid === pid);
  }

  private invite(html: string, answer: (yes: boolean) => void, yesLabel = "Yes!") {
    const box = document.createElement("div");
    box.className = "invite panel bond-invite";
    box.innerHTML = `<p>${html}</p><div class="row"><button class="btn" type="button" data-a="no">Not now</button><button class="btn" type="button" data-a="yes">${esc(yesLabel)}</button></div>`;
    this.root.append(box);
    audio.play("jingleQuest", { volume: 0.4 });
    const done = (yes: boolean) => {
      answer(yes);
      box.remove();
    };
    box.querySelector('[data-a="yes"]')!.addEventListener("click", () => done(true));
    box.querySelector('[data-a="no"]')!.addEventListener("click", () => done(false));
    setTimeout(() => box.isConnected && box.remove(), 55_000);
  }
  /** My spouse's villager id (the scene draws them at home). */
  spouse(): string {
    return this.view?.spouse?.id ?? "";
  }

  private nameOf(npc: string) {
    const known = this.view?.villagers.find((v) => v.id === npc)?.name;
    if (known) return known;
    const npcs = (this.room.state as { npcs?: { get(id: string): { name?: string } | undefined } } | undefined)?.npcs;
    return npcs?.get(npc)?.name ?? "They";
  }

  /** A dialog choice: `gift:<npc>` or `romance:<act>:<npc>`. True if it was ours. */
  choose(id: string): boolean {
    if (this.family.choose(id)) return true;
    if (id.startsWith("gift:")) {
      const npc = id.slice(5);
      if (isGiftableId(npc)) this.openPicker(npc);
      return true;
    }
    const m = /^romance:(court|propose|wed|divorce):([a-z_0-9]+)$/.exec(id);
    if (!m) return false;
    const act = m[1] as RomanceAct;
    const npc = m[2]!;
    if (!isSuitorId(npc)) return true;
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
      this.room.send("friendsInfo", {});
      this.room.send("familyInfo", {});
      this.render();
      this.panel.animate([{ opacity: 0, transform: "translateY(-8px)" }, { opacity: 1, transform: "none" }], { duration: 180, easing: "ease-out" });
    }
  }

  private render() {
    const v = this.view;
    const head = `<div class="head"><h2>💞 Friends &amp; family</h2><button type="button" class="close" aria-label="Close">✕</button></div>
      <div class="tabs" role="tablist"><button type="button" role="tab" class="tab${this.tab === "villagers" ? " on" : ""}" data-tab="villagers">🏘️ Villagers</button><button type="button" role="tab" class="tab${this.tab === "friends" ? " on" : ""}" data-tab="friends">🧑‍🤝‍🧑 Players</button><button type="button" role="tab" class="tab${this.tab === "family" ? " on" : ""}" data-tab="family">🏡 Family</button></div>`;
    if (this.tab === "family") {
      this.panel.innerHTML = `${head}${this.family.html()}`;
      this.family.hook(this.panel);
    } else if (this.tab === "friends") {
      this.panel.innerHTML = `${head}${this.friendsHtml()}`;
      this.hookFriends();
    } else if (!v) {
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
    this.panel.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((b) =>
      b.addEventListener("click", () => {
        this.tab = b.dataset.tab as "villagers" | "friends" | "family";
        audio.play("page", { volume: 0.4 });
        this.render();
      }),
    );
  }

  private friendsHtml(): string {
    const f = this.friends;
    if (!f) return `<p class="note">Looking for your friends…</p>`;
    const adult = this.view?.adult ?? false;
    const help = `Tap a player in the world and choose “➕ Add friend”. Friends can become ⭐ best friends or 🤝 sworn siblings${adult ? `; after ${MARRY_FRIEND_DAYS} days, two adults can marry — stand together beside Sister Ama at the chapel and propose (${PLAYER_WEDDING_FEE} coins). Married players share a cottage and its barrel, and practise faster together` : ""}.`;
    const rows = [...f.friends]
      .sort((a, b) => Number(b.online) - Number(a.online) || Number(!!b.bond) - Number(!!a.bond) || b.days - a.days)
      .map((x) => {
        const acts: string[] = [];
        if (x.can.includes("best")) acts.push(`<button class="btn small" data-bond="best" data-pid="${x.pid}" data-name="${esc(x.name)}">⭐ Best friends</button>`);
        if (x.can.includes("sibling")) acts.push(`<button class="btn small" data-bond="sibling" data-pid="${x.pid}" data-name="${esc(x.name)}">🤝 Sworn siblings</button>`);
        if (x.can.includes("married")) acts.push(`<button class="btn small" data-bond="married" data-pid="${x.pid}" data-name="${esc(x.name)}">💍 Propose</button>`);
        if (x.bond) acts.push(`<button class="btn small danger" data-end="${x.pid}" data-name="${esc(x.name)}" data-kind="${x.bond}">${x.bond === "married" ? "💔 Divorce" : "End bond"}</button>`);
        else acts.push(`<button class="btn small danger" data-remove="${x.pid}" data-name="${esc(x.name)}">Remove</button>`);
        return `<li class="${x.online ? "on" : "off"}${x.bond ? ` bond-${x.bond}` : ""}"><span class="dot"></span><b>${esc(x.name)}</b>
          ${x.bond ? `<span class="chip">${BOND_ICONS[x.bond]} ${BOND_NAMES[x.bond]}</span>` : ""} <span class="note">friends ${x.days} day${x.days === 1 ? "" : "s"}</span>
          <span class="acts">${acts.join("")}</span></li>`;
      })
      .join("");
    return `<p class="note">${help}</p><p class="note">${f.friends.length}/${f.max} friends</p><ul class="friends">${rows || "<li class='note'>No friends yet — go say hello to someone!</li>"}</ul>`;
  }

  private hookFriends() {
    this.panel.querySelectorAll<HTMLButtonElement>("[data-bond]").forEach((b) =>
      b.addEventListener("click", () => {
        const kind = b.dataset.bond as BondKind;
        if (kind === "married" && !confirm(`Propose to ${b.dataset.name}? You both need to stand beside Sister Ama at the chapel; the wedding costs you ${PLAYER_WEDDING_FEE} coins if they say yes.`)) return;
        this.room.send("bondRequest", { pid: b.dataset.pid!, kind });
        audio.play("click", { volume: 0.5 });
      }),
    );
    this.panel.querySelectorAll<HTMLButtonElement>("[data-end]").forEach((b) =>
      b.addEventListener("click", () => {
        const married = b.dataset.kind === "married";
        if (!confirm(married ? `Divorce ${b.dataset.name}? Each cottage stays with its owner; the barrel and strongbox are split evenly.` : `End your bond with ${b.dataset.name}? You'll still be friends.`)) return;
        this.room.send("bondEnd", { pid: b.dataset.end! });
      }),
    );
    this.panel.querySelectorAll<HTMLButtonElement>("[data-remove]").forEach((b) =>
      b.addEventListener("click", () => {
        if (!confirm(`Remove ${b.dataset.name} from your friends?`)) return;
        this.room.send("friendRemove", { pid: b.dataset.remove! });
      }),
    );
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
    whenClear(() => this.showBanner(title, text, cls));
  }

  private showBanner(title: string, text: string, cls: string) {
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
