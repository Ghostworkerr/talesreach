import { buildPerson, NPC_LOOKS, type CharLook, type Figure3 } from "./characters.js";
import { Vox, hash3, mix, speckle, tint, type Rgb } from "./voxelKit.js";

/**
 * Every monster kind has its own 3D model (art direction: "a wolf is a wolf"). Built from voxels in
 * code, coloured after their 2D look. Humanoid ones start from the person builder and are changed;
 * beasts use a four-legged builder. All face +z with feet at y = 0, in voxels of 1/16 tile.
 * `scale` makes them the right size next to a person (a crab knee-high, the giant towering).
 */
export interface MonsterModel extends Figure3 {
  scale: number;
  /** Four-legged: legs are the front pair, arms the back pair (they swing opposite when walking). */
  quadruped: boolean;
}

const base = (o: Partial<CharLook>): CharLook => ({ ...NPC_LOOKS.server!, beard: 0, extras: [], pattern: null, pads: false, garment: "tunic", hat: 0, ...o });

function humanoid(look: CharLook, seed: number, scale: number, mod?: (f: Figure3) => void): MonsterModel {
  const f = buildPerson(look, seed);
  mod?.(f);
  return { ...f, scale, quadruped: false };
}

/** Clear a part of a model (to rebuild a head, say). */
function wipe(v: Vox) {
  v.cells.clear();
}

interface Beast {
  body: Rgb;
  belly: Rgb;
  leg: Rgb;
  len: number; // body length (z)
  wide: number; // body half-width
  high: number; // body height
  legLen: number;
  head: (h: Vox, y: number, z: number) => void;
  tail?: (t: Vox, y: number, z: number) => void;
  back?: (t: Vox, y: number) => void;
}

/** A four-legged animal from a few measurements. */
function beast(b: Beast, seed: number, scale: number): MonsterModel {
  const torso = new Vox();
  const head = new Vox();
  const legs = [new Vox(), new Vox(), new Vox(), new Vox()] as const;
  const y0 = b.legLen;
  const z0 = -Math.floor(b.len / 2);
  const z1 = z0 + b.len - 1;
  const fur = speckle(b.body, 0.1, seed);
  torso.box(-b.wide, y0, z0, b.wide - 1, y0 + b.high - 1, z1, (x, y, z) => (y === y0 ? b.belly : fur(x, y, z)));
  // Round the body's top edges.
  for (const x of [-b.wide, b.wide - 1]) for (const z of [z0, z1]) torso.set(x, y0 + b.high - 1, z, null);
  b.back?.(torso, y0 + b.high);
  b.tail?.(torso, y0 + b.high - 2, z0 - 1);
  b.head(head, y0 + b.high - 2, z1 + 1);
  const lw = Math.max(1, Math.floor(b.wide / 2));
  const spots: [number, number][] = [[-b.wide, z1 - 1], [b.wide - lw, z1 - 1], [-b.wide, z0 + 1], [b.wide - lw, z0 + 1]];
  legs.forEach((leg, i) => {
    const [x, z] = spots[i]!;
    leg.box(x, 0, z - (lw > 1 ? 1 : 0), x + lw - 1, b.legLen - 1, z, speckle(b.leg, 0.08, seed + i));
    leg.box(x, 0, z - (lw > 1 ? 1 : 0), x + lw - 1, 0, z, tint(b.leg, 0.6));
  });
  const piv = (i: number): [number, number, number] => [spots[i]![0] + lw / 2, b.legLen, spots[i]![1]];
  return {
    head, torso, legL: legs[0], legR: legs[1], armL: legs[2], armR: legs[3],
    pivots: { head: [0, y0 + b.high - 2, z1], torso: [0, 0, 0], legL: piv(0), legR: piv(1), armL: piv(2), armR: piv(3) },
    top: y0 + b.high + 6, scale, quadruped: true,
  };
}

const eyes = (h: Vox, y: number, z: number, gap: number, c: Rgb) => {
  h.set(-gap - 1, y, z, c);
  h.set(gap, y, z, c);
};

export const MONSTER_KINDS = [
  "scarecrow", "dummy", "field_rat", "wild_boar", "grey_wolf", "goblin_scout", "goblin_shaman", "bog_lurker", "forest_troll", "ghoul", "bandit",
  "hollow_stag", "harpy", "rock_golem", "frost_giant", "shore_crab", "smuggler", "sea_serpent", "skeleton", "cultist", "elder_wyrm",
  "necromancer", "ashen_killer",
] as const;

