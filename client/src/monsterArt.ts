import Phaser from "phaser";

/**
 * Monsters drawn in code (task 2.6) until real sprites arrive: small, readable shapes in the
 * world's palette. Each faces right with its feet at (0, 0); the view flips it to face left.
 */
export interface MonsterLook {
  /** Shadow width. */
  shadow: number;
  /** Height of the body (health bar and name sit above it). */
  height: number;
  /** What flies off when it's hit. */
  bits: number;
  /** Colour of its fading-away effect when it falls. */
  fade: number;
  /** Bigger, slower animations. */
  heavy?: boolean;
  /** Four-legged (trots instead of walking upright). */
  beast?: boolean;
  /** A spirit: glows and fades to light. */
  spirit?: boolean;
  /** Has wings: they beat while it moves and flare before it strikes (task 5.1). */
  wings?: boolean;
}

export const MONSTER_LOOKS: Record<string, MonsterLook> = {
  field_rat: { shadow: 9, height: 8, bits: 0x8a7462, fade: 0x8a7462, beast: true },
  wild_boar: { shadow: 16, height: 13, bits: 0x7a4e32, fade: 0x7a4e32, beast: true },
  grey_wolf: { shadow: 16, height: 14, bits: 0x9a9aa2, fade: 0x9a9aa2, beast: true },
  goblin_scout: { shadow: 10, height: 17, bits: 0x6e9a4a, fade: 0x6e9a4a },
  goblin_shaman: { shadow: 10, height: 20, bits: 0x6e9a4a, fade: 0xc9a2ff },
  bog_lurker: { shadow: 17, height: 12, bits: 0x5f7a3a, fade: 0x5f7a3a },
  forest_troll: { shadow: 22, height: 30, bits: 0x6f7f5a, fade: 0x6f7f5a, heavy: true },
  ghoul: { shadow: 10, height: 17, bits: 0xb8c4b0, fade: 0xb8c4b0 },
  bandit: { shadow: 10, height: 21, bits: 0x8a2b1a, fade: 0x8a2b1a },
  hollow_stag: { shadow: 26, height: 36, bits: 0xcfe8ff, fade: 0xcfe8ff, heavy: true, beast: true, spirit: true },
  // Task 5.1.
  harpy: { shadow: 12, height: 18, bits: 0x9a7a5a, fade: 0x9a7a5a, wings: true },
  rock_golem: { shadow: 22, height: 28, bits: 0x9aa0a6, fade: 0x8a9096, heavy: true },
  frost_giant: { shadow: 26, height: 38, bits: 0xcfe6ff, fade: 0xcfe6ff, heavy: true },
  shore_crab: { shadow: 12, height: 8, bits: 0xd8603a, fade: 0xd8603a, beast: true },
  smuggler: { shadow: 10, height: 21, bits: 0x2a4a7a, fade: 0x2a4a7a },
  sea_serpent: { shadow: 24, height: 26, bits: 0x2e6a5a, fade: 0x5ab8a8, heavy: true },
  skeleton: { shadow: 10, height: 19, bits: 0xe8e2d0, fade: 0xe8e2d0 },
  cultist: { shadow: 10, height: 21, bits: 0x7a1e1e, fade: 0xff8a3a },
  elder_wyrm: { shadow: 46, height: 46, bits: 0x8a2a1a, fade: 0xff7a2a, heavy: true, beast: true, wings: true },
  // Notable figures (docs/NOTABLE_FIGURES.md).
  necromancer: { shadow: 13, height: 26, bits: 0xe8e2d0, fade: 0x9affc8 },
  ashen_killer: { shadow: 10, height: 21, bits: 0x9a9a94, fade: 0xc8c8c0 },
};

/** Big foes whose health shows across the top of the screen when you're near (task 5.1 adds more). */
export const BOSS_KINDS: Record<string, number> = { hollow_stag: 220, frost_giant: 220, sea_serpent: 220, elder_wyrm: 320, necromancer: 240, ashen_killer: 200 };

export function monsterLook(kind: string): MonsterLook {
  return MONSTER_LOOKS[kind] ?? { shadow: 12, height: 16, bits: 0xd8b45a, fade: 0xd8b45a };
}

type G = Phaser.GameObjects.Graphics;

export function drawMonster(scene: Phaser.Scene, kind: string): G {
  const g = scene.add.graphics();
  const draw = DRAW[kind];
  if (draw) draw(g);
  else g.fillStyle(0x8a2b1a, 1).fillCircle(0, -6, 6);
  return g;
}

