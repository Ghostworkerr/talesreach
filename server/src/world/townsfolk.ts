import { KINGDOMS, type GameMap, type KingdomId } from "@talesreach/shared";
import type { NpcDef, Routine } from "./npcs.js";
import type { Dialog, TalkContext } from "./dialogue.js";

/**
 * Townsfolk for the kingdoms' capitals (docs/WORLDS_AND_KINGDOMS.md). The capital's map marks
 * where people stand (`townsfolk_<i>`, `regent_spot`, `merchant_spot`); this gives each one a name,
 * a trade, a daily round and things to say about their kingdom. Their looks come from their ids
 * (npcLook), so every one is different and looks the same in 2D and 3D. Server-only.
 */

const FIRST: Record<KingdomId, string[]> = {
  vale: ["Alys", "Bram", "Corin", "Edda", "Fenna", "Hollis", "Linnea", "Perrin", "Wynn", "Maren"],
  thornmarch: ["Briar", "Rook", "Sable", "Thane", "Wren", "Hawke", "Moss", "Ashby", "Corvin", "Nettle", "Garrick", "Ivy", "Bracken", "Sloe"],
  frosthold: ["Sigrun", "Bjarne", "Hilde", "Ragna", "Torvald", "Eira", "Halvard", "Ylva", "Gunnar", "Astrid", "Leif", "Solveig", "Orm", "Brynja"],
  sunreach: ["Amira", "Darius", "Layla", "Karim", "Nadia", "Tariq", "Yasmin", "Samir", "Zara", "Idris", "Leila", "Rami", "Soraya", "Hakim"],
  saltmere: ["Marina", "Finn", "Coral", "Jory", "Nerys", "Callum", "Pearl", "Dorran", "Isla", "Bosun", "Merrow", "Tamsin", "Gale", "Ronan"],
  emberfall: ["Cinder", "Pyra", "Vesh", "Ashlo", "Ignis", "Kael", "Morra", "Sorrel", "Drak", "Ember", "Voss", "Thera", "Scald", "Calder"],
  verdance: ["Fern", "Rowan", "Willow", "Alder", "Hazel", "Linden", "Sage", "Thistle", "Birch", "Clover", "Juniper", "Moss", "Laurel", "Oakley"],
};

const TRADES = ["Baker", "Weaver", "Cooper", "Mason", "Fisher", "Herbalist", "Tanner", "Potter", "Carpenter", "Brewer", "Scribe", "Farmer", "Chandler", "Cobbler", "Guard", "Miner"];

const KINGDOM_LINES: Record<KingdomId, string[]> = {
  vale: ["Every road leads home, they say. Ours most of all."],
  thornmarch: [
    "The forest remembers. Cut a tree without asking and it'll remember you too.",
    "Hunters pay their way here. Bring down a beast and the Lodge pays a bounty.",
    "Outlaws? We call them neighbours who haven't been caught yet.",
    "The Vale thinks we're savages. The Vale has never tracked a wolf through snow.",
    "Wear green in the deep woods. Wolves notice red.",
  ],
  frosthold: [
    "Iron bends. We do not. That's the Clanmoot's saying, and mine.",
    "Our smiths pay less for ore and bars at the forges — the forge tithe sees to it.",
    "Emberfall wants our mountains for their fires. They can want.",
    "Ice caves to the north. Cold, dark, and full of things that like both.",
    "Drink while it's warm. Nothing stays warm long up here.",
  ],
  sunreach: [
    "Water is wealth. Spill none and you'll do well in Sunreach.",
    "Every sale in our markets pays the caravan toll. The roads don't guard themselves.",
    "Saltmere's sailors think they own the trade. They own boats.",
    "Travel by night in the dunes. The sun is the deadliest thing out there.",
    "The oasis gardens are the Sultana's pride. Don't pick the dates.",
  ],
  saltmere: [
    "The tide takes; the tide gives. Mostly it takes.",
    "Fish fetch a fair price here — the harbour fee keeps the docks mended.",
    "Sunreach caravans try to undercut us every season. Sand doesn't float.",
    "Smugglers in the coves? I've never seen one. I've never looked, either.",
    "If you hear singing from the water at night, walk the other way.",
  ],
  emberfall: [
    "From ash, a crown. Our Dragonlords were forged, not born.",
    "Bring down a drake and the Conclave pays the dragon-watch reward.",
    "Frosthold calls us mad for living on a volcano. The ground is warm. Their feet aren't.",
    "Don't touch the obsidian with bare hands. It bites.",
    "Somewhere in the ash wastes, something old is waking. You can feel it in the stone.",
  ],
  verdance: [
    "All that grows is kin. Treat the Wildkin gently and they'll treat you as family.",
    "The groves are a sanctuary — Wildkin trust people more here than anywhere.",
    "Thornmarch hunts what we protect. We've had words. Long words.",
    "The glowcaps light the way at night. Eat one and they'll light other things too.",
    "Sit still long enough in the jungle and you'll be befriended. Or eaten.",
  ],
};