/** Build a monster by kind (unknown kinds get a generic beast so nothing is ever invisible). */
export function buildMonster(kind: string, seed = 0): MonsterModel {
  switch (kind) {
    case "scarecrow":
      return scarecrow(seed);
    case "dummy":
      return dummy(seed);
    case "field_rat":
      return beast({
        body: 0x8a7a6a, belly: 0xb8a898, leg: 0xd89a9a, len: 7, wide: 2, high: 4, legLen: 2,
        head: (h, y, z) => {
          h.box(-2, y - 1, z, 1, y + 2, z + 2, speckle(0x8a7a6a, 0.08, seed));
          h.box(-1, y - 1, z + 3, 0, y + 1, z + 3, 0x9a8a7a);
          h.set(-1, y, z + 4, 0xe88a9a);
          h.set(0, y, z + 4, 0xe88a9a);
          h.box(-3, y + 3, z, -2, y + 4, z, 0xd8a0a0); // round ears
          h.box(1, y + 3, z, 2, y + 4, z, 0xd8a0a0);
          eyes(h, y + 1, z + 3, 1, 0x101010);
        },
        tail: (t, y, z) => {
          for (let i = 0; i < 8; i++) t.set(0, y - Math.floor(i / 3), z - i, 0xe0a0a8);
        },
      }, seed, 0.75);
    case "wild_boar":
      return beast({
        body: 0x5a3e2c, belly: 0x7a5a42, leg: 0x3a281c, len: 12, wide: 4, high: 7, legLen: 3,
        head: (h, y, z) => {
          h.box(-3, y - 3, z, 2, y + 2, z + 3, speckle(0x5a3e2c, 0.1, seed));
          h.box(-2, y - 3, z + 4, 1, y - 1, z + 5, 0x8a6a5a); // snout
          h.box(-1, y - 2, z + 6, 0, y - 2, z + 6, 0x3a2420);
          h.box(-3, y - 3, z + 4, -3, y - 1, z + 5, 0xf4ecd8); // tusks
          h.box(2, y - 3, z + 4, 2, y - 1, z + 5, 0xf4ecd8);
          h.set(-4, y + 3, z + 1, 0x3a281c);
          h.set(3, y + 3, z + 1, 0x3a281c);
          eyes(h, y + 1, z + 4, 2, 0xd04020);
        },
        back: (t, y) => {
          for (let z = -5; z <= 5; z++) t.set(-1 + (z % 2 === 0 ? 0 : 1), y, z, 0x2a1c14); // bristle ridge
        },
        tail: (t, y, z) => t.box(0, y, z, 0, y + 1, z, 0x3a281c),
      }, seed, 1);
    case "grey_wolf":
      return beast({
        body: 0x8a8e94, belly: 0xd6d8da, leg: 0x7a7e84, len: 12, wide: 3, high: 5, legLen: 6,
        head: (h, y, z) => {
          h.box(-3, y - 1, z, 2, y + 3, z + 3, speckle(0x8a8e94, 0.08, seed));
          h.box(-2, y - 1, z + 4, 1, y + 1, z + 7, 0xa8acb2); // snout
          h.box(-2, y - 1, z + 4, 1, y - 1, z + 7, 0xe8e8e8);
          h.box(-1, y + 1, z + 7, 0, y + 1, z + 7, 0x202020); // nose
          h.box(-3, y + 4, z + 1, -2, y + 6, z + 1, 0x7a7e84); // pointed ears
          h.box(1, y + 4, z + 1, 2, y + 6, z + 1, 0x7a7e84);
          h.set(-3, y + 6, z + 1, null);
          h.set(2, y + 6, z + 1, null);
          eyes(h, y + 2, z + 4, 2, 0xf0c030);
        },
        tail: (t, y, z) => {
          t.box(-1, y - 1, z, 0, y + 1, z - 2, 0x8a8e94);
          t.box(-1, y - 3, z - 3, 0, y, z - 5, 0x9a9ea4);
          t.box(-1, y - 4, z - 6, 0, y - 3, z - 6, 0xe8e8e8);
        },
        back: (t, y) => t.box(-2, y - 1, 2, 1, y, 5, 0x6e7278), // ruff
      }, seed, 1);
    case "hollow_stag":
      return beast({
        body: 0x3a3530, belly: 0x5a524a, leg: 0x2a2622, len: 12, wide: 3, high: 6, legLen: 9,
        head: (h, y, z) => {
          h.box(-2, y, z, 1, y + 8, z + 2, speckle(0x3a3530, 0.12, seed)); // long neck
          h.box(-2, y + 7, z + 3, 1, y + 9, z + 6, 0x4a443e);
          eyes(h, y + 9, z + 5, 2, 0x7ff0ff);
          // Branching antlers, faintly glowing.
          for (const s of [-1, 1]) {
            const x = s < 0 ? -2 : 1;
            for (let i = 0; i < 6; i++) h.set(x + s * Math.floor(i / 2), y + 10 + i, z + 3 - Math.floor(i / 3), 0xa8e8e0);
            h.box(x + s * 3, y + 13, z + 3, x + s * 5, y + 13, z + 3, 0xa8e8e0);
            h.box(x + s, y + 15, z + 1, x + s * 3, y + 16, z + 1, 0xa8e8e0);
          }
        },
        back: (t, y) => {
          for (let z = -5; z <= 5; z += 2) t.set(0, y, z, 0x4a6a3a); // moss
        },
        tail: (t, y, z) => t.box(-1, y, z, 0, y + 1, z, 0xe8e0d0),
      }, seed, 1.25);
    case "shore_crab":
      return crab(seed);
    case "bog_lurker":
      return lurker(seed);
    case "sea_serpent":
      return serpent(seed);
    case "elder_wyrm":
      return wyrm(seed);
    case "rock_golem":
      return golem(seed);
    case "goblin_scout":
      return humanoid(base({ skin: 0x7aa84a, face: "orc", hairStyle: 7, hair: 0x2a2a20, top: 0x6b5032, trim: 0x3a2a1a, sleeves: 0x7aa84a, legs: 0x4a3a28, boots: 0x2a2018 }), seed, 0.72, (f) => {
        goblinEars(f.head, 0x7aa84a);
        f.armR.box(5, 2, 1, 5, 5, 1, 0xc8ccd2); // dagger
      });
    case "goblin_shaman":
      return humanoid(base({ skin: 0x6a9a48, face: "orc", hairStyle: 0, top: 0x6a4a8a, trim: 0xd8c050, garment: "robe", sleeves: 0x6a4a8a, legs: 0x6a4a8a, boots: 0x2a2018 }), seed, 0.75, (f) => {
        goblinEars(f.head, 0x6a9a48);
        // Feathered bone mask headdress.
        f.head.box(-4, 21, -2, 3, 22, 1, 0xf0e8d8);
        for (let x = -4; x <= 3; x += 2) f.head.box(x, 23, -1, x, 26, -1, x % 4 === 0 ? 0xd04030 : 0x40a0d0);
        // Staff with a glowing skull.
        for (let y = -2; y <= 18; y++) f.armR.set(5, y, 1, 0x6b4a2a);
        f.armR.box(4, 19, 0, 6, 21, 2, 0xf0ecdc);
        f.armR.set(4, 20, 2, 0x60ff90);
        f.armR.set(6, 20, 2, 0x60ff90);
      });
    case "forest_troll":
      return humanoid(base({ skin: 0x6e8a5a, face: "orc", hairStyle: 0, top: 0x5a4a32, trim: 0x3a2e20, sleeves: 0x6e8a5a, legs: 0x6e8a5a, boots: 0x4e6a3a }), seed, 1.6, (f) => {
        f.head.box(-4, 20, -4, 3, 21, 3, 0x4a6a32); // moss on head
        f.torso.box(-4, 4, -2, 3, 6, 2, 0x5a4a32); // loincloth
        for (let i = 0; i < 6; i++) f.torso.set(-4 + ((i * 3) % 8), 10 + (i % 3), -3, 0x4a6a32);
        // A huge club.
        for (let y = -6; y <= 5; y++) f.armR.box(5, y, 1, 6, y, 2, y < -2 ? 0x5a3e24 : 0x6b4a2a);
        f.armR.box(4, -8, 0, 7, -6, 3, 0x5a3e24);
      });
    case "ghoul":
      return humanoid(base({ skin: 0x8aa07a, face: "plain", hairStyle: 0, hair: 0x3a3a34, top: 0x5a5448, trim: 0x3a362e, sleeves: 0x9aa890, legs: 0x4a4638, boots: 0x9aa890 }), seed, 1, (f) => {
        // Hollow glowing eyes and long claws; torn rags.
        f.head.box(-3, 16, 3, -2, 17, 3, 0x101010);
        f.head.box(1, 16, 3, 2, 17, 3, 0x101010);
        f.head.set(-3, 16, 3, 0xc0ff60);
        f.head.set(2, 16, 3, 0xc0ff60);
        // Long arms that hang past the knees, ending in pale claws.
        for (const arm of [f.armL, f.armR]) {
          const x = arm === f.armL ? -6 : 4;
          arm.box(x, 1, -1, x + 1, 6, 0, 0x8aa07a);
          arm.box(x, -1, 0, x + 1, 0, 1, 0xe8e8d0);
          arm.set(x, -2, 1, 0xe8e8d0);
          arm.set(x + 1, -2, 1, 0xe8e8d0);
        }
        f.head.box(-4, 21, -4, 3, 21, 3, 0x9aa890); // bald, sickly scalp
        for (let x = -4; x <= 3; x += 2) f.torso.set(x, 5, 1, 0x5a5448);
      });
    case "bandit":
      return humanoid(base({ skin: 0xd8a07a, hairStyle: 1, hair: 0x3a2618, top: 0x6b4a2e, trim: 0x2e2218, sleeves: 0x4a3a2a, legs: 0x3a3028, boots: 0x231a12, hatMain: 0x3e4a30, hatTrim: 0x2a3020, extras: ["hood"] }), seed, 1.04, (f) => {
        f.head.box(-4, 13, 4, 3, 15, 4, 0xa82a22); // red face mask
        f.head.box(-5, 13, -1, 4, 14, 3, 0xa82a22);
        // A loot sack slung on the back (reads from above) and a belt across the chest.
        f.torso.blob(0, 9, -4, 3, 3, 2, (x, y, z) => (hash3(x, y, z) < 0.25 ? 0xb89a68 : 0xd0b07a));
        f.torso.box(-1, 12, -6, 0, 13, -5, 0x8a6a3a);
        for (let y = 4; y <= 11; y++) f.torso.set(-4 + Math.floor((y - 4) * 1.1), y, 2, 0x2a1c12);
        // A long, broad blade held out front.
        for (let y = -6; y <= 4; y++) f.armR.box(5, y, 1, 6, y, 1, y === -6 ? 0x9aa0a8 : 0xd8dce2);
        f.armR.box(3, 5, 0, 8, 5, 2, 0x5a3a1e);
      });
    case "smuggler":
      return humanoid(base({ skin: 0xc8906a, hairStyle: 2, hair: 0x2a1e18, beard: 3, garment: "coat", top: 0x2a3e62, trim: 0xd8b45a, sleeves: 0x2a3e62, legs: 0x5a4632, boots: 0x231a12 }), seed, 1, (f) => {
        // Tricorn hat and an eye patch; a cutlass.
        // A brown tricorn with a gold trim and a red bandana showing under it.
        f.head.box(-4, 21, -4, 3, 21, 3, 0x4a3424);
        f.head.box(-3, 22, -3, 2, 24, 2, 0x4a3424);
        f.head.box(-4, 22, -4, 3, 22, -4, 0xc8a040);
        f.head.box(-4, 20, -4, 3, 20, 3, 0xb83a2a);
        f.head.box(-3, 16, 3, -2, 17, 4, 0x101010);
        f.head.box(-4, 18, 3, 3, 18, 3, 0x101010);
        for (let y = -3; y <= 4; y++) f.armR.set(5 + (y < 0 ? 1 : 0), y, 1, 0xd0d4da);
        f.armR.box(4, 5, 0, 6, 5, 2, 0xc8a040);
      });
    case "skeleton":
      return skeleton(seed);
    case "cultist":
      return humanoid(base({ skin: 0x2a1418, hairStyle: 0, garment: "robe", top: 0x5a1a22, trim: 0xc8a040, sleeves: 0x5a1a22, legs: 0x5a1a22, boots: 0x1a1012, hatMain: 0x8a1e2a, hatTrim: 0xc8a040, extras: ["hood"] }), seed, 1.12, (f) => {
        // A tall pointed hood, and a shadowed face with burning eyes.
        for (let i = 0; i < 5; i++) f.head.box(-3 + Math.floor(i / 2), 23 + i, -3 + Math.floor(i / 2), 2 - Math.floor(i / 2), 23 + i, 2 - Math.floor(i / 2), tint(0x8a1e2a, 1 - i * 0.04));
        f.head.box(-4, 13, 3, 3, 20, 3, 0x14080a);
        f.head.set(-3, 16, 3, 0xff5030);
        f.head.set(2, 16, 3, 0xff5030);
        f.torso.box(-1, 8, 2, 0, 10, 2, 0xe8c050); // sigil
        f.torso.set(-2, 9, 2, 0xe8c050);
        f.torso.set(1, 9, 2, 0xe8c050);
        f.armL.blob(-5, 4, 1, 1.3, 1.3, 1.3, 0xff7a30); // fire in hand
      });
    case "necromancer":
      // Morvane the Gravecaller: a tall bone-white robe, a crown of grave-candles, a staff topped with a skull.
      return humanoid(base({ skin: 0xc8c8b8, face: "plain", hairStyle: 2, hair: 0xe8e8e0, beard: 5, garment: "robe", top: 0x2a2a34, trim: 0x8ad8b0, sleeves: 0x2a2a34, legs: 0x1e1e26, boots: 0x121216, extras: [] }), seed, 1.3, (f) => {
        f.head.box(-4, 21, -4, 3, 21, 3, 0x3a3a44); // iron circlet
        for (const x of [-4, -1, 2]) {
          f.head.box(x, 22, 0, x, 23, 0, 0xf0ecd8); // candles
          f.head.set(x, 24, 0, 0x9affc8); // ghost-flames
        }
        f.head.set(-3, 16, 3, 0x9affc8);
        f.head.set(2, 16, 3, 0x9affc8);
        f.torso.box(-1, 6, 2, 0, 11, 2, 0x8ad8b0); // trim down the front
        for (let y = -8; y <= 8; y++) f.armR.set(5, y, 1, 0x4a3a2a); // staff
        f.armR.blob(5, 10, 1, 1.6, 1.6, 1.6, 0xf0ecd8); // skull
        f.armR.set(5, 10, 3, 0x9affc8);
      });
    case "ashen_killer":
      // A grey-cloaked figure with an ash-grey mask and two short knives.
      return humanoid(base({ skin: 0xa8a8a0, face: "plain", hairStyle: 0, garment: "coat", top: 0x6a6a66, trim: 0x3a3a38, sleeves: 0x6a6a66, legs: 0x4a4a48, boots: 0x2a2a28, hatMain: 0x5a5a56, hatTrim: 0x3a3a38, extras: ["hood"] }), seed, 1.04, (f) => {
        f.head.box(-4, 13, 3, 3, 19, 3, 0xc8c8c0); // ash mask
        f.head.box(-3, 16, 4, -2, 16, 4, 0x101010);
        f.head.box(1, 16, 4, 2, 16, 4, 0x101010);
        for (let y = -3; y <= 2; y++) f.armR.set(5, y, 1, 0xd0d4da);
        for (let y = -3; y <= 2; y++) f.armL.set(-6, y, 1, 0xd0d4da);
        f.torso.box(-4, 4, -3, 3, 12, -3, 0x5a5a56); // cloak behind
      });
    case "harpy":
      return harpy(seed);
    case "frost_giant":
      return humanoid(base({ skin: 0xa8c8e0, face: "plain", hairStyle: 2, hair: 0xf0f6ff, beard: 8, top: 0xd8d0c0, trim: 0x7a6a5a, sleeves: 0xa8c8e0, legs: 0x8a7a68, boots: 0x6a5a48, extras: [] }), seed, 2.3, (f) => {
        // Fur mantle and an ice crown.
        f.torso.box(-6, 10, -3, 5, 13, 2, (x, y, z) => (hash3(x, y, z) < 0.3 ? 0xc8beac : 0xe8e0d0));
        for (let x = -4; x <= 3; x += 2) f.head.box(x, 22, -1, x, 24 + (x === -2 || x === 1 ? 0 : 1), -1, 0xbfe8ff);
        for (let y = -6; y <= 4; y++) f.armR.box(5, y, 1, 6, y, 2, y < -2 ? 0xbfe8ff : 0x9ad0f0); // ice club
      });
    default:
      return beast({ body: 0x8a7a6a, belly: 0xa89a8a, leg: 0x5a4a3a, len: 9, wide: 3, high: 5, legLen: 4, head: (h, y, z) => h.box(-2, y - 1, z, 1, y + 2, z + 3, 0x8a7a6a) }, seed, 1);
  }
}

