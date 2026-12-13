import {
  AGE_CHILD, AGE_ELDER, BEARD_OFFSETS, BODY_FRAMES, CHILD_SCALE_3D, ELDER_SCALE_3D, CHAR_COLS, HAIR_COLOUR_ORIGINS, HAIR_STYLE_OFFSETS, HAT_FRAMES, LEG_FRAMES, OUTFIT_FRAMES, type Appearance,
} from "@talesreach/shared";
import { Vox, hash3, mix, speckle, tint, type Rgb } from "./voxelKit.js";

/**
 * People in 3D (art direction: "everyone is someone"). A player's figure is built from their own
 * choices — hair style, beard, hat, outfit, trousers, skin — with colours (and the outfit's pattern:
 * belts, straps, V-necks, armour plates) read from the very same character sprites the 2D game draws,
 * so 2D and 3D always agree. Villagers have hand-made looks that fit their jobs.
 * No browser needed: the caller passes the sprite pixels in.
 */

/** One voxel = 1/16 of a tile (a person stands about 1.3 tiles tall). */
export const VS = 1 / 16;

/** 16×16 RGBA pixels of one frame of the character sheet, or null if not loaded yet. */
export type FramePixels = (frame: number) => Uint8ClampedArray | null;

export type Garment = "tunic" | "robe" | "armour" | "dress" | "apron" | "coat";
export type Extra = "apron" | "helmet" | "openHelm" | "hood" | "strawHat" | "cape" | "lute" | "spear" | "hammer" | "scarf" | "flourApron" | "collar" | "purse" | "sword" | "bow" | "staff";

/** What a player holds for their weapon (unarmed: nothing). */
export function weaponExtras(weapon: string | undefined): Extra[] {
  return weapon === "sword" || weapon === "bow" || weapon === "staff" ? [weapon] : [];
}

export interface CharLook {
  skin: Rgb;
  /** Light (lips, lashes) or plain face; orcish faces get tusks. */
  face: "plain" | "soft" | "orc";
  hair: Rgb;
  hairStyle: number; // 0..8 as in HAIR_STYLE_OFFSETS
  beard: number; // 0..8 as in BEARD_OFFSETS
  hat: number; // 0..16 as in HAT_FRAMES
  hatMain: Rgb;
  hatTrim: Rgb;
  garment: Garment;
  top: Rgb;
  trim: Rgb;
  /** The outfit's own front pattern (rows top→bottom of colours, null = open/undershirt). */
  pattern: (Rgb | null)[][] | null;
  sleeves: Rgb;
  pads: boolean;
  under: Rgb;
  legs: Rgb;
  boots: Rgb;
  extras: Extra[];
  /** Overall size (children smaller, giants bigger). */
  scale: number;
}

// ------------------------------------------------------------------ reading sprites
const key = (r: number, g: number, b: number) => ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);

/** The most common colours of a frame (optionally only rows y0..y1), most frequent first. */
export function commonColours(px: Uint8ClampedArray | null, y0 = 0, y1 = 15, x0 = 0, x1 = 15): Rgb[] {
  if (!px) return [];
  const count = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const i = (y * 16 + x) * 4;
      if (px[i + 3]! < 200) continue;
      const r = px[i]!;
      const g = px[i + 1]!;
      const b = px[i + 2]!;
      // Skip the near-black outline pixels: they're the drawing's ink, not its colour.
      if (r + g + b < 70) continue;
      const k = key(r, g, b);
      const e = count.get(k) ?? { n: 0, r: 0, g: 0, b: 0 };
      e.n++;
      e.r += r;
      e.g += g;
      e.b += b;
      count.set(k, e);
    }
  return [...count.values()].sort((a, b) => b.n - a.n).map((e) => (Math.round(e.r / e.n) << 16) | (Math.round(e.g / e.n) << 8) | Math.round(e.b / e.n));
}

/** Bounding box of the opaque pixels. */
function bbox(px: Uint8ClampedArray): { x0: number; y0: number; x1: number; y1: number } | null {
  let x0 = 16;
  let y0 = 16;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < 16; y++)
    for (let x = 0; x < 16; x++)
      if (px[(y * 16 + x) * 4 + 3]! >= 200) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}

const at = (px: Uint8ClampedArray, x: number, y: number): Rgb | null => {
  const i = (y * 16 + x) * 4;
  if (px[i + 3]! < 200) return null;
  return (px[i]! << 16) | (px[i + 1]! << 8) | px[i + 2]!;
};
const isInk = (c: Rgb) => ((c >> 16) & 255) + ((c >> 8) & 255) + (c & 255) < 70;

