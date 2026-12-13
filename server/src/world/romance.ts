import { isVillager, type GiftTaste, type VillagerId } from "@talesreach/shared";

/**
 * What each villager loves, likes and dislikes (server-only: players learn it by giving gifts),
 * how they react, and — once married — the small gift and note they leave each day.
 * Anything not listed is a polite "neutral".
 */
export interface Tastes {
  loves: string[];
  likes: string[];
  dislikes: string[];
  /** Said when given something they love / like / are neutral about / dislike. */
  say: Record<GiftTaste, string>;
  /** What they leave you each day once you're married (item id). */
  spouseGift: string;
}

const POSY = "posy";

export const TASTES: Record<VillagerId, Tastes> = {
  innkeeper: {
    loves: ["mushroom_stew", "flour"], likes: ["ale", POSY, "apple", "herbs"], dislikes: ["bone_dust", "venom_sac", "stolen_goods"],
    say: { loved: "Oh! You remembered. That's going straight in tonight's pot — thank you, love.", liked: "Well, aren't you thoughtful.", neutral: "That's kind of you. I'll find a use for it.", disliked: "...I'll pretend I didn't see that." },
    spouseGift: "mushroom_stew",
  },
  server: {
    loves: ["cooked_fish", "berries"], likes: ["apple", "bread", POSY], dislikes: ["troll_hide", "bone_dust"],
    say: { loved: "For me? Nobody ever brings ME anything! You're the best.", liked: "Ha, thanks! I'll eat it on my break.", neutral: "Oh — thanks, I guess!", disliked: "Ew. Ew ew ew." },
    spouseGift: "cooked_fish",
  },
  bard: {
    loves: ["spirit_antler", "moonsilver_shard"], likes: [POSY, "ale", "berries"], dislikes: ["scrap_metal", "raw_meat"],
    say: { loved: "This... there's a song in this. I can hear it already. Thank you.", liked: "How lovely — a verse's worth of lovely.", neutral: "A gift! Every gift is a little tune.", disliked: "Hm. That one's out of key, friend." },
    spouseGift: "berries",
  },
  trader: {
    loves: ["wolf_pelt", "goblin_totem"], likes: ["leather", "iron_ingot", "hops"], dislikes: [POSY, "bone_dust"],
    say: { loved: "Now THAT will fetch a price. Er — I mean, how sentimental. Thank you.", liked: "Good stock. I appreciate it.", neutral: "Thanks. Every little bit.", disliked: "Flowers don't sell, friend." },
    spouseGift: "bread",
  },
  guard_1: {
    loves: ["cooked_meat", "iron_sword"], likes: ["ale", "boar_tusk", "bread"], dislikes: ["stolen_goods", POSY],
    say: { loved: "Hah! A proper meal. You're all right, you are.", liked: "Much obliged, citizen.", neutral: "Thank you. Move along now. (Kindly.)", disliked: "Where did you get that? ...Don't answer." },
    spouseGift: "cooked_meat",
  },
  guard_2: {
    loves: ["wolf_fang", "healing_draught"], likes: [POSY, "apple", "stamina_tonic"], dislikes: ["stolen_goods", "venom_sac"],
    say: { loved: "That's... really thoughtful. I'll carry it on patrol.", liked: "Thank you. Truly.", neutral: "Oh. Thanks!", disliked: "I'll have to log that as evidence." },
    spouseGift: "healing_draught",
  },
  fence: {
    loves: ["stolen_goods", "grave_ring"], likes: ["moonsilver_shard", "venom_sac"], dislikes: [POSY, "bread"],
    say: { loved: "Oh, you shouldn't have. No, really, you shouldn't have. I'll keep it safe.", liked: "Nice. Very nice. No questions.", neutral: "Huh. Generous.", disliked: "Flowers? What am I, a bride?" },
    spouseGift: "stamina_tonic",
  },
  smith: {
    loves: ["iron_ore", "troll_club"], likes: ["iron_ingot", "logs", "cooked_meat", "ale"], dislikes: [POSY, "berries"],
    say: { loved: "Good ore! I can feel it'll ring true. You've a smith's eye.", liked: "That'll do nicely. Thank you.", neutral: "Mm. Thanks.", disliked: "What'm I meant to do with that, put it in the forge?" },
    spouseGift: "iron_ingot",
  },
  grocer: {
    loves: ["carrot", "cabbage"], likes: ["potato", "apple", POSY, "wheat"], dislikes: ["bone_dust", "troll_hide"],
    say: { loved: "Fresh from the earth! Oh, you know the way to a shopkeeper's heart.", liked: "Lovely, lovely. Thank you kindly.", neutral: "Ah, thank you!", disliked: "That's... not for the shelves, is it." },
    spouseGift: "apple",
  },
  captain: {
    loves: ["troll_hide", "boar_tusk"], likes: ["iron_helm", "cooked_meat", "healing_draught"], dislikes: ["stolen_goods", POSY],
    say: { loved: "A troll's hide. You've been busy. I respect that.", liked: "Useful. Thank you.", neutral: "Noted. Thank you.", disliked: "I'll pretend I didn't see that." },
    spouseGift: "healing_draught",
  },
  miller: {
    loves: ["wheat", "barley"], likes: [POSY, "bread", "flour", "apple"], dislikes: ["venom_sac", "scrap_metal"],
    say: { loved: "Good grain! The wheel will sing tonight. Thank you!", liked: "Oh, how kind of you.", neutral: "Thank you, dear.", disliked: "Keep that well away from my flour." },
    spouseGift: "flour",
  },
  host: {
    loves: ["hops", "baked_potato"], likes: ["ale", "mushroom", POSY], dislikes: ["bone_dust", "stolen_goods"],
    say: { loved: "Hops! Now we're talking. Next brew's named after you.", liked: "Ah, thank you, friend.", neutral: "Kind of you.", disliked: "Not in my inn, thank you." },
    spouseGift: "ale",
  },
};