const GREETINGS = [
  "Welcome, traveller. You've come a long way to reach {city}.",
  "A new face in {city}! Mind the cobbles, they've a mind of their own.",
  "Well met. {city} doesn't see many from the Vale.",
  "Hail. If you're looking for work, the quest board's by the well.",
];

const NIGHT = ["Late to be wandering. The inn keeps a fire.", "Quiet night. Let's keep it that way.", "Stars are bright over {city} tonight."];

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return h;
}

export interface Townsperson {
  def: NpcDef;
  dialog: (name: string, ctx: TalkContext) => Dialog;
}

/** Everyone who lives in this capital (built when the capital is first visited). */
export function capitalTownsfolk(mapName: string, map: GameMap, kingdom: KingdomId): Townsperson[] {
  const k = KINGDOMS[kingdom];
  const city = k.capital.name;
  const spots = map.points.filter((p) => /^townsfolk_\d+$/.test(p.name)).map((p) => p.name);
  const square = map.points.filter((p) => p.type === "well" || p.type === "market" || p.type === "quest_board").map((p) => p.name);
  const lines = KINGDOM_LINES[kingdom];
  const fill = (s: string) => s.replaceAll("{city}", city);
  const out: Townsperson[] = [];
  const firsts = FIRST[kingdom];
  spots.forEach((home, i) => {
    const h = hash(`${mapName}:${i}`);
    const name = firsts[h % firsts.length]!;
    const trade = TRADES[(h >>> 5) % TRADES.length]!;
    const around = [home, ...[0, 1, 2].map((j) => spots[(i + 3 + j * 5 + (h % 7)) % spots.length]!), ...square].filter(Boolean);
    const routines: Routine[] = [
      { from: 6, to: 21, activity: trade === "Guard" ? "patrolling" : "wandering", spots: around, pause: [12, 35] },
      { from: 21, to: 6, activity: "resting", spots: [home], pause: [60, 120] },
    ];
    const id = `cap_${kingdom}_t${i}`; // ids are point-name safe: [a-z0-9_]
    out.push({
      def: { id, name, title: trade, frame: 0, map: mapName, start: home, routines },
      dialog: (n, ctx) => {
        const night = ctx.time.hour >= 21 || ctx.time.hour < 5;
        const text = ctx.talks === 0
          ? fill(GREETINGS[h % GREETINGS.length]!)
          : night ? fill(NIGHT[(h + ctx.time.day) % NIGHT.length]!) : lines[(ctx.talks + ctx.time.day + h) % lines.length]!;
        return { speaker: n, point: "", text, options: [{ id: "bye", label: "Good day" }] };
      },
    });
  });
  // The steward of the empty throne, and a merchant by the stalls.
  if (map.points.some((p) => p.name === "regent_spot")) {
    out.push({
      def: { id: `cap_${kingdom}_regent`, name: "Steward", title: k.regent.replace(/^the /, ""), frame: 0, map: mapName, start: "regent_spot", routines: [{ from: 0, to: 24, activity: "working", spots: ["regent_spot"], pause: [60, 120] }] },
      dialog: (n, ctx) => ({
        speaker: n,
        point: "",
        text: ctx.talks === 0
          ? `Welcome to ${city}, seat of ${k.long}. ${k.motto} I keep the realm's affairs for ${k.regent} while the throne stands empty.`
          : `${k.long[0]!.toUpperCase()}${k.long.slice(1)} is a land of ${k.theme}. Our own law here: ${k.law.name.toLowerCase()} — ${k.law.blurb.charAt(0).toLowerCase()}${k.law.blurb.slice(1)} Petitions for the crown and matters of the realm come to me.`,
        options: [{ id: "bye", label: "Long may it stand" }],
      }),
    });
  }
  if (map.points.some((p) => p.name === "merchant_spot")) {
    out.push({
      def: { id: `cap_${kingdom}_merchant`, name: firsts[(hash(mapName) >>> 3) % firsts.length]!, title: "Merchant", frame: 0, map: mapName, start: "merchant_spot", routines: [{ from: 6, to: 22, activity: "working", spots: ["merchant_spot"], pause: [30, 90] }, { from: 22, to: 6, activity: "resting", spots: ["merchant_spot"], pause: [60, 120] }] },
      dialog: (n) => ({
        speaker: n,
        point: "",
        text: `Goods from every corner of ${k.long}! Have a look — the best of what our land makes.`,
        options: [{ id: `trade:cap_${kingdom}`, label: "🛒 Show me your wares" }, { id: "bye", label: "Maybe later" }],
      }),
    });
  }
  return out;
}