function goblinEars(h: Vox, skin: Rgb) {
  for (const s of [-1, 1]) {
    const x = s < 0 ? -5 : 4;
    h.box(x, 16, -1, x + s * 2, 17, 0, skin);
    h.set(x + s * 3, 18, -1, skin);
  }
}

function scarecrow(seed: number): MonsterModel {
  const head = new Vox();
  const torso = new Vox();
  const armL = new Vox();
  const armR = new Vox();
  const legL = new Vox();
  const legR = new Vox();
  const pole = 0x6b4a2a;
  const straw = speckle(0xe0c060, 0.15, seed);
  // The pole and crossbar.
  torso.box(-1, 0, -1, 0, 13, 0, speckle(pole, 0.08, seed));
  // Patched shirt stuffed with straw, a rope belt, straw poking out below.
  torso.box(-4, 6, -2, 3, 12, 1, (x, y, z) => ((x + y) % 5 === 0 && z === 1 ? 0xa84a3a : (x - y) % 7 === 0 ? 0x5a7a9a : tint(0x7a8a5a, 0.9 + hash3(x, y, z) * 0.2)));
  torso.box(-4, 7, -2, 3, 7, 1, 0xb08a50);
  for (let x = -4; x <= 3; x++) torso.box(x, 4 + (x % 2 === 0 ? 0 : 1), -1, x, 5, 0, straw);
  // Arms held out along the crossbar, straw hands.
  armL.box(-11, 11, -1, -5, 12, 0, (x, y, z) => (x > -9 ? 0x7a8a5a : speckle(0xe0c060, 0.15, seed)(x, y, z)));
  armR.box(4, 11, -1, 10, 12, 0, (x, y, z) => (x < 8 ? 0x7a8a5a : speckle(0xe0c060, 0.15, seed)(x, y, z)));
  armL.box(-12, 10, -1, -12, 13, 0, straw);
  armR.box(11, 10, -1, 11, 13, 0, straw);
  // A sack head: stitched X eyes, a stitched grin.
  head.box(-3, 13, -3, 2, 19, 2, speckle(0xc8a878, 0.08, seed));
  for (const ex of [-2, 1]) {
    head.set(ex, 17, 3, 0x2a1a10);
    head.set(ex - 1 + (ex < 0 ? 0 : 1), 16, 3, 0x2a1a10);
  }
  for (let x = -2; x <= 1; x++) head.set(x, 14 + (x === -2 || x === 1 ? 1 : 0), 3, 0x2a1a10);
  head.set(-1, 15, 3, 0xd87a30); // a little carrot nose
  head.box(-1, 13, -3, 0, 13, 2, 0xb08a50); // tied at the neck
  // A floppy straw hat.
  head.blob(-0.5, 20, -0.5, 4.8, 0.6, 4.8, speckle(0xd8b050, 0.12, seed));
  head.box(-3, 20, -3, 2, 21, 2, speckle(0xd8b050, 0.12, seed + 1));
  head.box(-2, 22, -2, 1, 23, 1, speckle(0xd8b050, 0.12, seed + 2));
  head.box(-3, 21, -3, 2, 21, 2, 0x8a3a2a);
  // Straw tufts sticking out of the sleeves' ends and from under the hat.
  for (const x of [-4, 3]) head.set(x, 18, 1, 0xe0c060);
  return { head, torso, armL, armR, legL, legR, pivots: { head: [0, 13, 0], torso: [0, 0, 0], armL: [-5, 12, 0], armR: [5, 12, 0], legL: [0, 0, 0], legR: [0, 0, 0] }, top: 24, scale: 1.15, quadruped: false };
}

