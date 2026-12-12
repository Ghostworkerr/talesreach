/** Shared cast for the dev-only 3D and 2D galleries: the same people, monsters and things in every shot. */
import { DEFAULT_APPEARANCE, KIN_SPECIES, MOUNTS, npcLook, type Appearance } from "@talesreach/shared";
import type { SnapEntity, Snapshot } from "./three/view3d";
import scenes from "../../tools/art/scenes.json";

export interface Scene {
  id: string;
  label: string;
  map: string;
  x: number;
  y: number;
  cast: string;
  weather?: string;
  dark?: number;
  zoom?: number;
}

export const T = 16;
const app = (a: Partial<Appearance>): Appearance => ({ ...DEFAULT_APPEARANCE, ...a });

/** A handful of very different player characters (all built from the real character options). */
export const PLAYERS: { name: string; a: Appearance }[] = [
  { name: "Yara", a: app({ body: 1, legs: 5, outfit: 4, hairStyle: 2, hairColour: 1, beard: 0, hat: 0 }) },
  { name: "Bjorn", a: app({ body: 2, legs: 0, outfit: 59, hairStyle: 1, hairColour: 2, beard: 8, hat: 10 }) },
  { name: "Mira", a: app({ body: 3, legs: 8, outfit: 96, hairStyle: 6, hairColour: 0, beard: 0, hat: 15 }) },
  { name: "Oskar", a: app({ body: 4, legs: 12, outfit: 13, hairStyle: 8, hairColour: 3, beard: 2, hat: 0 }) },
  { name: "Tamsin", a: app({ body: 5, legs: 3, outfit: 27, hairStyle: 4, hairColour: 4, beard: 0, hat: 0 }) },
  { name: "Grub", a: app({ body: 6, legs: 16, outfit: 70, hairStyle: 7, hairColour: 0, beard: 0, hat: 2 }) },
  { name: "Ilse", a: app({ body: 0, legs: 18, outfit: 111, hairStyle: 5, hairColour: 2, beard: 0, hat: 13 }) },
  { name: "Hugo", a: app({ body: 2, legs: 6, outfit: 45, hairStyle: 3, hairColour: 1, beard: 7, hat: 5 }) },
];
export const NPCS: { id: string; name: string; frame: number }[] = [
  { id: "innkeeper", name: "Marta", frame: 433 },
  { id: "server", name: "Tobin", frame: 325 },
  { id: "bard", name: "Lark", frame: 379 },
  { id: "trader", name: "Bram", frame: 271 },
  { id: "guard_1", name: "Hale", frame: 595 },
  { id: "guard_2", name: "Brienne", frame: 594 },
  { id: "fence", name: "Sly Wren", frame: 487 },
  { id: "smith", name: "Gareth", frame: 324 },
  { id: "grocer", name: "Pell", frame: 432 },
  { id: "priestess", name: "Sister Ama", frame: 270 },
  { id: "captain", name: "Orla", frame: 541 },
  { id: "miller", name: "Hedda", frame: 378 },
];
export const MOBS = [
  "scarecrow", "dummy", "field_rat", "wild_boar", "grey_wolf", "goblin_scout", "goblin_shaman", "bog_lurker", "forest_troll", "ghoul", "bandit",
  "hollow_stag", "harpy", "rock_golem", "frost_giant", "shore_crab", "smuggler", "sea_serpent", "skeleton", "cultist", "elder_wyrm",
];
export const NICE: Record<string, string> = {
  scarecrow: "Sparring Scarecrow", dummy: "Straw Dummy", field_rat: "Field Rat", wild_boar: "Wild Boar", grey_wolf: "Grey Wolf",
  goblin_scout: "Goblin Scout", goblin_shaman: "Goblin Shaman", bog_lurker: "Bog Lurker", forest_troll: "Forest Troll", ghoul: "Ghoul",
  bandit: "Bandit", hollow_stag: "Hollow Stag", harpy: "Harpy", rock_golem: "Rock Golem", frost_giant: "Frost Giant", shore_crab: "Shore Crab",
  smuggler: "Smuggler", sea_serpent: "Sea Serpent", skeleton: "Skeleton", cultist: "Cultist", elder_wyrm: "Ashmaw",
};

