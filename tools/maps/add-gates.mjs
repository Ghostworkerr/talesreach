// The Wayfarer's Gates (docs/WORLDS_AND_KINGDOMS.md): the Crossroads' main road runs off the
// north and south edges of the map into the generated regions beyond. Adds door zones
// "gate_north"/"gate_south" (to r_0_-1 / r_0_1) and arrival points for the way back.
// Keep in step with VALE_GATES in shared/src/world.ts. Safe to run again (npm run maps).
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const path = resolve(dirname(fileURLToPath(import.meta.url)), "../../assets/maps/crossroads.tmj");
const tmj = JSON.parse(readFileSync(path, "utf8"));
const T = 16;
const objects = tmj.layers.find((l) => l.type === "objectgroup");
objects.objects = objects.objects.filter((o) => !/^gate_/.test(o.name ?? ""));
let id = Math.max(0, ...tmj.layers.flatMap((l) => (l.objects ?? []).map((o) => o.id))) + 1;
const prop = (name, value) => ({ name, type: "string", value });
const door = (name, y, to, spot) => ({ id: id++, name, type: "door", x: 62 * T, y: y * T, width: 4 * T, height: T, rotation: 0, visible: true, properties: [prop("to", to), prop("spot", spot)] });
const arrive = (name, y) => ({ id: id++, name, type: "arrival", x: 64 * T, y: y * T + 8, width: 0, height: 0, rotation: 0, visible: true, point: true });
objects.objects.push(
  door("gate_north", 0, "r_0_-1", "from_s"),
  arrive("gate_north_arrive", 3),
  door("gate_south", tmj.height - 1, "r_0_1", "from_n"),
  arrive("gate_south_arrive", tmj.height - 4),
);
tmj.nextobjectid = id;
writeFileSync(path, JSON.stringify(tmj));
console.log("gates added to crossroads.tmj");