function dummy(seed: number): MonsterModel {
  const head = new Vox();
  const torso = new Vox();
  const empty = () => new Vox();
  torso.box(-1, 0, -1, 0, 6, 0, 0x6b4a2a);
  torso.box(-3, -0, -3, 2, 0, 2, 0x5a3e24); // base
  // A round straw body bound with rope, a red target painted on.
  torso.blob(-0.5, 10, -0.5, 4.2, 4.6, 3.4, (x, y, z) => (y === 8 || y === 12 ? 0x9a7040 : speckle(0xe0c060, 0.14, seed)(x, y, z)));
  for (const [x, y, c] of [[-1, 10, 0xc83a2a], [0, 10, 0xc83a2a], [-1, 11, 0xc83a2a], [0, 11, 0xc83a2a], [-2, 10, 0xf4ecd8], [1, 10, 0xf4ecd8], [-1, 9, 0xf4ecd8], [0, 12, 0xf4ecd8]] as const) torso.set(x, y, 3, c);
  head.blob(-0.5, 16, -0.5, 2.6, 2.6, 2.6, speckle(0xd8b060, 0.14, seed + 1));
  head.box(-1, 14, -1, 0, 14, 0, 0x9a7040);
  return { head, torso, armL: empty(), armR: empty(), legL: empty(), legR: empty(), pivots: { head: [0, 14, 0], torso: [0, 0, 0], armL: [0, 0, 0], armR: [0, 0, 0], legL: [0, 0, 0], legR: [0, 0, 0] }, top: 19, scale: 1, quadruped: false };
}