function player(i: number, x: number, y: number, me = false, action = ""): SnapEntity {
  const p = PLAYERS[i % PLAYERS.length]!;
  return { id: `p${i}`, kind: "player", name: p.name, me, x: x * T, y: y * T, appearance: p.a, action, skin: 0xe0b090, outfit: 0x6a5acd, legs: 0x4a3a2a, hair: 0x5a3a1a };
}
function npc(i: number, x: number, y: number): SnapEntity {
  const n = NPCS[i % NPCS.length]!;
  const guard = n.id.startsWith("guard") || n.id === "captain";
  return { appearance: npcLook(n.id, { guard }), id: `npc:${n.id}`, kind: "npc", name: n.name, me: false, x: x * T, y: y * T, npcId: n.id, npcFrame: n.frame, skin: 0xe0b090, outfit: 0x8a6a4a, legs: 0x4a3a2a, hair: 0x4a2a1a };
}
function mob(kind: string, x: number, y: number, id = kind): SnapEntity {
  return { id: `mob:${id}`, kind: "mob", name: NICE[kind] ?? kind, me: false, x: x * T, y: y * T, mobKind: kind, hp: 0.7, bar: 1, skin: 0x8a7a6a, outfit: 0x8a7a6a, legs: 0x3a2a1a, hair: 0 };
}

