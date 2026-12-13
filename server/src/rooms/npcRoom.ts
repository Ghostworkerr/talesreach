import type { Client } from "@colyseus/core";
import { AGE_CHILD, AGE_ELDER, BARD_SONGS, INTERACT_RANGE, SONG_PRICE, VIEW_RANGE_LEAVE, worldTime, type AgeBand, type Appearance, type ClientMessage, type Feeling, type GameMap, npcLook } from "@talesreach/shared";
import { getAccountStore } from "../services.js";
import type { Account } from "../db/store.js";
import { NPC_DEFS, NpcBrain, ageBandOf, type NpcDef } from "../world/npcs.js";
import { bardDialog, captainDialog, fenceDialog, grocerDialog, guardDialog, hostDialog, innkeeperDialog, millerDialog, priestessDialog, smithDialog, memoryLine, serverDialog, townsfolkDialog, TOWNSFOLK_IDS, traderDialog, type Dialog, type DialogOption, type TalkContext } from "../world/dialogue.js";
import type { Recall } from "../world/memory.js";
import { NpcState, type WorldState } from "./WorldState.js";

interface RoomHooks {
  /** The map most NPCs live on (the inn) and its name; others say which map they're on. */
  map: GameMap;
  mapName: string;
  maps?: Record<string, GameMap>;
  state: WorldState;
  position(sessionId: string): { x: number; y: number; map: string } | undefined;
  account(sessionId: string): Account | undefined;
  isRented(accountId: string): Promise<boolean>;
  reject(client: Client, reason: string): void;
  /** Send to everyone in the room. */
  broadcast(type: string, msg: unknown): void;
  /** What this NPC remembers about the player (task 2.10). */
  recall?(sessionId: string, npc: string): Recall;
  /** Remember that they've met. */
  met?(sessionId: string, npc: string): void;
  /** Quest options this NPC adds (offers and hand-ins). */
  questOptions?(sessionId: string, npc: string): DialogOption[];
  /** Infamy and Wanted stars (task 3.4). */
  renown?(sessionId: string): { infamy: number; wanted: number };
  /** Friendship and romance (task 3.7a): a chat counts, a greeting, extra choices. */
  talked?(sessionId: string, npc: string): void;
  /** A rumour this person tells you (unlocking a hidden quest), said instead of small talk. */
  rumour?(sessionId: string, npc: string): string | null;
  hello?(sessionId: string, npc: string): string;
  romanceOptions?(sessionId: string, npc: string): DialogOption[];
  /** Villagers who can answer in their own words (a language model is configured). */
  freeTalk?(): boolean;
  /** A sentence from the villager's own life (the society simulation), or null. */
  lifeLine?(sessionId: string, npc: string, talks: number): string | null;
  /** How they feel about you (the society's opinion): a greeting line and the feeling word. */
  mood?(sessionId: string, npc: string, title: string): { feel: Feeling; hello: string; watch: string };
  /** After a chat: a friend may have a small gift for you. */
  afterTalk?(sessionId: string, npc: string): void;
  /** Notable figures (docs/NOTABLE_FIGURES.md): extra words and choices for this player and NPC. */
  notableLine?(sessionId: string, npc: string): string | null;
  notableOptions?(sessionId: string, npc: string): DialogOption[];
}

/**
 * Villagers nobody is near move in coarse steps: every COARSE_EVERY ticks, catching up the time in
 * one go (they still keep their day; nobody sees the difference). Near = within FAR_PX of a player
 * on the same map.
 */
export const COARSE_EVERY = 10;
export const FAR_PX = VIEW_RANGE_LEAVE + 200;

/** The inn staff: their routines run here; everyone sees them through the room state. */
export class Npcs {
  private readonly brains = new Map<string, NpcBrain>();
  /** How many times each account has talked to each NPC (this server session). */
  private readonly talks = new Map<string, number>();
  /** Which map each NPC is on. */
  private readonly mapOf = new Map<string, string>();
  /** NPCs standing still until a time (someone is working a shift for them). */
  private readonly heldUntil = new Map<string, number>();