function crab(seed: number): MonsterModel {
  const torso = new Vox();
  const head = new Vox();
  const shell = speckle(0xd8582e, 0.1, seed);
  torso.blob(-0.5, 4, -0.5, 6, 2.2, 4.5, (x, y, z) => (y <= 2 ? 0xf0c0a0 : shell(x, y, z)));
  for (let x = -4; x <= 3; x += 2) torso.set(x, 6, 0, 0xe87048); // shell bumps
  // Eyes on stalks.
  head.box(-2, 6, 3, -2, 8, 3, 0xd8582e);
  head.box(1, 6, 3, 1, 8, 3, 0xd8582e);
  head.set(-2, 9, 3, 0x101010);
  head.set(1, 9, 3, 0x101010);
  // Big claws on the front pair; thin legs at the sides.
  const claw = (x: number) => {
    const v = new Vox();
    v.box(x, 2, 3, x + 1, 3, 6, 0xd8582e);
    v.box(x - 1, 2, 7, x + 2, 5, 9, (_, y) => (y === 3 ? 0x6a2a18 : 0xe8683a));
    return v;
  };
  const legs = (x: number) => {
    const v = new Vox();
    for (let z = -3; z <= 1; z += 2) v.box(x, 0, z, x + (x < 0 ? -2 : 2), 2, z, 0xc04a28);
    return v;
  };
  return {
    head, torso, legL: claw(-6), legR: claw(5), armL: legs(-6), armR: legs(5),
    pivots: { head: [0, 6, 3], torso: [0, 0, 0], legL: [-5, 3, 3], legR: [5, 3, 3], armL: [-6, 2, 0], armR: [6, 2, 0] },
    top: 10, scale: 0.85, quadruped: true,
  };
}

