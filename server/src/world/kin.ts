import type { KinSpecies } from "@talesreach/shared";

/**
 * Where Wildkin roam (server only, like monster spawns). Areas are in map tiles. Each spot keeps
 * `count` creatures, picked by weight; one that's befriended or wanders off returns after `respawnMs`.
 */
export interface KinSpawn {
  id: string;
  map: string;
  area: { x0: number; y0: number; x1: number; y1: number };
  kinds: [KinSpecies, number][];
  count: number;
  respawnMs: number;
  when: "always" | "day" | "night";
}

export const KIN_SPAWNS: KinSpawn[] = [
  // Crossroads: meadows and the forest edge, the marsh, the western woods, the ancient grove.
  { id: "cr_edge", map: "crossroads", area: { x0: 70, y0: 36, x1: 120, y1: 46 }, kinds: [["burrowHare", 5], ["brambleBoarlet", 3], ["emberFox", 1], ["thistleHog", 2]], count: 5, respawnMs: 45_000, when: "always" },
  { id: "cr_fields_day", map: "crossroads", area: { x0: 89, y0: 53, x1: 122, y1: 88 }, kinds: [["burrowHare", 4], ["thistleHog", 3]], count: 3, respawnMs: 60_000, when: "day" },
  { id: "cr_fields_night", map: "crossroads", area: { x0: 89, y0: 53, x1: 122, y1: 88 }, kinds: [["glimmerMoth", 3]], count: 3, respawnMs: 60_000, when: "night" },
  { id: "cr_marsh", map: "crossroads", area: { x0: 4, y0: 86, x1: 40, y1: 122 }, kinds: [["dewFrog", 5], ["mossTortoise", 1]], count: 4, respawnMs: 60_000, when: "always" },
  { id: "cr_woods", map: "crossroads", area: { x0: 40, y0: 22, x1: 58, y1: 34 }, kinds: [["greymuzzlePup", 1], ["emberFox", 2], ["burrowHare", 2]], count: 2, respawnMs: 120_000, when: "always" },
  { id: "cr_owls", map: "crossroads", area: { x0: 6, y0: 40, x1: 40, y1: 52 }, kinds: [["duskOwl", 1]], count: 2, respawnMs: 120_000, when: "night" },
  { id: "cr_grove", map: "crossroads", area: { x0: 26, y0: 14, x1: 34, y1: 22 }, kinds: [["mossbackFawn", 1]], count: 1, respawnMs: 300_000, when: "day" },
  // Millbrook: gardens, the river and the Northwood.
  { id: "mb_gardens", map: "millbrook", area: { x0: 30, y0: 40, x1: 66, y1: 58 }, kinds: [["songFinch", 4], ["burrowHare", 2], ["thistleHog", 1]], count: 4, respawnMs: 60_000, when: "day" },
  { id: "mb_river", map: "millbrook", area: { x0: 74, y0: 10, x1: 82, y1: 72 }, kinds: [["reedOtter", 2], ["mossTortoise", 1], ["dewFrog", 2]], count: 3, respawnMs: 90_000, when: "always" },
  { id: "mb_northwood", map: "millbrook", area: { x0: 6, y0: 3, x1: 70, y1: 15 }, kinds: [["honeypawCub", 1], ["emberFox", 2], ["duskOwl", 1]], count: 2, respawnMs: 180_000, when: "always" },
  // Greyspire Pass: foothills, snowfields and crags.
  { id: "gp_foothills", map: "highpass", area: { x0: 4, y0: 70, x1: 30, y1: 92 }, kinds: [["cliffGoat", 4], ["burrowHare", 1]], count: 4, respawnMs: 60_000, when: "always" },
  { id: "gp_snow", map: "highpass", area: { x0: 26, y0: 4, x1: 40, y1: 22 }, kinds: [["snowKit", 3], ["frostmaneKit", 1]], count: 2, respawnMs: 150_000, when: "always" },
  { id: "gp_crags", map: "highpass", area: { x0: 26, y0: 50, x1: 40, y1: 66 }, kinds: [["thunderLamb", 1], ["cliffGoat", 3]], count: 2, respawnMs: 180_000, when: "always" },
  // Saltcove: the strand, the rocks and the dunes.
  { id: "sc_strand", map: "saltcove", area: { x0: 64, y0: 18, x1: 76, y1: 62 }, kinds: [["pebbleCrab", 5], ["tideSeal", 1]], count: 4, respawnMs: 50_000, when: "always" },
  { id: "sc_dunes", map: "saltcove", area: { x0: 42, y0: 26, x1: 60, y1: 60 }, kinds: [["duneCalf", 1], ["pebbleCrab", 2]], count: 2, respawnMs: 180_000, when: "day" },
  // The Ashen Ruins: bats and wisps after dark, salamanders on warm stones, and something rarer.
  { id: "ar_night", map: "ruins", area: { x0: 6, y0: 28, x1: 64, y1: 62 }, kinds: [["duskBat", 5], ["ashWisp", 1]], count: 4, respawnMs: 60_000, when: "night" },
  { id: "ar_stones", map: "ruins", area: { x0: 44, y0: 16, x1: 64, y1: 28 }, kinds: [["cinderSalamander", 2], ["duskBat", 1]], count: 2, respawnMs: 120_000, when: "always" },
  { id: "ar_hoard", map: "ruins", area: { x0: 44, y0: 4, x1: 62, y1: 16 }, kinds: [["gloamwingWhelp", 1]], count: 1, respawnMs: 1_800_000, when: "night" },
];
