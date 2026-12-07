/**
 * Task 5.3: the CrazyGames version. Only a portal build (VITE_PORTAL=crazygames, see
 * `npm run build:crazygames`) loads the CrazyGames SDK; the main site never shows ads.
 * Rewarded videos are opt-in (the player presses a button) and give cosmetics only.
 */
interface CrazySdk {
  init(): Promise<void>;
  environment: "local" | "crazygames" | "disabled";
  ad: { requestAd(kind: "rewarded" | "midgame", cb: { adStarted?(): void; adFinished?(): void; adError?(e: unknown): void }): void };
  game: { gameplayStart(): void; gameplayStop(): void; loadingStart(): void; loadingStop(): void };
}
declare global {
  interface Window {
    CrazyGames?: { SDK: CrazySdk };
  }
}

const SDK_URL = "https://sdk.crazygames.com/crazygames-sdk-v3.js";
let sdk: CrazySdk | null = null;

/** Where art, maps and sound live: the site root, or beside the page in the portal build. */
export const ASSET_BASE: string = import.meta.env.VITE_PORTAL === "crazygames" ? "./" : "/";

/** Is this the portal build? */
export function isPortal(): boolean {
  return import.meta.env.VITE_PORTAL === "crazygames";
}

/** Is the portal's SDK ready (so the rewarded-video button may show)? */
export function adsAvailable(): boolean {
  return !!sdk && sdk.environment !== "disabled";
}

/** Load and start the SDK (portal build only). Never blocks the game for long or fails it. */
export async function initPortal(): Promise<void> {
  if (!isPortal() || typeof document === "undefined") return;
  try {
    await new Promise<void>((resolve, reject) => {
      const s = document.createElement("script");
      s.src = SDK_URL;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error("sdk"));
      document.head.append(s);
      setTimeout(() => reject(new Error("timeout")), 8000);
    });
    const found = window.CrazyGames?.SDK;
    if (!found) return;
    await found.init();
    sdk = found;
    sdk.game.loadingStart();
  } catch {
    sdk = null; // play on without ads
  }
}

/** The world is loaded and the player is playing. */
export function gameplayStart() {
  try {
    sdk?.game.loadingStop();
    sdk?.game.gameplayStart();
  } catch {
    /* ignore */
  }
}

/**
 * Show a rewarded video. Resolves true only if it played to the end. Sound is muted meanwhile.
 */
export function rewardedAd(mute: (on: boolean) => void): Promise<boolean> {
  return new Promise((resolve) => {
    if (!sdk) return resolve(false);
    let done = false;
    const end = (ok: boolean) => {
      if (done) return;
      done = true;
      mute(false);
      try {
        sdk?.game.gameplayStart();
      } catch {
        /* ignore */
      }
      resolve(ok);
    };
    try {
      sdk.game.gameplayStop();
      sdk.ad.requestAd("rewarded", {
        adStarted: () => mute(true),
        adFinished: () => end(true),
        adError: () => end(false),
      });
    } catch {
      end(false);
    }
  });
}