const DRAW: Record<string, (g: G) => void> = {
  field_rat(g) {
    g.fillStyle(0xc9a28a, 1).fillRect(-8, -2, 4, 0.8); // tail
    g.fillStyle(0x7a6452, 1).fillEllipse(0, -3, 9, 5); // body
    g.fillStyle(0x8a7462, 1).fillEllipse(4, -3.5, 5, 4); // head
    g.fillStyle(0xd9a0a0, 1).fillCircle(2.5, -5.5, 1.1); // ear
    g.fillStyle(0x1a1410, 1).fillCircle(5.2, -4, 0.6); // eye
    g.fillStyle(0xd9a0a0, 1).fillCircle(6.6, -3.2, 0.6); // nose
    g.fillStyle(0x5a4636, 1).fillRect(-2.5, -1, 1, 1.4).fillRect(2, -1, 1, 1.4); // feet
  },
  wild_boar(g) {
    g.fillStyle(0x4a2e1c, 1).fillRect(-6, -3, 2, 3.5).fillRect(-2, -3, 2, 3.5).fillRect(2, -3, 2, 3.5).fillRect(5, -3, 2, 3.5); // legs
    g.fillStyle(0x6e4630, 1).fillEllipse(0, -6.5, 16, 9); // body
    g.fillStyle(0x4a2e1c, 1).fillRect(-6, -11, 9, 1.5); // bristly ridge
    g.fillStyle(0x7a4e32, 1).fillEllipse(7, -6, 7, 6.5); // head
    g.fillStyle(0xd9a8a0, 1).fillEllipse(10.5, -5, 2.5, 3); // snout
    g.fillStyle(0xf3ead8, 1).fillTriangle(9, -4, 10, -4, 9.5, -7); // tusk
    g.fillStyle(0x1a1410, 1).fillCircle(7.5, -7.5, 0.7); // eye
    g.fillStyle(0x4a2e1c, 1).fillTriangle(5, -10, 7, -9, 5.5, -12); // ear
  },
  grey_wolf(g) {
    g.fillStyle(0x6e6e76, 1).fillTriangle(-7, -7, -12, -10, -11, -6); // tail
    g.fillStyle(0x5a5a62, 1).fillRect(-6, -3.5, 1.8, 4).fillRect(-2.5, -3.5, 1.8, 4).fillRect(2.5, -3.5, 1.8, 4).fillRect(5.5, -3.5, 1.8, 4); // legs
    g.fillStyle(0x8a8a94, 1).fillEllipse(0, -7, 15, 7); // body
    g.fillStyle(0xc9c9cf, 1).fillEllipse(1, -5, 9, 3); // pale belly
    g.fillStyle(0x8a8a94, 1).fillEllipse(7.5, -9, 6, 5); // head
    g.fillStyle(0x7a7a84, 1).fillTriangle(9, -9.5, 13, -8, 9, -7); // muzzle
    g.fillStyle(0x6e6e76, 1).fillTriangle(5.5, -11, 7, -11, 6, -14).fillTriangle(7.5, -11, 9, -11, 8.5, -14); // ears
    g.fillStyle(0xffd84a, 1).fillCircle(8.5, -9.5, 0.7); // eye
  },
  goblin_scout(g) {
    g.fillStyle(0x3b2a1a, 1).fillRect(-2.5, -4, 2, 4).fillRect(0.5, -4, 2, 4); // legs
    g.fillStyle(0x5a4a2a, 1).fillRoundedRect(-3.5, -11, 7, 8, 1.5); // tunic
    g.fillStyle(0x6e9a4a, 1).fillCircle(0, -14, 4); // head
    g.fillStyle(0x6e9a4a, 1).fillTriangle(-3, -15, -7, -17, -3.5, -13).fillTriangle(3, -15, 7, -17, 3.5, -13); // ears
    g.fillStyle(0xffe14a, 1).fillCircle(1.5, -14.5, 0.8).fillCircle(-1, -14.5, 0.8); // eyes
    g.fillStyle(0x3b2a1a, 1).fillRect(-3.5, -18, 7, 1.5); // headband
    g.lineStyle(1, 0x8a6a42, 1).lineBetween(4, -2, 6, -18); // spear shaft
    g.fillStyle(0xbfc6cc, 1).fillTriangle(5.4, -18, 6.8, -18, 6.2, -21); // spear tip
  },
  goblin_shaman(g) {
    g.fillStyle(0x5a3a6e, 1).fillTriangle(-5, 0, 5, 0, 0, -13); // robe
    g.fillStyle(0x6e9a4a, 1).fillCircle(0, -14, 4); // head
    g.fillStyle(0x6e9a4a, 1).fillTriangle(-3, -15, -7, -17, -3.5, -13).fillTriangle(3, -15, 7, -17, 3.5, -13);
    g.fillStyle(0xffe14a, 1).fillCircle(1.5, -14.5, 0.8).fillCircle(-1, -14.5, 0.8);
    g.fillStyle(0xe4dcc8, 1).fillTriangle(-3, -17, 3, -17, 0, -22); // bone headdress
    g.lineStyle(1.2, 0x6e4a2c, 1).lineBetween(5, 0, 6, -19); // staff
    g.fillStyle(0xc9a2ff, 1).fillCircle(6, -20, 1.8); // glowing orb
    g.fillStyle(0xe4dcc8, 1).fillCircle(4.5, -17, 0.8).fillCircle(7.5, -17, 0.8); // charms
  },
  bog_lurker(g) {
    g.fillStyle(0x3e5226, 1).fillEllipse(0, -4, 17, 9); // mossy hump
    g.fillStyle(0x5f7a3a, 1).fillEllipse(-1, -6, 13, 7);
    g.fillStyle(0x8aa84a, 1).fillCircle(-4, -8, 1.3).fillCircle(1, -9, 1).fillCircle(-1, -5, 0.9); // moss
    g.fillStyle(0x2a3a1a, 1).fillEllipse(6, -4, 6, 4); // mouth
    g.fillStyle(0xe8f0b0, 1).fillTriangle(4, -4, 5, -4, 4.5, -2.5).fillTriangle(6, -4, 7, -4, 6.5, -2.5); // teeth
    g.fillStyle(0xffe14a, 1).fillCircle(4, -8, 1.1).fillCircle(7, -7.5, 1); // eyes
    g.fillStyle(0x1a1410, 1).fillRect(3.8, -8.6, 0.4, 1.2).fillRect(6.8, -8.1, 0.4, 1.1);
  },
  forest_troll(g) {
    g.fillStyle(0x4e5a3a, 1).fillRect(-6, -8, 4.5, 8).fillRect(1.5, -8, 4.5, 8); // legs
    g.fillStyle(0x6f7f5a, 1).fillRoundedRect(-9, -24, 18, 17, 5); // hulking body
    g.fillStyle(0x5a4a32, 1).fillRect(-9, -11, 18, 4); // loincloth belt
    g.fillStyle(0x6f7f5a, 1).fillCircle(4, -26, 5); // head (low, forward)
    g.fillStyle(0x4e5a3a, 1).fillEllipse(-11, -16, 5, 12).fillEllipse(11, -15, 5, 12); // long arms
    g.fillStyle(0xe8d8a8, 1).fillTriangle(5, -24, 6.5, -24, 6, -21.5); // tusk
    g.fillStyle(0xff6a3a, 1).fillCircle(5.5, -27.5, 0.9); // eye
    g.fillStyle(0x8aa84a, 1).fillCircle(-4, -22, 1.4).fillCircle(-1, -25, 1).fillCircle(3, -18, 1.1); // moss
    g.fillStyle(0x6e4a2c, 1).fillRoundedRect(10, -14, 4, 15, 2); // club
  },
  ghoul(g) {
    g.fillStyle(0x6a7464, 1).fillRect(-2.5, -4, 1.5, 4).fillRect(1, -4, 1.5, 4); // thin legs
    g.fillStyle(0x4a4a52, 1).fillTriangle(-5, -3, 4, -3, -1, -13); // rags
    g.fillStyle(0xb8c4b0, 1).fillEllipse(1, -10, 7, 8); // hunched torso
    g.fillStyle(0xb8c4b0, 1).fillCircle(4, -13, 3.2); // head
    g.fillStyle(0x7fd8a0, 1).fillCircle(5, -13.5, 0.8); // glowing eye
    g.fillStyle(0x2a2a2a, 1).fillRect(4, -11.5, 2.5, 0.8); // mouth
    g.lineStyle(1, 0xb8c4b0, 1).lineBetween(3, -9, 8, -5).lineBetween(-1, -9, -4, -4); // long arms
    g.fillStyle(0xe8f0e0, 1).fillTriangle(8, -5, 9.5, -5.5, 9, -3.5); // claws
  },
  bandit(g) {
    g.fillStyle(0x3b2a1a, 1).fillRect(-2.5, -6, 2, 6).fillRect(0.5, -6, 2, 6); // legs
    g.fillStyle(0x5a4a3a, 1).fillRoundedRect(-4, -15, 8, 10, 1.5); // jerkin
    g.fillStyle(0x3b2a1a, 1).fillRect(-4, -8, 8, 1.2); // belt
    g.fillStyle(0xe0b48a, 1).fillCircle(0, -17.5, 3.2); // face
    g.fillStyle(0x8a2b1a, 1).fillRect(-3.2, -17, 6.4, 2.4); // red scarf over the face
    g.fillStyle(0x2e2e34, 1).fillTriangle(-4.5, -17, 4.5, -17, 0, -23); // hood
    g.fillStyle(0x1a1410, 1).fillRect(0.6, -18.8, 1, 0.8); // eye
    g.lineStyle(1, 0xc9d2da, 1).lineBetween(4, -9, 9, -14); // sword
    g.fillStyle(0x6e4a2c, 1).fillRect(3.5, -9.5, 1.8, 1.4); // hilt
  },
  hollow_stag(g) {
    // A spirit beast: a pale stag with a hollow glowing chest and antlers like branches of light.
    g.fillStyle(0x9fb8c8, 0.25).fillEllipse(0, -18, 34, 30); // aura
    g.fillStyle(0x8aa4b8, 1).fillRect(-9, -11, 2.5, 11).fillRect(-4, -11, 2.5, 11).fillRect(4, -11, 2.5, 11).fillRect(8, -11, 2.5, 11); // legs
    g.fillStyle(0xcfe0ea, 1).fillEllipse(0, -15, 24, 11); // body
    g.fillStyle(0x2a3a4a, 1).fillEllipse(1, -15, 8, 6); // the hollow
    g.fillStyle(0x9fd8ff, 0.9).fillCircle(1, -15, 2); // light inside
    g.fillStyle(0xcfe0ea, 1).fillTriangle(8, -18, 13, -18, 12, -28); // neck
    g.fillStyle(0xdfeef5, 1).fillEllipse(13, -28, 7, 5); // head
    g.fillStyle(0x9fd8ff, 1).fillCircle(14.5, -29, 0.9); // eye
    g.lineStyle(1.3, 0xe8f6ff, 1);
    g.lineBetween(12, -30, 9, -38).lineBetween(9, -38, 6, -41).lineBetween(9, -38, 10, -43).lineBetween(10.5, -34, 7, -35); // antler
    g.lineBetween(14, -30, 16, -38).lineBetween(16, -38, 14, -42).lineBetween(16, -38, 19, -41).lineBetween(15, -34, 18, -34); // antler
    g.fillStyle(0xbfefff, 1).fillCircle(6, -41, 0.9).fillCircle(10, -43, 0.9).fillCircle(14, -42, 0.9).fillCircle(19, -41, 0.9); // glowing tips
    g.fillStyle(0xcfe0ea, 1).fillTriangle(-12, -17, -15, -21, -11, -14); // tail
  },
  // ---------------------------------------------------------------- task 5.1
  harpy(g) {
    g.fillStyle(0xd8b04a, 1).fillTriangle(-2.5, 0, -1, 0, -1.5, -4).fillTriangle(1, 0, 2.5, 0, 1.5, -4); // taloned legs
    g.fillStyle(0x7a5a3a, 1).fillTriangle(-9, -14, -3, -9, -6, -4).fillTriangle(9, -15, 3, -9, 7, -4); // wings
    g.fillStyle(0x9a7a5a, 1).fillTriangle(-8, -13, -4, -10, -9, -8).fillTriangle(8, -14, 4, -10, 9, -8); // wing tips
    g.fillStyle(0x8a6a4a, 1).fillEllipse(0, -8, 7, 9); // feathered body
    g.fillStyle(0xe8c8a8, 1).fillCircle(1, -14, 3); // face
    g.fillStyle(0x3a2a1a, 1).fillTriangle(-3, -16, 2, -17.5, -4, -10); // wild hair
    g.fillStyle(0xff4a3a, 1).fillCircle(2.2, -14.5, 0.7); // red eye
    g.fillStyle(0xd8b04a, 1).fillTriangle(3.5, -13.5, 5.5, -13, 3.5, -12.5); // sharp nose
  },
  rock_golem(g) {
    g.fillStyle(0x6a7076, 1).fillRect(-7, -9, 5, 9).fillRect(2, -9, 5, 9); // stone legs
    g.fillStyle(0x8a9096, 1).fillRoundedRect(-10, -24, 20, 16, 3); // boulder body
    g.fillStyle(0x9aa0a6, 1).fillRoundedRect(-6, -30, 12, 8, 2); // head stone
    g.fillStyle(0x6a7076, 1).fillRoundedRect(-14, -22, 6, 13, 2).fillRoundedRect(8, -22, 6, 13, 2); // fists
    g.lineStyle(0.8, 0x4a5056, 1).lineBetween(-6, -20, -2, -14).lineBetween(3, -22, 6, -16).lineBetween(-8, -12, -3, -10); // cracks
    g.fillStyle(0x7a9a5a, 1).fillCircle(-5, -24, 1.3).fillCircle(4, -26, 1); // moss
    g.fillStyle(0xffa63c, 1).fillCircle(0, -17, 2.2); // glowing core
    g.fillStyle(0xffd27a, 1).fillCircle(2.5, -27, 0.9); // eye
  },
  frost_giant(g) {
    g.fillStyle(0x9ab8d8, 1).fillRect(-7, -10, 5, 10).fillRect(2, -10, 5, 10); // legs
    g.fillStyle(0x8a6a4a, 1).fillRect(-8, -14, 16, 5); // fur loincloth
    g.fillStyle(0xb8d4f0, 1).fillRoundedRect(-9, -30, 18, 17, 5); // chest
    g.fillStyle(0xb8d4f0, 1).fillEllipse(-11, -21, 5, 13).fillEllipse(11, -21, 5, 13); // arms
    g.fillStyle(0xcfe6ff, 1).fillCircle(2, -33, 5); // head
    g.fillStyle(0xf4fbff, 1).fillTriangle(-1, -31, 7, -31, 3, -24); // icy beard
    g.fillStyle(0x3a6aa8, 1).fillCircle(3.5, -34.5, 0.9); // eye
    g.fillStyle(0xe8f6ff, 1).fillTriangle(-2, -37, 0, -37, -1.5, -40).fillTriangle(4, -37.5, 6, -37.5, 5.5, -41); // frost crown
    g.fillStyle(0xa8e0ff, 1).fillRoundedRect(11, -28, 4, 18, 1.5); // club of ice
    g.fillStyle(0xe8f8ff, 0.8).fillTriangle(11, -28, 15, -28, 13, -33);
  },
  shore_crab(g) {
    g.lineStyle(1, 0xb8482a, 1);
    for (const x of [-5, -2.5, 2.5, 5]) g.lineBetween(x, -2.5, x + (x < 0 ? -2 : 2), 0); // legs
    g.fillStyle(0xd8603a, 1).fillEllipse(0, -4, 12, 6); // shell
    g.fillStyle(0xf08a5a, 1).fillEllipse(-1, -5, 7, 3); // shine
    g.fillStyle(0xd8603a, 1).fillCircle(8, -6, 2.4).fillCircle(-8, -6, 2); // claws
    g.fillStyle(0xb8482a, 1).fillTriangle(8, -6, 11, -8, 10, -5); // claw notch
    g.lineStyle(0.8, 0xb8482a, 1).lineBetween(1, -7, 1.5, -9.5).lineBetween(3, -7, 3.5, -9.5); // eye stalks
    g.fillStyle(0x1a1410, 1).fillCircle(1.5, -9.8, 0.7).fillCircle(3.5, -9.8, 0.7);
  },
  smuggler(g) {
    g.fillStyle(0x2a2a34, 1).fillRect(-2.5, -6, 2, 6).fillRect(0.5, -6, 2, 6); // legs
    g.fillStyle(0xe8e2d0, 1).fillRoundedRect(-4, -15, 8, 10, 1.5); // striped shirt
    g.fillStyle(0x2a4a7a, 1).fillRect(-4, -13, 8, 1.2).fillRect(-4, -10.5, 8, 1.2).fillRect(-4, -8, 8, 1.2);
    g.fillStyle(0x6e4a2c, 1).fillRect(-4, -7, 8, 1.2); // belt
    g.fillStyle(0xd8a47a, 1).fillCircle(0, -17.5, 3.2); // face
    g.fillStyle(0x2a4a7a, 1).fillRect(-3.4, -21, 6.8, 2.4).fillTriangle(-3.4, -20, -6, -18, -3.4, -18.6); // bandana
    g.fillStyle(0x1a1410, 1).fillRect(0.8, -18, 1.2, 0.9); // eye
    g.fillStyle(0x3a2a1a, 1).fillRect(-1.5, -15.5, 3.5, 1); // stubble
    g.lineStyle(1.2, 0xc9d2da, 1).lineBetween(4, -9, 9, -15); // cutlass
    g.lineStyle(0.6, 0xc9d2da, 1).lineBetween(9, -15, 10, -13);
  },
  sea_serpent(g) {
    g.fillStyle(0x1e4a42, 1).fillEllipse(-8, -3, 14, 6).fillEllipse(2, -3, 12, 6); // coils on the ground
    g.fillStyle(0x2e6a5a, 1).fillEllipse(-8, -4, 12, 4).fillEllipse(2, -4, 10, 4);
    g.fillStyle(0x2e6a5a, 1).fillRoundedRect(5, -20, 5, 18, 2.5); // neck rising
    g.fillStyle(0x5ab8a8, 1).fillTriangle(5, -18, 2, -14, 5, -10).fillTriangle(5, -10, 2, -6, 5, -3); // fin
    g.fillStyle(0x2e6a5a, 1).fillEllipse(10, -22, 10, 6); // head
    g.fillStyle(0xd8e8a0, 1).fillTriangle(12, -20, 13, -20, 12.5, -18).fillTriangle(14, -20, 15, -20, 14.5, -18); // fangs
    g.fillStyle(0xffe14a, 1).fillCircle(11, -23.5, 1); // eye
    g.fillStyle(0x1a1410, 1).fillRect(10.8, -24.2, 0.5, 1.4);
    g.fillStyle(0xc8f0ff, 0.6).fillEllipse(-3, 0, 26, 3); // foam
  },
  skeleton(g) {
    g.lineStyle(1.2, 0xe8e2d0, 1).lineBetween(-1.5, 0, -1, -6).lineBetween(1.5, 0, 1, -6); // leg bones
    g.fillStyle(0xe8e2d0, 1).fillRect(-1, -13, 2, 7); // spine
    g.lineStyle(0.9, 0xe8e2d0, 1).lineBetween(-3.5, -12, 3.5, -12).lineBetween(-3, -10.5, 3, -10.5).lineBetween(-2.5, -9, 2.5, -9); // ribs
    g.lineStyle(1, 0xe8e2d0, 1).lineBetween(-3.5, -12.5, -5, -7).lineBetween(3.5, -12.5, 5, -8); // arms
    g.fillStyle(0xe8e2d0, 1).fillCircle(0.5, -16, 3.3); // skull
    g.fillStyle(0x1a1410, 1).fillCircle(1.8, -16.5, 0.9).fillCircle(-0.4, -16.5, 0.8); // eye sockets
    g.fillStyle(0x7fd8ff, 0.9).fillCircle(1.8, -16.5, 0.35); // ghost-light
    g.fillStyle(0x1a1410, 1).fillRect(0, -14.2, 2.4, 0.6); // jaw
    g.lineStyle(1.2, 0x9a6a3a, 1).lineBetween(5, -8, 9, -15); // rusty sword
  },
  cultist(g) {
    g.fillStyle(0x5a1414, 1).fillTriangle(-6, 0, 6, 0, 0, -16); // robe
    g.fillStyle(0x7a1e1e, 1).fillTriangle(-4, 0, 4, 0, 0, -14);
    g.fillStyle(0x3a0e0e, 1).fillCircle(0, -16, 4); // deep hood
    g.fillStyle(0x1a0a0a, 1).fillCircle(1, -15.5, 2.4); // shadowed face
    g.fillStyle(0xffa63c, 1).fillCircle(1.8, -16, 0.6).fillCircle(0.2, -16, 0.6); // burning eyes
    g.fillStyle(0x1a1410, 1).fillTriangle(-2, -6, 2, -6, 0, -3); // sigil on the robe
    g.fillStyle(0xffd27a, 1).fillTriangle(-1, -5.6, 1, -5.6, 0, -4);
    g.fillStyle(0xff8a3a, 0.9).fillCircle(5.5, -9, 1.8); // fire in the hand
    g.fillStyle(0xffe14a, 1).fillCircle(5.5, -9.2, 0.8);
  },
  necromancer(g) {
    g.fillStyle(0x1e1e26, 1).fillTriangle(-7, 0, 7, 0, 0, -20); // long dark robe
    g.fillStyle(0x2a2a34, 1).fillTriangle(-5, 0, 5, 0, 0, -18);
    g.fillStyle(0x8ad8b0, 1).fillRect(-0.5, -16, 1, 16); // pale-green trim
    g.fillStyle(0xc8c8b8, 1).fillCircle(0, -20, 3.4); // gaunt face
    g.fillStyle(0xe8e8e0, 1).fillTriangle(-2, -18, 2, -18, 0, -13); // long white beard
    g.fillStyle(0x9affc8, 1).fillCircle(1.2, -20.5, 0.6).fillCircle(-1, -20.5, 0.6); // ghost-light eyes
    g.fillStyle(0xf0ecd8, 1).fillRect(-3, -25, 1, 2).fillRect(-0.5, -26, 1, 3).fillRect(2, -25, 1, 2); // candle crown
    g.fillStyle(0x9affc8, 0.9).fillCircle(-2.5, -25.8, 0.6).fillCircle(0, -26.8, 0.6).fillCircle(2.5, -25.8, 0.6);
    g.lineStyle(1.2, 0x4a3a2a, 1).lineBetween(6, 0, 7, -22); // staff
    g.fillStyle(0xf0ecd8, 1).fillCircle(7, -23.5, 2); // skull on top
    g.fillStyle(0x1a1410, 1).fillCircle(7.6, -23.8, 0.5).fillCircle(6.4, -23.8, 0.5);
  },
  ashen_killer(g) {
    g.fillStyle(0x4a4a48, 1).fillRect(-2.5, -4, 2, 4).fillRect(0.5, -4, 2, 4); // legs
    g.fillStyle(0x5a5a56, 1).fillTriangle(-7, -1, 7, -1, 0, -18); // grey cloak
    g.fillStyle(0x6a6a66, 1).fillRoundedRect(-3.5, -13, 7, 9, 1.5); // body
    g.fillStyle(0x4a4a46, 1).fillCircle(0, -16, 4.2); // hood
    g.fillStyle(0xc8c8c0, 1).fillCircle(0.6, -15.6, 2.6); // ash mask
    g.fillStyle(0x101010, 1).fillRect(-0.8, -16.4, 1, 0.8).fillRect(1.4, -16.4, 1, 0.8); // eye slits
    g.fillStyle(0xd0d4da, 1).fillTriangle(5, -9, 6, -9, 7.5, -14).fillTriangle(-5, -9, -6, -9, -7.5, -13); // two short knives
    g.fillStyle(0xb8b8b0, 0.6).fillCircle(-3, -2, 0.8).fillCircle(3.5, -1, 0.6).fillCircle(0, -0.5, 0.7); // drifting ash
  },
  elder_wyrm(g) {
    // Ashmaw: a great charcoal-red dragon, wings half raised, embers glowing between its scales.
    g.fillStyle(0x4a1410, 1).fillTriangle(-26, -10, -14, -16, -12, -8); // tail
    g.fillStyle(0x5a1a12, 1).fillTriangle(-30, -6, -24, -12, -26, -8); // tail spade
    g.fillStyle(0x3a100c, 1).fillRect(-12, -9, 5, 9).fillRect(-3, -9, 5, 9).fillRect(6, -9, 5, 9); // legs
    g.fillStyle(0xe8e2d0, 1).fillTriangle(-12, 0, -11, 0, -12, 2).fillTriangle(6, 0, 7, 0, 6, 2).fillTriangle(10, 0, 11, 0, 10, 2); // claws
    g.fillStyle(0x6a1e14, 1).fillTriangle(-6, -18, -24, -44, 6, -24); // far wing
    g.fillStyle(0x8a2a1a, 1).fillTriangle(-2, -20, -14, -48, 14, -26); // near wing
    g.lineStyle(1, 0x3a100c, 1).lineBetween(-2, -20, -14, -48).lineBetween(-14, -48, -6, -30).lineBetween(-14, -48, 4, -27); // wing bones
    g.fillStyle(0x7a2416, 1).fillEllipse(0, -14, 30, 14); // body
    g.fillStyle(0xc8642a, 1).fillEllipse(2, -10, 18, 5); // belly plates
    g.fillStyle(0xffa63c, 0.9).fillCircle(3, -12, 2.2); // ember in the chest
    g.fillStyle(0x7a2416, 1).fillTriangle(10, -18, 18, -18, 18, -32); // neck
    g.fillStyle(0x8a2a1a, 1).fillEllipse(20, -32, 12, 7); // head
    g.fillStyle(0x6a1e14, 1).fillTriangle(22, -30, 30, -31, 22, -28); // snout
    g.fillStyle(0xe8e2d0, 1).fillTriangle(17, -35, 15, -41, 19, -35).fillTriangle(20, -35, 20, -42, 22, -35); // horns
    g.fillStyle(0xffe14a, 1).fillCircle(22, -33.5, 1.1); // eye
    g.fillStyle(0x1a1410, 1).fillRect(21.8, -34.4, 0.5, 1.8);
    g.fillStyle(0xff8a3a, 0.8).fillCircle(29.5, -30.5, 1).fillCircle(31, -32, 0.7); // smoke-and-ember breath
    g.fillStyle(0x4a1410, 1).fillTriangle(-6, -21, -3, -21, -4.5, -25).fillTriangle(0, -21, 3, -21, 1.5, -25).fillTriangle(6, -20, 9, -20, 7.5, -24); // spines
  },
};

