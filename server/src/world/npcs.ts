import { findPath, worldTime, type GameMap, type MapPoint } from "@talesreach/shared";

/**
 * Inn staff with daily routines (server-only data). Each routine covers a span
 * of world hours; the NPC walks between its spots and pauses at each one.
 */
export interface Routine {
  /** World hours [from, to); `to` may be smaller than `from` to wrap past midnight. */
  from: number;
  to: number;
  activity: "working" | "serving" | "resting" | "performing" | "wandering" | "sleeping" | "patrolling" | "chasing" | "lurking";
  spots: string[];
  /** Seconds to linger at each spot (min, max). */
  pause: [number, number];
}

export interface NpcDef {
  id: string;
  name: string;
  title: string;
  /** Ready-made character frame from the Kenney character sheet. */
  frame: number;
  /** Which map they live on (default: the inn). */
  map?: string;
  start: string;
  routines: Routine[];
}

export const NPC_DEFS: NpcDef[] = [
  {
    id: "innkeeper",
    name: "Marta",
    title: "Innkeeper",
    frame: 433,
    start: "innkeeper",
    routines: [
      { from: 6, to: 23, activity: "working", spots: ["innkeeper", "innkeeper_bar_1", "innkeeper_kegs", "innkeeper_bar_2", "innkeeper"], pause: [5, 12] },
      { from: 23, to: 6, activity: "resting", spots: ["innkeeper_hearth"], pause: [40, 90] },
    ],
  },
  {
    id: "server",
    name: "Tobin",
    title: "Server",
    frame: 325,
    start: "server",
    routines: [
      { from: 8, to: 22, activity: "serving", spots: ["server_table_1", "server_bar", "server_table_2", "server_table_3", "server_bar", "server_table_4"], pause: [2, 6] },
      { from: 22, to: 8, activity: "resting", spots: ["server_rest"], pause: [40, 90] },
    ],
  },
  {
    id: "bard",
    name: "Lark",
    title: "Bard",
    frame: 379,
    start: "bard",
    routines: [
      { from: 18, to: 2, activity: "performing", spots: ["bard_stage"], pause: [60, 120] },
      { from: 2, to: 9, activity: "sleeping", spots: ["bard_room"], pause: [60, 120] },
      { from: 9, to: 18, activity: "wandering", spots: ["bard_practice_1", "bard_practice_2", "bard_practice_3", "bard_practice_2"], pause: [6, 14] },
    ],
  },
  {
    // Task 2.9: the market trader on the square outside. Sells basics, buys what you find.
    id: "trader",
    name: "Bram",
    title: "Trader",
    frame: 271,
    map: "crossroads",
    start: "trader",
    routines: [
      { from: 6, to: 21, activity: "working", spots: ["trader_stall_1", "trader_stall_2"], pause: [8, 20] },
      { from: 21, to: 6, activity: "resting", spots: ["trader_rest"], pause: [60, 120] },
    ],
  },
  // Task 3.4: the Watch. Two guards walk the town day and night; they chase Wanted players.
  {
    id: "guard_1",
    name: "Hale",
    title: "Watch",
    frame: 595,
    map: "crossroads",
    start: "guard_post_1",
    routines: [{ from: 0, to: 24, activity: "patrolling", spots: ["guard_post_1", "guard_post_2", "guard_post_6", "guard_post_3"], pause: [4, 10] }],
  },
  {
    id: "guard_2",
    name: "Brienne",
    title: "Watch",
    frame: 594,
    map: "crossroads",
    start: "guard_post_5",
    routines: [{ from: 0, to: 24, activity: "patrolling", spots: ["guard_post_5", "guard_post_4", "guard_post_6", "guard_post_2"], pause: [4, 10] }],
  },
  // The fence of the Thieves' Den, by the bandit fire. Deals only with the infamous.
  {
    id: "fence",
    name: "Sly Wren",
    title: "Fence",
    frame: 487,
    map: "crossroads",
    start: "fence",
    routines: [{ from: 0, to: 24, activity: "lurking", spots: ["fence", "fence_rest"], pause: [20, 40] }],
  },
  // Task 3.6a: people behind the new doors in the Crossroads, and the folk of Millbrook.
  {
    id: "smith",
    name: "Gareth",
    title: "Smith",
    frame: 324,
    map: "smithy",
    start: "smith",
    routines: [
      { from: 6, to: 20, activity: "working", spots: ["smith_forge", "smith_anvil", "smith_counter", "smith_anvil"], pause: [6, 14] },
      { from: 20, to: 6, activity: "resting", spots: ["smith_rest"], pause: [60, 120] },
    ],
  },
  {
    id: "grocer",
    name: "Pell",
    title: "Shopkeeper",
    frame: 432,
    map: "store",
    start: "grocer",
    routines: [
      { from: 7, to: 21, activity: "working", spots: ["grocer", "grocer_shelf_1", "grocer", "grocer_shelf_2"], pause: [6, 16] },
      { from: 21, to: 7, activity: "resting", spots: ["grocer_rest"], pause: [60, 120] },
    ],
  },
  {
    id: "priestess",
    name: "Sister Ama",
    title: "Priestess",
    frame: 270,
    map: "chapel",
    start: "priestess",
    routines: [{ from: 0, to: 24, activity: "working", spots: ["priestess_altar", "priestess_pews_1", "priestess_altar", "priestess_pews_2"], pause: [12, 30] }],
  },
  {
    id: "captain",
    name: "Orla",
    title: "Captain",
    frame: 541,
    map: "watchhouse",
    start: "captain",
    routines: [{ from: 0, to: 24, activity: "working", spots: ["captain_desk", "captain_cell", "captain_door", "captain_desk"], pause: [10, 25] }],
  },
  {
    id: "miller",
    name: "Hedda",
    title: "Miller",
    frame: 378,
    map: "millbrook",
    start: "miller",
    routines: [
      { from: 6, to: 12, activity: "working", spots: ["miller", "miller_door", "miller_fields", "miller_door"], pause: [8, 20] },
      { from: 12, to: 20, activity: "working", spots: ["miller_square", "miller", "miller_door"], pause: [10, 24] },
      { from: 20, to: 6, activity: "resting", spots: ["miller_rest"], pause: [60, 120] },
    ],
  },
  {
    id: "host",
    name: "Rowan",
    title: "Innkeeper",
    frame: 486,
    map: "millbrook_inn",
    start: "host",
    routines: [
      { from: 7, to: 23, activity: "working", spots: ["host", "host_bar_1", "host_tables", "host_bar_2"], pause: [6, 14] },
      { from: 23, to: 7, activity: "resting", spots: ["host_hearth"], pause: [60, 120] },
    ],
  },
  // Townsfolk (owner request: "the world is somewhat empty"). They walk the streets on their own
  // daily round, stop to chat, and carry the gossip — hints at the main story and the side quests.
  {
    id: "farmer",
    name: "Old Tam",
    title: "Farmer",
    frame: 0,
    map: "crossroads",
    start: "farm_gate",
    routines: [
      { from: 5, to: 12, activity: "working", spots: ["farm_gate", "east_road", "farm_gate"], pause: [15, 40] },
      { from: 12, to: 14, activity: "wandering", spots: ["well_square", "inn_front"], pause: [20, 40] },
      { from: 14, to: 20, activity: "working", spots: ["farm_gate", "east_road"], pause: [15, 40] },
      { from: 20, to: 5, activity: "resting", spots: ["inn_front"], pause: [60, 120] },
    ],
  },
  {
    id: "widow",
    name: "Nell",
    title: "Washerwoman",
    frame: 55,
    map: "crossroads",
    start: "well_square",
    routines: [
      { from: 6, to: 13, activity: "working", spots: ["well_square", "store_front", "well_square", "chapel_front"], pause: [12, 30] },
      { from: 13, to: 21, activity: "wandering", spots: ["chapel_front", "smithy_front", "well_square", "inn_front"], pause: [10, 25] },
      { from: 21, to: 6, activity: "resting", spots: ["chapel_front"], pause: [60, 120] },
    ],
  },
  {
    id: "kid_pip",
    name: "Pip",
    title: "Village lad",
    frame: 108,
    map: "crossroads",
    start: "inn_front",
    routines: [
      { from: 7, to: 20, activity: "wandering", spots: ["inn_front", "sparring_1", "well_square", "smithy_front", "farm_gate", "well_square"], pause: [3, 9] },
      { from: 20, to: 7, activity: "resting", spots: ["inn_front"], pause: [60, 120] },
    ],
  },
  {
    id: "pilgrim",
    name: "Brother Aldo",
    title: "Pilgrim",
    frame: 163,
    map: "crossroads",
    start: "chapel_front",
    routines: [
      { from: 6, to: 18, activity: "wandering", spots: ["chapel_front", "east_road", "well_square", "chapel_front"], pause: [20, 45] },
      { from: 18, to: 6, activity: "resting", spots: ["chapel_front"], pause: [60, 120] },
    ],
  },
  {
    id: "fisher",
    name: "Wynn",
    title: "Fisher",
    frame: 216,
    map: "millbrook",
    start: "miller_square",
    routines: [
      { from: 5, to: 11, activity: "working", spots: ["miller_fields", "miller_square"], pause: [20, 50] },
      { from: 11, to: 20, activity: "wandering", spots: ["miller_square", "east_gate", "miller_square", "inn_front"], pause: [12, 30] },
      { from: 20, to: 5, activity: "resting", spots: ["inn_front"], pause: [60, 120] },
    ],
  },
  {
    id: "shepherd",
    name: "Lise",
    title: "Shepherd",
    frame: 217,
    map: "millbrook",
    start: "north_trail",
    routines: [
      { from: 6, to: 19, activity: "working", spots: ["north_trail", "ward_lane", "miller_fields", "north_trail"], pause: [20, 50] },
      { from: 19, to: 6, activity: "resting", spots: ["inn_front"], pause: [60, 120] },
    ],
  },
];