/** Everyone else (the towns' families and the capitals' folk): homely tastes, warm words. */
export const FOLK_TASTES: Tastes = {
  loves: [POSY, "mushroom_stew"], likes: ["bread", "apple", "berries", "cooked_fish", "ale", "apple_juice", "herbs"], dislikes: ["bone_dust", "venom_sac", "troll_hide", "stolen_goods", "rusty_sword"],
  say: { loved: "Oh, how lovely! You shouldn't have — but I'm so glad you did.", liked: "That's very kind of you. Thank you!", neutral: "Oh — thank you. I'm sure I'll find a use for it.", disliked: "Ah. Well... it's the thought that counts, I suppose." },
  spouseGift: "bread",
};

/** The tastes of any villager (the twelve have their own). */
export function tastesFor(npc: string): Tastes {
  return isVillager(npc) ? TASTES[npc] : FOLK_TASTES;
}

export function tasteOf(npc: string, def: string): GiftTaste {
  const t = tastesFor(npc);
  if (t.loves.includes(def)) return "loved";
  if (t.likes.includes(def)) return "liked";
  if (t.dislikes.includes(def)) return "disliked";
  return "neutral";
}

/** A spouse's daily note. `level` is your character level, `day` picks a different note each day. */
export function spouseNote(spouseName: string, playerName: string, level: number, helped: string[], day: number): string {
  const notes = [
    `Morning, ${playerName}. I left you something on the table. Come home safe tonight. — ${spouseName}`,
    `I heard the bard sing about a traveller at level ${level}. I told everyone it was you. — ${spouseName}`,
    `The house is quiet without you. Don't let the wolves bite. — ${spouseName}`,
    `Saw a shooting star last night and wished on it. Won't tell you what. — ${spouseName}`,
    `Eat something hot today, promise? I packed you a little extra. — ${spouseName}`,
  ];
  if (helped.length) notes.push(`I still think about when you helped with "${helped[0]}". I'm lucky. — ${spouseName}`);
  return notes[day % notes.length]!;
}

/** What a spouse says first when you talk to them. */
export const SPOUSE_HELLO = ["Hello, love.", "There you are!", "Missed you today.", "Come here, you."];
export const COURTING_HELLO = ["Oh — hello again.", "I was hoping you'd stop by.", "*smiles* You came."];
