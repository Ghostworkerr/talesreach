// Art direction (owner request): photograph every 3D gallery scene, so each visual upgrade can be
// scored on exactly the same views. Uses the Edge browser already on the PC (playwright-core).
//   npm run shots -- <out-folder> [scene ids…] [--2d]   (--2d: the 2D view instead)
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";

const out = resolve(process.argv[2] ?? ".art-shots/latest");
const flat = process.argv.includes("--2d");
const only = process.argv.slice(3).filter((a) => a !== "--2d");
// "portrait-<kind>" asks for a close-up of one monster (not in scenes.json; for checking models).
const listed = JSON.parse(readFileSync(new URL("./scenes.json", import.meta.url), "utf8"));
const scenes = [...listed.filter((s) => !only.length || only.includes(s.id)), ...only.filter((id) => id.startsWith("portrait-")).map((id) => ({ id }))];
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
  for (const s of scenes) {
    await page.goto(`http://localhost:${PORT}/${flat ? "gallery2d" : "gallery"}/?scene=${s.id}`);
    await page.waitForFunction(() => window.__galleryReady === true, null, { timeout: 60_000 });
    await page.waitForTimeout(600);
    await page.screenshot({ path: resolve(out, `${s.id}.png`) });
    console.log(`shot ${s.id}`);
  }
  await browser.close();
} finally {
  stop();
}
