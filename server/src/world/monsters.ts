/**
 * Monsters of the first region (GAME_SPEC §5, task 2.6). SERVER ONLY: stats, attacks,
 * drop tables and spawn tables never reach the client — it only sees a monster's kind,
 * name, health and the red warning marker of an attack that is about to land.
 *
 * Every monster has clear telegraphs (a wind-up with a marker on the ground) and a
 * counter-play: roll out of the marker, block or parry, interrupt a heal, burn a troll.
 */
import type { DamageType, Resistances, StatusName } from "@talesreach/shared";

export type MonsterKind =
  | "field_rat"
  | "wild_boar"
  | "grey_wolf"
  | "goblin_scout"
  | "goblin_shaman"
  | "bog_lurker"
  | "forest_troll"
  | "ghoul"
  | "bandit"
  | "hollow_stag"
  // Task 5.1: the mountains, the coast, the ruins, and the dragon.
  | "harpy"
  | "rock_golem"
  | "frost_giant"
  | "shore_crab"
  | "smuggler"
  | "sea_serpent"
  | "skeleton"
  | "cultist"
  | "elder_wyrm"
  // Notable figures (docs/NOTABLE_FIGURES.md): the Gravecaller and the Ashen Killer.
  | "necromancer"
  | "ashen_killer";

export interface MonsterAttack {
  id: string;
  /**
   * cone: a swipe in front; circle: all around; line: a straight strip (with `dash` the
   * monster charges along it); bolt: something thrown or cast that flies; heal: mends
   * itself and friends nearby (interrupt it by hitting the caster).
   */
  shape: "cone" | "circle" | "line" | "bolt" | "heal";
  /** Length / radius in px. */
  reach: number;
  /** Cone: degrees. Line: width in px. */
  arc: number;
  windupMs: number;
  recoverMs: number;
  damage: number;
  type: DamageType;
  status?: StatusName;
  statusChance?: number;
  /** Used when the target is between these distances (px). */
  range: [number, number];
  cooldownMs: number;
  /** Line attacks: the monster rushes along the line. */
  dash?: boolean;
  bolt?: { look: "spear" | "firebolt" | "wisp" | "dagger"; speed: number; radius: number; count?: number; spread?: number };
  /** Heal: how much it mends. */
  heal?: number;
  /** How often it is picked compared with the others (default 1). */
  weight?: number;
  /** Only in the second phase of a boss fight. */
  phase2?: boolean;
  /**
   * Calls helpers instead of hurting anyone (the Gravecaller raises the dead): this many of this
   * kind rise around the caster, while it has fewer than `max` alive. Telegraphed like any attack.
   */
  summon?: { kind: MonsterKind; count: number; max: number };
}

export interface MonsterDef {
  kind: MonsterKind;
  name: string;
  /** 1–5, how dangerous (GAME_SPEC §5). */
  danger: number;
  hp: number;
  /** Walking about / chasing (px per second; a player walks at 96). */
  speed: number;
  chaseSpeed: number;
  /** Notices players this close (px). */
  aggro: number;
  /** Gives up and goes home this far from home (px). */
  leash: number;
  /** How far from home it ambles about when idle (px). */
  wander: number;
  /** How big its body is (px): reach of hits against it. */
  size: number;
  resist: Resistances;
  attacks: MonsterAttack[];
  /** Grazers only fight back once hurt. */
  passive?: boolean;
  /** Pack hunters: when one notices you, the others of its pack join in. */
  pack?: boolean;
  /** Ambushers hide (invisible) until a player comes this close. */
  ambush?: number;
  /** Health mended per second; stopped for a while by fire. */
  regen?: number;
  /** Runs away below this share of health. */
  fleeBelow?: number;
  /** Boss: second phase below this share of health (faster, new attacks). */
  phase2Below?: number;
  /** What everyone nearby reads when the second phase begins. */
  phase2Text?: string;
  /**
   * Task 5.1: a world boss. The whole server hears when it wakes and when it falls, and every
   * player who did a real share of the damage gets their own loot (not just the top hitter).
   */
  worldBoss?: boolean;
  /** Practice for the Hunting skill when it falls (beasts only). */
  huntingXp?: number;
  coins: [number, number];
  /** Items it can drop (they go into your bags once inventory exists, task 2.7). */
  drops: { item: string; chance: number }[];
}

const bite = (damage: number, extra: Partial<MonsterAttack> = {}): MonsterAttack => ({
  id: "bite", shape: "cone", reach: 22, arc: 90, windupMs: 450, recoverMs: 500, damage, type: "pierce", range: [0, 24], cooldownMs: 0, ...extra,
});

