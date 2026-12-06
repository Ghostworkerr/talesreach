import type { Room } from "@colyseus/sdk";
import {
  GUILD_BANNER_COLOURS, GUILD_HALL_PRICE, GUILD_TREASURY_MAX, GUILD_UPGRADES, GUILD_UPGRADE_IDS, ITEMS, OFFICER_DAILY_WITHDRAW, canManageHall, isBagPlace,
  type GuildHallView, type GuildRank, type GuildUpgradeId, type ItemView,
} from "@talesreach/shared";
import { audio } from "../audio";

/** Friendly words for treasury and hall refusals. */
export const HALL_REFUSALS: Record<string, string> = {
  "treasury short": "The guild treasury doesn't have enough coins.",
  "treasury full": `The treasury holds at most ${GUILD_TREASURY_MAX.toLocaleString()} coins.`,
  "daily limit": `Officers can take out at most ${OFFICER_DAILY_WITHDRAW} coins a day.`,
  "has a hall": "Your guild already has a hall.",
  "no hall": "Your guild needs a hall first.",
  "hall closed": "The hall is closed until the upkeep is paid — put coins in the treasury.",
  "has upgrade": "The hall already has that.",
  "guild not empty": "Empty the treasury and the hall chest before the last member leaves.",
};

/** The 🏰 Hall tab of the guild sheet: the treasury, the hall, upgrades, banner and the coin log. */
export function renderHallTab(el: HTMLElement, room: Room, view: GuildHallView | null, rank: GuildRank, myCoins: number) {
  if (!view) {
    el.innerHTML = `<p class="note">Opening the treasury ledger…</p>`;
    return;
  }
  const leader = canManageHall(rank);
  const takeNote =
    rank === "member" ? "Members can put coins in; Officers and the Leader take them out." : rank === "officer" ? `You can take out ${view.canWithdraw} more today.` : "As Leader you can take out any amount.";
  const treasury = `<section class="treasury">
      <div class="purse"><span class="big">🪙 ${view.treasury.toLocaleString()}</span><span class="note">in the guild treasury</span></div>
      <form class="coins-form">
        <input name="coins" type="number" min="1" max="${GUILD_TREASURY_MAX}" inputmode="numeric" placeholder="Coins" aria-label="Coins">
        <button class="btn small" type="submit" data-into="1" ${myCoins > 0 ? "" : "disabled"}>Put in</button>
        ${rank !== "member" ? `<button class="btn small" type="submit" data-into="0" ${view.canWithdraw > 0 ? "" : "disabled"}>Take out</button>` : ""}
      </form>
      <p class="note">${takeNote}</p>
    </section>`;

  let hall: string;
  if (!view.hall) {
    hall = `<section class="hall"><h3>🏰 Guild hall</h3>
      <p class="note">A private hall behind the Guild Hall door at the top of the Hearthside Ward lane — a hearth, your banner, a shared chest, and room for workshops. Bought from the treasury; upkeep is taken each week.</p>
      ${leader ? `<button class="btn buy-hall" type="button" ${view.treasury >= GUILD_HALL_PRICE ? "" : "disabled"}>Buy the hall (🪙 ${GUILD_HALL_PRICE} from the treasury)</button>` : `<p class="note">Your Leader can buy it once the treasury has 🪙 ${GUILD_HALL_PRICE}.</p>`}
    </section>`;
  } else {
    const status = view.dormant
      ? `<p class="dormant">💤 Closed: the upkeep wasn't paid. Put at least 🪙 ${view.upkeep} in the treasury to open it again. Nothing inside is lost.</p>`
      : `<p class="note">Upkeep 🪙 ${view.upkeep} a week · paid until ${new Date(view.paidUntil).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })} · chest ${view.chestSize} spaces.</p>`;
    const ups = GUILD_UPGRADE_IDS.map((id) => {
      const u = GUILD_UPGRADES[id];
      const owned = view.upgrades.includes(id);
      const act = owned
        ? `<span class="owned">✓ Built</span>`
        : leader
          ? `<button class="btn small" type="button" data-up="${id}" ${view.treasury >= u.price && !view.dormant ? "" : "disabled"}>🪙 ${u.price}</button>`
          : `<span class="note">🪙 ${u.price}</span>`;
      return `<li class="${owned ? "owned-row" : ""}"><span class="uicon">${u.icon}</span><span class="utext"><b>${u.name}</b><br><span class="note">${u.blurb}</span></span>${act}</li>`;
    }).join("");
    const swatches = GUILD_BANNER_COLOURS.map(
      (c, i) => `<button type="button" class="swatch${i === view.banner ? " on" : ""}" style="background:${c}" data-colour="${i}" aria-label="Banner colour ${i + 1}" ${leader ? "" : "disabled"}></button>`,
    ).join("");
    hall = `<section class="hall"><h3>🏰 Guild hall</h3>${status}
      <ul class="upgrades">${ups}</ul>
      <div class="banner-row"><span class="note">Banner</span>${swatches}</div>
      <p class="note">Walk through the Guild Hall door at the top of the Hearthside Ward lane. Everyone can put things in the hall chest; Officers and the Leader can take them out.</p>
    </section>`;
  }

  const log = view.log.length
    ? `<ul class="ledger">${view.log
        .map((l) => `<li><span class="who">${esc(l.name || "The hall")}</span> <span class="what">${reasonText(l.reason)}</span> <b class="${l.delta >= 0 ? "plus" : "minus"}">${l.delta >= 0 ? "+" : ""}${l.delta}</b> <span class="note">→ ${l.after} · ${ago(l.at)}</span></li>`)
        .join("")}</ul>`
    : `<p class="note">No coins have moved yet.</p>`;

  el.innerHTML = `${treasury}${hall}<h3>📒 Ledger</h3>${log}`;

  const form = el.querySelector<HTMLFormElement>(".coins-form")!;
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const into = (e as SubmitEvent).submitter?.getAttribute("data-into") !== "0";
    const coins = Math.floor(Number(new FormData(form).get("coins")));
    if (!Number.isFinite(coins) || coins < 1 || coins > GUILD_TREASURY_MAX) return;
    room.send("guildTreasury", { coins, into });
    audio.play("coins", { volume: 0.5 });
    form.reset();
  });
  el.querySelector(".buy-hall")?.addEventListener("click", () => {
    if (!confirm(`Buy a guild hall for ${GUILD_HALL_PRICE} coins from the treasury?`)) return;
    room.send("guildHallBuy", {});
    audio.play("click", { volume: 0.5 });
  });
  el.querySelectorAll<HTMLButtonElement>("[data-up]").forEach((b) =>
    b.addEventListener("click", () => {
      const id = b.dataset.up as GuildUpgradeId;
      if (!confirm(`Build the ${GUILD_UPGRADES[id].name} for ${GUILD_UPGRADES[id].price} coins from the treasury?`)) return;
      room.send("guildUpgrade", { id });
      audio.play("click", { volume: 0.5 });
    }),
  );
  el.querySelectorAll<HTMLButtonElement>("[data-colour]").forEach((b) =>
    b.addEventListener("click", () => {
      room.send("guildBanner", { colour: Number(b.dataset.colour) });
      audio.play("page", { volume: 0.4 });
    }),
  );
}

