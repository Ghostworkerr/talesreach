import type { Room } from "@colyseus/sdk";
import { AD_REWARDS_PER_DAY, EMOTE_ICONS, EMOTE_IDS, isCosmetic, type CosmeticsView, type EmoteId } from "@talesreach/shared";
import { audio } from "../audio";
import { t } from "../i18n";
import { adsAvailable, rewardedAd } from "../portal";
import type { LangKey } from "../lang/en";

interface Host {
  toast(text: string): void;
}

const REFUSALS: Record<string, LangKey> = {
  "emote locked": "emote.locked",
  "ad limit": "ad.limit",
  "ads all": "ad.all",
  "ads minor": "ad.minor",
};

/**
 * The 😀 emote strip (task 5.3, key J): wave, laugh, cheer, bow for everyone, plus cosmetic emotes
 * (fireworks, balloons…) unlocked on game portals by opt-in rewarded videos. Cosmetic only.
 */
export class EmotePanel {
  private readonly button: HTMLButtonElement;
  private readonly panel: HTMLElement;
  private view: CosmeticsView = { unlocked: [], adsLeft: 0, adsOk: false };
  private open = false;
  private watching = false;

  constructor(
    root: HTMLElement,
    private readonly room: Room,
    private readonly host: Host,
  ) {
    this.button = document.createElement("button");
    this.button.type = "button";
    this.button.className = "btn square icon-btn emote-btn";
    this.button.textContent = "😀";
    this.button.setAttribute("aria-label", t("emote.button"));
    this.button.title = t("emote.button");
    this.button.addEventListener("click", () => this.toggle());
    this.panel = document.createElement("div");
    this.panel.className = "panel emote-panel";
    this.panel.setAttribute("role", "dialog");
    this.panel.setAttribute("aria-label", t("emote.title"));
    this.panel.hidden = true;
    root.append(this.button, this.panel);

    room.onMessage("cosmetics", (v: CosmeticsView) => {
      this.view = v;
      if (this.open) this.render();
    });
    room.onMessage("adReward", (m: { id: EmoteId }) => {
      audio.play("jingleQuest", { volume: 0.55 });
      host.toast(t("ad.thanks", { name: `${EMOTE_ICONS[m.id]} ${t(`emote.${m.id}` as LangKey)}` }));
      this.room.send("emote", { id: m.id });
    });
    room.onMessage("rejected", (m: { reason: string }) => {
      const key = REFUSALS[m.reason];
      if (key) host.toast(t(key));
    });
    this.panel.addEventListener("click", (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>("[data-emote],[data-ad]");
      if (!el) return;
      if (el.dataset.ad !== undefined) return void this.watch();
      const id = el.dataset.emote as EmoteId;
      if (el.classList.contains("locked")) {
        host.toast(t("emote.locked"));
        audio.play("error", { volume: 0.4 });
        return;
      }
      el.animate([{ transform: "scale(1.3)" }, { transform: "scale(1)" }], { duration: 200 });
      this.room.send("emote", { id });
      this.toggle();
    });
    document.addEventListener("keydown", (e) => {
      const a = document.activeElement;
      if (a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA")) return;
      if (e.key === "j" || e.key === "J") this.toggle();
      if (e.key === "Escape" && this.open) this.toggle();
    });
  }

  private toggle() {
    this.open = !this.open;
    this.panel.hidden = !this.open;
    audio.play(this.open ? "open" : "close", { volume: 0.4 });
    if (this.open) {
      this.room.send("cosmetics", {});
      this.render();
      this.panel.animate([{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: 160, easing: "ease-out" });
    }
  }

  private render() {
    const v = this.view;
    const cells = EMOTE_IDS.map((id) => {
      const locked = isCosmetic(id) && !v.unlocked.includes(id);
      const name = t(`emote.${id}` as LangKey);
      return `<button type="button" class="emote${locked ? " locked" : ""}" data-emote="${id}" title="${name}" aria-label="${name}">${EMOTE_ICONS[id]}${locked ? `<span class="lock">🔒</span>` : ""}<small>${name}</small></button>`;
    }).join("");
    let ads = "";
    if (adsAvailable() && v.adsOk && v.unlocked.length < 5) {
      ads = `<div class="ad-box"><b>${t("ad.title")}</b><p class="note">${t("ad.note", { max: AD_REWARDS_PER_DAY })}</p>
        ${v.adsLeft > 0 ? `<button type="button" class="btn small" data-ad ${this.watching ? "disabled" : ""}>${this.watching ? t("ad.loading") : `🎬 ${t("ad.watch")}`} (${v.adsLeft})</button>` : `<p class="note">${t("ad.limit")}</p>`}</div>`;
    }
    this.panel.innerHTML = `<div class="grid">${cells}</div>${ads}`;
  }

  /** Opt-in: the player pressed the button. Only a finished video asks the server for the reward. */
  private async watch() {
    if (this.watching) return;
    this.watching = true;
    this.render();
    const was = audio.settings.muted;
    const ok = await rewardedAd((on) => audio.set({ muted: on ? true : was }));
    this.watching = false;
    if (ok) this.room.send("adReward", {});
    else this.host.toast(t("ad.none"));
    this.render();
  }
}