  /** Townsfolk of generated places (the kingdoms' capitals): what each one says. */
  private readonly extraDialog = new Map<string, (name: string, ctx: TalkContext) => Dialog>();
  /** Age band of everyone (children are never anyone's mark, never offered romance or trade). */
  private readonly ages = new Map<string, AgeBand>();
  /** Years of age, for the families (population.ts). */
  private readonly years = new Map<string, number>();
  /** Time owed to far-away villagers (coarse steps) and a tick counter. */
  private readonly owed = new Map<string, number>();
  private ticks = 0;
  /** Cost of the last update (ms) and how many brains stepped, for tests and tuning. */
  lastUpdate = { ms: 0, stepped: 0 };

  constructor(private readonly room: RoomHooks) {
    for (const def of NPC_DEFS) {
      const mapName = def.map ?? room.mapName;
      const map = mapName === room.mapName ? room.map : room.maps?.[mapName];
      if (!map) continue; // that map isn't served here
      this.addNpc(def, mapName, map);
    }
  }

  /** People nobody may pick the pockets of (heroes, legends, the guildmaster). */
  private readonly guarded = new Set<string>();

  private addNpc(def: NpcDef, mapName: string, map: GameMap, look?: Appearance) {
    const brain = new NpcBrain(def, map);
    this.brains.set(def.id, brain);
    this.mapOf.set(def.id, mapName);
    const age = ageBandOf(def);
    this.ages.set(def.id, age);
    const years = (def as { years?: number }).years;
    if (typeof years === "number") this.years.set(def.id, years);
    const s = new NpcState();
    Object.assign(s, { name: def.name, title: def.title, frame: def.frame, map: mapName, x: brain.x, y: brain.y, activity: brain.activity, age });
    Object.assign(s, look ?? npcLook(def.id, { guard: def.title === "Watch" || def.title === "Captain" || def.title === "Guard", old: age === AGE_ELDER || /elder|old|grand|steward/i.test(def.name + def.title), child: age === AGE_CHILD }));
    this.room.state.npcs.set(def.id, s);
  }

  /**
   * Put a notable figure somewhere (docs/NOTABLE_FIGURES.md): on first call they arrive with their
   * hand-picked look; later calls move them (a hero walks on to the next town, a thief is set to
   * strike at a spot). Their state object is kept, so everyone just sees them move.
   */
  place(def: NpcDef, mapName: string, map: GameMap, dialog: (name: string, ctx: TalkContext) => Dialog, opts: { look?: Appearance; guarded?: boolean } = {}) {
    this.extraDialog.set(def.id, dialog);
    if (opts.guarded) this.guarded.add(def.id);
    const s = this.room.state.npcs.get(def.id);
    if (!this.brains.has(def.id) || !s) return this.addNpc(def, mapName, map, opts.look);
    const brain = new NpcBrain(def, map);
    this.brains.set(def.id, brain);
    this.mapOf.set(def.id, mapName);
    this.owed.delete(def.id);
    Object.assign(s, { name: def.name, title: def.title, map: mapName, x: brain.x, y: brain.y, activity: brain.activity });
  }

  /** Someone leaves the world for now (a thief in jail, a hero on a far road, a culprit unmasked). */
  remove(id: string) {
    this.brains.delete(id);
    this.mapOf.delete(id);
    this.owed.delete(id);
    this.heldUntil.delete(id);
    this.room.state.npcs.delete(id);
  }

  /** Nobody picks this one's pocket. */
  isGuarded(id: string): boolean {
    return this.guarded.has(id);
  }

  /** Out of sight for a while (indoors, as far as anyone can tell): an unmasked culprit in the Watch House. */
  private readonly hidden = new Set<string>();
  setHidden(id: string, on: boolean) {
    if (on) this.hidden.add(id);
    else this.hidden.delete(id);
    const s = this.room.state.npcs.get(id);
    if (s && on) s.activity = "home";
  }

  /** People who live in a generated place (docs/WORLDS_AND_KINGDOMS.md), added when it's first visited. */
  addTownsfolk(mapName: string, map: GameMap, people: { def: NpcDef; dialog: (name: string, ctx: TalkContext) => Dialog }[]) {
    for (const p of people) {
      if (this.brains.has(p.def.id)) continue;
      this.addNpc(p.def, mapName, map);
      this.extraDialog.set(p.def.id, p.dialog);
    }
  }

  has(id: string): boolean {
    return this.brains.has(id);
  }

  /** How many villagers live here. */
  get size(): number {
    return this.brains.size;
  }

  /** A child (never anyone's mark, never courted, never trades). */
  isChild(id: string): boolean {
    return this.ages.get(id) === AGE_CHILD;
  }