/** Read an outfit sprite: its main and trim colours, sleeve colour, shoulder pads, and the front pattern. */
export function readOutfit(px: Uint8ClampedArray | null): Pick<CharLook, "top" | "trim" | "pattern" | "sleeves" | "pads" | "garment"> {
  const cols = commonColours(px);
  const top = cols[0] ?? 0x8a5a3a;
  const trim = cols[1] ?? tint(top, 0.7);
  if (!px) return { top, trim, pattern: null, sleeves: top, pads: false, garment: "tunic" };
  const b = bbox(px)!;
  const w = b.x1 - b.x0 + 1;
  // Sleeves are the outermost columns when the drawing is wider than a body.
  const inner = w >= 10 ? { x0: b.x0 + 2, x1: b.x1 - 2 } : { x0: b.x0, x1: b.x1 };
  const sleeveCols = commonColours(px, b.y0, b.y1, b.x0, b.x0 + 1);
  const pads = w >= 12 && b.y0 <= 7;
  const pattern: (Rgb | null)[][] = [];
  for (let y = b.y0; y <= b.y1; y++) {
    const row: (Rgb | null)[] = [];
    for (let x = inner.x0; x <= inner.x1; x++) {
      const c = at(px, x, y);
      row.push(c === null ? null : isInk(c) ? tint(top, 0.55) : c);
    }
    pattern.push(row);
  }
  // Mostly grey and bright: metal armour.
  const sat = (c: Rgb) => {
    const r = (c >> 16) & 255;
    const g = (c >> 8) & 255;
    const bl = c & 255;
    return (Math.max(r, g, bl) - Math.min(r, g, bl)) / Math.max(1, Math.max(r, g, bl));
  };
  const garment: Garment = sat(top) < 0.12 && (((top >> 16) & 255) > 120 || ((top >> 8) & 255) > 120) ? "armour" : "tunic";
  return { top, trim, pattern, sleeves: sleeveCols[0] ?? top, pads, garment };
}

const HAIR_FALLBACK = [0x6b4423, 0xc0592a, 0xe3c36b, 0x9a9a9a, 0xe8e6e0];

/** A player's 3D look from their chosen appearance and the character sheet. */
export function lookFromAppearance(a: Appearance, pixels: FramePixels): CharLook {
  const bodyFrame = BODY_FRAMES[a.body] ?? BODY_FRAMES[0]!;
  const skin = commonColours(pixels(bodyFrame), 2, 8)[0] ?? 0xe0b090;
  const origin = HAIR_COLOUR_ORIGINS[a.hairColour] ?? HAIR_COLOUR_ORIGINS[0];
  const style = HAIR_STYLE_OFFSETS[a.hairStyle];
  const beardOff = BEARD_OFFSETS[a.beard];
  const hairFrame = style ? (origin.row + style[1]) * CHAR_COLS + origin.col + style[0] : beardOff ? (origin.row + beardOff[1]) * CHAR_COLS + origin.col + beardOff[0] : null;
  const hair = (hairFrame !== null ? commonColours(pixels(hairFrame))[0] : undefined) ?? HAIR_FALLBACK[a.hairColour] ?? 0x6b4423;
  const hatFrame = HAT_FRAMES[a.hat];
  const hatCols = hatFrame ? commonColours(pixels(hatFrame)) : [];
  const legPx = pixels(LEG_FRAMES[a.legs] ?? LEG_FRAMES[0]!);
  const lb = legPx ? bbox(legPx) : null;
  const legs = commonColours(legPx, lb ? lb.y0 : 10, lb ? Math.max(lb.y0, lb.y1 - 2) : 13)[0] ?? 0x4a3a2a;
  const boots = commonColours(legPx, lb ? Math.max(lb.y0, lb.y1 - 1) : 14, lb ? lb.y1 : 15)[0] ?? tint(legs, 0.6);
  const outfit = readOutfit(pixels(OUTFIT_FRAMES[a.outfit] ?? OUTFIT_FRAMES[0]!));
  const orc = a.body >= 6;
  return {
    skin, face: orc ? "orc" : a.body % 2 === 1 ? "soft" : "plain", hair, hairStyle: a.hairStyle, beard: a.beard, hat: a.hat,
    hatMain: hatCols[0] ?? 0x8a5a3a, hatTrim: hatCols[1] ?? 0xf0e8d8, ...outfit, under: tint(skin, 0.92), legs, boots: boots === legs ? tint(legs, 0.6) : boots,
    extras: [], scale: 1,
  };
}

const L = (o: Partial<CharLook>): CharLook => ({
  skin: 0xe8b48c, face: "plain", hair: 0x6b4423, hairStyle: 1, beard: 0, hat: 0, hatMain: 0x8a5a3a, hatTrim: 0xf0e8d8, garment: "tunic",
  top: 0x8a5a3a, trim: 0x5a3a24, pattern: null, sleeves: 0x8a5a3a, pads: false, under: 0xefe3c8, legs: 0x5a4632, boots: 0x3a2a1e, extras: [], scale: 1, ...o,
});

