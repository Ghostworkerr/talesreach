import type { Client } from "@colyseus/core";
import { BARD_SONGS, INTERACT_RANGE, SONG_PRICE, worldTime, type ClientMessage, type GameMap, npcLook } from "@talesreach/shared";
import { getAccountStore } from "../services.js";
import type { Account } from "../db/store.js";
import { NPC_DEFS, NpcBrain, type NpcDef } from "../world/npcs.js";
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
}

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

  constructor(private readonly room: RoomHooks) {
    for (const def of NPC_DEFS) {
      const mapName = def.map ?? room.mapName;
      const map = mapName === room.mapName ? room.map : room.maps?.[mapName];
      if (!map) continue; // that map isn't served here
      this.addNpc(def, mapName, map);
    }
  }

  private addNpc(def: NpcDef, mapName: string, map: GameMap) {
    const brain = new NpcBrain(def, map);
    this.brains.set(def.id, brain);
    this.mapOf.set(def.id, mapName);
    const s = new NpcState();
    Object.assign(s, { name: def.name, title: def.title, frame: def.frame, map: mapName, x: brain.x, y: brain.y, activity: brain.activity });
    Object.assign(s, npcLook(def.id, { guard: def.title === "Watch" || def.title === "Captain" || def.title === "Guard", old: /elder|old|grand|steward/i.test(def.name + def.title) }));
    this.room.state.npcs.set(def.id, s);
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

  position(id: string): { x: number; y: number } | undefined {
    return this.brains.get(id);
  }

  /** Advance every NPC's routine and publish positions. */
  update(dt: number, nowMs = Date.now()) {
    for (const [id, brain] of this.brains) {
      if ((this.heldUntil.get(id) ?? 0) <= nowMs) brain.update(dt, nowMs);
      const s = this.room.state.npcs.get(id);
      if (!s) continue;
      s.x = brain.x;
      s.y = brain.y;
      s.activity = brain.activity;
    }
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
    if (!npc || !me || me.map !== this.mapOf.get(id)) return undefined;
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
    const offers = this.room.questOptions?.(client.sessionId, id) ?? [];
    // A word from their own life (world/society.ts) — not when they're offering a quest or telling a rumour.
    if (!offers.length && !rumoured) {
      const life = this.room.lifeLine?.(client.sessionId, id, talks);
      if (life) dialog.text = `${dialog.text} ${life}`;
    }
    const quests = [...offers, ...(this.room.romanceOptions?.(client.sessionId, id) ?? [])];
    if (this.room.freeTalk?.()) quests.push({ id: `ask:${id}`, label: "💬 Talk freely" });
    if (quests.length) dialog.options.splice(Math.max(0, dialog.options.length - 1), 0, ...quests);
    // Townsfolk (not the Watch, not the fence) have pockets (task 3.4). The server decides how it goes.
    if (npc.def.title !== "Watch" && id !== "fence" && id !== "captain" && id !== "priestess") dialog.options.splice(Math.max(0, dialog.options.length - 1), 0, { id: `pickpocket:${id}`, label: "🤏 Pick their pocket…" });
    this.room.met?.(client.sessionId, id);
    // Play-test: villagers wandered off mid-conversation (closing Bram's shop). Whoever you talk
    // to stays put a while, so their shop or their questions don't walk away from you.
    this.hold(id, 45_000);
    client.send("dialog", dialog);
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
