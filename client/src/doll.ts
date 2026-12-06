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