/** Hand-made looks for the villagers, matching their 2D sprites and their jobs. */
export const NPC_LOOKS: Record<string, CharLook> = {
  innkeeper: L({ face: "soft", skin: 0xf0c49c, hair: 0xe9c46a, hairStyle: 8, garment: "dress", top: 0x8e6bb0, trim: 0x5e4480, sleeves: 0x8e6bb0, legs: 0x8e6bb0, boots: 0x4a3426, extras: ["flourApron"] }),
  server: L({ skin: 0xd9a27a, hair: 0x3b2a20, hairStyle: 1, beard: 2, top: 0x2f9e94, trim: 0x1f6e68, sleeves: 0xefe3c8, legs: 0x6b4a30, extras: ["apron"] }),
  bard: L({ face: "soft", skin: 0xf0c49c, hair: 0xc8642c, hairStyle: 6, top: 0xd9772b, trim: 0x7a3d1a, sleeves: 0xd9772b, legs: 0x3e5a8a, boots: 0x5a3a24, extras: ["lute"], hat: 0 }),
  trader: L({ skin: 0xe8b48c, hair: 0xeeeae2, hairStyle: 2, beard: 5, garment: "coat", top: 0x2f8f9e, trim: 0xd9b45a, sleeves: 0x2f8f9e, legs: 0x3a3a48, extras: ["purse"] }),
  guard_1: L({ skin: 0xe8b48c, hair: 0x6b4423, hairStyle: 1, garment: "armour", top: 0xc9ccd2, trim: 0x2d5ea8, sleeves: 0xb6bac2, pads: true, legs: 0x9da2ab, boots: 0x55585f, extras: ["helmet", "spear"] }),
  guard_2: L({ face: "soft", skin: 0xe8b48c, hair: 0xb5652e, hairStyle: 4, garment: "armour", top: 0xc9ccd2, trim: 0x2d5ea8, sleeves: 0xb6bac2, pads: true, legs: 0x9da2ab, boots: 0x55585f, extras: ["openHelm", "spear"] }),
  fence: L({ skin: 0xc98d68, hair: 0x2a2220, hairStyle: 3, hatMain: 0x3e6a4e, hatTrim: 0xc8a050, garment: "coat", top: 0x5a2e4a, trim: 0xc8a050, sleeves: 0x3d3a44, legs: 0x2e2b33, boots: 0x231f22, extras: ["hood", "scarf"] }),
  smith: L({ skin: 0xd99e78, hair: 0xb5521f, hairStyle: 1, beard: 8, top: 0xc7602a, trim: 0x8a3e18, sleeves: 0xd99e78, legs: 0x4a3a2e, boots: 0x2e241c, extras: ["apron", "hammer"], scale: 1.08 }),
  grocer: L({ face: "soft", skin: 0x8a5a3c, hair: 0x231a16, hairStyle: 7, garment: "dress", top: 0xe0782e, trim: 0xa04f1a, sleeves: 0xe0782e, legs: 0xe0782e, boots: 0x4a3426, extras: ["flourApron"] }),
  priestess: L({ face: "soft", skin: 0xf0c49c, hair: 0xe9c46a, hairStyle: 6, garment: "robe", top: 0xe6dcc6, trim: 0xd9772b, sleeves: 0xe6dcc6, legs: 0xe6dcc6, boots: 0x7a5a3a, extras: ["collar"] }),
  captain: L({ face: "soft", skin: 0xe0a884, hair: 0x7a3a1e, hairStyle: 2, hat: 10, hatMain: 0xb8bcc4, hatTrim: 0xe08a3a, garment: "armour", top: 0xc9ccd2, trim: 0xb03a2e, sleeves: 0xb6bac2, pads: true, legs: 0x8d929b, boots: 0x55585f, extras: ["cape"] }),
  farmer: L({ skin: 0xd9a27a, hair: 0xd8d2c4, hairStyle: 2, beard: 6, top: 0x7a8a4a, trim: 0x4e5a2e, sleeves: 0xefe3c8, legs: 0x6b4a30, boots: 0x3e2c1e, extras: ["strawHat"] }),
  widow: L({ face: "soft", skin: 0xe8b48c, hair: 0x9a9088, hairStyle: 7, garment: "dress", top: 0x4f6f8f, trim: 0x2f4a66, sleeves: 0xefe3c8, legs: 0x4f6f8f, boots: 0x3e2c1e, extras: ["flourApron"] }),
  kid_pip: L({ skin: 0xf0c49c, hair: 0xc8642c, hairStyle: 4, top: 0xb84a3a, trim: 0x7a2e22, sleeves: 0xb84a3a, legs: 0x5a6a8a, boots: 0x4a3426, scale: 0.72 }),
  pilgrim: L({ skin: 0xc98d68, hair: 0x4a3a2e, hairStyle: 1, beard: 3, garment: "robe", top: 0x8a6a4a, trim: 0x5a4030, sleeves: 0x8a6a4a, legs: 0x8a6a4a, boots: 0x5a4030, extras: ["hood"] }),
  fisher: L({ skin: 0xe0a884, hair: 0x2a2220, hairStyle: 3, beard: 1, top: 0x3e6a7a, trim: 0x2a4a56, sleeves: 0x3e6a7a, legs: 0x5a4a3a, boots: 0x2e241c, extras: ["scarf"] }),
  shepherd: L({ face: "soft", skin: 0x8a5a3c, hair: 0x231a16, hairStyle: 6, top: 0xd8cbb0, trim: 0x8a7a5a, sleeves: 0xd8cbb0, legs: 0x6b5a40, boots: 0x4a3426, extras: ["cape"] }),
  miller: L({ face: "soft", skin: 0xe8b48c, hair: 0x8a5a30, hairStyle: 2, garment: "dress", top: 0xb59a6a, trim: 0x7a6040, sleeves: 0xefe3c8, legs: 0xb59a6a, boots: 0x5a4030, extras: ["strawHat", "flourApron"] }),
  // More folk in more places (owner request: "a multitude of … people to talk to").
  baker: L({ face: "soft", skin: 0xf0c49c, hair: 0xd9a04a, hairStyle: 7, garment: "dress", top: 0xc8843a, trim: 0x8a5420, sleeves: 0xefe3c8, legs: 0xc8843a, boots: 0x4a3426, extras: ["flourApron"], scale: 1.04 }),
  herbalist: L({ face: "soft", skin: 0xd9a27a, hair: 0xb8b0a8, hairStyle: 6, garment: "robe", top: 0x4e6a3a, trim: 0x2e4422, sleeves: 0x4e6a3a, legs: 0x4e6a3a, boots: 0x3e2c1e, extras: ["hood", "scarf"], scale: 0.94 }),
  scribe: L({ skin: 0xe8b48c, hair: 0x3b2a20, hairStyle: 3, beard: 1, garment: "robe", top: 0x3a4a7a, trim: 0xc8a050, sleeves: 0x3a4a7a, legs: 0x3a4a7a, boots: 0x2e241c, extras: ["collar"] }),
  woodcarver: L({ skin: 0xc98d68, hair: 0x6b4423, hairStyle: 1, beard: 4, top: 0x8a6a3a, trim: 0x5a4020, sleeves: 0xefe3c8, legs: 0x4a3a2e, boots: 0x3e2c1e, extras: ["apron", "hammer"] }),
  farmwife: L({ face: "soft", skin: 0xe0a884, hair: 0x9a6a3a, hairStyle: 8, garment: "dress", top: 0x9a4a4a, trim: 0x6a2e2e, sleeves: 0xefe3c8, legs: 0x9a4a4a, boots: 0x4a3426, extras: ["flourApron", "scarf"] }),
  tinker: L({ skin: 0xd9a27a, hair: 0x5a3a24, hairStyle: 2, beard: 7, hat: 3, hatMain: 0x6a3a5a, hatTrim: 0xd9b45a, garment: "coat", top: 0x7a4a6a, trim: 0xd9b45a, sleeves: 0x5a3a4a, legs: 0x4a4038, boots: 0x3e2c1e, extras: ["purse", "hammer"] }),
  goosegirl: L({ face: "soft", skin: 0xf0c49c, hair: 0xe9c46a, hairStyle: 6, garment: "dress", top: 0x6a9ac8, trim: 0x3e6a9a, sleeves: 0xefe3c8, legs: 0x6a9ac8, boots: 0x5a4030, extras: ["strawHat"], scale: 0.8 }),
  millhand: L({ skin: 0xe8b48c, hair: 0xc8642c, hairStyle: 4, top: 0xd8cbb0, trim: 0x9a8a6a, sleeves: 0xd8cbb0, legs: 0x6b5a40, boots: 0x4a3426, extras: ["flourApron"], scale: 0.92 }),
  hob: L({ skin: 0xd9a27a, hair: 0xeeeae2, hairStyle: 2, beard: 8, top: 0x8a7a5a, trim: 0x5a4a30, sleeves: 0x8a7a5a, legs: 0x5a4a3a, boots: 0x3e2c1e, extras: ["cape"], scale: 0.94 }),
  beekeeper: L({ face: "soft", skin: 0x8a5a3c, hair: 0x231a16, hairStyle: 7, hat: 4, hatMain: 0xe8dcc0, hatTrim: 0x5a4a30, garment: "dress", top: 0xe0b440, trim: 0x7a5a1a, sleeves: 0xefe3c8, legs: 0xe0b440, boots: 0x4a3426, extras: ["strawHat"] }),
  storyteller: L({ face: "soft", skin: 0xe8b48c, hair: 0xd8d2c4, hairStyle: 6, garment: "robe", top: 0x6a3a6a, trim: 0xd9b45a, sleeves: 0x6a3a6a, legs: 0x6a3a6a, boots: 0x3e2c1e, extras: ["scarf"], scale: 0.92 }),
  barkeep: L({ face: "soft", skin: 0xe0a884, hair: 0x7a3a1e, hairStyle: 8, garment: "dress", top: 0x2f6a7a, trim: 0x1f4a56, sleeves: 0xefe3c8, legs: 0x2f6a7a, boots: 0x3e2c1e, extras: ["apron"] }),
  sailor: L({ skin: 0xc98d68, hair: 0xeeeae2, hairStyle: 1, beard: 8, hat: 2, hatMain: 0x2a3a5a, hatTrim: 0xd9b45a, garment: "coat", top: 0x2a3a5a, trim: 0xd9b45a, sleeves: 0x2a3a5a, legs: 0x3a3a48, boots: 0x231f22, extras: ["scarf"] }),
  netmender: L({ face: "soft", skin: 0xd9a27a, hair: 0x5a3a24, hairStyle: 7, top: 0x5a7a6a, trim: 0x3a5a4a, sleeves: 0xefe3c8, legs: 0x5a4a3a, boots: 0x3e2c1e, extras: ["scarf", "apron"] }),
  fisher_tor: L({ skin: 0x8a5a3c, hair: 0x231a16, hairStyle: 1, beard: 2, top: 0x3e5a8a, trim: 0x2a3e66, sleeves: 0x3e5a8a, legs: 0x5a4a3a, boots: 0x2e241c, extras: ["strawHat"] }),
  kid_sela: L({ face: "soft", skin: 0xc98d68, hair: 0x2a2220, hairStyle: 6, garment: "dress", top: 0xe07a6a, trim: 0xa04a3a, sleeves: 0xe07a6a, legs: 0xe07a6a, boots: 0x5a4030, scale: 0.7 }),
  hermit: L({ skin: 0xd9a27a, hair: 0x9a9088, hairStyle: 2, beard: 8, garment: "robe", top: 0x6a5a4a, trim: 0x4a3a2e, sleeves: 0x6a5a4a, legs: 0x5a4a3a, boots: 0x3e2c1e, extras: ["hood", "cape"] }),
};

