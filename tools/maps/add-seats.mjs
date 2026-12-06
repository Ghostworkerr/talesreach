// Marks every chair, stool, pew and bed drawn on the maps as a usable seat (owner request:
// "you can't actually sit on them"). Scans the Decor and Furniture layers of every .tmj and adds
// point objects the server and client both read: "seat_s" (sit facing south), "seat_n" (facing
// north), "bed" (lie down; the point is the bed's head). Safe to run again: old seats are replaced.
// Run after the map builders and before build-chunks.mjs (npm run maps does this).
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MAPS = resolve(dirname(fileURLToPath(import.meta.url)), "../../assets/maps");
// Kenney roguelike RPG sheet frame ids (see build-inn.mjs / build-interiors.mjs).
const SEATS = { 190: "seat_s", 360: "seat_s", 191: "seat_n", 72: "bed", 74: "bed" };

for (const file of readdirSync(MAPS).filter((f) => f.endsWith(".tmj"))) {
  const path = resolve(MAPS, file);
  const map = JSON.parse(readFileSync(path, "utf8"));
  const first = map.tilesets.find((t) => t.name === "rpg")?.firstgid ?? 1;
  const objects = map.layers.find((l) => l.type === "objectgroup");
  if (!objects) continue;
  objects.objects = objects.objects.filter((o) => !(o.point && /^(seat|bed)_\d+_\d+$/.test(o.name ?? "")));
  let nextId = Math.max(0, ...map.layers.flatMap((l) => (l.objects ?? []).map((o) => o.id))) + 1;
  let count = 0;
  for (const layer of map.layers.filter((l) => l.type === "tilelayer" && (l.name === "Decor" || l.name === "Furniture"))) {
    layer.data.forEach((gid, i) => {
      const type = gid ? SEATS[gid - first] : undefined;
      if (!type) return;
      const x = i % map.width;
      const y = Math.floor(i / map.width);
      const name = `${type === "bed" ? "bed" : "seat"}_${x}_${y}`;
      objects.objects.push({ id: nextId++, name, type, point: true, x: x * 16 + 8, y: y * 16 + 8, rotation: 0, visible: true, width: 0, height: 0 });
      count++;
    });
  }
  map.nextobjectid = nextId;
  writeFileSync(path, JSON.stringify(map));
  console.log(`${file}: ${count} seats and beds`);
}