/** A gravestone (drawn in code; feet at 0,0). */
export function drawGrave(scene: Phaser.Scene, x: number, y: number, n: number) {
  const g = scene.add.graphics();
  const tall = n % 3 === 0;
  g.fillStyle(0x3a4a2a, 0.6).fillEllipse(0, 1, 12, 4); // mound
  if (n % 4 === 1) {
    // A wooden cross.
    g.fillStyle(0x5a4030, 1).fillRect(-0.8, -12, 1.6, 12).fillRect(-4, -9, 8, 1.6);
  } else {
    g.fillStyle(0x7d8088, 1).fillRoundedRect(-4, tall ? -14 : -11, 8, tall ? 14 : 11, { tl: 3.5, tr: 3.5, bl: 0, br: 0 });
    g.fillStyle(0x5d6068, 1).fillRect(-2, tall ? -10 : -7, 4, 0.8).fillRect(-2, tall ? -8 : -5, 4, 0.8); // carved lines
    g.fillStyle(0x6e8a4a, 1).fillCircle(-3, -1, 1.2).fillCircle(3.2, -0.5, 1); // moss
  }
  return g.setPosition(x, y).setDepth(y);
}

/** A tent: goblin (patched hides) or bandit (dark canvas). Feet at the front middle. */
export function drawTent(scene: Phaser.Scene, x: number, y: number, goblin: boolean) {
  const g = scene.add.graphics();
  const cloth = goblin ? 0x8a6a42 : 0x3e4048;
  const dark = goblin ? 0x5a4428 : 0x26282e;
  g.fillStyle(0x000000, 0.25).fillEllipse(0, 1, 30, 6);
  g.fillStyle(cloth, 1).fillTriangle(-14, 0, 14, 0, 0, -20);
  g.fillStyle(dark, 1).fillTriangle(-4, 0, 4, 0, 0, -11); // door flap
  g.lineStyle(1, dark, 1).lineBetween(0, -20, 0, -23); // pole
  if (goblin) {
    g.fillStyle(0xa07a4a, 1).fillRect(-9, -7, 4, 3).fillRect(5, -10, 3, 3); // patches
    g.fillStyle(0xe4dcc8, 1).fillTriangle(-1, -22, 1, -22, 0, -26); // bone on top
  } else {
    g.fillStyle(0x8a2b1a, 1).fillRect(0, -23, 4, 2.5); // red rag flag
  }
  return g.setPosition(x, y).setDepth(y);
}