/** A villager's look at their age (NpcState.age): children are smaller, elders stoop a touch. */
export function lookAtAge(look: CharLook, age: number | undefined): CharLook {
  if (age === AGE_CHILD) return { ...look, scale: CHILD_SCALE_3D, beard: 0 };
  if (age === AGE_ELDER) return { ...look, scale: look.scale * ELDER_SCALE_3D };
  return look;
}

/** A villager without a hand-made look (family, romance partners…): read their 2D sprite, varied by id. */
export function lookFromNpcFrame(id: string, frame: number | undefined, pixels: FramePixels): CharLook {
  const made = NPC_LOOKS[id];
  if (made) return made;
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const px = frame !== undefined ? pixels(frame) : null;
  const face = commonColours(px, 4, 8, 5, 10);
  const shirt = commonColours(px, 9, 12);
  const legs = commonColours(px, 13, 15);
  const head = commonColours(px, 0, 3);
  return L({
    face: h % 2 ? "soft" : "plain", skin: face[0] ?? 0xe8b48c, hair: head[0] ?? HAIR_FALLBACK[h % 5]!, hairStyle: 1 + (h % 8), beard: h % 3 === 0 ? 1 + (h % 8) : 0,
    top: shirt[0] ?? 0x8a5a3a, trim: shirt[1] ?? 0x5a3a24, sleeves: shirt[0] ?? 0x8a5a3a, legs: legs[0] ?? 0x5a4632, boots: legs[1] ?? 0x3a2a1e,
    scale: id.startsWith("child") || id.includes("kid") ? 0.72 : 1,
  });
}

