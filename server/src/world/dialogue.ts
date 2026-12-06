import { policy, SONG_PRICE, BARD_SONGS, type WorldTime } from "@talesreach/shared";
import type { Routine } from "./npcs.js";
import type { Recall } from "./memory.js";

/**
 * Simple, hand-written dialogue for the inn staff. Lines depend on the time of
 * day, what the NPC is doing, and how many times you've chatted this visit.
 * NPC memory (task 2.10) adds a line about what they remember — see `memoryLine`.
 */
export interface DialogOption {
  id: string;
  label: string;
}
export interface Dialog {
  speaker: string;
  point: string;
  text: string;
  options: DialogOption[];
}

export interface TalkContext {
  playerName: string;
  time: WorldTime;
  activity: Routine["activity"];
  /** How many times this player has talked to this NPC since joining (0 = first time). */
  talks: number;
  /** Is the player's inn room rented right now? */
  rented: boolean;
  /** Infamy and Wanted stars (task 3.4): guards and the fence care. */
  infamy?: number;
  wanted?: number;
}

const pick = <T>(list: readonly T[], n: number): T => list[n % list.length]!;

const RUMOURS = [
  "They say wolves have been seen near the forest road after dark. Keep to the lanterns.",
  "A merchant swore he saw a great white stag in the old grove. Spirit or beast, who knows?",
  "Goblins have been nicking scrap from the farms to the east. Bold little things.",
  "The farmers want help with rats in the fields. Pays in bread, mostly.",
  "Someone left a sack of coins under table three last week. Wasn't me who found it, sadly.",
  "Lark plays every evening. Tip a coin and she'll play your favourite.",
];

export function innkeeperDialog(name: string, ctx: TalkContext): Dialog {
  const late = ctx.activity === "resting";
  const hello = ctx.talks === 0 ? (ctx.playerName ? `Welcome to the Crossroads, ${ctx.playerName}!` : "Welcome to the Crossroads, traveller!") : pick(["Back again? Good.", "What can I do for you?", "Need anything, love?"], ctx.talks);
  const staff = ctx.talks % 3 === 1 ? " That's Tobin waiting tables, and Lark sings for us every evening." : "";
  const text = late
    ? `*yawns* ${hello} It's late, but a room's a room. ${policy.roomPrice} coins a night.`
    : ctx.rented
      ? `${hello} Your room's ready whenever you need it — another night is ${policy.roomPrice} coins if you'd like to stay longer.`
      : `${hello} A warm bed, a chest for your coins, and you'll wake here safe and sound. ${policy.roomPrice} coins a night.`;
  const said = `${text}${staff}`;
  return {
    speaker: `${name} the Innkeeper`,
    point: "innkeeper",
    text: said,
    options: [
      { id: "rentRoom", label: ctx.rented ? `Stay another night (${policy.roomPrice} coins)` : `Rent a room (${policy.roomPrice} coins)` },
      { id: "bye", label: "Maybe later" },
    ],
  };
}

export function serverDialog(name: string, ctx: TalkContext): Dialog {
  if (ctx.activity === "resting") {
    return {
      speaker: `${name} the Server`,
      point: "server",
      text: pick(["Kitchen's closed, friend. Feet are killing me.", "Off duty! Ask me again when the sun's up.", "Mmh? Oh — good night to you too."], ctx.talks),
      options: [{ id: "bye", label: "Sleep well" }],
    };
  }
  const opener = ctx.talks === 0 ? `Hi! I'm ${name}. Anything you need, just wave.` : pick(["Busy night!", "Back for more gossip?", "Careful, that table wobbles."], ctx.talks);
  return {
    speaker: `${name} the Server`,
    point: "server",
    text: `${opener} ${pick(RUMOURS, ctx.talks + ctx.time.day)}`,
    options: [
      { id: "say:server", label: "Heard anything else?" },
      { id: "bye", label: "Thanks!" },
    ],
  };
}

export function bardDialog(name: string, ctx: TalkContext): Dialog {
  if (ctx.activity === "sleeping") {
    return { speaker: `${name} the Bard`, point: "bard", text: "Zzz… *mumbles a melody in her sleep*", options: [{ id: "bye", label: "Tiptoe away" }] };
  }
  if (ctx.activity === "performing") {
    return {
      speaker: `${name} the Bard`,
      point: "bard",
      text: ctx.talks === 0 ? `A listener! I'm ${name}. Toss a coin and I'll play whatever your heart desires.` : "Another request? I do love an audience.",
      options: [
        ...BARD_SONGS.map((s, i) => ({ id: `song:${i}`, label: `“${s}” (${SONG_PRICE} coin)` })),
        { id: "bye", label: "Just listening" },
      ],
    };
  }
  return {
    speaker: `${name} the Bard`,
    point: "bard",
    text: pick(
      [
        "Practising a new ballad about a troll and a teapot. Don't ask.",
        "Come to the inn this evening — I play every night from dusk.",
        "The crossroads are the best place to hear the world go by.",
      ],
      ctx.talks,
    ),
    options: [{ id: "bye", label: "See you tonight" }],
  };
}

