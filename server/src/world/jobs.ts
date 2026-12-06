/**
 * NPC job tasks (task 3.2), kept on the server: what each shift asks and which answer is right.
 * Each task is a prompt and four choices; `answer` is the index of the right one.
 */
import type { JobId } from "@talesreach/shared";

export interface GeneratedTask {
  prompt: string;
  choices: string[];
  answer: number;
}

type Rand = () => number;
const pick = <T>(list: readonly T[], r: Rand): T => list[Math.floor(r() * list.length)]!;
function shuffle<T>(list: T[], r: Rand): T[] {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [list[i], list[j]] = [list[j]!, list[i]!];
  }
  return list;
}

/** Four choices: the right one and three others, shuffled. */
function four(right: string, others: readonly string[], r: Rand): { choices: string[]; answer: number } {
  const wrong = shuffle(others.filter((o) => o !== right), r).slice(0, 3);
  const choices = shuffle([right, ...wrong], r);
  return { choices, answer: choices.indexOf(right) };
}

const MENU = ["🍺 Ale", "🍞 Bread", "🍲 Stew", "🥔 Baked potato", "🍎 Apple", "🧀 Cheese", "🍵 Tea", "🥧 Pie"];
const ASKS = ["One {x}, please!", "Could I get {x}?", "{x} for me, love.", "Bring us {x}!", "I'll have {x}."];
const HORSES = ["Bramble", "Clover", "Juniper", "Old Tom", "Pepper", "Willow"];
const NEEDS: [string, string][] = [
  ["is thirsty", "💧 Bucket of water"],
  ["is hungry", "🌾 Armful of hay"],
  ["is caked in mud", "🪮 Brush"],
  ["has lost a shoe", "🧲 New horseshoe"],
  ["looks tired", "🛏️ Fresh straw"],
];
const GLYPHS = ["⚜️", "🗝️", "🕯️", "🛡️", "🌙", "⭐", "🐺", "🌾"];

export function makeTask(job: JobId, n: number, r: Rand = Math.random): GeneratedTask {
  if (job === "inn_server") {
    const want = pick(MENU, r);
    const table = 1 + Math.floor(r() * 6);
    return { prompt: `Table ${table}: "${pick(ASKS, r).replace("{x}", want.split(" ").slice(1).join(" ").toLowerCase())}"`, ...four(want, MENU, r) };
  }
  if (job === "stablehand") {
    const [need, fix] = pick(NEEDS, r);
    return { prompt: `🐴 ${pick(HORSES, r)} ${need}.`, ...four(fix, NEEDS.map((x) => x[1]), r) };
  }
  // Scribe: copy a line of three marks exactly. Wrong copies swap or change one mark.
  // Three different marks, so every wrong copy really is different.
  const line = shuffle([...GLYPHS], r).slice(0, 3);
  const right = line.join(" ");
  // Every possible wrong copy: two neighbouring marks swapped, or one mark changed.
  const decoys: string[] = [];
  for (let i = 0; i < 2; i++) {
    const d = [...line];
    [d[i], d[i + 1]] = [d[i + 1]!, d[i]!];
    decoys.push(d.join(" "));
  }
  for (let i = 0; i < 3; i++) {
    for (const g of GLYPHS) {
      if (line.includes(g)) continue;
      const d = [...line];
      d[i] = g;
      decoys.push(d.join(" "));
    }
  }
  void n;
  return { prompt: `Copy this exactly: ${right}`, ...four(right, decoys, r) };
}
