/**
 * Development-only 3D gallery (client/gallery/index.html): shows one fixed scene from
 * tools/art/scenes.json with no server, so the art director can photograph exactly the same
 * views before and after every visual upgrade (`npm run shots`).
 *
 *   /gallery/?scene=inn            one of the scenes in tools/art/scenes.json
 *   window.__galleryReady          true once the world around the camera has been built
 */
import { View3D, type Snapshot } from "./three/view3d";
import { cast, farmThings, kinCast, lifeThings, pickScene } from "./galleryScenes";
import { maybeRecord } from "./galleryRecord";

const scene = pickScene();
const entities = cast(scene);
const snap: Snapshot = {
  map: scene.map,
  entities,
  light: { darkness: scene.dark ?? 0.08, gloom: scene.weather ? 0.3 : 0, weather: scene.weather ?? "clear", wet: scene.weather === "rain" },
  telegraphs: [],
  shots: [],
  fx: [],
  ...(scene.cast === "life" ? lifeThings(scene) : {}),
  ...(scene.cast === "farms" ? farmThings() : {}),
  ...(scene.cast === "wildkin" ? { kin: kinCast(scene) } : {}),
};

const stage = document.getElementById("stage")!;
const view = new View3D(stage, () => snap, { quality: "high", shadows: true, effects: "full", fpsCap: 0 });
view.zoom = scene.zoom ?? 1;
await view.setMap(scene.map);
view.show(true);
document.title = `3D gallery — ${scene.label}`;
// Ready once the chunks around the camera are built and a few frames have drawn.
const started = performance.now();
const check = () => {
  const s = view.stats();
  if ((s.chunks > 0 && performance.now() - started > 2500) || performance.now() - started > 15000) (window as unknown as { __galleryReady: boolean }).__galleryReady = true;
  else setTimeout(check, 200);
};
check();

// Trailer: `&walk=1` strolls you to the right (the camera follows); `&record=N` films it.
if (new URLSearchParams(location.search).has("walk")) {
  const me = entities.find((e) => e.me)!;
  let last = performance.now();
  const step = (t: number) => {
    me.x += (t - last) * 0.06;
    last = t;
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
maybeRecord(() => document.querySelector<HTMLCanvasElement>("canvas.view3d"));