function reasonText(r: string): string {
  if (r === "deposit") return "put in";
  if (r === "withdraw") return "took out";
  if (r === "hall") return "bought the hall";
  if (r === "upkeep") return "weekly upkeep";
  if (r === "upkeep:reopened") return "upkeep (hall reopened)";
  if (r === "closed") return "hall closed (upkeep unpaid)";
  if (r.startsWith("upgrade:")) return `built the ${GUILD_UPGRADES[r.slice(8) as GuildUpgradeId]?.name ?? "upgrade"}`;
  return esc(r);
}

function ago(at: number): string {
  const m = Math.max(0, Math.round((Date.now() - at) / 60_000));
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
}

/**
 * The hall chest (task 3.6d): a shared chest in the guild hall. Tap your things to put them in;
 * Officers and the Leader can tap the chest's things to take them. The server checks rank and
 * that you're standing at the chest; every move is logged.
 */
export class GuildChestPanel {
  private readonly el: HTMLElement;
  private items: ItemView[] = [];
  private size = 40;
  private canTake = false;

  constructor(
    root: HTMLElement,
    private readonly room: Room,
    private readonly bag: () => ItemView[],
  ) {
    this.el = document.createElement("div");
    this.el.className = "panel chest-panel guild-chest";
    this.el.setAttribute("role", "dialog");
    this.el.setAttribute("aria-label", "Guild chest");
    this.el.hidden = true;
    root.append(this.el);
    room.onMessage("guildChest", (m: { items: ItemView[]; size: number; canTake: boolean }) => {
      this.items = m.items;
      this.size = m.size;
      this.canTake = m.canTake;
      this.render();
    });
    room.onMessage("travel", () => this.close());
  }

  /** The bag changed: redraw if open. */
  refresh() {
    if (!this.el.hidden) this.render();
  }

  close() {
    if (this.el.hidden) return;
    this.el.hidden = true;
    audio.play("close", { volume: 0.4 });
  }

  private render() {
    const bag = this.bag().filter((i) => isBagPlace(i.place));
    const row = (i: ItemView, attr: string, enabled: boolean) => {
      const def = ITEMS[i.def];
      return `<li><button type="button" class="btn slot" ${attr}="${esc(i.id)}" title="${esc(def?.name ?? i.def)}" ${enabled ? "" : "disabled"}><span class="icon">${def?.icon ?? "?"}</span>${i.qty > 1 ? `<b>${i.qty}</b>` : ""}</button></li>`;
    };
    this.el.innerHTML = `<div class="head"><h2>🗃️ Guild chest</h2><button type="button" class="close" aria-label="Close">✕</button></div>
      <p class="note">${this.canTake ? "Tap to move things. Everything shared here belongs to the guild." : "Tap your things to give them to the guild. Officers and the Leader hand things out."}</p>
      <h3>In the chest (${this.items.length}/${this.size})</h3><ul class="slots">${this.items.map((i) => row(i, "data-take", this.canTake)).join("") || "<li class='empty'>Empty</li>"}</ul>
      <h3>Your bags</h3><ul class="slots">${bag.map((i) => row(i, "data-put", true)).join("") || "<li class='empty'>Empty</li>"}</ul>`;
    if (this.el.hidden) {
      this.el.hidden = false;
      audio.play("doorOpen", { volume: 0.25, detune: 500 });
      this.el.animate([{ opacity: 0, transform: "translate(-50%, -46%)" }, { opacity: 1, transform: "translate(-50%, -50%)" }], { duration: 180, easing: "ease-out" });
    }
    this.el.querySelector(".close")!.addEventListener("click", () => this.close());
    this.el.querySelectorAll<HTMLButtonElement>("[data-take]").forEach((b) => b.addEventListener("click", () => this.room.send("guildChestTake", { item: b.dataset.take! })));
    this.el.querySelectorAll<HTMLButtonElement>("[data-put]").forEach((b) => b.addEventListener("click", () => this.room.send("guildChestPut", { item: b.dataset.put! })));
  }
}

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
