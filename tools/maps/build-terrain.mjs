// 3D upgrade, step 1: a floor-height and colour layer for every map, for the 3D view.
//   assets/maps/<name>/terrain.json  — one entry per tile:
//     kind   "." walkable floor · "w" water · "l" lava · "x" invisible barrier ·
//            "r" low obstacle (rock, fence, bush, trunk) · "f" furniture · "W" wall
//     ground the ground's colour (12-bit hex, 3 characters)
//     top    the colour of what stands on it (wall, furniture or decor), "---" if nothing
//     above  the colour of what hangs over it (tree tops, roofs), "---" if nothing
// It is made from the same tiles and the same Collision layer the 2D game and the server use, so
// what is solid in 3D is exactly what is solid on the server. Heights for each kind live in
// shared/src/terrain.ts. Written by build-chunks.mjs (part of `npm run maps`).

const WATER_IDS = [2, 3, 4, 57, 58, 59, 60, 61, 114, 115, 116, 117, 118];
const LAVA_IDS = [751, 752, 753, 808, 809, 810, 865, 866, 867];
const WATER = new Set(WATER_IDS.map((id) => id + 1));
const LAVA = new Set(LAVA_IDS.map((id) => id + 1));

const hex = (c) => (c ? c.slice(0, 3).map((v) => Math.max(0, Math.min(15, Math.round(v / 17))).toString(16)).join("") : "---");

export function terrainOf(tmj, colours) {
  const W = tmj.width;
  const H = tmj.height;
  const layer = (n) => tmj.layers.find((l) => l.name === n && l.type === "tilelayer")?.data ?? [];
  const [ground, walls, decor, furniture, above, collision] = ["Ground", "Walls", "Decor", "Furniture", "Above", "Collision"].map(layer);
  let kind = "";
  let groundOut = "";
  let topOut = "";
  let aboveOut = "";
  for (let i = 0; i < W * H; i++) {
    const g = ground[i] ?? 0;
    const blocked = !!collision[i];
    let k = ".";
    if (blocked) {
      if (LAVA.has(decor[i]) || LAVA.has(g)) k = "l";
      else if (WATER.has(g) && !walls[i] && !furniture[i]) k = "w";
      else if (walls[i]) k = "W";
      else if (furniture[i]) k = "f";
      else if (decor[i]) k = "r";
      else k = "x";
    }
    kind += k;
    groundOut += hex(colours[g]);
    const topGid = walls[i] || furniture[i] || decor[i] || 0;
    topOut += topGid && k !== "l" ? hex(colours[topGid]) : "---";
    aboveOut += above[i] ? hex(colours[above[i]]) : "---";
  }
  return { w: W, h: H, kind, ground: groundOut, top: topOut, above: aboveOut };
}