/** Guards of the Watch (they chase criminals). */
export const GUARD_IDS = NPC_DEFS.filter((d) => d.title === "Watch").map((d) => d.id);

/** NPCs stroll a little slower than players. */
export const NPC_SPEED = 38;

export function routineAt(def: NpcDef, hour: number): Routine {
  const inSpan = (r: Routine) => (r.from <= r.to ? hour >= r.from && hour < r.to : hour >= r.from || hour < r.to);
  return def.routines.find(inSpan) ?? def.routines[0]!;
}

/** Live state of one NPC on the server. */
export class NpcBrain {
  x: number;
  y: number;
  activity: Routine["activity"];
  private routine: Routine | null = null;
  private spotIndex = 0;
  private path: { x: number; y: number }[] = [];
  private pauseLeft = 0;
  /** Chasing someone (guards, task 3.4): where to, and how fast. */
  private chaseTarget: { x: number; y: number } | null = null;
  private chaseSpeed = NPC_SPEED;
  private replanIn = 0;

  constructor(
    readonly def: NpcDef,
    private readonly map: GameMap,
    private readonly rand: () => number = Math.random,
  ) {
    const start = this.spot(def.start) ?? { x: map.pixelWidth / 2, y: map.pixelHeight / 2 };
    this.x = start.x;
    this.y = start.y;
    this.activity = def.routines[0]!.activity;
  }

