/**
 * Wildkin (docs/MOUNTS_AND_KIN.md): peaceful wild creatures you befriend with a favourite food,
 * collect in the Wildkin Journal, and bring along as a companion. All 24 are original to
 * Talesreach. Where they roam (spawn tables) lives on the server only.
 */
import { z } from "zod";
import type { MountKind } from "./mounts.js";

export type KinRarity = "common" | "uncommon" | "rare" | "mythic";
/** What a companion does for you. */
export type KinTrait = "assist" | "forage" | "guard" | "mend" | "sight" | "light";
/** Body plan, for the art (2D and 3D). */
export type KinShape =
  | "fox" | "hare" | "moth" | "boar" | "frog" | "tortoise" | "hedgehog" | "otter" | "owl" | "lizard" | "crab" | "seal"
  | "goat" | "bat" | "wisp" | "deer" | "strider" | "ram" | "lynx" | "wolf" | "bear" | "finch" | "drake";

export interface KinDef {
  name: string;
  shape: KinShape;
  rarity: KinRarity;
  /** Main and second colour (0xRRGGBB) and an accent (eyes, glow, markings). */
  colour: number;
  colour2: number;
  accent: number;
  /** Item it loves (a treat it can't resist). Any food works, this one works best. */
  favourite: string;
  trait: KinTrait;
  /** Where to look (shown in the journal once seen). */
  habitat: string;
  /** Grows into this mount at MOUNT_LEVEL. */
  mount?: MountKind;
  blurb: string;
}

