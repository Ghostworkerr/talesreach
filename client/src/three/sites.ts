import { Poly, type PolyMesh } from "./buildings";
import { buildProps } from "./props";
import { tint, type Rgb } from "./voxelKit.js";

/**
 * The map's working places, built for the 3D view the way the 2D view draws them in code
 * (owner: "I can't see the weapon racks, anvils and other items in 3D"): weapon racks, anvils,
 * workbenches, looms, alchemy tables, breweries, the jail, wells, quest boards, market signs,
 * the mill wheel, goblin and bandit tents, campfires, totems, waystones, guild banners, chests,
 * and the name boards over doors. Built once per map as one model.
 */
export interface SitePoint {
  type: string;
  x: number;
  y: number;
  /** Door signs: the words on the board. */
  text?: string;
}

export interface BuiltSites {
  poly: PolyMesh;
  lights: { x: number; z: number; radius: number; strength: number; flicker: number }[];
  /** Words to paint on boards (door signs), in tile coordinates; the board faces the camera (+z). */
  signs: { x: number; y: number; z: number; w: number; text: string }[];
}

/** Names painted over the doors into buildings (task 3.6a), shared by both views. */
export const DOOR_SIGNS: Record<string, string> = {
  smithy: "⚒ Smithy",
  store: "General Store",
  chapel: "✝ Chapel",
  watchhouse: "Watch House",
  millbrook_inn: "Mill Wheel Inn",
  inn: "Crossroads Inn",
  ward: "🏠 Hearthside Ward",
  guildhall: "⚑ Guild Halls",
  bakery: "🍞 Bakery",
  mill: "Water Mill",
  gull_tavern: "🐟 The Salty Gull",
  scribe_house: "✒ Scribe",
  rook_house: "🌿 Herbalist",
};

const T = 16;
const WOOD: Rgb = 0x7a5232;
const DARK_WOOD: Rgb = 0x5a3b22;
const IRON: Rgb = 0x4a4c52;
const STEEL: Rgb = 0xc8d0da;
const STONE: Rgb = 0x8e8a86;
const BRASS: Rgb = 0xc9a24a;

/** Map point types this module builds (others are skipped). */
export const SITE_TYPES = new Set([
  "weapon_rack", "anvil", "gh_anvil", "workbench", "gh_workbench", "loom", "gh_loom", "alchemy", "gh_alchemy", "brewery", "gh_brewery",
  "jail", "well", "quest_board", "market", "mill_wheel", "altar", "totem", "tent_goblin", "tent_bandit", "campfire", "waystone",
  "guild_flag", "guild_banner", "guild_chest", "strongbox", "door_sign", "grave", "chest",
]);