export function cast(s: Scene): SnapEntity[] {
  const { x, y } = s;
  const me = player(0, x, y, true);
  switch (s.cast) {
    case "tavern":
      return [me, npc(0, x - 3, y - 4), npc(1, x + 2, y - 1), npc(2, x - 6, y + 1), player(1, x + 4, y + 2), player(2, x - 3, y + 1, false, "sitting"), player(3, x + 6, y - 3)];
    case "beds":
      // Someone asleep in the inn's bed, someone sitting up beside you.
      return [me, player(1, x - 2, y - 1, false, "lying"), player(2, x - 2, y + 2, false, "")];
    case "life":
      // Everyday life: chopping, picking, fishing, chatting, jumping; a wolf targeted.
      return [
        { ...me, action: "jump" },
        { ...player(1, x + 3.6, y - 1.2), gesture: { kind: "swing", k: 0.35 }, face: 1 },
        { ...player(2, x - 3.4, y - 1), gesture: { kind: "crouch", k: 0.5 }, face: -1 },
        { ...player(3, x - 1.5, y + 2.5), face: -1 },
        { ...player(4, x + 2, y + 2.2), say: "Fresh carrots, two coins each!" },
        { ...mob("grey_wolf", x + 6, y + 3, "w1"), locked: true },
      ];
    case "street":
      return [me, npc(4, x + 2, y + 1), npc(3, x - 3, y + 2), player(4, x + 4, y - 1), player(5, x - 5, y - 2), npc(9, x + 1, y + 4)];
    case "training":
      return [me, player(1, x - 2, y + 1, false, "attack1"), mob("scarecrow", x + 1.5, y - 2), mob("dummy", x - 2.5, y - 2, "d1"), mob("dummy", x - 0.5, y - 2, "d2")];
    case "wolves":
      return [me, player(7, x - 1.5, y + 0.5, false, "guard"), mob("grey_wolf", x + 2, y - 2, "w1"), mob("grey_wolf", x + 4, y - 1, "w2"), mob("wild_boar", x - 4, y - 3)];
    case "crabs":
      return [me, mob("shore_crab", x + 3, y + 1, "c1"), mob("shore_crab", x - 3, y + 2, "c2"), mob("smuggler", x + 1, y - 3)];
    case "undead":
      return [me, mob("skeleton", x + 2, y - 1, "s1"), mob("skeleton", x - 2, y - 2, "s2"), mob("cultist", x + 4, y - 3), mob("ghoul", x - 4, y)];
    case "moves":
    case "moves-bow": {
      // Art direction for moves: every weapon's attacks and specials held mid-swing, in rows.
      const rows: [string, string[]][] = [
        ["unarmed", ["attack1", "attack2", "attack3", "special1", "special2", "special3"]],
        ["sword", ["attack1", "attack2", "attack3", "special1", "special2", "special3"]],
        ["bow", ["attack1", "special1", "guard", "dodge", "jump", ""]],
        ["staff", ["attack1", "special1", "special2", "special3", "guard", "downed"]],
      ];
      // Each move held a little past its start, where it reads best.
      const at: Record<string, number> = { attack1: 0.16, attack2: 0.16, attack3: 0.2, special1: 0.25, special2: 0.28, special3: 0.25, guard: 0.3, dodge: 0.18, jump: 0.25, downed: 1 };
      // (You stand in the middle of the grid, so the camera centres on the line-up.)
      const out: SnapEntity[] = [me];
      let i = 1;
      rows.forEach(([weapon, actions], r) =>
        actions.forEach((action, c) => {
          out.push({ ...player(i, x + (c - 2.5) * 2.2, y + (r - (s.cast === "moves-bow" ? 2 : 1.5)) * 2.5, false, action), id: `m${i}`, weapon, actionSeq: 1, actionAge: at[action] ?? 0.2, face: 1 });
          i++;
        }),
      );
      return out;
    }
    case "people": {
      // Players on the back row (you in the middle), villagers in two rows in front.
      const out: SnapEntity[] = [me];
      PLAYERS.forEach((_, i) => i && out.push(player(i, x + (i - 4) * 1.6 + (i >= 4 ? 1.6 : 0), y - 2)));
      NPCS.forEach((_, i) => out.push(npc(i, x + ((i % 6) - 2.5) * 1.9, y + (i < 6 ? 0.6 : 2.6))));
      return out;
    }
    case "wildkin":
      return [{ ...player(0, x + 6, y, true), face: -1 }];
    case "riders": {
      // Every mount with a rider, side-on, plus one on foot for size.
      const kinds = Object.keys(MOUNTS);
      const out: SnapEntity[] = kinds.map((k, i) => ({ ...player(i, x + ((i % 4) - 1.5) * 3, y + (i < 4 ? -1 : 2.2)), id: `r${i}`, mount: k, face: 1 }));
      out.push(player(7, x + 6.5, y + 0.5, true));
      return out;
    }
    case "monsters-small":
    case "monsters-big": {
      // You stand at the back; the monsters in two rows in front of you.
      const kinds = s.cast === "monsters-small" ? MOBS.slice(0, 11) : MOBS.slice(11).filter((k) => k !== "elder_wyrm");
      const gap = s.cast === "monsters-small" ? 2.6 : 3.2;
      const shift = s.cast === "monsters-small" ? 0 : -2.2;
      const perRow = Math.ceil(kinds.length / 2);
      const row = kinds.map((k, i) => mob(k, x + shift + ((i % perRow) - (perRow - 1) / 2) * gap, y + (i < perRow ? 1.9 : 4.6)));
      // The dragon is huge: give it its own space at the side.
      if (s.cast === "monsters-big") row.push(mob("elder_wyrm", x + 7.6, y + 5.2));
      return [{ ...me, y: me.y - 1.1 * T }, ...row];
    }
    default:
      if (s.cast.startsWith("portrait:")) {
        const kind = s.cast.slice(9);
        const big = /wyrm|giant|golem|serpent|troll/.test(kind);
        return [{ ...me, x: me.x - (big ? 4 : 1.2) * T, y: me.y - 0.5 * T }, mob(kind, x + (big ? 1.5 : 0.6), y + 0.2)];
      }
      return [me];
  }
}