/** A traveller's camp tent (task 2.8): green canvas, an open flap and a bedroll. */
export function drawCampTent(scene: Phaser.Scene, x: number, y: number) {
  const g = scene.add.graphics();
  g.fillStyle(0x000000, 0.25).fillEllipse(0, 1, 26, 5);
  g.fillStyle(0x5f7a3e, 1).fillTriangle(-12, 0, 12, 0, 0, -16);
  g.fillStyle(0x4a6030, 1).fillTriangle(0, -16, 12, 0, 4, 0); // shaded side
  g.fillStyle(0x2e3a1e, 1).fillTriangle(-4, 0, 4, 0, 0, -9); // open flap
  g.fillStyle(0xb04a3a, 1).fillRoundedRect(-3, -3, 6, 3, 1); // bedroll peeking out
  g.lineStyle(0.8, 0x8a6a42, 1).lineBetween(-12, 0, -15, 2).lineBetween(12, 0, 15, 2); // guy ropes
  g.lineStyle(1, 0x5a3b22, 1).lineBetween(0, -16, 0, -19);
  return scene.add.container(x, y, [g]).setDepth(y);
}

/** The village well: a stone ring, a little roof and a bucket. */
export function drawWell(scene: Phaser.Scene, x: number, y: number) {
  const g = scene.add.graphics();
  g.fillStyle(0x000000, 0.25).fillEllipse(0, 1, 18, 5);
  g.fillStyle(0x7d8088, 1).fillRect(-7, -7, 14, 7);
  g.fillStyle(0x5d6068, 1).fillRect(-7, -7, 14, 1.2).fillRect(-3, -4, 1, 1).fillRect(3, -2, 1, 1);
  g.fillStyle(0x24364a, 1).fillEllipse(0, -7, 12, 3); // the water down below
  g.fillStyle(0x5a3b22, 1).fillRect(-6, -18, 1.4, 11).fillRect(4.6, -18, 1.4, 11); // posts
  g.fillStyle(0x8a3b2a, 1).fillTriangle(-9, -17, 9, -17, 0, -23); // roof
  g.lineStyle(0.6, 0xc8b89a, 1).lineBetween(0, -17, 0, -11); // rope
  g.fillStyle(0x8a6a42, 1).fillRect(-1.5, -11, 3, 2.5); // bucket
  return g.setPosition(x, y).setDepth(y);
}