export function buildSites(points: SitePoint[]): BuiltSites {
  const p = new Poly();
  const out: BuiltSites = { poly: p.m, lights: [], signs: [] };
  const extra: PolyMesh[] = [];
  for (const pt of points) {
    const cx = pt.x / T;
    // 2D draws most of these with their feet a little below the point.
    const cz = pt.y / T + 0.35;
    switch (pt.type) {
      case "weapon_rack": {
        for (const sx of [-0.42, 0.38]) p.box(cx + sx, 0, cz - 0.05, cx + sx + 0.08, 0.95, cz + 0.05, DARK_WOOD);
        for (const y of [0.3, 0.8]) p.box(cx - 0.46, y, cz - 0.04, cx + 0.5, y + 0.07, cz + 0.06, WOOD);
        p.box(cx - 0.27, 0.12, cz + 0.06, cx - 0.22, 1.15, cz + 0.1, STEEL); // sword
        p.box(cx - 0.36, 0.38, cz + 0.06, cx - 0.13, 0.43, cz + 0.11, BRASS); // its guard
        p.box(cx + 0.02, 0.05, cz + 0.06, cx + 0.07, 1.25, cz + 0.1, 0x6b4a2a); // staff
        p.box(cx - 0.01, 1.25, cz + 0.04, cx + 0.1, 1.34, cz + 0.12, 0xffb85a, ""); // its glowing tip
        for (let k = 0; k < 6; k++) p.box(cx + 0.16 + Math.sin((k / 5) * Math.PI) * 0.1, 0.25 + k * 0.13, cz + 0.06, cx + 0.2 + Math.sin((k / 5) * Math.PI) * 0.1, 0.38 + k * 0.13, cz + 0.1, 0x8a5a2c); // bow
        p.box(cx - 0.2, 0, cz + 0.12, cx + 0.2, 0.42, cz + 0.2, 0x6e4a2c); // leaning shield
        p.box(cx - 0.05, 0.16, cz + 0.2, cx + 0.05, 0.26, cz + 0.23, BRASS);
        break;
      }
      case "anvil":
      case "gh_anvil": {
        p.box(cx - 0.24, 0, cz - 0.24, cx + 0.24, 0.42, cz + 0.24, 0x6b4a2e); // stump
        p.box(cx - 0.21, 0.42, cz - 0.19, cx + 0.21, 0.44, cz + 0.19, 0xc8a070);
        p.box(cx - 0.12, 0.44, cz - 0.1, cx + 0.12, 0.58, cz + 0.1, IRON); // waist
        p.box(cx - 0.3, 0.58, cz - 0.13, cx + 0.26, 0.72, cz + 0.13, IRON); // face
        p.box(cx + 0.26, 0.62, cz - 0.07, cx + 0.42, 0.7, cz + 0.07, IRON); // horn
        p.box(cx - 0.29, 0.72, cz - 0.12, cx + 0.25, 0.73, cz + 0.12, tint(IRON, 1.35));
        p.box(cx - 0.1, 0.73, cz - 0.03, cx + 0.12, 0.77, cz + 0.03, 0x6a4a2a); // hammer
        p.box(cx + 0.1, 0.72, cz - 0.05, cx + 0.18, 0.8, cz + 0.05, 0x3a3c42);
        break;
      }
      case "workbench":
      case "gh_workbench": {
        table(p, cx, cz, 0.62, 0.32, 0.55, WOOD);
        p.box(cx - 0.5, 0.55, cz - 0.1, cx - 0.1, 0.58, cz + 0.08, 0xc8d0da); // saw blade
        p.box(cx - 0.12, 0.55, cz - 0.06, cx - 0.02, 0.62, cz + 0.06, 0x6a4a2a);
        p.box(cx + 0.1, 0.55, cz - 0.03, cx + 0.38, 0.59, cz + 0.03, 0x6a4a2a); // hammer
        p.box(cx + 0.32, 0.55, cz - 0.07, cx + 0.4, 0.64, cz + 0.07, IRON);
        p.box(cx + 0.15, 0.55, cz + 0.12, cx + 0.45, 0.6, cz + 0.26, 0xd8b884); // planks
        break;
      }
      case "loom":
      case "gh_loom": {
        for (const sx of [-0.45, 0.39]) p.box(cx + sx, 0, cz - 0.2, cx + sx + 0.06, 1.0, cz - 0.14, DARK_WOOD);
        for (const sx of [-0.45, 0.39]) p.box(cx + sx, 0, cz + 0.14, cx + sx + 0.06, 0.55, cz + 0.2, DARK_WOOD);
        p.box(cx - 0.45, 0.94, cz - 0.2, cx + 0.45, 1.0, cz - 0.14, WOOD);
        p.box(cx - 0.45, 0.5, cz - 0.2, cx + 0.45, 0.55, cz + 0.2, WOOD);
        const threads: Rgb[] = [0xc84a3a, 0xe8d8a8, 0x4a7ac8, 0xe8d8a8, 0x5a9a4a, 0xe8d8a8, 0xc8a03a];
        threads.forEach((c, k) => p.box(cx - 0.36 + k * 0.11, 0.55, cz - 0.17, cx - 0.3 + k * 0.11, 0.94, cz - 0.16, c, ""));
        p.box(cx - 0.38, 0.55, cz - 0.17, cx + 0.38, 0.7, cz - 0.155, 0xb8584a, ""); // woven cloth
        break;
      }
      case "alchemy":
      case "gh_alchemy": {
        table(p, cx, cz, 0.55, 0.3, 0.5, DARK_WOOD);
        const bottles: Rgb[] = [0x5ac85a, 0x8a5ac8, 0xc84a5a, 0x5aa8c8];
        bottles.forEach((c, k) => {
          const x = cx - 0.38 + k * 0.22;
          p.box(x, 0.5, cz - 0.06, x + 0.1, 0.66, cz + 0.06, c, "");
          p.box(x + 0.03, 0.66, cz - 0.02, x + 0.07, 0.74, cz + 0.02, 0xe8e0d0);
        });
        p.box(cx + 0.3, 0.5, cz - 0.24, cx + 0.5, 0.54, cz - 0.04, BRASS); // mortar
        out.lights.push({ x: cx, z: cz, radius: 1.6, strength: 0.45, flicker: 0.2 });
        break;
      }
      case "brewery":
      case "gh_brewery": {
        // A big vat (stepped round) and a copper kettle on a little fire.
        ring(p, cx - 0.2, cz, 0.36, 0, 0.75, 0x8a5a32, 0x3a2a1a);
        p.box(cx - 0.5, 0.75, cz - 0.3, cx + 0.1, 0.78, cz + 0.3, 0x6a3a1a);
        ring(p, cx + 0.38, cz + 0.05, 0.18, 0.12, 0.42, 0xc87a3a, 0x8a4a1a);
        p.box(cx + 0.36, 0.42, cz + 0.03, cx + 0.4, 0.7, cz + 0.07, 0xc87a3a);
        p.box(cx + 0.24, 0, cz - 0.08, cx + 0.52, 0.12, cz + 0.18, 0x3a2a1a);
        out.lights.push({ x: cx + 0.38, z: cz + 0.05, radius: 1.8, strength: 0.5, flicker: 0.25 });
        break;
      }
      case "jail": {
        p.box(cx - 0.6, 0, cz - 0.6, cx + 0.6, 0.08, cz + 0.6, STONE);
        p.box(cx - 0.62, 1.2, cz - 0.62, cx + 0.62, 1.28, cz + 0.62, IRON);
        for (let k = 0; k <= 6; k++) {
          const o = -0.56 + k * (1.12 / 6);
          for (const [x0, z0] of [[cx + o, cz + 0.56], [cx + o, cz - 0.56], [cx - 0.56, cz + o], [cx + 0.56, cz + o]] as const)
            p.box(x0 - 0.025, 0.08, z0 - 0.025, x0 + 0.025, 1.2, z0 + 0.025, IRON);
        }
        break;
      }
      case "well": {
        ring(p, cx, cz, 0.42, 0, 0.5, STONE, 0x2a4a5a);
        for (const sx of [-0.4, 0.34]) p.box(cx + sx, 0.5, cz - 0.03, cx + sx + 0.06, 1.25, cz + 0.03, DARK_WOOD);
        p.box(cx - 0.4, 1.0, cz - 0.02, cx + 0.4, 1.04, cz + 0.02, WOOD); // winch
        p.quadOut([cx - 0.55, 1.15, cz - 0.4], [cx - 0.55, 1.15, cz + 0.4], [cx, 1.5, cz + 0.4], [cx, 1.5, cz - 0.4], 0xa84a32, [-1, 1, 0]);
        p.quadOut([cx + 0.55, 1.15, cz - 0.4], [cx + 0.55, 1.15, cz + 0.4], [cx, 1.5, cz + 0.4], [cx, 1.5, cz - 0.4], tint(0xa84a32, 1.1), [1, 1, 0]);
        p.box(cx - 0.06, 0.62, cz - 0.06, cx + 0.06, 0.76, cz + 0.06, 0x8a6a42); // bucket
        p.box(cx - 0.005, 0.76, cz - 0.005, cx + 0.005, 1.0, cz + 0.005, 0xd8c8a0);
        break;
      }
      case "quest_board": {
        for (const sx of [-0.5, 0.44]) p.box(cx + sx, 0, cz - 0.04, cx + sx + 0.07, 1.35, cz + 0.04, DARK_WOOD);
        p.box(cx - 0.48, 0.5, cz - 0.02, cx + 0.48, 1.2, cz + 0.04, 0x9a6a3e);
        const notes: [number, number, Rgb][] = [[-0.36, 0.95, 0xf4ecd8], [-0.12, 1.0, 0xe8dcc0], [0.14, 0.92, 0xf4ecd8], [-0.3, 0.62, 0xe8dcc0], [0.02, 0.66, 0xf8e8c8], [0.26, 0.6, 0xf4ecd8]];
        for (const [dx, y, c] of notes) {
          p.box(cx + dx, y, cz + 0.04, cx + dx + 0.18, y + 0.2, cz + 0.05, c, "");
          p.box(cx + dx + 0.07, y + 0.16, cz + 0.05, cx + dx + 0.11, y + 0.2, cz + 0.06, 0xc83a2a, "");
        }
        p.quadOut([cx - 0.6, 1.3, cz - 0.22], [cx - 0.6, 1.3, cz + 0.22], [cx + 0.6, 1.3, cz + 0.22], [cx + 0.6, 1.3, cz - 0.22], 0xa84a32, [0, 1, 0]);
        p.box(cx - 0.62, 1.26, cz + 0.18, cx + 0.62, 1.32, cz + 0.24, 0x7a3422);
        break;
      }
      case "market": {
        const x = cx - 14 / T;
        p.box(x - 0.04, 0, cz - 0.04, x + 0.04, 1.4, cz + 0.04, DARK_WOOD);
        p.box(x - 0.04, 1.32, cz - 0.04, x + 0.5, 1.38, cz + 0.04, DARK_WOOD);
        p.box(x + 0.05, 0.9, cz - 0.02, x + 0.55, 1.26, cz + 0.03, 0xd8b884);
        p.box(x + 0.22, 1.0, cz + 0.03, x + 0.38, 1.16, cz + 0.05, 0xd8a83a, ""); // coin
        out.signs.push({ x: x + 0.3, y: 1.08, z: cz + 0.06, w: 0.5, text: "Market" });
        break;
      }
      case "mill_wheel": {
        // A big wooden water wheel standing on its side (facing the camera), stepped round.
        const r = 1.4;
        const wx = cx;
        const wz = pt.y / T;
        for (let k = 0; k < 24; k++) {
          const a = (k / 24) * Math.PI * 2;
          const x = wx + Math.cos(a) * r;
          const y = r + 0.1 + Math.sin(a) * r;
          p.box(x - 0.12, y - 0.12, wz - 0.3, x + 0.12, y + 0.12, wz + 0.3, k % 2 ? WOOD : DARK_WOOD);
        }
        for (let k = 0; k < 8; k++) {
          const a = (k / 8) * Math.PI * 2;
          for (let s = 1; s < 6; s++) {
            const x = wx + Math.cos(a) * r * (s / 6);
            const y = r + 0.1 + Math.sin(a) * r * (s / 6);
            p.box(x - 0.05, y - 0.05, wz - 0.05, x + 0.05, y + 0.05, wz + 0.05, DARK_WOOD);
          }
        }
        p.box(wx - 0.15, r - 0.05, wz - 0.4, wx + 0.15, r + 0.25, wz + 0.4, IRON); // hub
        break;
      }
      case "altar": {
        out.lights.push({ x: cx, z: pt.y / T, radius: 3, strength: 0.7, flicker: 0.05 });
        break;
      }
      case "totem": {
        const faces: Rgb[] = [0x8a5a32, 0x6a7a3a, 0x8a3a2a];
        faces.forEach((c, k) => {
          const y = k * 0.42;
          p.box(cx - 0.18, y, cz - 0.18, cx + 0.18, y + 0.42, cz + 0.18, c);
          p.box(cx - 0.12, y + 0.24, cz + 0.18, cx - 0.04, y + 0.32, cz + 0.2, 0xf4e0a0, "");
          p.box(cx + 0.04, y + 0.24, cz + 0.18, cx + 0.12, y + 0.32, cz + 0.2, 0xf4e0a0, "");
          p.box(cx - 0.1, y + 0.08, cz + 0.18, cx + 0.1, y + 0.14, cz + 0.2, 0x2a1a10, "");
        });
        for (const sx of [-1, 1]) p.box(cx + sx * 0.18, 1.0, cz - 0.03, cx + sx * 0.42, 1.08, cz + 0.03, 0xd8d0b0); // horns
        p.box(cx - 0.04, 1.26, cz - 0.04, cx + 0.04, 1.55, cz + 0.04, 0xc83a2a); // feather
        break;
      }
      case "tent_goblin":
      case "tent_bandit": {
        tent(p, cx, pt.y / T + 0.2, pt.type === "tent_goblin" ? 0x7a6a3a : 0x6a2a2a, pt.type === "tent_goblin" ? 0.95 : 1.1);
        break;
      }
      case "campfire": {
        extra.push(buildProps([{ kind: "campfire", x: Math.floor(cx), z: Math.floor(pt.y / T) }]));
        out.lights.push({ x: Math.floor(cx) + 0.5, z: Math.floor(pt.y / T) + 0.5, radius: 4.5, strength: 1, flicker: 0.1 });
        break;
      }
      case "waystone": {
        p.box(cx - 0.3, 0, cz - 0.24, cx + 0.3, 0.14, cz + 0.24, tint(STONE, 0.9));
        p.box(cx - 0.2, 0.14, cz - 0.14, cx + 0.2, 1.2, cz + 0.14, 0x9a9690);
        p.box(cx - 0.16, 1.2, cz - 0.11, cx + 0.16, 1.36, cz + 0.11, 0xa8a49e);
        p.box(cx - 0.07, 0.6, cz + 0.14, cx + 0.07, 0.86, cz + 0.16, 0x8fe6ff, ""); // rune
        out.lights.push({ x: cx, z: cz, radius: 1.6, strength: 0.4, flicker: 0.05 });
        break;
      }
      case "chest": {
        // A treasure chest in the wilds or a dungeon: banded wood, a brass lock, a glint.
        p.box(cx - 0.32, 0, cz - 0.22, cx + 0.32, 0.34, cz + 0.22, 0x6a4424);
        p.box(cx - 0.33, 0.34, cz - 0.23, cx + 0.33, 0.46, cz + 0.23, 0x7a5030);
        for (const sx of [-0.22, 0.18]) p.box(cx + sx, 0, cz - 0.23, cx + sx + 0.05, 0.47, cz + 0.23, IRON);
        p.box(cx - 0.05, 0.24, cz + 0.22, cx + 0.05, 0.36, cz + 0.24, BRASS);
        out.lights.push({ x: cx, z: cz, radius: 0.9, strength: 0.15, flicker: 0.3 });
        break;
      }
      case "grave": {
        // Play-test: the Old Barrow had no graves in 3D. A mossy headstone, a mound, and the
        // grave lantern on its iron hook (a faint glow: someone has been snuffing them).
        const lean = ((Math.round(pt.x) * 7 + Math.round(pt.y) * 3) % 5) * 0.015;
        p.box(cx - 0.34, 0, cz - 0.05, cx + 0.34, 0.08, cz + 0.75, tint(0x5a4a32, 0.9));
        p.box(cx - 0.26 + lean, 0, cz - 0.12, cx + 0.26 + lean, 0.72, cz + 0.02, 0x8a8680);
        p.box(cx - 0.2 + lean, 0.72, cz - 0.11, cx + 0.2 + lean, 0.82, cz + 0.01, 0x9a9690);
        p.box(cx - 0.26 + lean, 0, cz - 0.13, cx + 0.26 + lean, 0.16, cz + 0.03, 0x5f7a46); // moss
        p.box(cx - 0.12 + lean, 0.42, cz + 0.02, cx + 0.12 + lean, 0.46, cz + 0.03, 0x5a5650, ""); // carving
        p.box(cx + 0.42, 0, cz + 0.1, cx + 0.46, 0.9, cz + 0.14, IRON);
        p.box(cx + 0.34, 0.86, cz + 0.1, cx + 0.46, 0.9, cz + 0.14, IRON);
        p.box(cx + 0.3, 0.6, cz + 0.06, cx + 0.42, 0.78, cz + 0.18, 0xffc870, "");
        out.lights.push({ x: cx + 0.36, z: cz + 0.12, radius: 1.2, strength: 0.25, flicker: 0.2 });
        break;
      }
      case "guild_flag":
      case "guild_banner": {
        p.box(cx - 0.04, 0, cz - 0.04, cx + 0.04, 2.0, cz + 0.04, DARK_WOOD);
        p.box(cx + 0.04, 1.2, cz - 0.02, cx + 0.6, 1.9, cz + 0.02, 0x3a5aa8, "");
        p.box(cx + 0.2, 1.45, cz + 0.02, cx + 0.44, 1.65, cz + 0.03, BRASS, "");
        p.box(cx - 0.07, 2.0, cz - 0.07, cx + 0.07, 2.1, cz + 0.07, BRASS);
        break;
      }
      case "guild_chest":
      case "strongbox": {
        p.box(cx - 0.3, 0, cz - 0.2, cx + 0.3, 0.32, cz + 0.2, 0x6a4424);
        p.box(cx - 0.31, 0.32, cz - 0.21, cx + 0.31, 0.42, cz + 0.21, 0x7a5030);
        for (const sx of [-0.2, 0.16]) p.box(cx + sx, 0, cz - 0.21, cx + sx + 0.04, 0.43, cz + 0.21, IRON);
        p.box(cx - 0.05, 0.22, cz + 0.2, cx + 0.05, 0.34, cz + 0.22, BRASS);
        break;
      }
      case "door_sign": {
        // A painted board hanging from a bracket over the door.
        const w = Math.min(1.8, 0.3 + (pt.text?.length ?? 6) * 0.12);
        const y = 2.0;
        const z = pt.y / T + 0.06;
        p.box(cx - w / 2 - 0.06, y - 0.05, z - 0.02, cx + w / 2 + 0.06, y + 0.4, z + 0.05, 0x3a2410);
        p.box(cx - w / 2, y, z + 0.05, cx + w / 2, y + 0.35, z + 0.07, 0x7a4e26, "");
        out.signs.push({ x: cx, y: y + 0.175, z: z + 0.08, w, text: pt.text ?? "" });
        break;
      }
    }
  }
  let m = p.m;
  for (const e of extra) m = merge(m, e);
  out.poly = m;
  return out;
}