/** The Crossroads farm plots as the server shares them (where the map puts them), some rented and growing. */
/** Every Wildkin in rows of six, alternating facing (the "wildkin" scene). */
export function kinCast(s: Scene): NonNullable<Snapshot["kin"]> {
  return KIN_SPECIES.map((sp, i) => ({ id: `wild:${sp}`, species: sp, x: (s.x + ((i % 6) - 2.5) * 1.6) * T, y: (s.y + (Math.floor(i / 6) - 1.5) * 1.5) * T, face: i % 2 ? -1 : 1 }));
}

export function farmThings(): Pick<Snapshot, "things"> {
  const at: [number, number][] = [[90.5, 54.5], [94.5, 54.5], [90.5, 57.5], [94.5, 57.5], [101.5, 54.5], [105.5, 54.5], [101.5, 57.5], [105.5, 57.5]];
  const fields = [
    "carrot:3:1|carrot:3:1|carrot:2:1|cabbage:3:1|cabbage:3:1|cabbage:2:1",
    "wheat:3:0|wheat:3:0|wheat:3:0|wheat:2:0|wheat:3:0|wheat:3:0",
    "potato:2:1|potato:2:1|potato:1:1|potato:2:1|carrot:1:1|carrot:0:1",
    "",
    "hops:3:0|hops:2:0|hops:3:0|flax:3:0|flax:3:0|flax:2:0",
    "cabbage:1:1|cabbage:2:1|cabbage:1:1|wheat:1:1|wheat:1:1|wheat:0:1",
    "",
    "barley:3:0|barley:3:0|barley:2:0|barley:3:0|barley:3:0|barley:3:0",
  ];
  const owners = ["Wren", "Bram", "Yara", "", "Tobin", "Lark", "", "Marta"];
  return { things: at.map(([x, y], i) => ({ id: `plot${i}`, kind: "plot" as const, sub: fields[i]!, x: x * T, y: y * T, owner: owners[i]! })) };
}

/** Gathering spots, a farm plot, a camp, furniture and a fishing line for the "life" scene. */
export function lifeThings(s: Scene): Pick<Snapshot, "things" | "lines"> {
  const px = (dx: number) => (s.x + dx) * T;
  const py = (dy: number) => (s.y + dy) * T;
  const crops = "carrot:3:1|cabbage:3:0|wheat:2:1|potato:1:0|hops:3:1|:0:0";
  return {
    things: [
      { id: "n1", kind: "node", sub: "log", x: px(4.6), y: py(-1.3), amount: 1 },
      { id: "n2", kind: "node", sub: "herb", x: px(-4.4), y: py(-1), amount: 1 },
      { id: "n3", kind: "node", sub: "mushroom", x: px(-5.4), y: py(0.3), amount: 0.8 },
      { id: "n4", kind: "node", sub: "ore", x: px(5.6), y: py(0.6), amount: 1 },
      { id: "n5", kind: "node", sub: "berry", x: px(-6.4), y: py(-1.6), amount: 1 },
      { id: "p1", kind: "plot", sub: crops, x: px(-1), y: py(-3.5), owner: "Wren" },
      { id: "c1", kind: "camp", sub: "", x: px(1.5), y: py(4.6) },
      { id: "f1", kind: "furniture", sub: "storage_chest", x: px(-3) - 8, y: py(3.6) - 8 },
      { id: "f2", kind: "furniture", sub: "wooden_chair", x: px(-4) - 8, y: py(3.6) - 8 },
    ],
    lines: [{ id: "p3", x: px(-4.2), y: py(2.8) }],
  };
}

/** The scene the page's ?scene= asks for (or a portrait of one monster). */
export function pickScene(): Scene {
  const id = new URLSearchParams(location.search).get("scene") ?? "inn";
  const portrait = id.startsWith("portrait-") ? id.slice(9) : "";
  return portrait
    ? { id, label: `Portrait: ${portrait}`, map: "crossroads", x: 64.5, y: 82.5, cast: `portrait:${portrait}`, zoom: 0.3 }
    : ((scenes as Scene[]).find((s) => s.id === id) ?? (scenes as Scene[])[0]!);
}