function lurker(seed: number): MonsterModel {
  const torso = new Vox();
  const head = new Vox();
  const skin = speckle(0x5a6e3a, 0.14, seed);
  torso.blob(-0.5, 5, -0.5, 6, 5, 6, (x, y, z) => (y <= 2 ? 0x8a9a5a : hash3(x, y, z) < 0.15 ? 0x3a4a22 : skin(x, y, z)));
  // A wide mouth and two bulging eyes on top; reeds stuck to its back.
  torso.box(-4, 4, 5, 3, 4, 5, 0x2a1a14);
  head.blob(-3, 10, 2, 1.6, 1.6, 1.6, 0xe8e0a0);
  head.blob(2, 10, 2, 1.6, 1.6, 1.6, 0xe8e0a0);
  head.set(-3, 10, 4, 0x101010);
  head.set(2, 10, 4, 0x101010);
  for (const x of [-3, 0, 2]) for (let y = 9; y <= 13; y++) torso.set(x, y, -3, 0x7a8a3a);
  const foot = (x: number, z: number) => new Vox().box(x, 0, z, x + 2, 1, z + 2, 0x4a5a2e);
  return {
    head, torso, legL: foot(-6, 2), legR: foot(4, 2), armL: foot(-6, -4), armR: foot(4, -4),
    pivots: { head: [0, 9, 2], torso: [0, 0, 0], legL: [-5, 1, 3], legR: [5, 1, 3], armL: [-5, 1, -3], armR: [5, 1, -3] },
    top: 15, scale: 1.1, quadruped: true,
  };
}