export function traderDialog(name: string, ctx: TalkContext): Dialog {
  const sleepy = ctx.activity === "resting";
  const hello =
    ctx.talks === 0
      ? `${ctx.playerName ? `${ctx.playerName}, is it?` : "A new face!"} I'm ${name}. Bread, apples, camping kits, a sword if you need one — and I'll buy whatever you drag out of the woods.`
      : pick(["What'll it be?", "Back with more pelts? Lovely.", "Fresh bread today. Well — fresh-ish."], ctx.talks);
  return {
    speaker: `${name} the Trader`,
    point: "trader",
    text: sleepy ? `*rubs eyes* Stall's shut for the night, but I'll not turn away a customer. ${hello}` : `${hello} ${pick(TRADER_TIPS, ctx.talks + ctx.time.day)}`,
    options: [
      { id: "trade:trader", label: "Let's trade" },
      { id: "bye", label: "Just looking" },
    ],
  };
}

/** A guard of the Watch (task 3.4). */
export function guardDialog(name: string, ctx: TalkContext): Dialog {
  const text = (ctx.wanted ?? 0) > 0
    ? "You! You're wanted. Come quietly and we'll settle this — the fine, or a spell in the cells."
    : (ctx.infamy ?? 0) >= 50
      ? `I know your face, ${ctx.playerName || "stranger"}. Keep your hands where I can see them.`
      : pick([
          "Keep the peace and the peace keeps you. Crimes go on the Most Wanted list at the board.",
          "Pickpockets get caught sooner or later — usually sooner, if I'm about.",
          "Out in the marsh and the bandit hideout there's no law. In town, there's me.",
          "A criminal can be brought down by anyone, anywhere outside town. Bounties on the board.",
        ], ctx.talks + ctx.time.day);
  return { speaker: `${name} of the Watch`, point: "", text, options: [{ id: "bye", label: "Yes, guard." }] };
}

/** The fence at the Thieves' Den: only the infamous get a word out of them. */
export function fenceDialog(name: string, ctx: TalkContext): Dialog {
  if ((ctx.infamy ?? 0) < 50) {
    return { speaker: "A hooded figure", point: "", text: "Never seen you before. Never will again. Move along.", options: [{ id: "bye", label: "…" }] };
  }
  return {
    speaker: `${name} the Fence`,
    point: "",
    text: ctx.talks === 0 ? `Word travels, ${ctx.playerName}. I buy what others won't ask about, and I sell what the honest folk can't get.` : "Back again? Quick, before the Watch wanders by.",
    options: [
      { id: "trade:fence", label: "Show me the goods" },
      { id: "bye", label: "Another time" },
    ],
  };
}

// ---- Task 3.6a: the smithy, the store, the chapel, the Watch House and Millbrook ----

function shopDialog(speaker: string, vendor: string, text: string, buy = "Let's trade"): Dialog {
  return { speaker, point: "", text, options: [{ id: `trade:${vendor}`, label: buy }, { id: "bye", label: "Goodbye" }] };
}

export function smithDialog(name: string, ctx: TalkContext): Dialog {
  const text = ctx.activity === "resting"
    ? "*wipes soot from his brow* Forge is banked for the night, but I'll still sell you steel."
    : ctx.talks === 0
      ? `${name}, smith of the Crossroads. Iron blades, iron helms — and I pay fair for ore and bars. Mend your gear at my anvil any time.`
      : pick([
          "Bring me iron ore and I'll pay better than Bram does.",
          "A blade's only as good as the hand — and the whetstone.",
          "Smelt ore at the anvil, then make something worth carrying.",
        ], ctx.talks + ctx.time.day);
  return shopDialog(`${name} the Smith`, "smith", text, "Show me your steel");
}

export function grocerDialog(name: string, ctx: TalkContext): Dialog {
  const text = ctx.talks === 0
    ? `Welcome to Pell's! Bread, meat, ale, warm clothes, camping kits — if a traveller needs it, I've got it. Or I'll get it.`
    : pick([
        "Millbrook's miller pays better for grain than I do. Just saying.",
        "Fresh stock in this morning. Well — this week.",
        "Going out in the cold? Take a hood. You'll thank me.",
      ], ctx.talks + ctx.time.day);
  return shopDialog(`${name} the Shopkeeper`, "grocer", text, "Browse the shelves");
}

