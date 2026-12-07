// Places the waystones (owner request: way points at key places) on the maps: for each one, the
// nearest free spot to the wanted tile with a free tile below it for arriving. Adds the point
// "waystone_<id>" (type "waystone", solid) and "waystone_<id>_arrive" (type "arrival").
// Safe to run again. Run after the map builders and before build-chunks.mjs (npm run maps).
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MAPS = resolve(dirname(fileURLToPath(import.meta.url)), "../../assets/maps");
// Keep in step with WAYSTONES in shared/src/waystones.ts.
const STONES = [
  { point: "waystone_crossroads", map: "crossroads", x: 68, y: 78 },
  { point: "waystone_oldoak", map: "crossroads", x: 66, y: 24 },
  { point: "waystone_millbrook", map: "millbrook", x: 48, y: 49 },
  { point: "waystone_ward", map: "ward", x: 25, y: 37 },
  { point: "waystone_greyspire", map: "highpass", x: 36, y: 62 },
  { point: "waystone_saltcove", map: "saltcove", x: 52, y: 34 },
];

for (const map of new Set(STONES.map((s) => s.map))) {
  const path = resolve(MAPS, `${map}.tmj`);
  const tmj = JSON.parse(readFileSync(path, "utf8"));
  const W = tmj.width;
  const collision = tmj.layers.find((l) => l.name === "Collision").data;
  const objects = tmj.layers.find((l) => l.type === "objectgroup");
  objects.objects = objects.objects.filter((o) => !/^waystone_/.test(o.name ?? ""));
  const solidGid = collision.find((g) => g) ?? 757;
  const doors = objects.objects.filter((o) => o.type === "door");
  const points = objects.objects.filter((o) => o.point);
  const free = (x, y) =>
    x > 1 && y > 1 && x < W - 2 && y < tmj.height - 2 && !collision[y * W + x] &&
    !doors.some((d) => x * 16 + 8 >= d.x && x * 16 + 8 < d.x + d.width && y * 16 + 8 >= d.y && y * 16 + 8 < d.y + d.height) &&
    !points.some((p) => Math.abs(p.x - (x * 16 + 8)) < 16 && Math.abs(p.y - (y * 16 + 8)) < 16);
  let nextId = Math.max(0, ...tmj.layers.flatMap((l) => (l.objects ?? []).map((o) => o.id))) + 1;
  for (const s of STONES.filter((s) => s.map === map)) {
    let spot = null;
    for (let r = 0; r < 12 && !spot; r++) {
      for (let dy = -r; dy <= r && !spot; dy++) for (let dx = -r; dx <= r && !spot; dx++) {
        const x = s.x + dx, y = s.y + dy;
        if (free(x, y) && free(x, y + 1) && free(x, y + 2)) spot = { x, y };
      }
    }
    if (!spot) throw new Error(`no room for ${s.point}`);
    collision[spot.y * W + spot.x] = solidGid;
    objects.objects.push({ id: nextId++, name: s.point, type: "waystone", point: true, x: spot.x * 16 + 8, y: spot.y * 16 + 8, rotation: 0, visible: true, width: 0, height: 0 });
    objects.objects.push({ id: nextId++, name: `${s.point}_arrive`, type: "arrival", point: true, x: spot.x * 16 + 8, y: (spot.y + 2) * 16 + 8, rotation: 0, visible: true, width: 0, height: 0 });
    console.log(`${s.point}: ${spot.x},${spot.y}`);
  }
  tmj.nextobjectid = nextId;
  writeFileSync(path, JSON.stringify(tmj));
}