function serpent(seed: number): MonsterModel {
  const torso = new Vox();
  const head = new Vox();
  const scale = speckle(0x2a8a8a, 0.12, seed);
  // One continuous body winding in an S along the ground in humps, thin at the tail, a pale
  // belly underneath and an orange fin along the spine; then the neck rears up.
  const steps = 60;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const z = -15 + t * 18;
    const x = Math.sin(t * Math.PI * 2.2) * 4;
    const hump = Math.max(0, Math.sin(t * Math.PI * 3)) * 2.5;
    const r = 1.1 + t * 1.5;
    const y = r + hump;
    torso.blob(x, y, z, r, r, r, (vx, vy, vz) => (vy < y - r * 0.4 ? 0xbfe4cc : scale(vx, vy, vz)));
    if (i % 3 === 0) torso.set(Math.round(x), Math.round(y + r) + 1, Math.round(z), 0xe0a040);
  }
  torso.set(Math.round(Math.sin(0) * 4), 1, -16, 0xe0a040); // tail fin
  torso.box(-1, 1, -17, 0, 2, -16, 0xe0a040);
  for (let y = 0; y <= 14; y++) torso.blob(Math.sin(y / 4) * 1.5, y, 3 + y * 0.2, 2.4, 1, 2.4, scale);
  for (let y = 2; y <= 14; y += 2) torso.box(-1, y, 0, 0, y, 0, 0xe0a040); // fin ridge
  head.box(-3, 14, 4, 2, 18, 10, speckle(0x2a8a8a, 0.1, seed + 1));
  head.box(-2, 14, 11, 1, 16, 12, 0x2a7a7a);
  head.box(-2, 14, 11, 1, 14, 12, 0xd84a4a);
  eyes(head, 17, 10, 2, 0xffe040);
  head.box(-4, 17, 5, -4, 20, 7, 0xe0a040); // frills
  head.box(3, 17, 5, 3, 20, 7, 0xe0a040);
  const none = () => new Vox();
  return { head, torso, legL: none(), legR: none(), armL: none(), armR: none(), pivots: { head: [0, 14, 6], torso: [0, 0, 0], legL: [0, 0, 0], legR: [0, 0, 0], armL: [0, 0, 0], armR: [0, 0, 0] }, top: 22, scale: 1.6, quadruped: false };
}

function wyrm(seed: number): MonsterModel {
  const m = beast({
    body: 0x8a2a1e, belly: 0xe0a060, leg: 0x6a1e16, len: 18, wide: 5, high: 8, legLen: 6,
    head: (h, y, z) => {
      for (let i = 0; i < 6; i++) h.box(-2, y + i, z + i, 1, y + i + 2, z + i + 1, speckle(0x8a2a1e, 0.1, seed));
      h.box(-3, y + 6, z + 6, 2, y + 10, z + 12, speckle(0x9a3222, 0.1, seed + 1));
      h.box(-2, y + 6, z + 13, 1, y + 7, z + 14, 0x7a2218);
      h.box(-2, y + 6, z + 13, 1, y + 6, z + 14, 0xffb040); // ember in the jaw
      eyes(h, y + 9, z + 11, 2, 0xffe040);
      for (const s of [-1, 1]) {
        const x = s < 0 ? -3 : 2;
        h.box(x, y + 11, z + 7, x, y + 13, z + 7, 0xe8dcc0);
        h.box(x + s, y + 14, z + 6, x + s, y + 15, z + 5, 0xe8dcc0);
      }
    },
    back: (t, y) => {
      for (let z = -8; z <= 8; z += 2) t.box(0, y, z, 0, y + 1, z, 0xe0a060); // spines
      // Great wings, half spread.
      for (const s of [-1, 1]) {
        const x0 = s < 0 ? -6 : 5;
        for (let i = 0; i < 12; i++) t.box(x0 + s * i, y + Math.floor(i / 2), -4 + Math.floor(i / 3), x0 + s * i, y + Math.floor(i / 2), 4 - Math.floor(i / 2), i % 4 === 0 ? 0x5a1810 : mix(0x8a2a1e, 0xd06040, 0.25));
      }
    },
    tail: (t, y, z) => {
      for (let i = 0; i < 14; i++) t.box(-1 + (i > 8 ? 1 : 0), y - Math.floor(i / 3), z - i, 0, y - Math.floor(i / 3) + (i < 8 ? 1 : 0), z - i, i === 13 ? 0xe0a060 : 0x8a2a1e);
    },
  }, seed, 3.2);
  return m;
}

