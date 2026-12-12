import type { GameMap, KinSpecies } from "@talesreach/shared";
import type { MonsterKind, SpawnArea } from "./monsters.js";
import type { KinSpawn } from "./kin.js";

/**
 * Spawns for generated regions and dungeons (docs/WORLDS_AND_KINGDOMS.md). The shared generator
 * only marks *where* things may appear (zones "spawn" and "kin" with a danger level); *what*
 * appears is decided here, on the server, like every other spawn table.
 */

/** Monsters by biome, easiest first; danger picks how far along the list a spawn reaches. */
const BIOME_MONSTERS: Record<string, MonsterKind[]> = {
  meadow: ["field_rat", "wild_boar", "grey_wolf", "bandit"],
  forest: ["wild_boar", "grey_wolf", "goblin_scout", "goblin_shaman", "forest_troll"],
  deepForest: ["grey_wolf", "goblin_scout", "goblin_shaman", "forest_troll", "hollow_stag"],
  swamp: ["field_rat", "bog_lurker", "ghoul", "bog_lurker"],
  jungle: ["wild_boar", "goblin_scout", "bog_lurker", "forest_troll"],
  mushroomGrove: ["field_rat", "bog_lurker", "ghoul", "cultist"],
  desert: ["shore_crab", "bandit", "skeleton", "rock_golem"],
  badlands: ["bandit", "harpy", "rock_golem", "cultist"],
  savanna: ["wild_boar", "grey_wolf", "bandit", "harpy"],
  tundra: ["grey_wolf", "harpy", "rock_golem", "frost_giant"],
  snowfields: ["grey_wolf", "rock_golem", "frost_giant"],
  highlands: ["grey_wolf", "harpy", "rock_golem", "goblin_shaman"],
  volcanic: ["skeleton", "cultist", "rock_golem", "harpy"],
  coast: ["shore_crab", "smuggler", "shore_crab", "sea_serpent"],
  crystalBarrens: ["rock_golem", "skeleton", "cultist", "harpy"],
  dungeon: ["field_rat", "skeleton", "goblin_scout", "ghoul", "cultist", "goblin_shaman", "forest_troll", "rock_golem"],
};

/** Wildkin by biome (only species that fit; rare ones are rare). */
const BIOME_KIN: Record<string, [KinSpecies, number][]> = {
  meadow: [["burrowHare", 5], ["thistleHog", 3], ["glimmerMoth", 2], ["songFinch", 3]],
  forest: [["burrowHare", 3], ["brambleBoarlet", 3], ["emberFox", 2], ["duskOwl", 1], ["mossbackFawn", 0.4]],
  deepForest: [["emberFox", 2], ["greymuzzlePup", 2], ["duskOwl", 2], ["honeypawCub", 0.6], ["mossbackFawn", 0.6]],
  swamp: [["dewFrog", 5], ["mossTortoise", 2], ["reedOtter", 1]],
  jungle: [["dewFrog", 3], ["songFinch", 3], ["honeypawCub", 0.8], ["cinderSalamander", 0.5]],
  mushroomGrove: [["glimmerMoth", 4], ["dewFrog", 2], ["ashWisp", 0.6]],
  desert: [["pebbleCrab", 2], ["cinderSalamander", 1], ["duneCalf", 0.6]],
  badlands: [["cliffGoat", 3], ["cinderSalamander", 1], ["duskBat", 2]],
  savanna: [["burrowHare", 4], ["duneCalf", 0.8], ["songFinch", 2]],
  tundra: [["snowKit", 3], ["cliffGoat", 2], ["frostmaneKit", 0.6]],
  snowfields: [["snowKit", 3], ["frostmaneKit", 0.8]],
  highlands: [["cliffGoat", 4], ["thunderLamb", 0.6], ["duskOwl", 1]],
  volcanic: [["cinderSalamander", 3], ["duskBat", 2], ["gloamwingWhelp", 0.08]],
  coast: [["pebbleCrab", 5], ["tideSeal", 2], ["reedOtter", 1]],
  crystalBarrens: [["ashWisp", 2], ["glimmerMoth", 2], ["duskBat", 2]],
};

interface Zone {
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  props?: Record<string, string>;
}

function zonesOf(map: GameMap): Zone[] {
  return (map.zones as unknown as Zone[]).filter((z) => z.type === "zone" || z.type === "spawn" || z.type === "kin");
}

function kindOfZone(z: Zone): string {
  return z.props?.kind ?? z.props?.zone ?? z.type;
}

/** Spawn areas (monsters) for a generated map. */
export function monsterSpawnsFor(name: string, map: GameMap, biome: string, danger: number): SpawnArea[] {
  const list = BIOME_MONSTERS[biome] ?? BIOME_MONSTERS.meadow!;
  const out: SpawnArea[] = [];
  let i = 0;
  for (const z of zonesOf(map)) {
    if (kindOfZone(z) !== "spawn") continue;
    const d = Math.max(0, Number(z.props?.danger ?? danger) || 0);
    // Danger 0 keeps to the first, easy kind; each step of danger reaches one further.
    const reach = Math.min(list.length - 1, Math.floor(d));
    const kind = list[(i * 7 + Math.floor(z.x + z.y)) % (reach + 1)]!;
    out.push({
      id: `${name}#${i}`,
      kind,
      map: name,
      area: { x0: Math.floor(z.x / 16), y0: Math.floor(z.y / 16), x1: Math.floor((z.x + z.width) / 16) - 1, y1: Math.floor((z.y + z.height) / 16) - 1 },
      count: Math.min(5, 1 + Math.floor(d / 2) + (i % 2)),
      respawnMs: 90_000,
      when: "always",
    });
    i++;
  }
  return out;
}

/** Wildkin spawns for a generated region. */
export function kinSpawnsFor(name: string, map: GameMap, biome: string): KinSpawn[] {
  const kinds = BIOME_KIN[biome];
  if (!kinds) return [];
  const out: KinSpawn[] = [];
  let i = 0;
  for (const z of zonesOf(map)) {
    if (kindOfZone(z) !== "kin") continue;
    out.push({
      id: `${name}#kin${i++}`,
      map: name,
      area: { x0: Math.floor(z.x / 16), y0: Math.floor(z.y / 16), x1: Math.floor((z.x + z.width) / 16) - 1, y1: Math.floor((z.y + z.height) / 16) - 1 },
      kinds,
      count: 2,
      respawnMs: 90_000,
      when: "always",
    });
  }
  return out;
}
