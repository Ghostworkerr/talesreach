import { BODY_FRAMES, HAIR_STYLE_OFFSETS, LEG_FRAMES, type Appearance, type ChildStage, type OrphanView } from "@talesreach/shared";

/** Task 3.7c: the chapel orphanage's children and what grown-up children do to help. Server only. */

const NAMES = [
  "Pip", "Wren", "Tamsin", "Oswin", "Bramble", "Elsie", "Hob", "Mira", "Corin", "Nell", "Rowan", "Ivy", "Tobias", "Linnet", "Alder",
  "Poppy", "Jory", "Maple", "Fen", "Clover", "Ansel", "Briony", "Edric", "Hazel", "Odo", "Sorrel", "Kit", "Willa", "Ned", "Fern",
];
const BLURBS = [
  "Loves climbing trees and counting clouds.",
  "Quiet, but draws wonderful pictures of horses.",
  "Always the first to help in the chapel garden.",
  "Wants to be a knight. Practises with a stick.",
  "Sings while sweeping. Sister Ama says it's lovely.",
  "Collects pretty stones and gives them names.",
  "Shy at first, then never stops asking questions.",
  "Can whistle like a blackbird.",
  "Reads everything, even the hymn books, twice.",
  "Laughs at every joke, especially the bad ones.",
];
/** Plain everyday clothes (first rows of tunics). */
const OUTFITS = [0, 1, 2, 3, 4, 12, 13, 14, 15, 24, 25, 26];

/** A small deterministic shuffle so everyone sees the same children on the same day. */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4_294_967_296;
  };
}

/** The children waiting at the orphanage today. */
export function orphansOn(day: number, count: number): OrphanView[] {
  const r = rng(day * 2_654_435_761 + 97);
  const pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length)]!;
  const used = new Set<string>();
  const out: OrphanView[] = [];
  while (out.length < count) {
    const name = pick(NAMES);
    if (used.has(name)) continue;
    used.add(name);
    const look: Appearance = {
      body: Math.floor(r() * BODY_FRAMES.length),
      legs: Math.floor(r() * LEG_FRAMES.length),
      outfit: pick(OUTFITS),
      hairStyle: 1 + Math.floor(r() * (HAIR_STYLE_OFFSETS.length - 1)),
      hairColour: Math.floor(r() * 3),
      beard: 0,
      hat: 0,
    };
    out.push({ name, look, blurb: pick(BLURBS) });
  }
  return out;
}

/** What a child brings home once a day, by stage (items must exist; coins logged). */
export const CHILD_HELP: Record<ChildStage, { items: string[]; coins: number; say: string[] }> = {
  little: { items: [], coins: 0, say: [] },
  child: {
    items: ["apple", "berries", "posy", "stone", "carrot"],
    coins: 0,
    say: ["found this by the well and kept it for you!", "picked this all by themself.", "says this is the best one they could find."],
  },
  youth: {
    items: ["logs", "stone", "wheat", "herbs"],
    coins: 5,
    say: ["did chores in the village and brought back this — and a few coins.", "helped at the mill today.", "carried firewood for the neighbours."],
  },
  grown: {
    items: ["bread", "logs", "herbs"],
    coins: 15,
    say: ["sends a share of their wages home, with love.", "stopped by with a loaf and some coins.", "says the family name is doing well in town."],
  },
};