export const MONSTERS: Record<MonsterKind, MonsterDef> = {
  field_rat: {
    kind: "field_rat", name: "Field rat", danger: 1, hp: 22, speed: 40, chaseSpeed: 78, aggro: 70, leash: 260, wander: 48, size: 6,
    // Weak to anything (GAME_SPEC: "any"): small and soft.
    resist: { slash: 1.25, pierce: 1.25, blunt: 1.25, fire: 1.25 }, attacks: [bite(4, { windupMs: 380, reach: 18, range: [0, 20] })],
    fleeBelow: 0.3, huntingXp: 1, coins: [0, 2], drops: [{ item: "hide_scraps", chance: 0.5 }],
  },
  wild_boar: {
    kind: "wild_boar", name: "Wild boar", danger: 1, hp: 70, speed: 26, chaseSpeed: 70, aggro: 0, leash: 300, wander: 64, size: 9,
    resist: { pierce: 1.4, blunt: 0.85 }, passive: true, huntingXp: 3,
    attacks: [
      { id: "charge", shape: "line", reach: 90, arc: 16, windupMs: 900, recoverMs: 900, damage: 14, type: "blunt", status: "stun", range: [30, 90], cooldownMs: 3500, dash: true, weight: 2 },
      { id: "gore", shape: "cone", reach: 24, arc: 100, windupMs: 550, recoverMs: 600, damage: 9, type: "pierce", range: [0, 26], cooldownMs: 0 },
    ],
    coins: [0, 3], drops: [{ item: "raw_meat", chance: 0.9 }, { item: "boar_tusk", chance: 0.4 }, { item: "leather", chance: 0.6 }],
  },
  grey_wolf: {
    kind: "grey_wolf", name: "Grey wolf", danger: 2, hp: 55, speed: 36, chaseSpeed: 92, aggro: 110, leash: 360, wander: 80, size: 8,
    resist: { fire: 1.5, frost: 0.8 }, pack: true, huntingXp: 3,
    attacks: [
      bite(8, { status: "bleed", statusChance: 0.4 }),
      { id: "pounce", shape: "line", reach: 64, arc: 14, windupMs: 700, recoverMs: 700, damage: 10, type: "pierce", range: [32, 64], cooldownMs: 5000, dash: true },
    ],
    coins: [0, 2], drops: [{ item: "wolf_pelt", chance: 0.7 }, { item: "wolf_fang", chance: 0.35 }, { item: "raw_meat", chance: 0.5 }],
  },
  goblin_scout: {
    kind: "goblin_scout", name: "Goblin scout", danger: 2, hp: 48, speed: 34, chaseSpeed: 84, aggro: 130, leash: 340, wander: 40, size: 7,
    resist: { blunt: 1.4, pierce: 0.9 }, ambush: 70,
    attacks: [
      { id: "stab", shape: "cone", reach: 22, arc: 80, windupMs: 420, recoverMs: 500, damage: 7, type: "pierce", range: [0, 24], cooldownMs: 0 },
      { id: "spear", shape: "bolt", reach: 150, arc: 10, windupMs: 750, recoverMs: 650, damage: 9, type: "pierce", range: [40, 150], cooldownMs: 3000, bolt: { look: "spear", speed: 230, radius: 7 } },
    ],
    coins: [3, 9], drops: [{ item: "scrap_metal", chance: 0.5 }],
  },
  goblin_shaman: {
    kind: "goblin_shaman", name: "Goblin shaman", danger: 3, hp: 60, speed: 30, chaseSpeed: 62, aggro: 140, leash: 260, wander: 32, size: 7,
    resist: { blunt: 1.2, fire: 0.7 },
    attacks: [
      { id: "firebolt", shape: "bolt", reach: 140, arc: 10, windupMs: 800, recoverMs: 700, damage: 10, type: "fire", status: "burn", statusChance: 0.5, range: [0, 140], cooldownMs: 1500, bolt: { look: "firebolt", speed: 180, radius: 8 }, weight: 2 },
      { id: "mend", shape: "heal", reach: 90, arc: 360, windupMs: 1600, recoverMs: 600, damage: 0, type: "holy", heal: 30, range: [0, 200], cooldownMs: 9000, weight: 3 },
    ],
    coins: [5, 14], drops: [{ item: "herbs", chance: 0.7 }, { item: "goblin_totem", chance: 0.15 }],
  },
  bog_lurker: {
    kind: "bog_lurker", name: "Bog lurker", danger: 3, hp: 90, speed: 22, chaseSpeed: 64, aggro: 90, leash: 220, wander: 24, size: 9,
    resist: { fire: 1.6, frost: 1.2, poison: 0, slash: 0.9 }, ambush: 50,
    attacks: [
      { id: "lunge", shape: "line", reach: 52, arc: 18, windupMs: 650, recoverMs: 800, damage: 12, type: "poison", status: "poison", range: [0, 52], cooldownMs: 2500, dash: true },
      { id: "spit", shape: "circle", reach: 34, arc: 360, windupMs: 1000, recoverMs: 800, damage: 9, type: "poison", status: "poison", range: [0, 30], cooldownMs: 6000 },
    ],
    coins: [2, 8], drops: [{ item: "venom_sac", chance: 0.5 }, { item: "bog_moss", chance: 0.8 }],
  },
  forest_troll: {
    kind: "forest_troll", name: "Forest troll", danger: 4, hp: 320, speed: 22, chaseSpeed: 58, aggro: 120, leash: 300, wander: 40, size: 13,
    resist: { fire: 1.5, blunt: 0.8, slash: 0.9 }, regen: 6, huntingXp: 6,
    attacks: [
      { id: "slam", shape: "circle", reach: 42, arc: 360, windupMs: 1300, recoverMs: 1100, damage: 24, type: "blunt", status: "stun", range: [0, 40], cooldownMs: 5000 },
      { id: "sweep", shape: "cone", reach: 38, arc: 140, windupMs: 950, recoverMs: 900, damage: 16, type: "blunt", range: [0, 36], cooldownMs: 0, weight: 2 },
      { id: "boulder", shape: "bolt", reach: 160, arc: 12, windupMs: 1200, recoverMs: 1000, damage: 18, type: "blunt", status: "stun", range: [60, 160], cooldownMs: 7000, bolt: { look: "spear", speed: 150, radius: 10 } },
    ],
    coins: [20, 45], drops: [{ item: "troll_hide", chance: 0.8 }, { item: "troll_club", chance: 0.05 }],
  },
  ghoul: {
    kind: "ghoul", name: "Ghoul", danger: 3, hp: 50, speed: 30, chaseSpeed: 74, aggro: 120, leash: 260, wander: 36, size: 7,
    resist: { holy: 2, fire: 1.5, poison: 0, frost: 0.6 }, pack: true,
    attacks: [
      { id: "claw", shape: "cone", reach: 22, arc: 110, windupMs: 500, recoverMs: 550, damage: 9, type: "slash", status: "weakened", statusChance: 0.3, range: [0, 24], cooldownMs: 0 },
      { id: "shriek", shape: "circle", reach: 46, arc: 360, windupMs: 1100, recoverMs: 900, damage: 6, type: "frost", status: "chill", range: [0, 40], cooldownMs: 8000 },
    ],
    coins: [1, 6], drops: [{ item: "bone_dust", chance: 0.7 }, { item: "grave_ring", chance: 0.06 }],
  },
  bandit: {
    kind: "bandit", name: "Bandit", danger: 3, hp: 80, speed: 34, chaseSpeed: 86, aggro: 130, leash: 300, wander: 40, size: 7,
    // Leather jerkins: arrows go through.
    resist: { pierce: 1.2 }, pack: true, fleeBelow: 0.2,
    attacks: [
      { id: "slash", shape: "cone", reach: 26, arc: 110, windupMs: 450, recoverMs: 500, damage: 9, type: "slash", status: "bleed", statusChance: 0.3, range: [0, 26], cooldownMs: 0, weight: 2 },
      { id: "knife", shape: "bolt", reach: 130, arc: 10, windupMs: 650, recoverMs: 600, damage: 8, type: "pierce", range: [50, 130], cooldownMs: 4000, bolt: { look: "dagger", speed: 260, radius: 7 } },
      { id: "kick", shape: "cone", reach: 22, arc: 70, windupMs: 600, recoverMs: 700, damage: 6, type: "blunt", status: "stun", range: [0, 22], cooldownMs: 7000 },
    ],
    coins: [8, 25], drops: [{ item: "stolen_goods", chance: 0.4 }],
  },
  hollow_stag: {
    kind: "hollow_stag", name: "The Hollow Stag", danger: 5, hp: 900, speed: 30, chaseSpeed: 76, aggro: 150, leash: 140, wander: 40, size: 15,
    // A spirit beast: steel barely bites (silver weapons come with smithing); holy light and fire hurt it.
    resist: { slash: 0.75, pierce: 0.75, blunt: 0.75, holy: 1.8, fire: 1.2, frost: 0.5, poison: 0 },
    phase2Below: 0.5, huntingXp: 20,
    attacks: [
      { id: "antlers", shape: "cone", reach: 40, arc: 120, windupMs: 900, recoverMs: 800, damage: 18, type: "pierce", status: "bleed", range: [0, 38], cooldownMs: 0, weight: 2 },
      { id: "charge", shape: "line", reach: 130, arc: 22, windupMs: 1100, recoverMs: 1100, damage: 24, type: "blunt", status: "stun", range: [40, 130], cooldownMs: 6000, dash: true, weight: 2 },
      { id: "stomp", shape: "circle", reach: 52, arc: 360, windupMs: 1200, recoverMs: 1000, damage: 20, type: "frost", status: "chill", range: [0, 46], cooldownMs: 7000 },
      { id: "wisps", shape: "bolt", reach: 160, arc: 60, windupMs: 1000, recoverMs: 900, damage: 10, type: "frost", status: "chill", statusChance: 0.5, range: [30, 160], cooldownMs: 8000, phase2: true, bolt: { look: "wisp", speed: 140, radius: 8, count: 5, spread: 70 } },
      { id: "moonburst", shape: "circle", reach: 80, arc: 360, windupMs: 1700, recoverMs: 1300, damage: 28, type: "holy", status: "weakened", range: [0, 70], cooldownMs: 14_000, phase2: true },
    ],
    coins: [80, 160], drops: [{ item: "spirit_antler", chance: 1 }, { item: "moonsilver_shard", chance: 0.3 }],
    phase2Text: "The Hollow Stag blazes with moonlight!",
  },
  // ---------------------------------------------------------------- task 5.1: Greyspire Pass
  harpy: {
    kind: "harpy", name: "Harpy", danger: 3, hp: 60, speed: 40, chaseSpeed: 96, aggro: 150, leash: 320, wander: 70, size: 8,
    // Arrows bring them down; they dive from above, so blocking works well.
    resist: { pierce: 1.4, frost: 0.8, lightning: 1.3 }, pack: true, huntingXp: 3,
    attacks: [
      { id: "talons", shape: "cone", reach: 22, arc: 90, windupMs: 450, recoverMs: 500, damage: 9, type: "slash", status: "bleed", statusChance: 0.35, range: [0, 24], cooldownMs: 0, weight: 2 },
      { id: "dive", shape: "line", reach: 92, arc: 16, windupMs: 850, recoverMs: 800, damage: 12, type: "pierce", range: [36, 92], cooldownMs: 4500, dash: true },
      { id: "screech", shape: "circle", reach: 50, arc: 360, windupMs: 1000, recoverMs: 800, damage: 5, type: "lightning", status: "stun", statusChance: 0.5, range: [0, 44], cooldownMs: 9000 },
    ],
    coins: [2, 8], drops: [{ item: "harpy_feather", chance: 0.7 }],
  },
  rock_golem: {
    kind: "rock_golem", name: "Rock golem", danger: 4, hp: 380, speed: 18, chaseSpeed: 46, aggro: 90, leash: 240, wander: 20, size: 13,
    // Blades and arrows glance off stone; hammers crack it.
    resist: { slash: 0.6, pierce: 0.5, blunt: 1.6, fire: 0.8, frost: 0.8, poison: 0, lightning: 1.3 },
    attacks: [
      { id: "pound", shape: "circle", reach: 40, arc: 360, windupMs: 1300, recoverMs: 1100, damage: 22, type: "blunt", status: "stun", range: [0, 38], cooldownMs: 5000 },
      { id: "smash", shape: "cone", reach: 34, arc: 120, windupMs: 1000, recoverMs: 900, damage: 16, type: "blunt", range: [0, 32], cooldownMs: 0, weight: 2 },
      { id: "boulder", shape: "bolt", reach: 170, arc: 12, windupMs: 1300, recoverMs: 1000, damage: 20, type: "blunt", status: "stun", range: [60, 170], cooldownMs: 7000, bolt: { look: "spear", speed: 150, radius: 11 } },
    ],
    coins: [15, 35], drops: [{ item: "golem_core", chance: 0.35 }, { item: "stone", chance: 0.9 }, { item: "iron_ore", chance: 0.5 }],
  },
  frost_giant: {
    kind: "frost_giant", name: "Frost giant", danger: 5, hp: 700, speed: 22, chaseSpeed: 56, aggro: 140, leash: 260, wander: 30, size: 16,
    // Made of winter: fire is its bane, frost does nothing.
    resist: { fire: 1.6, frost: 0, blunt: 0.9, slash: 0.9 }, huntingXp: 10,
    attacks: [
      { id: "sweep", shape: "cone", reach: 46, arc: 150, windupMs: 1100, recoverMs: 1000, damage: 24, type: "blunt", range: [0, 44], cooldownMs: 0, weight: 2 },
      { id: "stomp", shape: "circle", reach: 56, arc: 360, windupMs: 1300, recoverMs: 1100, damage: 20, type: "frost", status: "chill", range: [0, 50], cooldownMs: 6000 },
      { id: "shards", shape: "bolt", reach: 170, arc: 40, windupMs: 1100, recoverMs: 900, damage: 12, type: "frost", status: "chill", statusChance: 0.6, range: [50, 170], cooldownMs: 6000, bolt: { look: "wisp", speed: 170, radius: 8, count: 3, spread: 40 } },
    ],
    coins: [40, 90], drops: [{ item: "frost_shard", chance: 0.8 }, { item: "giant_tooth", chance: 0.25 }],
  },
  // ---------------------------------------------------------------- task 5.1: Saltcove
  shore_crab: {
    kind: "shore_crab", name: "Shore crab", danger: 1, hp: 40, speed: 30, chaseSpeed: 60, aggro: 60, leash: 200, wander: 50, size: 7,
    // A hard shell: crack it with something heavy.
    resist: { slash: 0.7, pierce: 0.7, blunt: 1.5, frost: 1.3 }, huntingXp: 2,
    attacks: [{ id: "pinch", shape: "cone", reach: 18, arc: 90, windupMs: 450, recoverMs: 500, damage: 6, type: "slash", range: [0, 20], cooldownMs: 0 }],
    coins: [0, 3], drops: [{ item: "crab_shell", chance: 0.6 }, { item: "raw_meat", chance: 0.5 }],
  },
  smuggler: {
    kind: "smuggler", name: "Smuggler", danger: 3, hp: 75, speed: 34, chaseSpeed: 86, aggro: 130, leash: 300, wander: 36, size: 7,
    resist: { pierce: 1.2 }, pack: true, fleeBelow: 0.2,
    attacks: [
      { id: "cutlass", shape: "cone", reach: 26, arc: 110, windupMs: 450, recoverMs: 500, damage: 9, type: "slash", status: "bleed", statusChance: 0.3, range: [0, 26], cooldownMs: 0, weight: 2 },
      { id: "knife", shape: "bolt", reach: 130, arc: 10, windupMs: 650, recoverMs: 600, damage: 8, type: "pierce", range: [50, 130], cooldownMs: 4000, bolt: { look: "dagger", speed: 260, radius: 7 } },
      { id: "pepper", shape: "circle", reach: 40, arc: 360, windupMs: 900, recoverMs: 800, damage: 4, type: "poison", status: "weakened", range: [0, 34], cooldownMs: 9000 },
    ],
    coins: [10, 28], drops: [{ item: "stolen_goods", chance: 0.5 }, { item: "ale", chance: 0.3 }],
  },
  sea_serpent: {
    kind: "sea_serpent", name: "Sea serpent", danger: 4, hp: 420, speed: 26, chaseSpeed: 70, aggro: 120, leash: 220, wander: 30, size: 14,
    // It waits in the surf; lightning and frost stiffen it.
    resist: { frost: 1.3, lightning: 1.5, fire: 0.7, pierce: 0.9 }, ambush: 80, huntingXp: 8,
    attacks: [
      { id: "strike", shape: "line", reach: 72, arc: 20, windupMs: 900, recoverMs: 900, damage: 18, type: "pierce", status: "bleed", range: [0, 72], cooldownMs: 3000, dash: true, weight: 2 },
      { id: "lash", shape: "cone", reach: 46, arc: 160, windupMs: 1000, recoverMs: 900, damage: 16, type: "blunt", status: "stun", range: [0, 44], cooldownMs: 0 },
      { id: "spray", shape: "bolt", reach: 160, arc: 50, windupMs: 1000, recoverMs: 900, damage: 9, type: "frost", status: "chill", statusChance: 0.5, range: [40, 160], cooldownMs: 6000, bolt: { look: "wisp", speed: 160, radius: 8, count: 3, spread: 50 } },
    ],
    coins: [25, 60], drops: [{ item: "serpent_scale", chance: 0.8 }, { item: "sea_pearl", chance: 0.15 }],
  },
  // ---------------------------------------------------------------- task 5.1: the Ashen Ruins
  skeleton: {
    kind: "skeleton", name: "Skeleton", danger: 2, hp: 45, speed: 30, chaseSpeed: 70, aggro: 120, leash: 260, wander: 30, size: 7,
    // Arrows pass between the ribs; maces shatter bone; holy light unmakes them.
    resist: { holy: 2, blunt: 1.6, pierce: 0.5, slash: 0.8, poison: 0, frost: 0.7 }, pack: true,
    attacks: [
      { id: "blade", shape: "cone", reach: 24, arc: 100, windupMs: 500, recoverMs: 550, damage: 8, type: "slash", range: [0, 24], cooldownMs: 0, weight: 2 },
      { id: "bone", shape: "bolt", reach: 120, arc: 10, windupMs: 700, recoverMs: 650, damage: 6, type: "blunt", range: [40, 120], cooldownMs: 4500, bolt: { look: "dagger", speed: 220, radius: 7 } },
    ],
    coins: [1, 6], drops: [{ item: "bone_dust", chance: 0.6 }, { item: "ancient_coin", chance: 0.2 }],
  },
  cultist: {
    kind: "cultist", name: "Ashen cultist", danger: 3, hp: 65, speed: 30, chaseSpeed: 64, aggro: 140, leash: 260, wander: 24, size: 7,
    resist: { holy: 1.4, fire: 0.6 },
    attacks: [
      { id: "firebolt", shape: "bolt", reach: 140, arc: 10, windupMs: 800, recoverMs: 700, damage: 10, type: "fire", status: "burn", statusChance: 0.5, range: [0, 140], cooldownMs: 1500, bolt: { look: "firebolt", speed: 180, radius: 8 }, weight: 2 },
      { id: "ashmend", shape: "heal", reach: 90, arc: 360, windupMs: 1600, recoverMs: 600, damage: 0, type: "fire", heal: 30, range: [0, 200], cooldownMs: 9000, weight: 2 },
      { id: "nova", shape: "circle", reach: 50, arc: 360, windupMs: 1300, recoverMs: 900, damage: 10, type: "fire", status: "burn", range: [0, 44], cooldownMs: 8000 },
    ],
    coins: [6, 16], drops: [{ item: "cult_sigil", chance: 0.4 }, { item: "herbs", chance: 0.4 }],
  },
  /**
   * The world boss: Ashmaw the Elder Wyrm sleeps on its hoard in the Ashen Ruins. Every attack is
   * telegraphed and has an answer: step aside from the breath, out of the tail's ring, between the
   * fireballs; in the second phase, run clear of the inferno. Fire does nothing; frost bites deep.
   */
  elder_wyrm: {
    kind: "elder_wyrm", name: "Ashmaw the Elder Wyrm", danger: 5, hp: 6000, speed: 26, chaseSpeed: 62, aggro: 170, leash: 240, wander: 30, size: 22,
    resist: { fire: 0, frost: 1.5, slash: 0.9, pierce: 0.9, blunt: 0.8, poison: 0.5 },
    phase2Below: 0.5, phase2Text: "Ashmaw rears up and the sky burns!", worldBoss: true, huntingXp: 40,
    attacks: [
      { id: "claw", shape: "cone", reach: 46, arc: 120, windupMs: 900, recoverMs: 800, damage: 26, type: "slash", status: "bleed", range: [0, 44], cooldownMs: 0, weight: 2 },
      { id: "tail", shape: "circle", reach: 62, arc: 360, windupMs: 1200, recoverMs: 1000, damage: 22, type: "blunt", status: "stun", range: [0, 56], cooldownMs: 6000 },
      { id: "breath", shape: "cone", reach: 120, arc: 60, windupMs: 1500, recoverMs: 1200, damage: 32, type: "fire", status: "burn", range: [0, 120], cooldownMs: 7000, weight: 2 },
      { id: "fireballs", shape: "bolt", reach: 180, arc: 90, windupMs: 1200, recoverMs: 900, damage: 16, type: "fire", status: "burn", statusChance: 0.6, range: [60, 180], cooldownMs: 8000, bolt: { look: "firebolt", speed: 170, radius: 9, count: 5, spread: 90 } },
      { id: "inferno", shape: "circle", reach: 110, arc: 360, windupMs: 2200, recoverMs: 1400, damage: 40, type: "fire", status: "burn", range: [0, 100], cooldownMs: 15_000, phase2: true },
      { id: "firerain", shape: "bolt", reach: 200, arc: 160, windupMs: 1300, recoverMs: 1000, damage: 14, type: "fire", status: "burn", statusChance: 0.5, range: [0, 200], cooldownMs: 9000, phase2: true, bolt: { look: "firebolt", speed: 150, radius: 9, count: 9, spread: 160 } },
    ],
    coins: [200, 400], drops: [{ item: "dragon_scale", chance: 1 }, { item: "dragon_scale", chance: 0.5 }, { item: "dragon_heart", chance: 0.15 }],
  },
  /**
   * Morvane the Gravecaller (docs/NOTABLE_FIGURES.md): works the ritual among the old graves of the
   * Ashen Ruins while the cult's ritual is under way. Every move is telegraphed: step out of the
   * grave-burst ring, weave between the soul-lights, and break the raised dead before they swarm.
   * Holy light and fire undo the dead's magic.
   */
  necromancer: {
    kind: "necromancer", name: "Morvane the Gravecaller", danger: 5, hp: 1400, speed: 24, chaseSpeed: 56, aggro: 160, leash: 220, wander: 24, size: 9,
    resist: { holy: 1.8, fire: 1.3, frost: 0.6, poison: 0 }, phase2Below: 0.5, phase2Text: "Morvane raises both hands — the graves answer!",
    attacks: [
      { id: "soullights", shape: "bolt", reach: 170, arc: 50, windupMs: 900, recoverMs: 800, damage: 12, type: "frost", status: "chill", statusChance: 0.4, range: [30, 170], cooldownMs: 3500, weight: 2, bolt: { look: "wisp", speed: 160, radius: 8, count: 3, spread: 50 } },
      { id: "graveburst", shape: "circle", reach: 58, arc: 360, windupMs: 1300, recoverMs: 1000, damage: 20, type: "frost", status: "weakened", range: [0, 52], cooldownMs: 6000 },
      { id: "staff", shape: "cone", reach: 28, arc: 100, windupMs: 550, recoverMs: 600, damage: 12, type: "blunt", range: [0, 28], cooldownMs: 0, weight: 2 },
      { id: "raise", shape: "circle", reach: 40, arc: 360, windupMs: 1500, recoverMs: 900, damage: 0, type: "frost", range: [0, 220], cooldownMs: 12_000, summon: { kind: "skeleton", count: 2, max: 4 }, weight: 2 },
      { id: "raise_ghouls", shape: "circle", reach: 46, arc: 360, windupMs: 1600, recoverMs: 900, damage: 0, type: "frost", range: [0, 220], cooldownMs: 14_000, summon: { kind: "ghoul", count: 2, max: 5 }, phase2: true, weight: 2 },
    ],
    coins: [80, 160], drops: [{ item: "gravecaller_bell", chance: 1 }, { item: "cult_sigil", chance: 0.8 }, { item: "moonsilver_shard", chance: 0.15 }],
  },
  /**
   * The Ashen Killer, unmasked (docs/NOTABLE_FIGURES.md): a quick, desperate fighter in a grey
   * cloak. Fast knife-work (block it), a smoke-and-ash cloud (step out of the ring) and a rush
   * along a line (roll aside). Not a monster at all — just someone who must be stopped.
   */
  ashen_killer: {
    kind: "ashen_killer", name: "The Ashen Killer", danger: 4, hp: 650, speed: 36, chaseSpeed: 90, aggro: 150, leash: 320, wander: 30, size: 7,
    resist: { pierce: 1.2, holy: 1.2, blunt: 1.1 }, phase2Below: 0.4, phase2Text: "The Ashen Killer throws ash in the air and fights on, desperate!",
    attacks: [
      { id: "knives", shape: "cone", reach: 26, arc: 110, windupMs: 450, recoverMs: 500, damage: 11, type: "slash", status: "bleed", statusChance: 0.25, range: [0, 26], cooldownMs: 0, weight: 3 },
      { id: "rush", shape: "line", reach: 100, arc: 18, windupMs: 750, recoverMs: 800, damage: 15, type: "pierce", range: [40, 100], cooldownMs: 4500, dash: true },
      { id: "ash", shape: "circle", reach: 50, arc: 360, windupMs: 1000, recoverMs: 800, damage: 8, type: "fire", status: "weakened", range: [0, 44], cooldownMs: 7000 },
      { id: "daggers", shape: "bolt", reach: 150, arc: 40, windupMs: 800, recoverMs: 700, damage: 9, type: "pierce", range: [50, 150], cooldownMs: 5000, phase2: true, bolt: { look: "dagger", speed: 260, radius: 7, count: 3, spread: 40 } },
    ],
    coins: [40, 80], drops: [{ item: "torn_grey_cloak", chance: 1 }],
  },
};

