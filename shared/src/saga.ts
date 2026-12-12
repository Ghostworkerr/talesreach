import { z } from "zod";
import type { QuestMonster, Reward } from "./quests.js";
import type { QuestSceneStep } from "./questScenes.js";

/**
 * The main story (owner request): one long quest line every player follows, always shown at the
 * top of the quest tracker like the main quest in other online RPGs, with side quests listed
 * under it. It starts the moment you arrive with a prologue that teaches every control (walking,
 * talking, weapons, rolling, jumping, blocking, special moves, gathering, eating, resting), then
 * flows straight into Chapter One.
 *
 * Steps advance by themselves when every task is done — no hand-in walk. The server watches what
 * you really do (it saw you roll, it counted the dummy hits) and pays every reward; the client
 * only shows the words and plays the scenes.
 */

/** Something to do, counted by the server as it happens. */
export type SagaDeed =
  | "move"
  | "equip"
  | "hit_dummy"
  | "attack"
  | "dodge"
  | "jump"
  | "guard"
  | "special"
  | "gather"
  | "eat"
  | "rest"
  | `talk:${string}`;

export type SagaObjective =
  | { type: "do"; deed: SagaDeed; count: number; label: string; /** Map point type the arrow leads to. */ at?: string }
  | { type: "kill"; monster: QuestMonster; count: number; label: string }
  /** `range`: how close counts (pixels; default VISIT_RANGE). Graves stand close together. */
  | { type: "visit"; place: string; map: string; label: string; range?: number };

export interface SagaStep {
  id: string;
  /** "Prologue", "Chapter One"… */
  chapter: string;
  title: string;
  /** The journal entry: what's going on and why. */
  text: string;
  /** Who this part of the story is about (the camera looks at them in scenes). */
  npc?: string;
  /** How to do it, for the beginner steps ("Press X to roll"). Phone wording after " | ". */
  hint?: string;
  objectives: SagaObjective[];
  /** Paid when the step is done. */
  reward?: Reward;
  /** A short scene when the step begins. */
  scene?: QuestSceneStep[];
}

/** The first step of Chapter One: "Skip the tutorial" jumps here. */
export const SAGA_CHAPTER_ONE = "ember_letter";