/** A table: a top on four legs. */
function table(p: Poly, cx: number, cz: number, hw: number, hd: number, h: number, colour: Rgb) {
  p.box(cx - hw, h - 0.06, cz - hd, cx + hw, h, cz + hd, colour);
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const)
    p.box(cx + sx * (hw - 0.05) - 0.04, 0, cz + sz * (hd - 0.05) - 0.04, cx + sx * (hw - 0.05) + 0.04, h - 0.06, cz + sz * (hd - 0.05) + 0.04, tint(colour, 0.8));
}

/** A round-ish wall of blocks (well, vat, kettle) with something inside. */
function ring(p: Poly, cx: number, cz: number, r: number, y0: number, y1: number, wall: Rgb, inside: Rgb) {
  const n = 12;
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2;
    const x = cx + Math.cos(a) * r;
    const z = cz + Math.sin(a) * r;
    const s = r * 0.32;
    p.box(x - s, y0, z - s, x + s, y1, z + s, tint(wall, k % 2 ? 1 : 0.92));
  }
  p.box(cx - r * 0.75, y0, cz - r * 0.75, cx + r * 0.75, y1 - 0.06, cz + r * 0.75, inside);
}

/** An A-frame tent of hides, door to the front. */
function tent(p: Poly, cx: number, cz: number, canvas: Rgb, h: number) {
  const w = 0.75;
  const z0 = cz - 0.7;
  const z1 = cz + 0.55;
  p.quadOut([cx - w, 0, z0], [cx - w, 0, z1], [cx, h, z1], [cx, h, z0], tint(canvas, 0.86), [-1, 0.65, 0]);
  p.quadOut([cx + w, 0, z0], [cx + w, 0, z1], [cx, h, z1], [cx, h, z0], canvas, [1, 0.65, 0]);
  p.triOut([cx - w, 0, z1], [cx + w, 0, z1], [cx, h, z1], tint(canvas, 1.08), [0, 0, 1]);
  p.triOut([cx - w, 0, z0], [cx + w, 0, z0], [cx, h, z0], tint(canvas, 0.8), [0, 0, -1]);
  p.triOut([cx - 0.26, 0, z1 + 0.01], [cx + 0.26, 0, z1 + 0.01], [cx, h * 0.6, z1 + 0.01], 0x2a1a10, [0, 0, 1]);
  for (const sx of [-0.08, 0.08]) p.box(cx + sx - 0.03, h - 0.1, z1 - 0.02, cx + sx + 0.03, h + 0.25, z1 + 0.03, DARK_WOOD); // crossed poles
}

function merge(a: PolyMesh, b: PolyMesh): PolyMesh {
  const base = a.pos.length / 3;
  a.pos.push(...b.pos);
  a.col.push(...b.col);
  a.nrm.push(...b.nrm);
  for (const i of b.idx) a.idx.push(i + base);
  return a;
}