function golem(seed: number): MonsterModel {
  const f = buildPerson(base({ skin: 0x8a8a86, hairStyle: 0 }), seed);
  const stone = (s: number) => speckle(0x8a8a86, 0.16, s);
  for (const v of [f.head, f.torso, f.armL, f.armR, f.legL, f.legR]) wipe(v);
  // Stacked boulders with moss and a glowing core.
  f.legL.box(-4, 0, -2, -1, 5, 1, stone(seed));
  f.legR.box(0, 0, -2, 3, 5, 1, stone(seed + 1));
  f.torso.box(-6, 6, -3, 5, 13, 2, (x, y, z) => (y === 13 && hash3(x, 0, z) < 0.5 ? 0x5a7a3a : stone(seed + 2)(x, y, z)));
  f.torso.box(-1, 9, 3, 0, 10, 3, 0xff9030);
  f.armL.box(-10, 3, -2, -7, 12, 1, stone(seed + 3));
  f.armR.box(6, 3, -2, 9, 12, 1, stone(seed + 4));
  f.armL.box(-11, 2, -2, -7, 4, 2, stone(seed + 5));
  f.armR.box(6, 2, -2, 10, 4, 2, stone(seed + 6));
  f.head.box(-3, 14, -2, 2, 18, 2, stone(seed + 7));
  f.head.box(-2, 16, 3, -1, 16, 3, 0xffb040);
  f.head.box(0, 16, 3, 1, 16, 3, 0xffb040);
  f.pivots.armL = [-8, 12, 0];
  f.pivots.armR = [8, 12, 0];
  return { ...f, top: 20, scale: 1.7, quadruped: false };
}

function skeleton(seed: number): MonsterModel {
  const f = buildPerson(base({ skin: 0xe8e2d0 }), seed);
  const bone = 0xe8e2d0;
  for (const v of [f.head, f.torso, f.armL, f.armR, f.legL, f.legR]) wipe(v);
  for (const [leg, x] of [[f.legL, -2], [f.legR, 1]] as const) {
    leg.box(x, 0, -1, x, 5, -1, bone);
    leg.box(x - 1, 0, -1, x, 0, 1, bone);
    leg.box(x - 1, 3, -1, x, 3, -1, tint(bone, 0.9));
  }
  f.torso.box(-3, 6, -1, 2, 6, 0, bone); // pelvis
  f.torso.box(-1, 6, -1, 0, 12, -1, bone); // spine
  for (let y = 8; y <= 11; y++) f.torso.box(-3, y, -1, 2, y, 1, (x, yy, z) => (z === 1 || x === -3 || x === 2 ? bone : null)); // ribs
  f.torso.box(-4, 12, -1, 3, 12, 0, bone);
  for (const [arm, x] of [[f.armL, -5], [f.armR, 4]] as const) {
    arm.box(x, 6, -1, x, 12, -1, bone);
    arm.box(x, 5, -1, x, 5, 0, tint(bone, 0.9));
  }
  for (let y = -2; y <= 5; y++) f.armR.set(4, y, 1, 0x9a6a4a); // rusty sword
  f.armR.box(3, 5, 1, 5, 5, 1, 0x6a4a3a);
  f.head.box(-3, 13, -3, 2, 19, 2, bone);
  f.head.box(-2, 16, 3, -1, 17, 3, 0x1a1414);
  f.head.box(1, 16, 3, 2, 17, 3, 0x1a1414);
  f.head.set(-2, 16, 3, 0x60c0ff);
  f.head.set(1, 16, 3, 0x60c0ff);
  f.head.box(-2, 13, 3, 1, 14, 3, (x, y) => ((x + y) % 2 === 0 ? 0xf4f0e4 : 0x2a2420)); // teeth
  return { ...f, top: 21, scale: 1, quadruped: false };
}

function harpy(seed: number): MonsterModel {
  const f = buildPerson(base({ face: "soft", skin: 0xd8b8c8, hairStyle: 4, hair: 0x5a3a6a, top: 0x6a4a7a, trim: 0x3a2a4a, sleeves: 0x6a4a7a, legs: 0xc8a040, boots: 0xc8a040 }), seed);
  wipe(f.armL);
  wipe(f.armR);
  wipe(f.legL);
  wipe(f.legR);
  // Wings for arms, bird legs with talons.
  for (const [arm, s] of [[f.armL, -1], [f.armR, 1]] as const) {
    for (let i = 0; i < 10; i++) {
      const x = s < 0 ? -5 - i : 4 + i;
      arm.box(x, 12 - Math.floor(i / 2) - 4 + (i > 6 ? 2 : 0), -2, x, 12 + (i < 4 ? 0 : -Math.floor(i / 3)), 0, i % 3 === 0 ? 0x4a2e5a : mix(0x6a4a7a, 0xa880b8, i / 12));
    }
  }
  for (const [leg, x] of [[f.legL, -2], [f.legR, 1]] as const) {
    leg.box(x, 1, 0, x, 5, 0, 0xc8a040);
    leg.box(x - 1, 0, 0, x + 1, 0, 2, 0x3a2a1a);
  }
  return { ...f, scale: 0.95, quadruped: false };
}

/** Exposed for tests: every kind builds into a non-empty model with a head. */
export function modelSize(m: MonsterModel): number {
  return m.head.size + m.torso.size + m.armL.size + m.armR.size + m.legL.size + m.legR.size;
}