export const SAGA: SagaStep[] = [
  // ---------------- Prologue: the beginner's quest (every control, one at a time) ----------------
  {
    id: "first_steps",
    chapter: "Prologue",
    title: "A stranger at the Crossroads",
    npc: "innkeeper",
    text: "You've arrived at the Crossroads Inn with worn boots and an empty purse. Marta, the innkeeper, is watching you from behind the bar.",
    hint: "Walk with WASD or the arrow keys, or click where to go. | Drag the joystick, or tap where to go.",
    objectives: [
      { type: "do", deed: "move", count: 1, label: "Take a few steps" },
      { type: "do", deed: "talk:innkeeper", count: 1, label: "Talk to Marta the innkeeper (walk up and tap her, or press E)" },
    ],
    reward: { coins: 5 },
    scene: [
      { narrate: "The door bangs shut behind you. Warm air, woodsmoke, and twenty heads turning to look." },
      { look: "giver", ms: 900 },
      { say: "Don't stand there letting the cold in, love. Come to the bar — let's have a look at you." },
      { look: "you", ms: 700 },
    ],
  },
  {
    id: "steel_and_straw",
    chapter: "Prologue",
    title: "Steel and straw",
    npc: "innkeeper",
    text: "Marta: \"Roads aren't safe for anyone who can't hold a sword. There's a training yard just east of the inn — racks of practice weapons and straw men who don't hit back. Go and learn.\"",
    hint: "Attack: click, or press J. Roll: X. Jump: Space. Block: hold Shift (or K). Special moves: 1, 2, 3. | Use the round buttons on the right: ⚔ attack, roll, jump, block and the special moves.",
    objectives: [
      { type: "do", deed: "equip", count: 1, label: "Take a practice weapon from the rack (tap the rack)", at: "weapon_rack" },
      { type: "do", deed: "hit_dummy", count: 5, label: "Strike a training dummy 5 times", at: "dummy" },
      { type: "do", deed: "dodge", count: 2, label: "Roll out of the way twice (X)" },
      { type: "do", deed: "jump", count: 1, label: "Jump (Space)" },
    ],
    reward: { coins: 10, items: [{ def: "bread", qty: 2 }] },
    scene: [
      { look: "giver", ms: 900 },
      { say: "East door, past the well. Pick something that feels right in your hand — not everyone's a sword person." },
      { look: "you", ms: 700 },
    ],
  },
  {
    id: "guard_and_skill",
    chapter: "Prologue",
    title: "Guard up",
    text: "Every weapon teaches its own special moves as you get better with it. A good guard saves your life more often than a good swing does.",
    hint: "Block: hold Shift (or K) — it costs stamina instead of health. Special: press 1. | Hold the shield button to block; tap a special button to use it.",
    objectives: [
      { type: "do", deed: "guard", count: 1, label: "Raise your guard (hold Shift or K)" },
      { type: "do", deed: "special", count: 1, label: "Use your weapon's special move (key 1)", at: "dummy" },
    ],
    reward: { coins: 10 },
  },
  {
    id: "living_off_the_land",
    chapter: "Prologue",
    title: "Living off the land",
    npc: "innkeeper",
    text: "A traveller who can't feed themselves doesn't travel far. Herbs grow wild all around the Crossroads; you've bread in your bags; and every chair, bench and campfire is somewhere to catch your breath.",
    hint: "Gather: walk to a plant or rock and tap it. Eat: open your bags (I) and tap the bread. Rest: tap a chair, bench, bed or campfire. | Tap plants to gather; tap 🎒 to open your bags; tap a chair to sit.",
    objectives: [
      { type: "do", deed: "gather", count: 2, label: "Gather from wild plants twice", at: "node_herb" },
      { type: "do", deed: "eat", count: 1, label: "Eat something (open your bags with I)" },
      { type: "do", deed: "rest", count: 1, label: "Sit down to rest (tap a chair, bench or campfire)" },
    ],
    reward: { coins: 10, items: [{ def: "healing_draught", qty: 1 }] },
  },
  {
    id: "back_to_marta",
    chapter: "Prologue",
    title: "Something in ember wax",
    npc: "innkeeper",
    text: "You're no longer quite a stranger. Marta waved you over as you came back in — she looks worried.",
    objectives: [{ type: "do", deed: "talk:innkeeper", count: 1, label: "Talk to Marta at the inn" }],
    reward: { coins: 15 },
  },

  // ---------------- Chapter One: The Ember Letter ----------------
  {
    id: SAGA_CHAPTER_ONE,
    chapter: "Chapter One",
    title: "The ember letter",
    npc: "innkeeper",
    text: "Before dawn a courier fell through the inn door, half-frozen, and Sister Ama took him to the chapel. He was clutching a letter sealed in ember-red wax, addressed: \"To whoever still keeps the Barrow lanterns.\" Marta has asked you to carry it to Sister Ama.",
    objectives: [{ type: "do", deed: "talk:priestess", count: 1, label: "Bring the letter to Sister Ama at the chapel" }],
    reward: { coins: 15 },
    scene: [
      { look: "giver", ms: 900 },
      { say: "A courier came in before dawn — blue lips, couldn't stop shaking. Sister Ama's got him at the chapel now." },
      { say: "He had this in his fist. Red wax, like a coal. Says it's for 'whoever still keeps the Barrow lanterns'." },
      { say: "Nobody's kept those lanterns in years. Take it to Ama, will you? She'll know what it means." },
      { narrate: "The wax is still warm. It shouldn't be." },
      { look: "you", ms: 700 },
    ],
  },
  {
    id: "barrow_lanterns",
    chapter: "Chapter One",
    title: "Lanterns of the Old Barrow",
    npc: "priestess",
    text: "Sister Ama went pale reading the letter. The lanterns on the Old Barrow graves keep the dead asleep — and someone has been putting them out, one by one. She asked you to go to the graveyard west of town and relight them before nightfall.",
    objectives: [
      { type: "visit", place: "grave_1", map: "crossroads", range: 18, label: "Relight the first lantern (north-west grave)" },
      { type: "visit", place: "grave_6", map: "crossroads", range: 18, label: "Relight the second lantern (east row)" },
      { type: "visit", place: "grave_7", map: "crossroads", range: 18, label: "Relight the third lantern (south row)" },
    ],
    reward: { coins: 20, items: [{ def: "bread", qty: 1 }] },
    scene: [
      { look: "giver", ms: 900 },
      { say: "'The lanterns are dying. When the last one goes dark, the Barrow opens.' No name. Only this mark — an eye, burning." },
      { say: "My order kept those lanterns for three hundred years. Then we got old, and few, and… we stopped going." },
      { say: "West of town, past the road. Relight them — just stand by each grave, the old flame knows its keeper. Hurry." },
      { look: "you", ms: 700 },
    ],
  },
  {
    id: "ash_footprints",
    chapter: "Chapter One",
    title: "Ash in the footprints",
    text: "Every lantern had been snuffed by hand — and around each grave, footprints in grey ash, leading south-west to the bandits' camp beyond the graveyard. Bandits don't snuff grave lanterns for fun. Someone is paying them.",
    objectives: [{ type: "kill", monster: "bandit", count: 3, label: "Drive off 3 bandits at the camp beyond the graves" }],
    reward: { coins: 30 },
    scene: [
      { narrate: "The third flame catches. For a moment the whole graveyard seems to breathe out." },
      { narrate: "Then you see them: footprints in grey ash, circling every grave — and heading south-west, toward the bandit camp." },
    ],
  },
  {
    id: "the_burning_eye",
    chapter: "Chapter One",
    title: "The burning eye",
    npc: "captain",
    text: "Among the bandits' things you found a token of black iron stamped with a burning eye — the same mark as the letter's wax — and a purse of coins far too heavy for bandits. Captain Orla of the Watch should see this.",
    objectives: [{ type: "do", deed: "talk:captain", count: 1, label: "Show the token to Captain Orla at the Watch House" }],
    reward: { coins: 25 },
    scene: [
      { narrate: "In the last bandit's pack: a black iron token stamped with a burning eye, and a purse of new silver." },
      { narrate: "Someone paid these men to put the lanterns out." },
    ],
  },
  {
    id: "north_road",
    chapter: "Chapter One",
    title: "The north road",
    npc: "miller",
    text: "Captain Orla knew the mark: the Ashen, a cult that worships the old wyrm sleeping under the ruins beyond the High Pass. Hedda the miller at Millbrook saw strangers in grey cloaks heading north. Millbrook lies west along the road from the Crossroads.",
    objectives: [{ type: "do", deed: "talk:miller", count: 1, label: "Ask Hedda the miller at Millbrook about the grey cloaks" }],
    reward: { coins: 25 },
    scene: [
      { look: "giver", ms: 900 },
      { say: "The Ashen. I hoped I'd never see that eye again. They worship Ashmaw — the wyrm under the ruins past the High Pass." },
      { say: "Hedda, the miller at Millbrook, sent word of grey cloaks on the north trail. Go west along the road and ask her." },
      { say: "And keep your guard up. People who serve dragons don't take kindly to questions." },
      { look: "you", ms: 700 },
    ],
  },
  {
    id: "the_high_pass",
    chapter: "Chapter One",
    title: "Over the High Pass",
    text: "Hedda saw a dozen grey cloaks take the south trail into the High Pass, carrying something heavy under oilcloth and singing in a language she didn't know. At the top of the pass stands an old cairn — every traveller leaves a stone there.",
    objectives: [{ type: "visit", place: "cairn", map: "highpass", label: "Reach the old cairn at the top of the High Pass" }],
    reward: { coins: 30, items: [{ def: "cooked_meat", qty: 2 }] },
    scene: [
      { narrate: "Hedda wipes flour from her hands." },
      { say: "Grey cloaks, a dozen of them, singing like a funeral. They took the south trail into the pass three nights back." },
      { say: "Whatever they carried under that oilcloth, it glowed. Wrap up warm — the pass will freeze you to the bone." },
    ],
  },
  {
    id: "ashen_ruins",
    chapter: "Chapter One",
    title: "The Ashen Ruins",
    text: "Someone had swept the snow from the cairn and laid a single stone on top, still warm, carved with the burning eye. The trail leads down through the pass gate into the Ashen Ruins. The cult is there.",
    objectives: [
      { type: "kill", monster: "cultist", count: 4, label: "Break the Ashen circle: defeat 4 cultists" },
      { type: "visit", place: "altar", map: "ruins", label: "Reach the altar at the heart of the ruins" },
    ],
    reward: { coins: 80, items: [{ def: "healing_draught", qty: 2 }] },
    scene: [
      { narrate: "On top of the cairn sits one stone that is not like the others: black, warm to the touch, carved with a burning eye." },
      { narrate: "Below, past the pass gate, smoke rises from the Ashen Ruins." },
    ],
  },
  {
    id: "ashmaw_stirs",
    chapter: "Chapter One",
    title: "Ashmaw stirs",
    npc: "innkeeper",
    text: "On the altar lay the oilcloth bundle: ember-red wax, dozens of seals, and a carving of a sleeping wyrm with one eye open. The cult has been sealing letters to every keeper of every old ward, luring them out — and snuffing what they guard. Under your feet something vast breathed out, and the ash stirred. Tell Marta. Tell everyone.",
    objectives: [{ type: "do", deed: "talk:innkeeper", count: 1, label: "Return to the Crossroads Inn and tell Marta what you found" }],
    reward: { coins: 120, items: [{ def: "stamina_tonic", qty: 2 }] },
    scene: [
      { narrate: "On the altar: the oilcloth bundle. Inside, a hundred seals of ember-red wax — one for every keeper of every old ward in the Vale." },
      { narrate: "They weren't sending warnings. They were sending invitations. Get the keepers out… and put the lights out." },
      { narrate: "Beneath your feet, something vast breathes out. The ash on the altar lifts, and settles." },
      { narrate: "Ashmaw is waking." },
    ],
  },
];

export const SAGA_BY_ID: Record<string, SagaStep> = Object.fromEntries(SAGA.map((s) => [s.id, s]));

/** Where the story is for one player (saved in their journal). `step` past the end: all done (so far). */
export interface SagaProgress {
  step: number;
  progress: number[];
}

/** The tracker's view of the main story (server → client). */
export interface SagaView {
  index: number;
  total: number;
  id: string;
  chapter: string;
  title: string;
  text: string;
  hint?: string;
  objectives: { text: string; have: number; need: number }[];
  /** True when the whole story so far is done ("Chapter Two is coming"). */
  finished: boolean;
}

/** Skip the beginner's lessons (for players who already know the controls). */
export const SagaSkipMessage = z.object({}).strict();

export function sagaNeed(o: SagaObjective): number {
  return o.type === "visit" ? 1 : o.count;
}