// ------------------------------------------------------------------ building the figure
/** A figure is six parts so arms, legs and head can move; each has its own pivot (in voxels). */
export interface Figure3 {
  head: Vox;
  torso: Vox;
  armL: Vox;
  armR: Vox;
  legL: Vox;
  legR: Vox;
  /** Held or worn things that don't move with a limb (cape, lute, spear) go on the torso. */
  pivots: Record<"head" | "torso" | "armL" | "armR" | "legL" | "legR", [number, number, number]>;
  /** Height of the top of the head/hat, in voxels (for the name label). */
  top: number;
  /** Overall size (children ~0.74; the whole figure is scaled, so voxels stay square). */
  scale?: number;
}

const HEAD_Y = 13;

/** Build a person from a look. Faces +z. Feet at y = 0. */
export function buildPerson(look: CharLook, seed = 0): Figure3 {
  const head = new Vox();
  const torso = new Vox();
  const armL = new Vox();
  const armR = new Vox();
  const legL = new Vox();
  const legR = new Vox();
  const skin = speckle(look.skin, 0.03, seed);
  const dress = look.garment === "dress" || look.garment === "robe";

  // ---- legs (hidden under a dress or robe, so they swing inside it)
  for (const [leg, x0] of [[legL, -3], [legR, 0]] as const) {
    leg.box(x0, 0, -1, x0 + 2, 5, 1, speckle(look.legs, 0.05, seed + 1));
    leg.box(x0, 0, -1, x0 + 2, 1, 2, speckle(look.boots, 0.05, seed + 2));
    leg.box(x0, 2, -1, x0 + 2, 2, 1, tint(look.boots, 1.12)); // boot cuff
  }

  // ---- torso: the outfit's own pattern on the front, its colours all round
  const front = (x: number, y: number): Rgb => {
    const p = look.pattern;
    if (!p || !p.length) return y === 7 ? look.trim : look.top;
    const row = p[Math.min(p.length - 1, Math.floor(((12 - y) / 7) * p.length))]!;
    const c = row[Math.min(row.length - 1, Math.floor(((x + 4) / 8) * row.length))];
    return c ?? look.under;
  };
  torso.box(-4, 6, -2, 3, 12, 1, (x, y, z) => {
    if (z === 1) return front(x, y);
    // The belt line wraps round where the pattern has one.
    return y === 7 && look.garment !== "robe" ? tint(look.trim, 0.95) : tint(look.top, 0.96 + hash3(x, y, z, seed) * 0.06);
  });
  // Neck
  torso.box(-1, 12, -1, 0, 12, 0, skin);
  if (look.garment === "armour") {
    // Breastplate: a raised plate with a shine, rivets and a tabard stripe.
    torso.box(-3, 8, 2, 2, 11, 2, (x, y) => (x === -1 || x === 0 ? look.trim : y === 11 && x === -3 ? 0xffffff : tint(look.top, 1.05)));
    torso.box(-4, 6, -2, 3, 6, 1, tint(look.top, 0.75));
  }
  if (look.pads || look.garment === "armour") {
    torso.box(-6, 11, -2, -5, 13, 1, tint(look.top, 1.08));
    torso.box(4, 11, -2, 5, 13, 1, tint(look.top, 1.08));
  }
  if (dress) {
    // A skirt flaring down to the ankles.
    for (let y = 1; y <= 5; y++) {
      const flare = y <= 2 ? 1 : 0;
      torso.box(-4 - flare, y, -2 - flare, 3 + flare, y, 1 + flare, (x, yy, z) => (z === 1 + flare && look.garment === "robe" && (x === -1 || x === 0) ? look.trim : tint(look.top, 0.94 + hash3(x, yy, z, seed) * 0.08)));
    }
    if (look.garment === "robe") torso.box(-4, 6, 2, 3, 6, 2, look.trim); // sash
  }
  if (look.garment === "coat") {
    // Long coat tails behind and open front edges.
    torso.box(-4, 3, -2, 3, 5, -2, look.top);
    torso.box(-4, 3, -2, -4, 5, 1, look.top);
    torso.box(3, 3, -2, 3, 5, 1, look.top);
    torso.box(-1, 6, 2, 0, 11, 2, look.trim);
  }
  for (const e of look.extras) {
    if (e === "apron" || e === "flourApron") {
      const c = e === "apron" ? 0x3a2c24 : 0xf2ece0;
      torso.box(-3, dress ? 2 : 4, 2, 2, 10, 2, (x, y) => (y === 10 ? tint(c, 0.85) : c));
      torso.box(-4, 7, -2, 3, 7, 2, tint(c, 0.8)); // apron strings
    } else if (e === "cape") {
      torso.box(-4, 2, -3, 3, 12, -3, (x, y) => (y >= 11 ? tint(look.trim, 0.8) : look.trim));
      torso.box(-3, 1, -3, 2, 1, -3, tint(look.trim, 0.85));
    } else if (e === "lute") {
      torso.blob(2, 7, -4, 2.2, 2.6, 0.9, 0xb5793a);
      torso.box(1, 10, -4, 1, 15, -4, 0x5a3a1e);
      torso.set(2, 7, -3, 0x2a1a10);
    } else if (e === "collar") {
      torso.box(-3, 11, -2, 2, 12, 2, 0xffffff);
      torso.box(-1, 9, 2, 0, 10, 2, look.trim);
    } else if (e === "scarf") {
      torso.box(-3, 12, -2, 2, 12, 2, 0x6b2a2a);
    } else if (e === "purse") {
      torso.box(-5, 5, 0, -4, 6, 1, 0x8a5a2a);
    }
  }

  // ---- arms: sleeves, then hands
  for (const [arm, x0] of [[armL, -6], [armR, 4]] as const) {
    const sleeve = look.garment === "armour" ? tint(look.sleeves, 0.95) : look.sleeves;
    arm.box(x0, 7, -1, x0 + 1, 12, 0, speckle(sleeve, 0.05, seed + 3));
    arm.box(x0, 5, -1, x0 + 1, 6, 0, skin);
    if (look.garment === "armour") arm.box(x0, 7, -1, x0 + 1, 7, 0, tint(look.top, 0.8)); // gauntlet cuff
  }
  for (const e of look.extras) {
    if (e === "spear") {
      armR.box(5, 4, 1, 5, 4, 1, 0x5a3a1e);
      for (let y = -4; y <= 22; y++) armR.set(5, y, 1, 0x6b4a2a);
      armR.box(5, 23, 1, 5, 25, 1, 0xd8dde4);
      armR.box(4, 23, 1, 6, 23, 1, 0xd8dde4);
    } else if (e === "hammer") {
      armR.box(5, 0, 1, 5, 5, 1, 0x6b4a2a);
      armR.box(4, -1, 0, 6, 0, 2, 0x6a6e76);
    } else if (e === "sword") {
      // Held point-forward at the hip: leather grip, brass guard, steel blade with a bright edge.
      armR.box(5, 5, -1, 5, 5, 1, 0x4a2e1c);
      armR.set(5, 5, -2, 0xc8a050); // pommel
      armR.box(4, 5, 2, 6, 5, 2, 0xd9b45a); // cross-guard
      for (let z = 3; z <= 13; z++) armR.set(5, 5, z, z === 13 ? 0xf4f8ff : 0xc9d0da);
      for (let z = 3; z <= 12; z++) armR.set(5, 6, z, 0xe8eef6);
    } else if (e === "bow") {
      // A curved longbow gripped in the left hand. It lies along the hand's reach, so it stands
      // upright when the arm comes up to draw: grip forward, tips curving back, string taut.
      for (let z = -7; z <= 7; z++) {
        const back = 2 - Math.round(Math.sin(((z + 7) / 14) * Math.PI) * 2);
        armL.set(-6, 5 + back, z, Math.abs(z) <= 1 ? 0x3a2414 : 0x8a5a2e);
      }
      for (let z = -6; z <= 6; z++) armL.set(-6, 7, z, 0xefe6cf);
    } else if (e === "staff") {
      // A gnarled staff with a burning ember at the top.
      // Long (taller than its bearer) and held out from the body, so the ember clears the head.
      for (let y = -5; y <= 22; y++) armR.set(6, y, 1, y % 5 === 0 ? 0x4a3020 : 0x6b4a2a);
      armR.box(5, 23, 0, 7, 24, 2, 0xff8a30);
      armR.set(6, 25, 1, 0xffe08a);
      armR.set(6, 24, 1, 0xfff4c0);
      armR.set(5, 5, 1, 0x6b4a2a); // the hand's grip
    }
  }

  // ---- head
  const Y = HEAD_Y;
  head.box(-4, Y, -4, 3, Y + 7, 3, skin);
  // Ears
  head.box(-5, Y + 3, -1, -5, Y + 4, 0, tint(look.skin, 0.95));
  head.box(4, Y + 3, -1, 4, Y + 4, 0, tint(look.skin, 0.95));
  // Eyes: dark with a bright glint; brows in the hair colour.
  const eye = look.face === "orc" ? 0x3a1a10 : 0x2a211c;
  for (const ex of [-3, 1]) {
    head.box(ex, Y + 3, 3, ex + 1, Y + 4, 3, eye);
    head.set(ex + 1, Y + 4, 3, 0xffffff);
    head.box(ex, Y + 5, 3, ex + 1, Y + 5, 3, tint(look.hair, 0.85));
  }
  if (look.face === "soft") {
    head.set(-4, Y + 4, 3, eye); // lashes
    head.set(3, Y + 4, 3, eye);
    head.set(-3, Y + 2, 3, mix(look.skin, 0xff8080, 0.3)); // blush
    head.set(2, Y + 2, 3, mix(look.skin, 0xff8080, 0.3));
  }
  // Nose and mouth
  head.box(-1, Y + 2, 4, 0, Y + 2, 4, tint(look.skin, 0.93));
  head.box(-1, Y + 1, 3, 0, Y + 1, 3, look.face === "soft" ? mix(look.skin, 0xb04040, 0.45) : tint(look.skin, 0.68));
  if (look.face === "orc") {
    head.set(-2, Y + 1, 4, 0xf4ecd8);
    head.set(1, Y + 1, 4, 0xf4ecd8);
    head.set(-2, Y + 2, 4, 0xf4ecd8);
    head.set(1, Y + 2, 4, 0xf4ecd8);
  }
  hairOn(head, look, seed);
  beardOn(head, look);
  const top = hatOn(head, look, seed);
  return {
    head, torso, armL, armR, legL, legR, top, scale: look.scale,
    pivots: { head: [0, Y, 0], torso: [0, 6, 0], armL: [-5, 12, -0.5], armR: [5, 12, -0.5], legL: [-1.5, 6, 0], legR: [1.5, 6, 0] },
  };
}

