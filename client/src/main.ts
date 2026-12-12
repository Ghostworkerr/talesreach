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
import { prefs, startupGraphics } from "./prefs";
import { detectGpu } from "./gpu";


// Task 5.3: the player's language and the nearest world server, before the first screen.
// (The portal SDK loads alongside and never holds the game up.)
void initPortal();
await Promise.all([initLang(), chooseRegion()]);
// 3D upgrade step 5: 3D by default where the device can carry it (the player's own choice wins).
try {
  const change = startupGraphics(prefs.get(), prefs.fresh, detectGpu());
  if (Object.keys(change).length) prefs.set(change);
} catch {
  /* keep what we have */
}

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
  fps: { limit: prefs.get().fpsCap },
  scene: [WorldScene, UIScene],
});

// 3D upgrade step 4: "Reduced effects" turns every screen shake and flash off, wherever it comes from.
{
  const cam = Phaser.Cameras.Scene2D.Camera.prototype as unknown as Record<"shake" | "flash", (...a: unknown[]) => unknown>;
  for (const name of ["shake", "flash"] as const) {
    const original = cam[name]!;
    cam[name] = function (this: unknown, ...args: unknown[]) {
      return prefs.get().effects === "reduced" ? this : original.apply(this, args);
    };
  }
}
// The frame-rate cap changes without a reload.
prefs.onChange((p) => {
  const loop = game.loop as unknown as { fpsLimit: number; hasFpsLimit: boolean; _limitRate: number; callback: (t: number, d: number) => void; stop(): void; start(cb: (t: number, d: number) => void): void };
  if (loop.fpsLimit === p.fpsCap) return;
  loop.stop();
  loop.fpsLimit = p.fpsCap;
  loop.hasFpsLimit = p.fpsCap > 0;
  loop._limitRate = p.fpsCap > 0 ? 1000 / p.fpsCap : 0;
  loop.start(loop.callback);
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