/** The quest board: two posts, a little roof, and notices pinned all over it (task 2.10). */
export function drawQuestBoard(scene: Phaser.Scene, x: number, y: number) {
  const g = scene.add.graphics();
  g.fillStyle(0x000000, 0.25).fillEllipse(0, 1, 22, 5);
  g.fillStyle(0x5a3b22, 1).fillRect(-9, -20, 2, 20).fillRect(7, -20, 2, 20); // posts
  g.fillStyle(0x8a6a42, 1).fillRect(-10, -19, 20, 12); // board
  g.fillStyle(0x6e5030, 1).fillRect(-10, -19, 20, 1).fillRect(-10, -8, 20, 1);
  g.fillStyle(0x7a3226, 1).fillTriangle(-12, -19, 12, -19, 0, -25); // roof
  // Notices: parchment, one wanted poster with a red seal.
  g.fillStyle(0xf1e4c4, 1).fillRect(-8, -17, 5, 6).fillRect(-2, -18, 4, 5).fillRect(3, -16, 5, 6);
  g.fillStyle(0xe8d0a0, 1).fillRect(-1, -12, 4, 3);
  g.fillStyle(0x8c8270, 1).fillRect(-7, -15, 3, 0.6).fillRect(-7, -13.5, 3, 0.6).fillRect(4, -14, 3, 0.6).fillRect(4, -12.5, 3, 0.6);
  g.fillStyle(0xc0392b, 1).fillCircle(5.5, -11.2, 0.9).fillCircle(0, -17.6, 0.6).fillCircle(-5.5, -16.6, 0.6);
  return g.setPosition(x, y).setDepth(y);
}

