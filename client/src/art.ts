import type Phaser from "phaser";

/**
 * Art keys and frames from the Kenney Roguelike family (see docs/STYLE.md).
 * All sheets: 16x16 tiles with a 1px gap.
 */
export const TILE = 16;

/** Sheet keys match the tileset names inside the Tiled maps ("rpg", "indoor"). */
export const SHEETS = {
  rpg: { key: "rpg", url: "art/kenney-roguelike-rpg/roguelikeSheet_transparent.png" },
  indoor: { key: "indoor", url: "art/kenney-roguelike-indoors/roguelikeIndoor_transparent.png" },
  chars: { key: "chars", url: "art/kenney-roguelike-characters/roguelikeChar_transparent.png" },
} as const;

/** Maps are streamed in chunks by worldMap.ts (files built by tools/maps/build-chunks.mjs). */

export const RPG = {
  grass: 5,
  grassAlt: 62,
  /** Small free-standing decorations: blue flower, sprout, grass tufts. */
  decor: [541, 592, 598, 655],
  bush: 526,
  treeTop: 583,
  treeTrunk: 640,
  pineTop: 588,
  pineTrunk: 645,
} as const;

/** Ready-made characters, picked by the server-assigned colour number. */
export const READY_MADE_CHARACTERS = [270, 271, 324, 325, 378, 379, 432, 433] as const;

export function loadArt(scene: Phaser.Scene) {
  for (const s of Object.values(SHEETS)) {
    scene.load.spritesheet(s.key, s.url, { frameWidth: TILE, frameHeight: TILE, spacing: 1 });
  }
  scene.load.once(`filecomplete-spritesheet-${SHEETS.rpg.key}`, () => shingleRoofs(scene));
}

/** The orange roof tiles of the outdoor sheet (four rows of seven). */
const ROOF_TILES = [1218, 1275, 1332, 1389].flatMap((row) => [0, 1, 2, 3, 4, 5, 6].map((c) => row + c));

/**
 * Art review: "every roof is a flat, untextured slab". The sheet's roof tiles are one flat
 * colour, so paint rows of shingles into their roof-coloured pixels once, when the sheet loads
 * (overlapping rows, staggered joints, a lit top edge on each row). 2D only; 3D has real roofs.
 */
function shingleRoofs(scene: Phaser.Scene) {
  const tex = scene.textures.get(SHEETS.rpg.key);
  const img = tex.getSourceImage() as HTMLImageElement;
  if (!img?.width || (tex.customData as { shingled?: boolean }).shingled) return;
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) return;
  ctx.drawImage(img, 0, 0);
  const cols = Math.floor((img.width + 1) / (TILE + 1));
  for (const gid of ROOF_TILES) {
    const ox = ((gid - 1) % cols) * (TILE + 1);
    const oy = Math.floor((gid - 1) / cols) * (TILE + 1);
    const data = ctx.getImageData(ox, oy, TILE, TILE);
    const d = data.data;
    for (let y = 0; y < TILE; y++)
      for (let x = 0; x < TILE; x++) {
        const i = (y * TILE + x) * 4;
        // Only the roof's own orange, not its trim or the plaster below it.
        if (d[i + 3]! < 128 || d[i]! - d[i + 2]! < 70) continue;
        const row = y >> 2;
        let k = 1;
        if (y % 4 === 3) k = 0.8; // shadow under each row
        else if (y % 4 === 0) k = 1.07; // lit top edge
        if ((x + (row % 2) * 3) % 6 === 0 && y % 4 !== 3) k *= 0.88; // joints between shingles
        d[i] = Math.min(255, d[i]! * k);
        d[i + 1] = Math.min(255, d[i + 1]! * k);
        d[i + 2] = Math.min(255, d[i + 2]! * k);
      }
    ctx.putImageData(data, ox, oy);
  }
  scene.textures.remove(SHEETS.rpg.key);
  const patched = scene.textures.addSpriteSheet(SHEETS.rpg.key, c as unknown as HTMLImageElement, { frameWidth: TILE, frameHeight: TILE, spacing: 1 });
  if (patched) (patched.customData as { shingled?: boolean }).shingled = true;
}
