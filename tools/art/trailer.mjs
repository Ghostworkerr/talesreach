// The homepage trailer (owner request): films short clips of the dev-only 3D and 2D galleries
// (real game drawing code, no server) and writes them to web/video/ with their captions.
//   node tools/art/trailer.mjs
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";

const CLIPS = [
  { view: "3d", scene: "inn-front", walk: true, caption: "Step out of the Crossroads Inn — in full 3D…" },
  { view: "2d", scene: "inn-front", walk: true, caption: "…or classic 2D pixel art. Switch any time." },
  { view: "3d", scene: "inn", caption: "Warm fires, cold ale, a bard who takes requests" },
  { view: "3d", scene: "life", caption: "Chop, gather, fish, farm, chat, camp" },
  { view: "2d", scene: "farms", caption: "Rent a plot and grow your own crops" },
  { view: "3d", scene: "millbrook", walk: true, caption: "Villages full of people living their lives" },
  { view: "3d", scene: "monsters-big", caption: "Real-time action combat against fearsome beasts" },
  { view: "2d", scene: "monsters-small", caption: "Goblins, wolves, trolls and worse" },
  { view: "3d", scene: "saltcove", caption: "Sail to Saltcove's shores" },
  { view: "3d", scene: "greyspire", caption: "Brave the snows of Greyspire Pass" },
  { view: "3d", scene: "ruins-night", caption: "Explore the Ashen Ruins… if you dare" },
  { view: "2d", scene: "millbrook-night", caption: "Day turns to night. Seasons change. Your tale is yours." },
];
const SECONDS = 4;
const out = resolve("web/video");
mkdirSync(out, { recursive: true });
const PORT = 5199;
const vite = spawn(process.platform === "win32" ? "npx.cmd" : "npx", ["vite", "--port", String(PORT), "--strictPort"], {
  cwd: new URL("../../client/", import.meta.url),
  shell: process.platform === "win32",
  stdio: "ignore",
});
const stop = () => {
  try {
    if (process.platform === "win32") spawn("taskkill", ["/pid", String(vite.pid), "/T", "/F"], { stdio: "ignore" });
    else vite.kill();
  } catch {
    /* already gone */
  }
};
try {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`http://localhost:${PORT}/gallery/`)).ok) break;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  const browser = await chromium.launch({ channel: "msedge", args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on("pageerror", (e) => console.log("page error:", e.message));
  const list = [];
  for (const [i, c] of CLIPS.entries()) {
    const file = `clip-${String(i + 1).padStart(2, "0")}.webm`;
    await page.goto(`http://localhost:${PORT}/${c.view === "2d" ? "gallery2d" : "gallery"}/?scene=${c.scene}&record=${SECONDS}${c.walk ? "&walk=1" : ""}`);
    await page.waitForFunction(() => window.__clip || window.__clipError, null, { timeout: 90_000 });
    const b64 = await page.evaluate(() => window.__clip);
    if (!b64) throw new Error(`clip ${c.scene} failed`);
    writeFileSync(resolve(out, file), Buffer.from(b64, "base64"));
    list.push({ src: `/video/${file}`, view: c.view, caption: c.caption });
    console.log(`filmed ${file} (${c.view} ${c.scene}) ${Math.round((b64.length * 0.75) / 1024)} KB`);
  }
  writeFileSync(resolve(out, "trailer.json"), JSON.stringify(list, null, 2) + "\n");
  await browser.close();
} finally {
  stop();
}