export function priestessDialog(name: string, ctx: TalkContext): Dialog {
  const text = (ctx.infamy ?? 0) > 0
    ? `Every soul can be mended, ${ctx.playerName || "child"}. A gift to the Watch's poor box and your misdeeds may be forgiven. Or kneel, and be blessed.`
    : ctx.talks === 0
      ? `Peace be with you. I am ${name}. Kneel at the altar and the Dawn will mend your wounds — and here, the troubled may seek a pardon.`
      : pick(["The light finds everyone in the end.", "Rest a while. The road will wait.", "Weddings will be held here, one day soon."], ctx.talks + ctx.time.day);
  return {
    speaker: `${name}`,
    point: "",
    text,
    options: [
      { id: "pray", label: "🙏 Pray for a blessing" },
      { id: "pardonList", label: "🕊️ Seek a pardon" },
      { id: "bye", label: "Peace be with you" },
    ],
  };
}

export function captainDialog(name: string, ctx: TalkContext): Dialog {
  const text = (ctx.wanted ?? 0) > 0
    ? "Walked right into the Watch House, did you? Bold. Pay your fine at the next guard you meet — or sit in that cell."
    : (ctx.infamy ?? 0) >= 50
      ? `${ctx.playerName}. Your name comes up a lot in this room. Mind it doesn't come up again.`
      : pick([
          `Captain ${name} of the Crossroads Watch. That cell's empty — let's keep it so.`,
          "Bounties on the board are paid by the town. Bring criminals down outside the walls.",
          "Millbrook has no Watch of its own. Outlaws like that. I don't.",
        ], ctx.talks + ctx.time.day);
  return { speaker: `Captain ${name}`, point: "", text, options: [{ id: "bye", label: "Yes, Captain." }] };
}

export function millerDialog(name: string, ctx: TalkContext): Dialog {
  const text = ctx.activity === "resting"
    ? "The wheel's still turning, even if I'm not. What do you need?"
    : ctx.talks === 0
      ? `Welcome to Millbrook! I'm ${name}. I grind the grain for half the vale — bring me wheat, barley or flax and I'll pay more than any town stall.`
      : pick([
          "Rats in the lower fields again at night. Brave souls wanted.",
          "Wolves in the Northwood, boars across the river. Mind the bridge after dark.",
          "Flour for bread, seeds for planting — that's the miller's trade.",
        ], ctx.talks + ctx.time.day);
  return shopDialog(`${name} the Miller`, "miller", text, "Let's trade");
}

export function hostDialog(name: string, ctx: TalkContext): Dialog {
  const text = ctx.talks === 0
    ? `Welcome to the Mill Wheel! ${name}'s my name. Hot stew, river fish, honest ale. Sit by the fire and dry off.`
    : pick(["The fire's warm and the ale's cold.", "Travellers from the Crossroads! Tell me the news.", "Try the stew — mushrooms from the Northwood."], ctx.talks + ctx.time.day);
  return shopDialog(`${name} the Innkeeper`, "host", text, "What's on the menu?");
}

const TRADER_TIPS = [
  "Mushrooms and herbs grow in the forest to the north. Make a fine stew.",
  "Iron rocks out east and west — bring the ore to the anvil by the inn and smelt it.",
  "Don't flood me with pelts all at once — the more I have, the less I pay.",
  "Fish bite at the village pond if you're patient.",
];

/** What each NPC says about something you did for them ("helped" memories). */
const HELPED_LINES: Record<string, (note: string) => string> = {
  innkeeper: (n) => `There's my hero! I still tell everyone about “${n}”.`,
  server: (n) => `Hey, it's you! Thanks again for “${n}” — Marta's been nicer to me since.`,
  bard: (n) => `My favourite listener! Your part in “${n}” made it into my newest verse.`,
  trader: (n) => `My best supplier! Still grateful for “${n}”.`,
};
const BACK_LINES: Record<string, string[]> = {
  innkeeper: ["Look who's back!", "Good to see you again, love."],
  server: ["Oh, it's you again! Hello!", "Back for more of Marta's stew?"],
  bard: ["Ah, a familiar face in the crowd!", "Welcome back, friend of song."],
  trader: ["My regular! Welcome back.", "Ah, I remember you — good to see you."],
};

/**
 * A line chosen from what this NPC remembers (no live AI): fresh thanks if you helped them in the
 * last day, warm recognition if they know you, nothing for strangers.
 */
export function memoryLine(npc: string, memory: Recall, now: number): string {
  if (memory.helped.length && now - memory.helpedAt < 86_400_000) return HELPED_LINES[npc]?.(memory.helped[0]!) ?? "";
  if (memory.helped.length || memory.met || memory.traded) return pick(BACK_LINES[npc] ?? [""], Math.floor(now / 3_600_000));
  return "";
}