export const KIN = {
  burrowHare: { name: "Burrow Hare", shape: "hare", rarity: "common", colour: 0x9c7a56, colour2: 0xe8dcc6, accent: 0x2a1c12, favourite: "carrot", trait: "forage", habitat: "Crossroads meadows", blurb: "Digs up roots and herbs wherever it goes." },
  glimmerMoth: { name: "Glimmer Moth", shape: "moth", rarity: "common", colour: 0xb9a3e6, colour2: 0xf4ecff, accent: 0xfff2a0, favourite: "berries", trait: "sight", habitat: "Meadows at dusk", blurb: "Its wings shed a soft light that cuts through fog." },
  brambleBoarlet: { name: "Bramble Boarlet", shape: "boar", rarity: "common", colour: 0x7a5a3e, colour2: 0xb08a62, accent: 0xf0e6d0, favourite: "mushroom", trait: "guard", habitat: "Forest edges", blurb: "Small, stubborn, and happy to take a hit for you." },
  dewFrog: { name: "Dew Frog", shape: "frog", rarity: "common", colour: 0x5aa04a, colour2: 0xc8e08a, accent: 0x1a1a1a, favourite: "berries", trait: "mend", habitat: "The marsh", blurb: "Its croak is oddly soothing. Wounds close faster near it." },
  thistleHog: { name: "Thistle Hog", shape: "hedgehog", rarity: "common", colour: 0x8a6e52, colour2: 0xe2c9a6, accent: 0x1a1a1a, favourite: "apple", trait: "guard", habitat: "Hedges and orchards", blurb: "Curls into a prickly ball in front of danger." },
  pebbleCrab: { name: "Pebble Crab", shape: "crab", rarity: "common", colour: 0xd8735a, colour2: 0xf2c2a4, accent: 0x1a1a1a, favourite: "raw_fish", trait: "guard", habitat: "Saltcove strand", blurb: "Wears a pebble on its shell like a little shield." },
  cliffGoat: { name: "Cliff Kid", shape: "goat", rarity: "common", colour: 0xe8e2d6, colour2: 0xb8ad9a, accent: 0x4a3a2a, favourite: "cabbage", trait: "forage", habitat: "Greyspire foothills", blurb: "Finds the best greens on the steepest slopes." },
  songFinch: { name: "Song Finch", shape: "finch", rarity: "common", colour: 0xf0c83a, colour2: 0x6a5a3a, accent: 0xf08a3a, favourite: "bread", trait: "mend", habitat: "Millbrook gardens", blurb: "Sings you back to health between fights." },
  duskBat: { name: "Dusk Bat", shape: "bat", rarity: "common", colour: 0x5a4a6a, colour2: 0x9a7aa8, accent: 0xff5a5a, favourite: "berries", trait: "sight", habitat: "The Ashen Ruins at night", blurb: "Hears what you can't see." },
  emberFox: { name: "Ember Fox", shape: "fox", rarity: "uncommon", colour: 0xe0702a, colour2: 0xf6e6cc, accent: 0xffc040, favourite: "raw_meat", trait: "assist", habitat: "Crossroads forest", blurb: "Its tail glows like a coal; it nips at your foes with fiery teeth." },
  mossTortoise: { name: "Moss Tortoise", shape: "tortoise", rarity: "uncommon", colour: 0x6a8a4a, colour2: 0x8a6a4a, accent: 0xa8d07a, favourite: "cabbage", trait: "mend", habitat: "Riverbanks", blurb: "Slow, ancient and calm. Being near it is restful." },
  reedOtter: { name: "Reed Otter", shape: "otter", rarity: "uncommon", colour: 0x6a4a32, colour2: 0xc8a882, accent: 0x1a1a1a, favourite: "raw_fish", trait: "forage", habitat: "Millbrook river", blurb: "Brings you shiny things and the odd extra fish." },
  duskOwl: { name: "Dusk Owl", shape: "owl", rarity: "uncommon", colour: 0x8a7458, colour2: 0xe6d6b8, accent: 0xffb020, favourite: "raw_meat", trait: "sight", habitat: "Old trees, at night", blurb: "Sees in the dark, and lends you its eyes." },
  tideSeal: { name: "Tide Pup", shape: "seal", rarity: "uncommon", colour: 0x8a949e, colour2: 0xc8d0d8, accent: 0x1a1a1a, favourite: "cooked_fish", trait: "mend", habitat: "Saltcove rocks", blurb: "A playful seal pup. Impossible to stay sad around." },
  snowKit: { name: "Snow Kit", shape: "fox", rarity: "uncommon", colour: 0xeef2f6, colour2: 0xc8d4e0, accent: 0x8fb8d4, favourite: "raw_meat", trait: "assist", habitat: "Greyspire snowfields", blurb: "A white fox that pounces from the snow." },
  greymuzzlePup: { name: "Greymuzzle Pup", shape: "wolf", rarity: "uncommon", colour: 0x8a8a8a, colour2: 0xd8d8d0, accent: 0xf0c040, favourite: "cooked_meat", trait: "assist", habitat: "The western woods", blurb: "Lost from its pack. Loyal to whoever feeds it first." },
  cinderSalamander: { name: "Cinder Salamander", shape: "lizard", rarity: "rare", colour: 0xc8402a, colour2: 0xf09a3a, accent: 0xffe060, favourite: "cooked_meat", trait: "assist", habitat: "Warm stones in the Ruins", blurb: "Spits sparks. Keep it away from the hay." },
  ashWisp: { name: "Ash Wisp", shape: "wisp", rarity: "rare", colour: 0x9ad8ff, colour2: 0xe8f8ff, accent: 0xffffff, favourite: "bread", trait: "light", habitat: "The Ruins, after dark", blurb: "A drifting light that likes company. Nobody knows what it is." },
  honeypawCub: { name: "Honeypaw Cub", shape: "bear", rarity: "rare", colour: 0x8a5a32, colour2: 0xc89a62, accent: 0x1a1a1a, favourite: "berries", trait: "guard", habitat: "Millbrook Northwood", blurb: "A bear cub with a sweet tooth and a big heart." },
  mossbackFawn: { name: "Mossback Fawn", shape: "deer", rarity: "rare", colour: 0x9a7a58, colour2: 0xe8d8bc, accent: 0x6a9a4a, favourite: "apple", trait: "forage", habitat: "The ancient grove", mount: "mossbackStag", blurb: "Grows into a stag you can ride." },
  duneCalf: { name: "Dune Calf", shape: "strider", rarity: "rare", colour: 0xd8b880, colour2: 0xf0e0b8, accent: 0x9a6b3a, favourite: "carrot", trait: "forage", habitat: "Saltcove dunes", mount: "duneStrider", blurb: "All legs. Grows into a strider you can ride." },
  thunderLamb: { name: "Thunder Lamb", shape: "ram", rarity: "rare", colour: 0xf0ece0, colour2: 0xc8c0b0, accent: 0x6a7fa8, favourite: "cabbage", trait: "guard", habitat: "Greyspire crags", mount: "thunderRam", blurb: "Its wool crackles. Grows into a ram you can ride." },
  frostmaneKit: { name: "Frostmane Kit", shape: "lynx", rarity: "rare", colour: 0xe2eaf0, colour2: 0xa8c4d8, accent: 0x6aa0c8, favourite: "raw_fish", trait: "assist", habitat: "Greyspire snowfields", mount: "frostmaneLynx", blurb: "Grows into a lynx you can ride." },
  gloamwingWhelp: { name: "Gloamwing Whelp", shape: "drake", rarity: "mythic", colour: 0x4a3a7a, colour2: 0x9a7ad8, accent: 0xffd060, favourite: "cooked_meat", trait: "assist", habitat: "Somewhere in the Ashen Ruins…", blurb: "A tiny dragon. They say Ashmaw was once this small." },
} as const satisfies Record<string, KinDef>;

