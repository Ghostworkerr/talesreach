import type Phaser from "phaser";
import { BODY_FRAMES, CHAR_COLS, HAIR_COLOUR_ORIGINS, HAIR_STYLE_OFFSETS, HAT_FRAMES, LEG_FRAMES, OUTFIT_FRAMES, appearanceFrames, type Appearance } from "@talesreach/shared";
import { SHEETS, TILE } from "./art";

/** Draw an appearance's layers (body, legs, outfit, beard, hair, hat) onto a 16x16 canvas. */
export function drawDoll(ctx: CanvasRenderingContext2D, sheet: CanvasImageSource, a: Appearance, dx = 0, dy = 0) {
  ctx.imageSmoothingEnabled = false;
  for (const frame of appearanceFrames(a)) {
    const col = frame % CHAR_COLS;
    const row = Math.floor(frame / CHAR_COLS);
    ctx.drawImage(sheet, col * (TILE + 1), row * (TILE + 1), TILE, TILE, dx, dy, TILE, TILE);
  }
}

/** Stable texture key for an appearance (same look -> same texture, made once). */
export const dollKey = (a: Appearance) =>
  `doll:${a.body}.${a.legs}.${a.outfit}.${a.hairStyle}.${a.hairColour}.${a.beard}.${a.hat}`;

/**
 * A 16x16 texture of the combined character, so the world can animate it with
 * the same paper-doll pieces as before. Cached per look.
 */
export function dollTexture(scene: Phaser.Scene, a: Appearance): { key: string } {
  const key = dollKey(a);
  if (!scene.textures.exists(key)) {
    const canvas = scene.textures.createCanvas(key, TILE, TILE);
    const sheet = scene.textures.get(SHEETS.chars.key).getSourceImage() as CanvasImageSource;
    if (canvas) {
      drawDoll(canvas.getContext(), sheet, a);
      canvas.refresh();
    }
  }
  return { key };
}

/**
 * The same character seen from behind (sitting with their back to you on a chair below a table).
 * The art only has front views, so: body, legs and outfit as usual, the face covered with hair
 * colour (or skin, if bald), hair on top, no beard, then any hat. Cached per look.
 */
export function dollBackTexture(scene: Phaser.Scene, a: Appearance): { key: string } {
  const key = `back:${dollKey(a)}`;
  if (scene.textures.exists(key)) return { key };
  const sheet = scene.textures.get(SHEETS.chars.key).getSourceImage() as CanvasImageSource;
  const layer = (frame: number) => {
    const c = document.createElement("canvas");
    c.width = c.height = TILE;
    const ctx = c.getContext("2d")!;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(sheet, (frame % CHAR_COLS) * (TILE + 1), Math.floor(frame / CHAR_COLS) * (TILE + 1), TILE, TILE, 0, 0, TILE, TILE);
    return c;
  };
  const common = (data: Uint8ClampedArray, keep: (i: number) => boolean) => {
    const counts = new Map<number, number>();
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3]! === 0 || !keep(i / 4)) continue;
      const v = (data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!;
      counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    return [...counts].sort((x, y) => y[1] - x[1])[0]?.[0] ?? 0;
  };
  const canvas = scene.textures.createCanvas(key, TILE, TILE);
  if (!canvas) return dollTexture(scene, a);
  const ctx = canvas.getContext();
  ctx.imageSmoothingEnabled = false;
  const body = layer(BODY_FRAMES[a.body]!);
  for (const c of [body, layer(LEG_FRAMES[a.legs]!), layer(OUTFIT_FRAMES[a.outfit]!)]) ctx.drawImage(c, 0, 0);
  const bodyData = body.getContext("2d")!.getImageData(0, 0, TILE, TILE).data;
  const isHead = (i: number) => Math.floor(i / TILE) < 8;
  const origin = HAIR_COLOUR_ORIGINS[a.hairColour]!;
  const style = HAIR_STYLE_OFFSETS[a.hairStyle];
  const hair = style ? layer((origin.row + style[1]) * CHAR_COLS + origin.col + style[0]) : null;
  const colour = hair ? common(hair.getContext("2d")!.getImageData(0, 0, TILE, TILE).data, () => true) : common(bodyData, isHead);
  ctx.fillStyle = `#${colour.toString(16).padStart(6, "0")}`;
  for (let i = 0; i < TILE * 8; i++) if (bodyData[i * 4 + 3]! > 0) ctx.fillRect(i % TILE, Math.floor(i / TILE), 1, 1);
  if (hair) ctx.drawImage(hair, 0, 0);
  const hat = HAT_FRAMES[a.hat];
  if (hat !== null && hat !== undefined) ctx.drawImage(layer(hat), 0, 0);
  canvas.refresh();
  return { key };
}

/**
 * A child’s figure from a grown-up one (owner request: children visibly smaller, pixel art kept
 * crisp). Whole art rows and columns are taken out — the lower chest and hips (rows 9–11), and
 * one column at each shoulder (3 and 12) — and the rest closes up around the feet and the middle,
 * so the figure is 13 pixels tall and 2 narrower with the same face: it reads as a child at a
 * glance, and nothing is scaled. Cached per look.
 */
export const CHILD_DROP_ROWS: readonly number[] = [9, 10, 11];
export const CHILD_DROP_COLS: readonly number[] = [3, 12];
export function childTexture(scene: Phaser.Scene, base: { key: string }): { key: string } {
  const key = `kid:${base.key}`;
  if (scene.textures.exists(key)) return { key };
  const src = scene.textures.get(base.key).getSourceImage() as CanvasImageSource;
  // Rows first (closing up towards the feet), into a scratch canvas.
  const tall = document.createElement("canvas");
  tall.width = tall.height = TILE;
  const t = tall.getContext("2d")!;
  t.imageSmoothingEnabled = false;
  for (let r = TILE - 1, y = TILE - 1; r >= 0; r--) {
    if (CHILD_DROP_ROWS.includes(r)) continue;
    t.drawImage(src, 0, r, TILE, 1, 0, y--, TILE, 1);
  }
  const canvas = scene.textures.createCanvas(key, TILE, TILE);
  if (!canvas) return base;
  const ctx = canvas.getContext();
  ctx.imageSmoothingEnabled = false;
  // Then columns, each half closing up towards the middle.
  const mid = TILE / 2;
  for (let c = mid - 1, x = mid - 1; c >= 0; c--) {
    if (CHILD_DROP_COLS.includes(c)) continue;
    ctx.drawImage(tall, c, 0, 1, TILE, x--, 0, 1, TILE);
  }
  for (let c = mid, x = mid; c < TILE; c++) {
    if (CHILD_DROP_COLS.includes(c)) continue;
    ctx.drawImage(tall, c, 0, 1, TILE, x++, 0, 1, TILE);
  }
  canvas.refresh();
  return { key };
}