  private spot(name: string): MapPoint | undefined {
    return this.map.points.find((p) => p.name === name);
  }

  /** Run after someone (null: give up and go back to the routine). */
  chase(target: { x: number; y: number } | null, speed = NPC_SPEED) {
    if (!target && this.chaseTarget) {
      // Back to the day's routine from wherever the chase ended.
      this.routine = null;
      this.path = [];
    }
    this.chaseTarget = target;
    this.chaseSpeed = speed;
  }

  get chasing(): boolean {
    return this.chaseTarget !== null;
  }

  /** Advance by dt seconds at the given server time. */
  update(dt: number, nowMs: number) {
    if (this.chaseTarget) {
      this.activity = "chasing";
      this.replanIn -= dt;
      if (this.replanIn <= 0 || this.path.length === 0) {
        this.replanIn = 0.4;
        const route = findPath(this.map.grid, this, this.chaseTarget);
        if (route.length) route[route.length - 1] = { x: this.chaseTarget.x, y: this.chaseTarget.y };
        this.path = route;
      }
      this.walk(this.chaseSpeed * dt, null);
      return;
    }
    const routine = routineAt(this.def, worldTime(nowMs).hour);
    if (routine !== this.routine) {
      // New part of the day: head for the first spot of the new routine straight away.
      this.routine = routine;
      this.activity = routine.activity;
      this.spotIndex = 0;
      this.pauseLeft = 0;
      this.planTo(routine.spots[0]!);
    }
    if (this.path.length === 0) {
      this.pauseLeft -= dt;
      if (this.pauseLeft > 0) return;
      this.spotIndex = (this.spotIndex + 1) % routine.spots.length;
      this.planTo(routine.spots[this.spotIndex]!);
      if (this.path.length === 0) this.linger(routine); // already there
      return;
    }
    this.walk(NPC_SPEED * dt, routine);
  }

  private walk(budget: number, routine: Routine | null) {
    while (budget > 0 && this.path.length) {
      const wp = this.path[0]!;
      const dx = wp.x - this.x;
      const dy = wp.y - this.y;
      const d = Math.hypot(dx, dy);
      if (d <= budget) {
        this.x = wp.x;
        this.y = wp.y;
        budget -= d;
        this.path.shift();
        if (this.path.length === 0 && routine) this.linger(routine);
      } else {
        this.x += (dx / d) * budget;
        this.y += (dy / d) * budget;
        budget = 0;
      }
    }
  }

  private planTo(spotName: string) {
    const target = this.spot(spotName);
    if (!target) {
      this.path = [];
      return;
    }
    if (Math.hypot(target.x - this.x, target.y - this.y) < 1) {
      this.path = [];
      return;
    }
    const route = findPath(this.map.grid, this, target);
    // Finish exactly on the spot.
    if (route.length) route[route.length - 1] = { x: target.x, y: target.y };
    this.path = route;
  }

  private linger(routine: Routine) {
    const [min, max] = routine.pause;
    this.pauseLeft = min + this.rand() * (max - min);
  }

  get moving(): boolean {
    return this.path.length > 0;
  }
}
