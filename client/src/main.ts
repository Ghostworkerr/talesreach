import Phaser from "phaser";
import { DPR, canvasSize } from "./display";
import "./ui/ui.css";
import { mountSettings } from "./ui/settings";
import { audio } from "./audio";
import { UIScene } from "./scenes/UIScene";
import { WorldScene } from "./scenes/WorldScene";
import { ASSET_BASE, initPortal, isPortal } from "./portal";
import { initLang } from "./i18n";
import { chooseRegion } from "./net";

// Task 5.3: the player's language and the nearest world server, before the first screen.
// (The portal SDK loads alongside and never holds the game up.)
void initPortal();
await Promise.all([initLang(), chooseRegion()]);

const size = canvasSize();
const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: "game",
  backgroundColor: "#1b1611",
  // Draw at the screen's real density, then show at CSS size: sharp on phones.
  scale: {
    mode: Phaser.Scale.NONE,
    width: size.width,
    height: size.height,
    zoom: 1 / DPR,
  },
  pixelArt: true,
  roundPixels: true,
  // The game lives at /play/; art, sound and maps are served from the site root.
  loader: { baseURL: ASSET_BASE },
  scene: [WorldScene, UIScene],
});

const uiRoot = document.getElementById("ui");
if (uiRoot) mountSettings(uiRoot);

window.addEventListener("resize", () => {
  const s = canvasSize();
  game.scale.resize(s.width, s.height);
});

// Installable app + faster repeat visits (production only; the dev server reloads too often for caching).
if (import.meta.env.PROD && !isPortal() && "serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => undefined);
}

// Development only: lets automated checks drive the game. Stripped from production builds.
if (import.meta.env.DEV) {
  Object.assign(window as object, { __talesreachGame: game, __talesreachAudio: audio });
}