/** Hair as a shell around the head, in eight styles that follow the 2D options. */
function hairOn(h: Vox, look: CharLook, seed: number) {
  const s = look.hairStyle;
  const hide = look.extras.includes("helmet") || look.extras.includes("hood");
  if (!s || hide) return;
  const Y = HEAD_Y;
  const c = speckle(look.hair, 0.09, seed + 7);
  const strand = (x: number, y: number, z: number) => (hash3(x, y, z, seed) < 0.5 ? tint(look.hair, 0.88) : look.hair);
  if (s !== 7) {
    h.box(-4, Y + 8, -4, 3, Y + 8, 3, c); // crown
    h.box(-5, Y + 5, -5, 4, Y + 7, -5, c); // back, upper
    h.box(-5, Y + 5, -4, -5, Y + 8, 2, c); // sides
    h.box(4, Y + 5, -4, 4, Y + 8, 2, c);
    h.box(-4, Y + 6, 4, 3, Y + 7, 4, c); // fringe
    h.box(-5, Y + 2, -5, 4, Y + 4, -5, c); // back, nape
  }
  switch (s) {
    case 2: // long, straight to the shoulders
      h.box(-5, Y - 2, -5, 4, Y + 4, -5, strand);
      h.box(-5, Y - 1, -4, -5, Y + 4, 1, strand);
      h.box(4, Y - 1, -4, 4, Y + 4, 1, strand);
      break;
    case 3: // short, swept to one side
      h.box(-4, Y + 5, 4, 0, Y + 5, 4, c);
      h.box(-4, Y + 9, -2, 1, Y + 9, 1, c);
      break;
    case 4: // very long, wavy
      h.box(-5, Y - 6, -5, 4, Y + 4, -5, strand);
      h.box(-5, Y - 4, -4, -5, Y + 4, 2, strand);
      h.box(4, Y - 4, -4, 4, Y + 4, 2, strand);
      h.box(-4, Y - 6, -6, 3, Y - 1, -6, strand);
      break;
    case 5: // long, side-swept fringe
      h.box(-5, Y - 2, -5, 4, Y + 4, -5, strand);
      h.box(-5, Y, -4, -5, Y + 4, 2, strand);
      h.box(4, Y, -4, 4, Y + 4, 2, strand);
      h.box(-4, Y + 4, 4, -1, Y + 5, 4, c);
      break;
    case 6: // two braids
      for (const bx of [-5, 4]) {
        for (let y = Y - 5; y <= Y + 3; y++) h.box(bx, y, 1, bx, y, 2, (y - Y) % 2 === 0 ? tint(look.hair, 0.8) : look.hair);
        h.box(bx, Y - 6, 1, bx, Y - 6, 2, 0xd9772b); // ribbon
      }
      break;
    case 7: // shaved, with a top-knot
      h.box(-4, Y + 8, -3, 3, Y + 8, 2, tint(look.skin, 0.9));
      h.box(-1, Y + 8, -1, 0, Y + 10, 0, c);
      h.box(-2, Y + 11, -2, 1, Y + 11, 1, c);
      break;
    case 8: // bowl cut
      h.box(-5, Y + 3, -5, 4, Y + 8, -5, c);
      h.box(-5, Y + 3, -4, -5, Y + 8, 3, c);
      h.box(4, Y + 3, -4, 4, Y + 8, 3, c);
      h.box(-4, Y + 5, 4, 3, Y + 7, 4, c);
      break;
    default: // 1: short
      break;
  }
}