/** When a spawn area is active. */
/** "war": only while the Vale is at war with the Thornmarch (task 4.3). */
/**
 * "ritual": while the Gravecaller's ritual is under way; "undead": at night while the dead walk near
 * the towns; "killer": while this area is where the unmasked Ashen Killer is hiding (notable figures).
 */
export type SpawnTime = "always" | "night" | "day" | "war" | "plague" | "ritual" | "undead" | "killer";

export interface SpawnArea {
  id: string;
  kind: MonsterKind;
  map: string;
  /** Tiles (inclusive). */
  area: { x0: number; y0: number; x1: number; y1: number };
  count: number;
  respawnMs: number;
  when: SpawnTime;
  /** Mixed gangs: some of the slots are this kind instead. */
  mix?: { kind: MonsterKind; every: number };
  /** A name other than the monster's own ("Thornmarch raider"). */
  name?: string;
}

/** Where monsters live in the Crossroads region (tiles of crossroads.tmj). */
export const SPAWNS: SpawnArea[] = [
  // Rats swarm the farm fields at night.
  { id: "rats_fields", kind: "field_rat", map: "crossroads", area: { x0: 89, y0: 53, x1: 122, y1: 88 }, count: 8, respawnMs: 40_000, when: "night" },
  // Boars graze along the forest edge.
  { id: "boars_edge", kind: "wild_boar", map: "crossroads", area: { x0: 70, y0: 34, x1: 120, y1: 45 }, count: 4, respawnMs: 60_000, when: "always" },
  { id: "boars_west", kind: "wild_boar", map: "crossroads", area: { x0: 6, y0: 40, x1: 40, y1: 52 }, count: 3, respawnMs: 60_000, when: "always" },
  // A wolf pack in the forest.
  { id: "wolves_west", kind: "grey_wolf", map: "crossroads", area: { x0: 38, y0: 12, x1: 56, y1: 24 }, count: 3, respawnMs: 90_000, when: "always" },
  { id: "wolves_east", kind: "grey_wolf", map: "crossroads", area: { x0: 104, y0: 4, x1: 122, y1: 16 }, count: 4, respawnMs: 90_000, when: "always" },
  // Goblin scouts hide by the forest road; the camp has shamans with them.
  { id: "goblins_road", kind: "goblin_scout", map: "crossroads", area: { x0: 60, y0: 10, x1: 67, y1: 38 }, count: 3, respawnMs: 80_000, when: "always" },
  { id: "goblin_camp", kind: "goblin_scout", map: "crossroads", area: { x0: 92, y0: 17, x1: 101, y1: 26 }, count: 5, respawnMs: 90_000, when: "always", mix: { kind: "goblin_shaman", every: 3 } },
  // Bog lurkers lie in wait in the marsh.
  { id: "lurkers", kind: "bog_lurker", map: "crossroads", area: { x0: 4, y0: 86, x1: 40, y1: 122 }, count: 6, respawnMs: 80_000, when: "always" },
  // A troll in the deep forest.
  { id: "troll", kind: "forest_troll", map: "crossroads", area: { x0: 70, y0: 4, x1: 86, y1: 12 }, count: 1, respawnMs: 240_000, when: "always" },
  // Ghouls rise from the graveyard at night.
  { id: "ghouls", kind: "ghoul", map: "crossroads", area: { x0: 30, y0: 58, x1: 39, y1: 67 }, count: 5, respawnMs: 45_000, when: "night" },
  // Bandits at their hideout.
  { id: "bandits", kind: "bandit", map: "crossroads", area: { x0: 13, y0: 62, x1: 22, y1: 69 }, count: 4, respawnMs: 120_000, when: "always" },
  // The Hollow Stag walks the ancient grove at night.
  { id: "stag", kind: "hollow_stag", map: "crossroads", area: { x0: 27, y0: 15, x1: 33, y1: 21 }, count: 1, respawnMs: 600_000, when: "night" },
  // Millbrook (task 3.6a): wolves in the Northwood, boars across the river, rats in the fields at night.
  { id: "mb_wolves", kind: "grey_wolf", map: "millbrook", area: { x0: 6, y0: 3, x1: 70, y1: 15 }, count: 5, respawnMs: 90_000, when: "always" },
  { id: "mb_boars", kind: "wild_boar", map: "millbrook", area: { x0: 82, y0: 6, x1: 92, y1: 72 }, count: 5, respawnMs: 60_000, when: "always" },
  { id: "mb_rats", kind: "field_rat", map: "millbrook", area: { x0: 30, y0: 60, x1: 66, y1: 76 }, count: 6, respawnMs: 40_000, when: "night" },
  // Thornmarch raiders strike the eastern road and Millbrook's west road, only in wartime (task 4.3).
  { id: "war_crossroads", kind: "bandit", name: "Thornmarch raider", map: "crossroads", area: { x0: 100, y0: 70, x1: 122, y1: 80 }, count: 6, respawnMs: 45_000, when: "war" },
  { id: "war_millbrook", kind: "bandit", name: "Thornmarch raider", map: "millbrook", area: { x0: 4, y0: 34, x1: 18, y1: 47 }, count: 4, respawnMs: 60_000, when: "war" },
  { id: "mb_goblins", kind: "goblin_scout", map: "millbrook", area: { x0: 80, y0: 60, x1: 92, y1: 74 }, count: 3, respawnMs: 90_000, when: "always", mix: { kind: "goblin_shaman", every: 3 } },
  // Task 5.1 — Greyspire Pass: wolves in the foothills, harpies on the crags, golems in the boulder
  // fields, and a frost giant up in the snow.
  { id: "gp_wolves", kind: "grey_wolf", map: "highpass", area: { x0: 4, y0: 72, x1: 26, y1: 90 }, count: 4, respawnMs: 90_000, when: "always" },
  { id: "gp_harpies", kind: "harpy", map: "highpass", area: { x0: 40, y0: 28, x1: 60, y1: 46 }, count: 5, respawnMs: 80_000, when: "always" },
  { id: "gp_golems", kind: "rock_golem", map: "highpass", area: { x0: 40, y0: 50, x1: 60, y1: 66 }, count: 3, respawnMs: 150_000, when: "always" },
  { id: "gp_giant", kind: "frost_giant", map: "highpass", area: { x0: 4, y0: 4, x1: 24, y1: 20 }, count: 1, respawnMs: 300_000, when: "always" },
  // Saltcove: crabs scuttle on the strand, smugglers hold the cove, a serpent lurks in the surf.
  { id: "sc_crabs", kind: "shore_crab", map: "saltcove", area: { x0: 64, y0: 18, x1: 76, y1: 62 }, count: 8, respawnMs: 40_000, when: "always" },
  { id: "sc_smugglers", kind: "smuggler", map: "saltcove", area: { x0: 55, y0: 4, x1: 71, y1: 14 }, count: 5, respawnMs: 120_000, when: "always" },
  { id: "sc_serpent", kind: "sea_serpent", map: "saltcove", area: { x0: 70, y0: 36, x1: 76, y1: 58 }, count: 1, respawnMs: 300_000, when: "always" },
  { id: "sc_wolves", kind: "grey_wolf", map: "saltcove", area: { x0: 6, y0: 4, x1: 40, y1: 24 }, count: 3, respawnMs: 90_000, when: "night" },
  // The Ashen Ruins: skeletons walk the old town (more at night), cultists keep the temple.
  { id: "ar_skeletons", kind: "skeleton", map: "ruins", area: { x0: 6, y0: 28, x1: 64, y1: 62 }, count: 6, respawnMs: 60_000, when: "always" },
  { id: "ar_graves", kind: "skeleton", map: "ruins", area: { x0: 6, y0: 30, x1: 20, y1: 44 }, count: 5, respawnMs: 45_000, when: "night" },
  { id: "ar_cultists", kind: "cultist", map: "ruins", area: { x0: 29, y0: 36, x1: 43, y1: 46 }, count: 4, respawnMs: 90_000, when: "always", mix: { kind: "skeleton", every: 4 } },
  // Task 5.2: the rat plague — rats pour out of the fields and barns, day and night.
  { id: "plague_crossroads", kind: "field_rat", map: "crossroads", area: { x0: 89, y0: 53, x1: 122, y1: 88 }, count: 14, respawnMs: 15_000, when: "plague" },
  { id: "plague_millbrook", kind: "field_rat", map: "millbrook", area: { x0: 30, y0: 60, x1: 66, y1: 76 }, count: 10, respawnMs: 15_000, when: "plague" },
  // Notable figures (docs/NOTABLE_FIGURES.md): the Gravecaller among the old graves while the ritual
  // runs; the dead walking near the towns at night while it does; and where an unmasked Ashen
  // Killer flees (only the culprit's own hiding place is ever in use).
  { id: "ar_gravecaller", kind: "necromancer", map: "ruins", area: { x0: 6, y0: 30, x1: 20, y1: 44 }, count: 1, respawnMs: 20 * 60_000, when: "ritual" },
  { id: "undead_crossroads", kind: "skeleton", map: "crossroads", area: { x0: 100, y0: 60, x1: 118, y1: 76 }, count: 4, respawnMs: 60_000, when: "undead", mix: { kind: "ghoul", every: 2 } },
  { id: "undead_millbrook", kind: "ghoul", map: "millbrook", area: { x0: 30, y0: 62, x1: 66, y1: 76 }, count: 3, respawnMs: 60_000, when: "undead", mix: { kind: "skeleton", every: 2 } },
  { id: "killer_crossroads", kind: "ashen_killer", map: "crossroads", area: { x0: 70, y0: 34, x1: 86, y1: 45 }, count: 1, respawnMs: 5 * 60_000, when: "killer" },
  { id: "killer_millbrook", kind: "ashen_killer", map: "millbrook", area: { x0: 20, y0: 4, x1: 60, y1: 14 }, count: 1, respawnMs: 5 * 60_000, when: "killer" },
  // Ashmaw sleeps on its hoard; slain, it returns after three hours.
  { id: "ar_wyrm", kind: "elder_wyrm", map: "ruins", area: { x0: 28, y0: 8, x1: 44, y1: 16 }, count: 1, respawnMs: 3 * 3_600_000, when: "always" },
];

/**
 * Server-tunable spawn rate (GAME_SPEC §5): MONSTER_SPAWN_RATE=2 doubles how many
 * monsters there are and halves the wait before they come back; 0 turns them off.
 */
export function spawnRate(): number {
  const v = Number(process.env.MONSTER_SPAWN_RATE ?? "1");
  return Number.isFinite(v) && v >= 0 ? Math.min(v, 4) : 1;
}

/** Full moon every 8th world day: the Hollow Stag is stronger under it. */
export const isFullMoon = (day: number) => day % 8 === 0;