/** The Trading Post's sign (task 3.1): a post with a swinging board showing a gold coin and scales. */
export function drawMarketSign(scene: Phaser.Scene, x: number, y: number) {
  const g = scene.add.graphics();
  g.fillStyle(0x000000, 0.25).fillEllipse(0, 1, 10, 4);
  g.fillStyle(0x5a3b22, 1).fillRect(-1, -26, 2, 26); // post
  g.fillStyle(0x5a3b22, 1).fillRect(-1, -26, 12, 1.5); // arm
  g.fillStyle(0x3a2a1a, 1).fillRect(3, -24.5, 0.6, 2).fillRect(9, -24.5, 0.6, 2); // chains
  g.fillStyle(0x8a6a42, 1).fillRect(1, -22.5, 11, 9); // board
  g.fillStyle(0x6e5030, 1).fillRect(1, -22.5, 11, 1).fillRect(1, -14.5, 11, 1);
  g.fillStyle(0xffd84a, 1).fillCircle(6.5, -18, 2.6); // coin
  g.fillStyle(0xc99a1e, 1).fillCircle(6.5, -18, 1.4);
  return g.setPosition(x, y).setDepth(y);
}

/** A goblin totem: a stack of carved, painted heads with feathers. */
export function drawTotem(scene: Phaser.Scene, x: number, y: number) {
  const g = scene.add.graphics();
  g.fillStyle(0x000000, 0.25).fillEllipse(0, 1, 10, 4);
  g.fillStyle(0x6e4a2c, 1).fillRect(-3, -22, 6, 22);
  g.fillStyle(0xd2503c, 1).fillRect(-3, -8, 6, 2);
  g.fillStyle(0x3b6ea8, 1).fillRect(-3, -15, 6, 2);
  g.fillStyle(0xffe14a, 1).fillCircle(-1.2, -11, 0.8).fillCircle(1.2, -11, 0.8).fillCircle(-1.2, -18, 0.8).fillCircle(1.2, -18, 0.8);
  g.fillStyle(0xe4dcc8, 1).fillTriangle(-3, -22, -7, -26, -3, -24).fillTriangle(3, -22, 7, -26, 3, -24);
  return g.setPosition(x, y).setDepth(y);
}