/** Beards and moustaches, eight styles following the 2D options. */
function beardOn(h: Vox, look: CharLook) {
  const b = look.beard;
  if (!b) return;
  const Y = HEAD_Y;
  const c = look.hair;
  const d = tint(look.hair, 0.85);
  const tache = () => h.box(-2, Y + 2, 4, 1, Y + 2, 4, d);
  switch (b) {
    case 1: // short full
      tache();
      h.box(-4, Y, 3, 3, Y + 1, 4, (x, y) => (y === Y + 1 && (x === -1 || x === 0) ? tint(look.skin, 0.68) : c));
      break;
    case 2: // round full beard
      tache();
      h.box(-4, Y - 2, 3, 3, Y + 1, 4, (x, y) => (y === Y + 1 && (x === -1 || x === 0) ? tint(look.skin, 0.68) : c));
      h.box(-3, Y - 3, 3, 2, Y - 3, 4, d);
      h.box(-5, Y, -1, -5, Y + 2, 2, c);
      h.box(4, Y, -1, 4, Y + 2, 2, c);
      break;
    case 3: // moustache and stubble
      tache();
      h.box(-3, Y, 3, 2, Y, 3, mix(look.skin, look.hair, 0.55));
      break;
    case 4: // curled moustache
      h.box(-3, Y + 2, 4, 2, Y + 2, 4, d);
      h.set(-4, Y + 3, 4, d);
      h.set(3, Y + 3, 4, d);
      break;
    case 5: // chin tuft
      h.box(-1, Y - 1, 4, 0, Y + 0, 4, c);
      break;
    case 6: // small moustache
      h.box(-1, Y + 2, 4, 0, Y + 2, 4, d);
      break;
    case 7: // long pointed beard
      tache();
      h.box(-2, Y - 1, 4, 1, Y + 0, 4, c);
      h.box(-1, Y - 4, 4, 0, Y - 2, 4, c);
      break;
    case 8: // big square beard
      tache();
      h.box(-4, Y - 3, 3, 3, Y + 1, 5, (x, y, z) => (y === Y + 1 && z === 5 && (x === -1 || x === 0) ? tint(look.skin, 0.68) : (y + x) % 3 === 0 ? d : c));
      h.box(-5, Y, -1, -5, Y + 3, 2, c);
      h.box(4, Y, -1, 4, Y + 3, 2, c);
      break;
  }
}

