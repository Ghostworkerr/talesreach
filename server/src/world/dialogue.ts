import { policy, SONG_PRICE, BARD_SONGS, type Feeling, type WorldTime } from "@talesreach/shared";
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
  /** How this villager feels about you (the society's opinion), for a small mark by their name. */
  feel?: Feeling;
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

/** What each of the townsfolk talks about (gossip that points at the story and the quests). */
const TOWNSFOLK: Record<string, { hello: string; lines: string[]; night: string }> = {
  farmer: {
    hello: "Tam's the name. Forty years I've farmed this ground, and I've never seen the rats so bold.",
    lines: [
      "Rats in the barley every night now. Marta pays good bread to anyone who'll thin them out.",
      "Plant in spring, water every day, and talk to your turnips. Works for me.",
      "Saw grey cloaks on the east road last week. Didn't stop for water. Folk always stop for water.",
      "Goblins took a whole cartwheel off my neighbour. What does a goblin want with a cartwheel?",
    ],
    night: "Should be abed. But someone has to keep an eye on the fields.",
  },
  widow: {
    hello: "Nell. I wash half the town's shirts, so I know half the town's secrets.",
    lines: [
      "The graveyard lanterns went out again. My Arn's buried out there. Someone ought to see to it.",
      "Sister Ama's not slept properly in a week, poor dear. Something's troubling her.",
      "Gareth the smith is sweet on the grocer. Don't tell him I said so.",
      "If you're hungry, the inn does a stew that'll put hair on your chest. Tobin gathers the mushrooms himself.",
    ],
    night: "Can't sleep. The chapel's the only place that feels safe after dark lately.",
  },
  kid_pip: {
    hello: "Are you an adventurer? A REAL one? I'm going to be a knight. I practise on the straw men every day!",
    lines: [
      "Bet you can't hit the dummy five times without rolling! …Actually, rolling's smart. Gareth says.",
      "There's a white stag in the old grove at night. Nobody believes me.",
      "I found a goblin tooth once. Want to see? …I lost it.",
      "Hold Shift to block! Or the shield button. My dad taught me that.",
    ],
    night: "Shh! I'm not supposed to be out. Don't tell Marta.",
  },
  pilgrim: {
    hello: "Peace on your road, friend. I walk from shrine to shrine, keeping the old lights.",
    lines: [
      "The Barrow lanterns are a ward, not a decoration. The old keepers knew that.",
      "Beyond the High Pass lie ruins where the ash never settles. Pilgrims don't go there any more.",
      "A burning eye was scratched on the Millbrook milestone. I scrubbed it off. It came back.",
      "Rest when you can. A tired traveller makes poor choices.",
    ],
    night: "The stars are the oldest lanterns of all. Sit a while.",
  },
  fisher: {
    hello: "Wynn. Best fisher on the brook, if you ask me. Nobody asks me.",
    lines: [
      "Cast at the pond banks and wait for the bite. Patience is half the catch.",
      "Hedda's been jumpy since she saw those singers go up the north trail.",
      "Fresh fish cooked over a campfire beats anything at the inn. Don't tell Rowan.",
      "Wolves in the Northwood are getting bolder. They took one of Lise's lambs.",
    ],
    night: "Fish bite best at dusk. I've been here since dusk. They have not bitten.",
  },
  shepherd: {
    hello: "Lise. Keep your voice down near the flock, would you?",
    lines: [
      "Lost a lamb to the Northwood wolves. If you're any good with a blade, they need thinning.",
      "From the north trail you can see the High Pass. There's been smoke over it some nights.",
      "Sheep know weather before we do. They're restless — storm coming, or something worse.",
      "Wool sells well at the market. Everything sells, if you're patient.",
    ],
    night: "The flock's penned. I'm just… listening. The hills are noisy tonight.",
  },
  // ---- More folk, more places (owner request: "a multitude of … people to talk to"). ----
  baker: {
    hello: "Hilde's the name, and that smell is rye. Mind the flour, it gets everywhere.",
    lines: [
      "I'm down to my last sack of flour. The mill's slow since something got tangled in the wheel.",
      "Bread's best warm. Buy a loaf at the inn and tell Marta it's mine — she'll pretend otherwise.",
      "Pip eats more of my crusts than the geese do. Growing boy, or a bottomless one.",
      "Old Mother Rook buys honey cakes and never says what for. Odd woman. Kind, though.",
    ],
    night: "Ovens go in at four. If you want something warm, come back at sunrise.",
  },
  herbalist: {
    hello: "Rook. Some call me Mother Rook. Sit if you like — not on the nettles.",
    lines: [
      "Herbs for the body, mushrooms for the mind, and patience for everything else.",
      "Some plants only open under the moon. I'm too old to go looking for them by day, let alone night.",
      "The chapel's healing is real. So is mine. Hers is quicker; mine tastes worse.",
      "Eat before you fight. A hungry fighter is a short-lived one.",
    ],
    night: "Ah. You came after dark. Good — the night is when I need a pair of young legs.",
  },
  scribe: {
    hello: "Quill. Scribe, copyist, keeper of whatever the Vale forgets. Please don't touch the ink.",
    lines: [
      "Every old stone in the Vale has a story. Most of them are about someone who didn't listen.",
      "The Ashen Ruins were a library once, they say. Imagine — a whole hall of books, burned.",
      "I pay well for old writing. Torn, singed, it doesn't matter. Words are words.",
      "The Herald prints the news. I keep what the news forgets.",
    ],
    night: "Can't sleep. I read by candle until the candle gives up before I do.",
  },
  woodcarver: {
    hello: "Bryn. Nell's my mother — you'll have met her at the well, she meets everyone.",
    lines: [
      "I carve toys for the children and chairs for their parents. Both get broken eventually.",
      "Good timber's hard to come by since the goblins took to the forest edge.",
      "Mother still goes to the graveyard to talk to Father. I worry when she goes at night.",
      "Pip wants a wooden sword. I told him he can have one when he can hit the straw man ten times.",
    ],
    night: "Shavings everywhere. Mother will scold me tomorrow. Worth it — look at this owl.",
  },
  farmwife: {
    hello: "Bess. Tam's wife, which mostly means I do the thinking. Come in, come in.",
    lines: [
      "Something's been at the hens. Big paw prints by the coop. Wolves, Tam says, and he's not wrong often.",
      "Edda minds the geese. That girl talks to them more than to people. Can't say I blame her.",
      "Eggs, milk, turnips — this farm feeds half the Crossroads and nobody ever says thank you.",
      "If you see Tam, tell him supper's at dusk and his boots stay outside.",
    ],
    night: "Tam's snoring like a bear. You'd think he'd ploughed the whole Vale.",
  },
  tinker: {
    hello: "Corwin, tinker, mender of pots and teller of tall tales! Mostly tall tales.",
    lines: [
      "I've walked every road in the Vale. The quiet ones are where the good stories are.",
      "Need a pot mended? No? A tale, then — the Salty Gull in Saltcove has a captain with a drowned bell.",
      "Iron ore's dear this season. Bring me some and I'll make it worth your while.",
      "The hermit up by the tarn on Greyspire knows songs older than the chapel. Don't go empty-handed.",
    ],
    night: "Can't sleep under a roof. Too used to the stars.",
  },
  goosegirl: {
    hello: "Shh — you'll scare Duchess. She's the big one. She bites.",
    lines: [
      "The geese honk at night when something's in the fields. They honked a lot last night.",
      "Bess gives me an egg a day for minding the flock. I want to save up for a real bow.",
      "Mother Rook gave me a sweet that tasted like grass. I liked it anyway.",
      "The ducks in the pond near the inn are not my business. I am a GOOSE girl.",
    ],
    night: "I'm counting them. Thirty-one. There should be thirty-two. Oh — there you are, Pudding.",
  },
  millhand: {
    hello: "Jory, mill-hand. If you hear a grinding noise, that's normal. If it stops, that's bad.",
    lines: [
      "The wheel's been jamming. Something big lives in the bog downstream and it likes our wheel.",
      "Flour for the whole Vale comes through here. No mill, no bread. No bread, angry bakers.",
      "Hedda the miller is fair, but she counts every sack twice.",
      "Old Hob next door says the hermit up the pass used to be a knight. Hob says a lot of things.",
    ],
    night: "Mill's quiet. I like it quiet. You can hear the river thinking.",
  },
  hob: {
    hello: "Hob. Shepherd sixty years till my knees gave up. Lise has the flock now.",
    lines: [
      "Up the pass, by the tarn, there's a fellow called Ulric. Used to wear the Watch's colours, long ago.",
      "Lise worries about the wolves. I worry about Lise. That's how it goes.",
      "Never trust a sheep that's quiet. Never trust a man that's always loud.",
      "There's a song about the Hollow Stag. I'd sing it, but my voice went with my knees.",
    ],
    night: "Can't sleep. I listen to the flock in the dark — habit, after sixty years.",
  },
  beekeeper: {
    hello: "Agnes. Mind the bees — they're calm if you are.",
    lines: [
      "The hives are weak this year. Bees need flowers, and the herbs on the hills are thin.",
      "Honey for the baker, wax for the chapel's candles. Bees do half the Vale's work.",
      "Wynn swears the fish bite better with honey on the hook. Wynn is wrong, but bless him.",
      "Smoke calms bees. Something about the smoke over the High Pass makes them angry instead.",
    ],
    night: "The hives hum even at night. It's like they're whispering.",
  },
  storyteller: {
    hello: "Sit, sit. Old Mags tells one tale a night for anyone who listens, and two for anyone who buys her a drink.",
    lines: [
      "Once, the Vale had a king who could talk to wyrms. Then one day the wyrms stopped answering…",
      "There's a bell under the sea off Saltcove. When it rings, a ship goes down. Or so the sailors say.",
      "The Hollow Stag walks the old grove. Those who see it and stay quiet are blessed. Those who chase it…",
      "The Ashen Ruins weren't always ash. They were the Library of Embers, and the eye on the wall was its seal.",
    ],
    night: "Late tales are the best ones. Pull up a stool.",
  },
  barkeep: {
    hello: "Welcome to the Salty Gull! Maren's my name. Fish stew's hot, ale's cold, and the floor's mostly dry.",
    lines: [
      "Crabs all over the strand this season. Great for stew, terrible for bare feet.",
      "Captain Fenwick's been sitting in that corner for nine years. Ask him about the bell, if you've a night to spare.",
      "Smugglers in the cove buy our rope and pay in coins nobody recognises.",
      "Gilly mends every net in Saltcove. If something cut them, she'll know what.",
    ],
    night: "Last orders were an hour ago. Still — what'll it be?",
  },
  sailor: {
    hello: "Fenwick. Captain, once. The sea took my ship and left me the chair.",
    lines: [
      "Forty years at sea and the strangest thing I ever saw was in the Vale, not on the water.",
      "There's a wreck on the strand, south of here. Not my ship. Mine's deeper.",
      "Gulls always know where the fish are. Follow the gulls, lad. Or lass.",
      "If you ever hear a bell out at sea on a calm day — go home. Don't ask why. Just go home.",
    ],
    night: "The tide's turning. I can feel it in my bad leg.",
  },
  netmender: {
    hello: "Gilly. Nets, ropes, sails — if it's knotted, I've knotted it.",
    lines: [
      "Somebody cut three of our nets last week. Clean cuts. Smugglers' knives, not crab claws.",
      "Tor's the best fisher in the hamlet and the worst at keeping his nets in one piece.",
      "Sela brings me shells with holes in, for net weights. Clever girl.",
      "Want to learn a knot? The bowline. Rabbit out of the hole, round the tree, back down the hole.",
    ],
    night: "Mending by firelight. My eyes aren't what they were, but my fingers remember.",
  },
  fisher_tor: {
    hello: "Tor. Fisher. You're new — the sand gets in everything, you'll get used to it.",
    lines: [
      "Crabs as big as shields on the south strand. Watch their claws.",
      "There's a sea serpent past the rocks. I've seen it twice. Nobody believes me either time.",
      "Saltcove fish sell for double in the Crossroads. Long walk, though.",
      "The Gull does a stew that'll fix anything except a broken net.",
    ],
    night: "Night fishing. Lantern on the water brings the big ones in.",
  },
  kid_sela: {
    hello: "Hi! I'm Sela. I collect shells. This one's my best. Don't touch it.",
    lines: [
      "Something shiny's stuck in the old wreck on the beach. I can't reach it. You're taller!",
      "Captain Fenwick tells me stories about the bell. Mum says not to listen. I listen.",
      "Crabs walk sideways because they're shy. That's what I think.",
      "When I grow up I'm going to sail to the end of the sea and see what's there.",
    ],
    night: "I'm not out late! The stars are just very interesting tonight.",
  },
  hermit: {
    hello: "Few climb this far. Sit by the fire, stranger. I'm Ulric. Once I was something else.",
    lines: [
      "The harpies took my old shield and my old name. I kept the fire.",
      "Up here you can hear the whole Vale breathe. It's been breathing badly of late.",
      "The ash on the north wind isn't from any fire I know.",
      "Rest by a campfire and your strength comes back quicker. Old soldier's trick.",
    ],
    night: "Stars, fire, quiet. That's all a man needs, in the end.",
  },
};

/** One of the townsfolk: a greeting first, then gossip that changes day to day. */
export function townsfolkDialog(id: string) {
  return (name: string, ctx: TalkContext): Dialog => {
    const t = TOWNSFOLK[id]!;
    const night = ctx.time.hour >= 21 || ctx.time.hour < 5;
    const text = ctx.talks === 0 ? t.hello : night ? t.night : pick(t.lines, ctx.talks + ctx.time.day);
    return { speaker: name, point: "", text, options: [{ id: "bye", label: "Good day" }] };
  };
}

export const TOWNSFOLK_IDS = Object.keys(TOWNSFOLK);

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