export type KinSpecies = keyof typeof KIN;
export const KIN_SPECIES = Object.keys(KIN) as KinSpecies[];
export const isKinSpecies = (s: string): s is KinSpecies => s in KIN;

/** Most Wildkin one character can keep. */
export const KIN_MAX = 30;
export const KIN_LEVEL_MAX = 20;
/** Level at which a growing kind becomes rideable. */
export const MOUNT_LEVEL = 10;
/** Stand this close (pixels) to offer a treat. */
export const BEFRIEND_RANGE = 40;
/** A wild one comes into view within this range: it's "seen" (the journal fills in). */
export const SEEN_RANGE = 120;
export const RARITY_CHANCE: Record<KinRarity, number> = { common: 0.55, uncommon: 0.35, rare: 0.18, mythic: 0.06 };

/** XP to go from level to level + 1. */
export function kinXpToNext(level: number): number {
  return 20 + level * 15;
}

/**
 * Chance a treat wins a wild one over (0..0.95). The favourite food nearly doubles it,
 * Animal Husbandry adds up to +40%, and a startled creature (calm near 0) barely listens.
 */
export function befriendChance(rarity: KinRarity, favourite: boolean, husbandry: number, calm: number): number {
  const lvl = Math.min(Math.max(Math.floor(husbandry) || 1, 1), 100);
  const c = Number.isFinite(calm) ? Math.min(Math.max(calm, 0), 1) : 0;
  const p = RARITY_CHANCE[rarity] * (favourite ? 1.8 : 1) * (1 + (lvl - 1) * 0.004) * (0.25 + 0.75 * c);
  return Math.min(0.95, Math.max(0, p));
}

/** The companion's helping hand scales with its level (1..20). */
export function traitPower(trait: KinTrait, level: number): number {
  const l = Math.min(Math.max(level, 1), KIN_LEVEL_MAX);
  switch (trait) {
    case "assist": return 2 + Math.floor(l / 2); // damage per nip, every 3 s in a fight
    case "forage": return 0.15 + l * 0.0125; // chance of one extra when gathering
    case "guard": return Math.max(10, 30 - 5 * Math.floor(l / 4)); // seconds between blocked hits (30, 25, … 10)
    case "mend": return 0.5 + l * 0.1; // extra HP per second out of combat
    default: return l;
  }
}

/** Short words for a trait (journal and companion card). */
export function traitText(trait: KinTrait, level: number): string {
  const v = traitPower(trait, level);
  switch (trait) {
    case "assist": return `Joins your fights: ${v} damage every 3 s`;
    case "forage": return `${Math.round(v * 100)}% chance of an extra find when gathering`;
    case "guard": return `Blocks a hit every ${v} s`;
    case "mend": return `+${v.toFixed(1)} health per second out of combat`;
    case "sight": return "Lights the way: see further in fog and at night";
    case "light": return "A glow that follows you: see in the dark";
  }
}

/** Kin names: a few letters, spaces, apostrophes and hyphens. */
const KinName = z.string().trim().min(1).max(16).regex(/^[\p{L}][\p{L} '-]*$/u);
const KinId = z.string().regex(/^k[0-9a-z]{6,24}$/);

/** "befriend": offer the treat in your bag (item id) to the wild one (its id). */
export const BefriendMessage = z.object({ wild: z.string().regex(/^w[0-9]{1,8}$/), item: z.string().uuid() }).strict();
/** "kinCompanion": choose who follows you ("" = nobody). */
export const KinCompanionMessage = z.object({ id: z.union([KinId, z.literal("")]) }).strict();
export const KinRenameMessage = z.object({ id: KinId, name: KinName }).strict();
export const KinReleaseMessage = z.object({ id: KinId }).strict();