/** A smith's anvil on a stump, with a hammer resting on it. */
export function drawAnvil(scene: Phaser.Scene, x: number, y: number) {
  const g = scene.add.graphics();
  g.fillStyle(0x000000, 0.25).fillEllipse(0, 1, 16, 4);
  g.fillStyle(0x6e4a2c, 1).fillRect(-4, -6, 8, 6); // stump
  g.fillStyle(0x5a3b22, 1).fillRect(-4, -6, 8, 1);
  g.fillStyle(0x4a4e56, 1).fillRect(-3, -9, 6, 3); // waist
  g.fillStyle(0x5d626c, 1).fillRect(-6, -12, 11, 3).fillTriangle(5, -12, 5, -9, 9, -12); // face + horn
  g.fillStyle(0x8a909a, 1).fillRect(-6, -12, 11, 1); // shine
  g.fillStyle(0x8a5a2c, 1).fillRect(-2, -15, 1.4, 4); // hammer handle
  g.fillStyle(0x3a3e46, 1).fillRect(-3.5, -16, 4, 2); // hammer head
  return g.setPosition(x, y).setDepth(y);
}

/** A campfire: stones, logs and a flickering flame (its light is added by the view). */
export function drawCampfire(scene: Phaser.Scene, x: number, y: number) {
  const base = scene.add.graphics();
  base.fillStyle(0x6e6a64, 1);
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    base.fillCircle(Math.cos(a) * 5, -1 + Math.sin(a) * 2.5, 1.4);
  }
  base.fillStyle(0x5a3b22, 1).fillRect(-4, -2.5, 8, 1.6).fillRect(-1, -4, 2, 4);
  const flame = scene.add.graphics();
  flame.fillStyle(0xff7a1a, 0.9).fillTriangle(-3, -2, 3, -2, 0, -9);
  flame.fillStyle(0xffd84a, 1).fillTriangle(-1.6, -2, 1.6, -2, 0, -6);
  const glow = scene.add.circle(0, -4, 14, 0xffa63c, 0.12).setBlendMode(Phaser.BlendModes.ADD);
  const c = scene.add.container(x, y, [glow, base, flame]).setDepth(y);
  scene.tweens.add({ targets: flame, scaleY: 1.25, scaleX: 0.85, duration: 180, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
  scene.tweens.add({ targets: glow, alpha: 0.6, duration: 260, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
  return c;
}

/** A carpenter's workbench with a saw and a plank (task 3.2). */
export function drawWorkbench(scene: Phaser.Scene, x: number, y: number) {
  const g = scene.add.graphics();
  g.fillStyle(0x000000, 0.25).fillEllipse(0, 1, 22, 4);
  g.fillStyle(0x5a3b22, 1).fillRect(-10, -8, 2, 8).fillRect(8, -8, 2, 8); // legs
  g.fillStyle(0x8a6a42, 1).fillRect(-11, -11, 22, 3); // top
  g.fillStyle(0xa8865a, 1).fillRect(-11, -11, 22, 1);
  g.fillStyle(0xc9a26a, 1).fillRect(-8, -13, 10, 2); // plank
  g.fillStyle(0xb8bec8, 1).fillTriangle(3, -13, 10, -13, 10, -16); // saw blade
  g.fillStyle(0x6e4a2c, 1).fillRect(9, -18, 2, 4); // saw handle
  return g.setPosition(x, y).setDepth(y);
}

/** A small loom with coloured threads. */
export function drawLoom(scene: Phaser.Scene, x: number, y: number) {
  const g = scene.add.graphics();
  g.fillStyle(0x000000, 0.25).fillEllipse(0, 1, 18, 4);
  g.fillStyle(0x6e4a2c, 1).fillRect(-8, -20, 2, 20).fillRect(6, -20, 2, 20); // uprights
  g.fillStyle(0x5a3b22, 1).fillRect(-9, -21, 18, 2).fillRect(-8, -6, 16, 2); // beams
  g.fillStyle(0xe8e0c8, 1);
  for (let i = -5; i <= 5; i += 2) g.fillRect(i, -19, 0.6, 13); // warp threads
  g.fillStyle(0x3b6ea8, 1).fillRect(-6, -12, 12, 3); // woven cloth
  g.fillStyle(0xd2503c, 1).fillRect(-6, -10, 12, 1);
  return g.setPosition(x, y).setDepth(y);
}

/** An alchemy table with bottles and a bubbling flask. */
export function drawAlchemy(scene: Phaser.Scene, x: number, y: number) {
  const g = scene.add.graphics();
  g.fillStyle(0x000000, 0.25).fillEllipse(0, 1, 18, 4);
  g.fillStyle(0x4a3420, 1).fillRect(-8, -8, 2, 8).fillRect(6, -8, 2, 8);
  g.fillStyle(0x6e4a2c, 1).fillRect(-9, -10, 18, 2);
  g.fillStyle(0xd2503c, 0.9).fillRect(-7, -15, 3, 5).fillRect(-6.5, -17, 2, 2); // red bottle
  g.fillStyle(0x7bc46a, 0.9).fillCircle(1, -13, 3).fillRect(0.2, -18, 1.6, 3); // green flask
  g.fillStyle(0x6aa8e0, 0.9).fillRect(5, -14, 2.5, 4); // blue vial
  g.fillStyle(0xffffff, 0.6).fillCircle(0, -14, 0.8);
  return g.setPosition(x, y).setDepth(y);
}

/** A brewing barrel with a tap and a mug. */
export function drawBrewery(scene: Phaser.Scene, x: number, y: number) {
  const g = scene.add.graphics();
  g.fillStyle(0x000000, 0.25).fillEllipse(0, 1, 18, 4);
  g.fillStyle(0x7a5232, 1).fillRoundedRect(-8, -18, 16, 18, 4);
  g.fillStyle(0x5a3b22, 1).fillRect(-8, -15, 16, 1.5).fillRect(-8, -4, 16, 1.5); // hoops
  g.fillStyle(0x3a3e46, 1).fillRect(-8, -15, 16, 0.6).fillRect(-8, -4, 16, 0.6);
  g.fillStyle(0xc99a1e, 1).fillRect(7, -9, 3, 1.5); // tap
  g.fillStyle(0xe8e0c8, 1).fillRect(10, -4, 3, 4); // mug
  g.fillStyle(0xffd84a, 1).fillRect(10, -3, 3, 3);
  return g.setPosition(x, y).setDepth(y);
}

/** The Watch's jail cell (task 3.4): an iron cage on a stone floor, with a pile of rocks to break. */
export function drawJail(scene: Phaser.Scene, x: number, y: number) {
  const back = scene.add.graphics();
  back.fillStyle(0x000000, 0.25).fillEllipse(0, 2, 30, 6);
  back.fillStyle(0x7a766e, 1).fillRect(-14, -3, 28, 6); // stone floor
  back.fillStyle(0x5d5a54, 1).fillRect(-14, -3, 28, 1);
  back.fillStyle(0x8a8478, 1).fillCircle(10, -1, 2.2).fillCircle(12.5, 0, 1.6).fillCircle(8.5, 0.5, 1.4); // rocks
  back.fillStyle(0x3a3e46, 1).fillRect(-14, -26, 28, 2); // roof bar
  back.setPosition(x, y).setDepth(y - 8);
  const bars = scene.add.graphics();
  bars.fillStyle(0x3a3e46, 1);
  for (let i = -14; i <= 13; i += 4) bars.fillRect(i, -26, 1.4, 27);
  bars.fillRect(-14, -14, 28, 1.2);
  bars.fillStyle(0xc99a1e, 1).fillRect(5, -15, 2.5, 3); // lock
  bars.setPosition(x, y).setDepth(y + 6);
  // Two layers (floor behind the prisoner, bars in front); destroy both together.
  return { destroy: () => (back.destroy(), bars.destroy()) };
}

/** Millbrook's water wheel (task 3.6a): spokes and paddles that turn all day, with a splash. */
export function drawMillWheel(scene: Phaser.Scene, x: number, y: number) {
  const box = scene.add.container(x, y).setDepth(y + 8);
  const shade = scene.add.graphics();
  shade.fillStyle(0x000000, 0.2).fillEllipse(0, 12, 26, 5);
  const wheel = scene.add.graphics();
  wheel.lineStyle(2, 0x5a3b22, 1).strokeCircle(0, 0, 11);
  wheel.lineStyle(1, 0x7a5232, 1);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    wheel.lineBetween(0, 0, Math.cos(a) * 11, Math.sin(a) * 11);
    wheel.fillStyle(0x8a6a42, 1).fillRect(Math.cos(a) * 11 - 2, Math.sin(a) * 11 - 2, 4, 4);
  }
  wheel.fillStyle(0x3a2716, 1).fillCircle(0, 0, 2);
  const splash = scene.add.graphics();
  splash.fillStyle(0xcfe8ff, 0.7).fillEllipse(-8, 11, 6, 2).fillEllipse(6, 12, 5, 2);
  box.add([shade, wheel, splash]);
  scene.tweens.add({ targets: wheel, angle: 360, duration: 6000, repeat: -1 });
  scene.tweens.add({ targets: splash, alpha: { from: 0.3, to: 1 }, scaleX: { from: 0.8, to: 1.2 }, duration: 500, yoyo: true, repeat: -1 });
  return box;
}

/** A soft golden glow over the chapel altar that slowly breathes (task 3.6a). */
export function drawAltarGlow(scene: Phaser.Scene, x: number, y: number) {
  const g = scene.add.graphics().setDepth(y + 1).setBlendMode(Phaser.BlendModes.ADD);
  g.fillStyle(0xffe6a0, 0.18).fillCircle(0, 0, 22);
  g.fillStyle(0xfff2c8, 0.22).fillCircle(0, 0, 11);
  g.setPosition(x, y - 6);
  scene.tweens.add({ targets: g, alpha: { from: 0.55, to: 1 }, scale: { from: 0.92, to: 1.06 }, duration: 2400, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
  return g;
}

/** A little hanging sign over a door, naming what's inside (task 3.6a). It swings in the breeze. */
export function drawDoorSign(scene: Phaser.Scene, x: number, y: number, text: string) {
  const box = scene.add.container(x, y).setDepth(100_001);
  const label = scene.add.text(0, 0, text, { fontFamily: "Georgia, serif", fontSize: "7px", color: "#f8e6b8", resolution: 4 }).setOrigin(0.5, 0);
  const w = Math.ceil(label.width) + 6;
  const board = scene.add.graphics();
  board.lineStyle(0.6, 0x3a2716, 1).lineBetween(-w / 2 + 2, -4, -w / 2 + 2, 0).lineBetween(w / 2 - 2, -4, w / 2 - 2, 0);
  board.fillStyle(0x5a3b22, 0.95).fillRoundedRect(-w / 2, -0.5, w, label.height + 1.5, 1.5);
  box.add([board, label]);
  scene.tweens.add({ targets: box, angle: { from: -2, to: 2 }, duration: 2000, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
  return box;
}