  ageOf(id: string): { band: AgeBand; years?: number } | undefined {
    const band = this.ages.get(id);
    return band === undefined ? undefined : { band, years: this.years.get(id) };
  }

  position(id: string): { x: number; y: number } | undefined {
    return this.brains.get(id);
  }

  /**
   * Advance every NPC's routine and publish positions. Villagers near a player step every tick;
   * the rest step every COARSE_EVERY ticks (staggered by id) with the time they're owed.
   */
  update(dt: number, nowMs = Date.now()) {
    const t0 = performance.now();
    this.ticks++;
    const watchers = new Map<string, { x: number; y: number }[]>();
    this.room.state.players.forEach((p) => {
      const list = watchers.get(p.map);
      if (list) list.push(p);
      else watchers.set(p.map, [p]);
    });
    let stepped = 0;
    let slot = 0;
    for (const [id, brain] of this.brains) {
      slot++;
      const near = watchers.get(this.mapOf.get(id)!)?.some((p) => Math.abs(p.x - brain.x) < FAR_PX && Math.abs(p.y - brain.y) < FAR_PX) || brain.chasing;
      const step = dt + (this.owed.get(id) ?? 0);
      if (!near && (this.ticks + slot) % COARSE_EVERY !== 0) {
        this.owed.set(id, step);
        continue;
      }
      this.owed.delete(id);
      if (this.hidden.has(id)) continue;
      stepped++;
      if ((this.heldUntil.get(id) ?? 0) <= nowMs) brain.update(Math.min(step, 2), nowMs);
      const s = this.room.state.npcs.get(id);
      if (!s) continue;
      if (s.x !== brain.x) s.x = brain.x;
      if (s.y !== brain.y) s.y = brain.y;
      if (s.activity !== brain.activity) s.activity = brain.activity;
    }
    this.lastUpdate = { ms: performance.now() - t0, stepped };
  }

  /** Is this player standing next to that NPC (vendors check before trading)? */
  isNear(client: Client, id: string, range = INTERACT_RANGE): boolean {
    return !!this.near(client, id, range);
  }

  /** Send a guard after someone (null: back to patrol). */
  chase(id: string, target: { x: number; y: number } | null, speed?: number) {
    this.brains.get(id)?.chase(target, speed);
  }

  /** Which map an NPC is on. */
  mapOfNpc(id: string): string | undefined {
    return this.mapOf.get(id);
  }

  /** Keep an NPC where it is for a while (it's busy with someone, e.g. a job shift). */
  hold(id: string, ms: number, nowMs = Date.now()) {
    if (this.brains.has(id)) this.heldUntil.set(id, Math.max(this.heldUntil.get(id) ?? 0, nowMs + ms));
  }

  private near(client: Client, id: string, range = INTERACT_RANGE): NpcBrain | undefined {
    const npc = this.brains.get(id);
    const me = this.room.position(client.sessionId);
    // Indoors for the night (out of sight): nobody to talk to.
    if (!npc || !me || me.map !== this.mapOf.get(id) || npc.activity === "home" || this.hidden.has(id)) return undefined;
    return Math.hypot(npc.x - me.x, npc.y - me.y) <= range ? npc : undefined;
  }