/** Hats and helmets. Returns the top of the head in voxels. */
function hatOn(h: Vox, look: CharLook, seed: number): number {
  const Y = HEAD_Y;
  let top = Y + 9;
  const helmet = look.extras.includes("helmet");
  const open = look.extras.includes("openHelm");
  if (helmet || open) {
    const steel = speckle(0xc2c6ce, 0.05, seed);
    h.box(-5, Y + 4, -5, 4, Y + 9, 4, (x, y, z) => (z === 4 && y <= Y + 7 && !(helmet && y === Y + 5) ? null : steel(x, y, z)));
    if (helmet) h.box(-5, Y + 1, 4, 4, Y + 4, 4, (x, y) => (y === Y + 3 && x !== -1 && x !== 0 ? 0x1a1a1e : steel(x, y, 4)));
    else h.box(-5, Y + 1, -5, 4, Y + 4, -5, steel);
    h.box(-1, Y + 10, -3, 0, Y + 11, 2, look.trim); // crest
    return Y + 12;
  }
  if (look.extras.includes("hood")) {
    // The hood is the character's own cloth colour (hatMain), with a lighter rim round the face.
    const c = speckle(look.hatMain, 0.06, seed);
    for (let x = -5; x <= 4; x++) {
      h.set(x, Y - 1, 4, look.hatTrim);
      h.set(x, Y + 8, 4, look.hatTrim);
    }
    h.box(-5, Y - 1, -5, 4, Y + 9, 4, (x, y, z) => (z >= 3 && x >= -4 && x <= 3 && y >= Y && y <= Y + 7 ? null : c(x, y, z)));
    h.box(-4, Y + 8, 4, 3, Y + 8, 4, c);
    h.box(-1, Y + 10, -5, 0, Y + 10, -3, c);
    return Y + 11;
  }
  if (look.extras.includes("strawHat")) {
    h.blob(-0.5, Y + 9, -0.5, 6.6, 0.5, 6.6, speckle(0xd9b45a, 0.1, seed));
    h.box(-4, Y + 9, -4, 3, Y + 11, 3, speckle(0xd9b45a, 0.1, seed + 1));
    h.box(-4, Y + 9, -4, 3, Y + 9, 3, 0xb03a2e);
    return Y + 12;
  }
  const n = look.hat;
  if (!n) return top;
  const m = speckle(look.hatMain, 0.05, seed);
  if (n <= 8) {
    // Headbands; the even ones are knotted with tails at the back.
    h.box(-5, Y + 6, -5, 4, Y + 6, 4, (x, y, z) => (x > -5 && x < 4 && z > -5 && z < 4 ? null : m(x, y, z)));
    if (n % 2 === 0) {
      h.box(-1, Y + 4, -6, 0, Y + 6, -6, look.hatTrim);
      h.set(-2, Y + 3, -6, look.hatTrim);
      h.set(1, Y + 3, -6, look.hatTrim);
    }
  } else if (n <= 12) {
    // Horned helmets.
    h.box(-5, Y + 5, -5, 4, Y + 9, 4, (x, y, z) => (z === 4 && y <= Y + 7 ? null : m(x, y, z)));
    h.box(-5, Y + 5, -5, 4, Y + 5, 4, (x, y, z) => (z === 4 ? null : look.hatTrim));
    for (const s of [-1, 1]) {
      const bx = s < 0 ? -6 : 5;
      h.box(bx, Y + 7, -1, bx + s, Y + 8, 0, 0xf0e8d0);
      h.box(bx + s, Y + 9, -1, bx + 2 * s, Y + 10, 0, 0xf0e8d0);
      h.set(bx + 2 * s, Y + 11, -1, 0xe0d4b0);
    }
    top = Y + 11;
  } else {
    // Wide-brimmed pointed hats.
    h.blob(-0.5, Y + 8, -0.5, 7.2, 0.5, 7.2, m);
    for (let i = 0; i < 6; i++) h.box(-4 + Math.floor(i * 0.6), Y + 9 + i, -4 + Math.floor(i * 0.6), 3 - Math.floor(i * 0.6), Y + 9 + i, 3 - Math.floor(i * 0.6), m);
    h.box(-4, Y + 9, -4, 3, Y + 9, 3, look.hatTrim);
    h.box(0, Y + 15, -1, 1, Y + 16, 0, m); // tip, bent back
    top = Y + 17;
  }
  return top;
}
