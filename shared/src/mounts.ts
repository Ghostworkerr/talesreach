/**
 * Mounts (docs/MOUNTS_AND_KIN.md). Bought from the stable (Marta keeps the Crossroads stable) or
 * grown from a Wildkin. Never tradeable and never sold back for coins. The server decides speed;
 * the client predicts with the same numbers.
 */
import { z } from "zod";

export interface MountDef {
  name: string;
  /** Coins at the stable; 0 = can't be bought (a grown Wildkin). */
  price: number;
  /** Speed multiple of walking. */
  speed: number;
  /** How it's drawn: body/mane colours as 0xRRGGBB, and size (1 = horse). */
  coat: number;
  mane: number;
  size: number;
  /** Shape family for the art. */
  shape: "horse" | "stag" | "strider" | "ram" | "lynx";
  blurb: string;
}

export const MOUNTS = {
  pony: { name: "Dapple Pony", price: 300, speed: 1.35, coat: 0xb08a5a, mane: 0x4a3524, size: 0.8, shape: "horse", blurb: "Small, sturdy and patient. A first friend for the road." },
  horse: { name: "Riding Horse", price: 900, speed: 1.6, coat: 0x6b4a32, mane: 0x241a14, size: 1, shape: "horse", blurb: "A tall bay with an easy canter." },
  greyHorse: { name: "Grey Courser", price: 1600, speed: 1.7, coat: 0xc9c6c0, mane: 0x8d8780, size: 1.05, shape: "horse", blurb: "Quick and proud. Knights favour greys." },
  // Grown Wildkin (level 10+) that let you ride them. Not for sale.
  mossbackStag: { name: "Mossback Stag", price: 0, speed: 1.65, coat: 0x7a6248, mane: 0x5f8a46, size: 1.05, shape: "stag", blurb: "Moss grows on its antlers. It knows every forest path." },
  duneStrider: { name: "Dune Strider", price: 0, speed: 1.75, coat: 0xd2b27a, mane: 0x9a6b3a, size: 1.1, shape: "strider", blurb: "Long legs made for open ground." },
  thunderRam: { name: "Thunder Ram", price: 0, speed: 1.55, coat: 0xe8e2d4, mane: 0x6a7fa8, size: 0.95, shape: "ram", blurb: "Sure-footed on the steepest crags; sparks fly from its horns." },
  frostmaneLynx: { name: "Frostmane Lynx", price: 0, speed: 1.7, coat: 0xdfe8ee, mane: 0x8fb8d4, size: 0.95, shape: "lynx", blurb: "Silent as snowfall." },
} as const satisfies Record<string, MountDef>;

export type MountKind = keyof typeof MOUNTS;
export const MOUNT_KINDS = Object.keys(MOUNTS) as MountKind[];
export const STABLE_MOUNTS = MOUNT_KINDS.filter((k) => MOUNTS[k].price > 0);
export const isMountKind = (k: string): k is MountKind => k in MOUNTS;

/** Getting into the saddle takes this long (shorter with Riding skill). */
export const MOUNT_CAST_MS = 1200;
/** Stand within this many pixels of the stablehand to buy. */
export const STABLE_RANGE = 48;
/** Hit within this long: too shaken to mount. */
export const MOUNT_COMBAT_LOCK_MS = 5000;
/** Riding practice: one point per this many pixels ridden. */
export const RIDING_XP_DISTANCE = 160;

/** Riding skill adds up to +20% speed (0.2% per level past the first). */
export function ridingBonus(ridingLevel: number): number {
  const lvl = Math.min(Math.max(Math.floor(ridingLevel) || 1, 1), 100);
  return 1 + (lvl - 1) * 0.002;
}

/** Speed multiple while riding this mount at this Riding level. */
export function mountSpeed(kind: MountKind, ridingLevel: number): number {
  return MOUNTS[kind].speed * ridingBonus(ridingLevel);
}

/** Mounting time at this Riding level (down to 60%). */
export function mountCastMs(ridingLevel: number): number {
  const lvl = Math.min(Math.max(Math.floor(ridingLevel) || 1, 1), 100);
  return Math.round(MOUNT_CAST_MS * (1 - (lvl - 1) * 0.004));
}

const mountKindSchema = z.enum(MOUNT_KINDS as [MountKind, ...MountKind[]]);
export const BuyMountMessage = z.object({ kind: mountKindSchema }).strict();
export const MountUpMessage = z.object({ kind: mountKindSchema }).strict();

/** A befriended Wildkin (see kin.ts). */
export interface KinRecord {
  /** Unique id (never reused). */
  id: string;
  species: string;
  /** The name you gave it. */
  name: string;
  level: number;
  xp: number;
  /** When it joined you (epoch ms). */
  at: number;
}

/** Everything the stable keeps for one character: mounts, Wildkin and the journal. Saved as JSON. */
export interface StableData {
  mounts: MountKind[];
  kin: KinRecord[];
  /** Id of the Wildkin following you ("" = none). */
  companion: string;
  /** Species you've seen in the wild (journal silhouettes become pictures). */
  seen: string[];
}

export function emptyStable(): StableData {
  return { mounts: [], kin: [], companion: "", seen: [] };
}

/** Read saved stable JSON; anything broken or unknown is dropped. */
export function parseStable(json: string | null | undefined): StableData {
  const out = emptyStable();
  if (!json) return out;
  try {
    const raw = JSON.parse(json) as Partial<StableData>;
    if (Array.isArray(raw.mounts)) out.mounts = [...new Set(raw.mounts.filter((k): k is MountKind => typeof k === "string" && isMountKind(k)))];
    if (Array.isArray(raw.kin))
      out.kin = raw.kin
        .filter((k) => k && typeof k.id === "string" && typeof k.species === "string")
        .map((k) => ({ id: k.id, species: k.species, name: String(k.name ?? "").slice(0, 16), level: Math.max(1, Math.floor(k.level) || 1), xp: Math.max(0, Math.floor(k.xp) || 0), at: Number(k.at) || 0 }));
    if (typeof raw.companion === "string" && out.kin.some((k) => k.id === raw.companion)) out.companion = raw.companion;
    if (Array.isArray(raw.seen)) out.seen = [...new Set(raw.seen.filter((s): s is string => typeof s === "string"))];
  } catch {
    /* a broken save starts over empty */
  }
  return out;
}