  async talk(client: Client, id: string) {
    const account = this.room.account(client.sessionId);
    const npc = this.near(client, id);
    if (!account) return;
    if (!npc) return this.room.reject(client, "too far");
    const key = `${account.id}:${id}`;
    const talks = this.talks.get(key) ?? 0;
    this.talks.set(key, talks + 1);
    const memory = this.room.recall?.(client.sessionId, id);
    const ctx: TalkContext = {
      playerName: account.name,
      time: worldTime(Date.now()),
      activity: npc.activity,
      // Someone they've met before isn't introduced to again.
      talks: memory?.met ? Math.max(1, talks) : talks,
      rented: id === "innkeeper" ? await this.room.isRented(account.id) : false,
      ...this.room.renown?.(client.sessionId),
    };
    const make: Record<string, (name: string, c: TalkContext) => Dialog> = {
      innkeeper: innkeeperDialog, server: serverDialog, bard: bardDialog, trader: traderDialog,
      guard_1: guardDialog, guard_2: guardDialog, fence: fenceDialog,
      smith: smithDialog, grocer: grocerDialog, priestess: priestessDialog, captain: captainDialog, miller: millerDialog, host: hostDialog,
      ...Object.fromEntries(TOWNSFOLK_IDS.map((t) => [t, townsfolkDialog(t)])),
    };
    const dialog = (make[id] ?? this.extraDialog.get(id))?.(npc.def.name, ctx);
    if (!dialog) return;
    // The first chat of a visit: a word about what they remember (task 2.10).
    if (talks === 0 && memory) {
      const line = memoryLine(id, memory, Date.now());
      if (line) dialog.text = `${line} ${dialog.text}`;
    }
    // How they feel about you shows in how they greet you (world/society.ts opinions).
    const mood = this.room.mood?.(client.sessionId, id, npc.def.title);
    if (mood) {
      dialog.feel = mood.feel;
      if (mood.hello) dialog.text = `${mood.hello} ${dialog.text}`;
      if (mood.watch) dialog.text = `${dialog.text} ${mood.watch}`;
    }
    const hello = this.room.hello?.(client.sessionId, id);
    if (hello) dialog.text = `${hello} ${dialog.text}`;
    this.room.talked?.(client.sessionId, id);
    // Once you've been introduced, someone with a rumour shares it (a hidden quest's first clue).
    let rumoured = false;
    if (talks > 0 || memory?.met) {
      const rumour = this.room.rumour?.(client.sessionId, id);
      if (rumour) {
        dialog.text = rumour;
        rumoured = true;
      }
    }
    // Notable figures: a mark named, case notes, a boast — said after their usual words.
    const notable = this.room.notableLine?.(client.sessionId, id);
    if (notable) dialog.text = `${dialog.text} ${notable}`;
    const offers = this.room.questOptions?.(client.sessionId, id) ?? [];
    // A word from their own life (world/society.ts) — not when they're offering a quest or telling a rumour.
    if (!offers.length && !rumoured) {
      const life = this.room.lifeLine?.(client.sessionId, id, talks);
      if (life) dialog.text = `${dialog.text} ${life}`;
    }
    const child = this.isChild(id);
    // Children: no romance, trade or job choices of any kind.
    const extra = this.room.notableOptions?.(client.sessionId, id) ?? [];
    const quests = child ? [...offers, ...extra].filter((o) => !/^(romance|gift|trade|job|hire|pickpocket|accuse|notable)/.test(o.id)) : [...offers, ...extra, ...(this.room.romanceOptions?.(client.sessionId, id) ?? [])];
    if (this.room.freeTalk?.()) quests.push({ id: `ask:${id}`, label: "💬 Talk freely" });
    if (quests.length) dialog.options.splice(Math.max(0, dialog.options.length - 1), 0, ...quests);
    // Townsfolk (not the Watch, not the fence) have pockets (task 3.4). The server decides how it goes.
    if (!child && !this.guarded.has(id) && npc.def.title !== "Watch" && id !== "fence" && id !== "captain" && id !== "priestess") dialog.options.splice(Math.max(0, dialog.options.length - 1), 0, { id: `pickpocket:${id}`, label: "🤏 Pick their pocket…" });
    this.room.met?.(client.sessionId, id);
    // Play-test: villagers wandered off mid-conversation (closing Bram's shop). Whoever you talk
    // to stays put a while, so their shop or their questions don't walk away from you.
    this.hold(id, 45_000);
    client.send("dialog", dialog);
    this.room.afterTalk?.(client.sessionId, id);
  }

  /** Tip the bard to play a song: costs a coin, changes the inn's music for everyone. */
  async requestSong(client: Client, msg: ClientMessage<"requestSong">) {
    const account = this.room.account(client.sessionId);
    const bard = this.near(client, "bard");
    if (!account) return;
    if (!bard) return this.room.reject(client, "too far");
    if (bard.activity !== "performing") return this.room.reject(client, "not performing");
    const paid = await getAccountStore().spend(account.id, SONG_PRICE, "bard_song");
    if (paid !== "ok") return this.room.reject(client, "not enough coins");
    this.room.state.bardSong = msg.song;
    this.room.state.bardSongSeq = (this.room.state.bardSongSeq + 1) % 65536;
    this.room.broadcast("notice", { text: `${account.name || "A traveller"} tipped ${bard.def.name} for “${BARD_SONGS[msg.song]}”.` });
    client.send("sound", { name: "coins" });
    client.send("wallet", await getAccountStore().wallet(account.id));
  }
}
