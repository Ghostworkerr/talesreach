import { Room, ServerError, type Client, type Deferred } from "@colyseus/core";
import { StateView } from "@colyseus/schema";
import {
  type SkillId,
  JOBS,
  type JobId,
  LEGACY_MIN_MS,
  MAP_TITLES,
  SNOWY_MAPS,
  type WorldMapName,
  type RareEventId,
  type StallId,
  stallDef,
  BLESSING_COOLDOWN_MS,
  FIRE_WARM_RANGE,
  START_MAP,
  STATION_RANGE,
  VIEW_RANGE,
  VIEW_RANGE_LEAVE,
  WORLD_MAPS,
  doorAt,
  FIRE_SIT_RANGE, POSE_REST, SEAT_TYPES, SIT_RANGE, isPose, seatSpot, type Pose,
  type GameMap,
  MAX_MESSAGES_PER_SECOND,
  MAX_QUEUED_INPUTS,
  MOVE_BURST,
  applyScaledInput,
  TICK_RATE,
  DEFAULT_APPEARANCE,
  ageGroup,
  parseClientMessage,
  type ClientMessage,
  type ClientMessageType,
  type PendingInput, JOB_RANGE, feetBlocked, GUILD_HALL_MAP, OFFICIANT, crownKingdomOf, isNight, isGeneratedMap, worldMap, isIndoorMap, capitalAt, mapTitle, landName } from "@talesreach/shared";
import { CampState, DishState, FurnitureState, MobState, WildKinState, NodeState, NpcState, PlayerState, WorldState } from "./WorldState.js";
import { loadMap } from "../world/maps.js";
import { WeatherSystem } from "../world/weather.js";
import { getAccountStore, news } from "../services.js";
import type { Account } from "../db/store.js";
import { storedAppearance } from "../http/accounts.js";
import { Social } from "./social.js";
import { Inn } from "./inn.js";
import { Npcs } from "./npcRoom.js";
import { Combat } from "./combat.js";
import { Inventory } from "./inventory.js";
import { Survival } from "./survival.js";
import { Crafting } from "./crafting.js";
import { Vendors } from "./vendor.js";
import { Quests } from "./quests.js";
import { Farming } from "./farming.js";
import { Market } from "./market.js";
import { Law } from "./law.js";
import { Guilds } from "./guilds.js";
import { HOUSE_MAP, Housing, WARD_MAP } from "./housing.js";
import { GuildHall } from "./guildHall.js";
import { Romance } from "./romance.js";
import { Bonds } from "./bonds.js";
import { Family, parseFamily } from "./family.js";
import { treasury } from "../treasury.js";
import { Realm } from "./realm.js";
import { WorldEvents } from "./events.js";
import { Cosmetics } from "./cosmetics.js";
import { Stalls } from "./stalls.js";
import { NPC_DEFS } from "../world/npcs.js";
import { TableService } from "./service.js";
import { Waystones } from "./waystones.js";
import { Mounts } from "./mounts.js";
import { Wildkin } from "./wildkin.js";
import { kinSpawnsFor, monsterSpawnsFor } from "../world/regionSpawns.js";
import { capitalTownsfolk } from "../world/townsfolk.js";
import { townOfMap, townPopulation, type TownPopulation } from "../world/population.js";
import { Chests } from "./chests.js";
import { KingdomLaws } from "./kingdomLaws.js";
import { AiTalk } from "./aiTalk.js";
import { Society } from "../world/society.js";
import { Opinions } from "./opinions.js";
import { Saga } from "./saga.js";
import { QuestGuide } from "./questGuide.js";
import { HOME_SPAWN, Home } from "./home.js";
import { Reputations } from "./reputation.js";
import { VENDOR_FACTION } from "../world/reputation.js";
import { Jobs } from "./jobs.js";
import { Notables } from "./notables.js";

/** How often changed skills are written to the database. */
/** Task 5.1: Fame for everyone who helped bring down a world boss. */
const WORLD_BOSS_FAME = 25;
const SKILL_SAVE_MS = 20_000;
/** How often everyone's hunger, thirst and warmth are written (and always when they leave). */
const NEEDS_SAVE_MS = 60_000;

/** How long a dropped player's character waits for them to reconnect. */
const RECONNECT_SECONDS = 30;

/** Number of placeholder colours the client knows how to draw. */
const COLOUR_COUNT = 8;

/** Interest management runs every this many ticks (4 times a second). */
const VIEW_EVERY_TICKS = 5;
/** Read-only requests answered at most once per this many ms per player (see throttled()). */
const REQUEST_GAP_MS: Partial<Record<ClientMessageType, number>> = {
  mostWanted: 500,
  guildInfo: 500,
  guildHallInfo: 500,
  heartsInfo: 500,
  friendsInfo: 500,
  familyInfo: 500,
  realmInfo: 500,
  vote: 500,
  pledge: 500,
  orphanage: 500,
  guildChestOpen: 300,
  houseInfo: 500,
  questTrack: 300,
  sagaSkip: 2000,
  chestOpen: 300,
  reputation: 500,
  inventory: 300,
  skills: 300,
  questLog: 300,
  shopOpen: 500,
  boardOpen: 500,
  marketOpen: 500,
  stallOpen: 300,
  greatHouses: 2_000,
  calendar: 1_000,
  festivalGift: 1_000,
  emote: 1_500,
  adReward: 5_000,
  cosmetics: 1_000,
  voiceJoin: 1_000,
  voiceLeave: 500,
  grant: 500,
};

/**
 * The first region room. Clients send intentions; the server validates every
 * message against the Zod schemas in shared/ and decides the results.
 */
export class WorldRoom extends Room<{ state: WorldState }> {
  override maxClients = 100;
  /** Built-in Colyseus guard: clients sending faster than this are disconnected. */
  override maxMessagesPerSecond = MAX_MESSAGES_PER_SECOND;

  /**
   * Inputs waiting to be applied, per player. One is applied per tick, so
   * sending inputs faster than the tick rate can never make anyone faster;
   * the queue is capped and extras are dropped.
   */
  private readonly queues = new Map<string, PendingInput[]>();
  /** Steps each player has earned but not used (one per tick, at most MOVE_BURST). */
  private readonly moveBudget = new Map<string, number>();
  /** Highest input sequence number received per player (old/repeated ones are ignored). */
  private readonly lastSeq = new Map<string, number>();
  private joinCounter = 0;
  /** Every map this room serves (the region outside and interiors). Walls block movement. */
  readonly maps: Record<string, GameMap> = Object.fromEntries(WORLD_MAPS.map((name) => [name, loadMap(name)]));
  /** The inn interior: where new characters arrive, the staff work and rooms are rented. */
  readonly map = this.maps[START_MAP]!;
  private tickCount = 0;
  /** The Crossroads region's weather. */
  readonly weather = new WeatherSystem();
  /** Task 5.1: up in the mountains it's colder, and it can snow. */
  readonly peakWeather = new WeatherSystem(Date.now(), Math.random, true);
  /** Which session each account is playing in (one character per account at a time). */
  private readonly sessionsByAccount = new Map<string, string>();
  private readonly accountBySession = new Map<string, Account>();
  /** Dropped players waiting to reconnect (cancelled if the same account joins again). */
  private readonly waitingReconnect = new Map<string, Deferred<Client>>();
  /** Chat, parties, block and report. */
  private readonly social = new Social({
    // Inside a house, "where you are" includes which house: chat never carries between homes.
    position: (sid) => {
      const p = this.state.players.get(sid);
      return p && { x: p.x, y: p.y, map: this.whereOf(sid, p.map) };
    },
    reject: (client, reason) => this.reject(client, reason),
    guildMates: (sid) => this.guilds.mates(sid),
  });
  /** Waystones (owner request): find them, then travel between them. */
  readonly waystones: Waystones = new Waystones({
    maps: this.maps,
    account: (sid) => this.accountBySession.get(sid),
    client: (sid) => this.clients.find((c) => c.sessionId === sid),
    player: (sid) => this.state?.players.get(sid),
    sessions: () => this.clients.map((c) => c.sessionId),
    reject: (client, reason) => this.reject(client, reason),
    sendWallet: (client) => this.inn.sendWallet(client),
    blocked: (sid) =>
      this.law.wanted(sid) > 0 ? "wanted" : this.law.held(sid) ? "held" : this.combat?.isDowned(sid) ? "downed" : this.combat?.inFight(sid) ? "in a fight" : null,
    cast: (sid) => !!this.combat?.perform(sid, "waystone", 1500),
    travel: (sid, map, spot) => {
      const p = this.state.players.get(sid);
      if (p) this.travel(sid, p, map, spot, null);
    },
    notifyNear: (sid, type, msg) => {
      const p = this.state.players.get(sid);
      if (p) this.notifyNear(p.map, p.x, p.y, type, msg);
    },
  });
  /** Mounts (docs/MOUNTS_AND_KIN.md): bought at the stable, ridden outdoors, seen by all. */
  readonly mounts: Mounts = new Mounts({
    account: (sid) => this.accountBySession.get(sid),
    client: (sid) => this.clients.find((c) => c.sessionId === sid),
    player: (sid) => this.state?.players.get(sid),
    sessions: () => this.clients.map((c) => c.sessionId),
    reject: (client, reason) => this.reject(client, reason),
    sendWallet: (client) => this.inn.sendWallet(client),
    nearStable: (client) => !!this.npcs && (this.npcs.isNear(client, "innkeeper") || this.npcs.isNear(client, "host")),
    blocked: (sid) =>
      this.law.held(sid) ? "held" : this.combat?.isDowned(sid) ? "downed" : this.combat?.inFight(sid) ? "in a fight" : this.seated.has(sid) ? "sitting" : null,
    cast: (sid, ms) => !!this.combat?.perform(sid, "mounting", ms),
    ridingLevel: (sid) => this.combat?.skillLevel(sid, "riding") ?? 1,
    practise: (sid, amount) => this.combat?.practiseSkill(sid, "riding", amount),
    speedChanged: (sid) => this.survival?.refresh(sid),
    lastHitAt: (sid) => this.combat?.lastHitAt(sid) ?? 0,
    rideableKin: (sid) => this.wildkin.rideable(sid),
    notifyNear: (sid, type, msg) => {
      const p = this.state.players.get(sid);
      if (p) this.notifyNear(p.map, p.x, p.y, type, msg);
    },
  });
  /** Wildkin (docs/MOUNTS_AND_KIN.md): wild creatures to befriend, the journal, companions. */
  readonly wildkin: Wildkin = new Wildkin({
    state: () => this.state,
    maps: this.maps,
    account: (sid) => this.accountBySession.get(sid),
    client: (sid) => this.clients.find((c) => c.sessionId === sid),
    sessions: () => this.clients.map((c) => c.sessionId),
    reject: (client, reason) => this.reject(client, reason),
    stable: (sid) => this.mounts.stableOf(sid),
    husbandry: (sid) => this.combat?.skillLevel(sid, "husbandry") ?? 1,
    practise: (sid, amount) => this.combat?.practiseSkill(sid, "husbandry", amount),
    inFight: (sid) => !!this.combat?.inFight(sid),
    isNight: () => isNight(Date.now()),
    refreshInventory: (sid) => this.inventory.refresh(sid),
    notifyNear: (map, x, y, type, msg) => this.notifyNear(map, x, y, type, msg),
    strike: (sid, damage) => this.combat?.companionStrike(sid, damage) ?? null,
    mountsChanged: (sid) => this.mounts.sendOwned(sid),
    befriendBonus: (sid) => this.laws.befriendBonus(sid),
  });
  /** Villagers who answer in their own words (a language model, when the host configures one). */
  readonly aiTalk: AiTalk = new AiTalk({
    account: (sid) => this.accountBySession.get(sid),
    reject: (client, reason) => this.reject(client, reason),
    nearNpc: (client, npc) => !!this.npcs?.isNear(client, npc),
    persona: (npc, sid) => {
      const s = this.state?.npcs.get(npc);
      if (!s) return null;
      const age = this.npcs?.ageOf(npc);
      const towards = this.opinions.towards(sid, npc, ageGroup(this.accountBySession.get(sid)?.dob ?? "") !== "adult");
      return { name: s.name, title: s.title || "villager", place: `${mapTitle(s.map)}, ${landName(s.map)}`, about: this.npcAbout(npc), ...(towards ? { towards } : {}), ...(age ? { age: age.band === 1 ? "child" as const : age.band === 2 ? "elder" as const : "adult" as const, years: age.years } : {}) };
    },
    fallback: (npc) => `${this.state?.npcs.get(npc)?.name ?? "They"} thinks for a moment, then just smiles and nods.`,
    hold: (npc) => this.npcs?.hold(npc, 45_000),
  });

  /** The living society: villagers' own lives, lived on even while nobody is online (world/society.ts). */
  readonly society: Society = new Society({
    realm: (k) => {
      const r = this.realm?.of(k);
      return r ? { ruled: !!r.state.offices.monarch, atWar: r.atWar(), foe: r.state.war?.foe } : undefined;
    },
    post: (line) => void news().post("town", [], () => line),
    load: (key) => getAccountStore().meta(key),
    save: (key, value) => getAccountStore().saveMeta(key, value),
  });

  /** Something a player did becomes a villager's memory (and the town's gossip). */
  private societyDeed(sid: string, target: string, text: string, valence: number, weight: number) {
    const a = this.accountBySession.get(sid);
    if (a) this.society.recordPlayerDeed(target, a.id, text, { valence, weight, who: { name: a.name, dob: a.dob } });
  }

  /** Feelings about players at work: greetings, friends' gifts, shops that won't deal, the Watch's eye. */
  readonly opinions: Opinions = new Opinions({
    society: this.society,
    account: (sid) => this.accountBySession.get(sid),
    client: (sid) => this.clients.find((c) => c.sessionId === sid),
    refreshInventory: (sid) => this.inventory.refresh(sid),
    npc: (id) => this.state?.npcs.get(id),
    isChild: (npc) => !!this.npcs?.isChild(npc),
  });

  /** A deed the society hears of at most once a world day per key (trades, shifts, guarding a town). */
  private societyDeedOnce(sid: string, key: string, target: string, text: string, valence: number, weight: number) {
    const a = this.accountBySession.get(sid);
    if (a && this.society.once(`${key}:${a.id}:${target}`)) this.societyDeed(sid, target, text, valence, weight);
  }

  /** The town a map belongs to (for deeds the townsfolk see), if any. */
  private townOfMapName(map: string): string | undefined {
    if (map === "inn" || map === "crossroads" || map === "chapel") return "crossroads";
    return townOfMap(map)?.town;
  }

  /** What the society simulation knows about a villager, for the language model (when it's there). */
  private npcAbout(npc: string): string | undefined {
    const society = (this as unknown as { society?: { persona?(id: string): unknown } }).society;
    const p = society?.persona?.(npc);
    return typeof p === "string" ? p : p ? JSON.stringify(p).slice(0, 600) : undefined;
  }

  /** The kingdoms' own laws at work in their lands (bounties, the sanctuary). */
  readonly laws: KingdomLaws = new KingdomLaws({
    player: (sid) => this.state?.players.get(sid),
    account: (sid) => this.accountBySession.get(sid),
    client: (sid) => this.clients.find((c) => c.sessionId === sid),
    sendWallet: (client) => this.inn.sendWallet(client),
  });
  /** Treasure chests in generated regions and dungeons (loot decided here). */
  readonly chests: Chests = new Chests({
    account: (sid) => this.accountBySession.get(sid),
    player: (sid) => this.state?.players.get(sid),
    map: (name) => this.maps[name],
    reject: (client, reason) => this.reject(client, reason),
    sendWallet: (client) => this.inn.sendWallet(client),
    refreshInventory: (sid) => this.inventory.refresh(sid),
    notifyNear: (map, x, y, type, msg) => this.notifyNear(map, x, y, type, msg),
  });
  /** The optional quest arrow (owner request). */
  /** The main story every player follows (shared/saga.ts). */
  readonly saga: Saga = new Saga({
    stepChanged: (sid) => this.combat?.sendWeapon(sid),
    maps: this.maps,
    journal: (sid) => this.quests?.journalOf(sid),
    touch: (sid) => this.quests?.touch(sid),
    account: (sid) => this.accountBySession.get(sid),
    client: (sid) => this.clients.find((c) => c.sessionId === sid),
    player: (sid) => this.state?.players.get(sid),
    reject: (client, reason) => this.reject(client, reason),
    sendWallet: (client) => this.inn.sendWallet(client),
    refreshInventory: (sid) => this.inventory.refresh(sid),
  });

  readonly guide: QuestGuide = new QuestGuide({
    maps: this.maps,
    journal: (sid) => this.quests?.journalOf(sid),
    player: (sid) => this.state?.players.get(sid),
    npc: (id) => {
      const at = this.npcs?.position(id);
      const map = this.npcs?.mapOfNpc(id);
      const n = this.state?.npcs.get(id);
      return at && map ? { map, x: at.x, y: at.y, name: n?.name ?? id } : undefined;
    },
    client: (sid) => this.clients.find((c) => c.sessionId === sid),
    reject: (client, reason) => this.reject(client, reason),
    carrying: (sid, def) => this.inventory?.count(sid, def) ?? 0,
    story: (sid) => {
      const j = this.quests?.journalOf(sid);
      const step = this.saga?.current(sid);
      return j?.saga && step ? { id: step.id, objectives: step.objectives, progress: j.saga.progress } : null;
    },
  });
  /** Build mode, the house chest, Rested and the Homeward charm (task 3.6c). */
  /** Friends, bonds and marriage between players (task 3.7b). */
  readonly bonds: Bonds = new Bonds({
    account: (sid) => this.accountBySession.get(sid),
    client: (sid) => this.clients.find((c) => c.sessionId === sid),
    player: (sid) => this.state?.players.get(sid),
    reject: (client, reason) => this.reject(client, reason),
    findPeer: (sid, pid) => this.social.findPeer(sid, pid),
    sessionOf: (accountId) => [...this.accountBySession.entries()].find(([, a]) => a.id === accountId)?.[0],
    whereOf: (sid) => {
      const p = this.state.players.get(sid);
      return p ? this.whereOf(sid, p.map) : undefined;
    },
    near: (client, npc) => !!this.npcs?.isNear(client, npc),
    npcBound: (sid) => this.romance.bound(sid),
    sendWallet: (client) => this.inn.sendWallet(client),
    refreshInventory: (sid) => this.inventory.refresh(sid),
    notifyNear: (sid, type, msg) => {
      const p = this.state.players.get(sid);
      if (p) this.notifyNear(p.map, p.x, p.y, type, msg);
    },
    broadcast: (type, msg) => this.broadcast(type, msg),
    changed: (sid) => this.family.bondsChanged(sid),
    celebrate: (kind, a, b) => {
      const pair = [{ id: a.id, name: a.name, dob: a.dob }, { id: b.id, name: b.name, dob: b.dob }];
      if (kind === "married") this.society.playerTale("crossroads", pair, ([x, y]) => `${x} and ${y} were married at the chapel — and danced till dawn`, 4);
      else this.society.playerTale("crossroads", pair, ([x, y]) => kind === "best" ? `${x} and ${y} are best friends now, and never seen apart` : `${x} and ${y} swore to be as close as family`, 2);
    },
  });
  /** The Kingdom of the Vale: offices, policies, knights (task 4.1). */
  readonly realm: Realm = new Realm({
    account: (sid) => this.accountBySession.get(sid),
    client: (sid) => this.clients.find((c) => c.sessionId === sid),
    player: (sid) => this.state?.players.get(sid),
    reject: (client, reason) => this.reject(client, reason),
    near: (client, npc) => !!this.npcs?.isNear(client, npc),
    sessions: () => this.clients.map((c) => c.sessionId),
    findPeer: (sid, pid) => this.social.findPeer(sid, pid),
    fame: (sid) => this.reps.of(sid).fame,
    infamy: (sid) => this.reps.of(sid).infamy,
    wanted: (sid) => this.law.wanted(sid),
    sendWallet: (client) => this.inn.sendWallet(client),
    broadcast: (type, msg) => this.broadcast(type, msg),
    repsApply: (sid, effect, why) => this.reps.apply(sid, effect, why),
    notifyNear: (sid, type, msg) => {
      const p = this.state.players.get(sid);
      if (p) this.notifyNear(p.map, p.x, p.y, type, msg);
    },
  });
  /** Player-run market stalls and the Millbrook Inn's counter (task 4.3). */
  readonly stalls: Stalls = new Stalls({
    account: (sid) => this.accountBySession.get(sid),
    client: (sid) => this.clients.find((c) => c.sessionId === sid),
    player: (sid) => this.state?.players.get(sid),
    reject: (client, reason) => this.reject(client, reason),
    sessions: () => this.clients.map((c) => c.sessionId),
    wanted: (sid) => this.law.wanted(sid),
    downed: (sid) => (this.combat?.isDowned(sid) ?? false) || this.law.held(sid),
    sendWallet: (client) => this.inn.sendWallet(client),
    refreshInventory: (sid) => this.inventory.refresh(sid),
    broadcast: (type, msg) => this.broadcast(type, msg),
    notifyNear: (sid, type, msg) => {
      const p = this.state.players.get(sid);
      if (p) this.notifyNear(p.map, p.x, p.y, type, msg);
    },
    deed: (sid, deed) => this.reps.deed(sid, deed),
  });
  /** Adoption, children, family names and crests (task 3.7c). */
  readonly family: Family = new Family({
    account: (sid) => this.accountBySession.get(sid),
    client: (sid) => this.clients.find((c) => c.sessionId === sid),
    player: (sid) => this.state?.players.get(sid),
    reject: (client, reason) => this.reject(client, reason),
    near: (client, npc) => !!this.npcs?.isNear(client, npc),
    sessions: () => this.clients.map((c) => c.sessionId),
    sessionOf: (accountId) => [...this.accountBySession.entries()].find(([, a]) => a.id === accountId)?.[0],
    spouseId: (sid) => this.bonds.spouseId(sid),
    purse: async (sid) => {
      const a = this.accountBySession.get(sid);
      const w = a ? await getAccountStore().wallet(a.id) : null;
      return w ? w.coins + w.chest : 0;
    },
    wanted: (sid) => this.law.wanted(sid),
    nobleTitle: (accountId) => this.realm.nobleTitle(accountId),
    retire: (sid, input) => this.retireCharacter(sid, input),
    ownsHouse: async (accountId) => (await getAccountStore().houses()).some((h) => h.ownerId === accountId),
    instance: (sid) => this.housing.instance(sid),
    ownerOf: (plot) => this.housing.recordOf(plot)?.ownerId,
    sendWallet: (client) => this.inn.sendWallet(client),
    refreshInventory: (sid) => this.inventory.refresh(sid),
    notifyNear: (sid, type, msg) => {
      const p = this.state.players.get(sid);
      if (p) this.notifyNear(p.map, p.x, p.y, type, msg);
    },
  });
  readonly home: Home = new Home({
    household: (sid) => {
      const plot = this.housing.instance(sid);
      const r = plot === undefined ? undefined : this.housing.recordOf(plot);
      return r && plot !== undefined && this.bonds.household(sid, r.ownerId) ? { plot, ownerId: r.ownerId } : undefined;
    },
    state: () => this.state,
    houseMap: this.maps.house!,
    account: (sid) => this.accountBySession.get(sid),
    client: (sid) => this.clients.find((c) => c.sessionId === sid),
    player: (sid) => this.state?.players.get(sid),
    sessions: () => this.clients.map((c) => c.sessionId),
    reject: (client, reason) => this.reject(client, reason),
    refreshInventory: (sid) => this.inventory.refresh(sid),
    notifyNear: (sid, type, msg) => {
      const p = this.state.players.get(sid);
      if (p) this.notifyNear(p.map, p.x, p.y, type, msg);
    },
    instance: (sid) => this.housing.instance(sid),
    atHome: (sid) => this.housing.atHome(sid),
    ownerOf: (plot) => this.housing.recordOf(plot)?.ownerId,
    goHome: (sid) => this.housing.goHome(sid),
    myHouse: (sid) => this.housing.houseOf(sid),
    seat: (sid) => this.seated.get(sid),
    blocked: (sid) =>
      this.law.wanted(sid) > 0 ? "wanted" : this.law.held(sid) ? "held" : this.combat?.isDowned(sid) ? "downed" : this.combat?.inFight(sid) ? "in a fight" : null,
    cast: (sid) => !!this.combat?.perform(sid, "waystone", 3000),
  });
  /** Houses in the Hearthside Ward (task 3.6b). */
  readonly housing: Housing = new Housing({
    household: (sid, ownerId) => this.bonds.household(sid, ownerId),
    account: (sid) => this.accountBySession.get(sid),
    client: (sid) => this.clients.find((c) => c.sessionId === sid),
    player: (sid) => this.state?.players.get(sid),
    reject: (client, reason) => this.reject(client, reason),
    sendWallet: (client) => this.inn.sendWallet(client),
    findPeer: (sid, pid) => this.social.findPeer(sid, pid),
    guildOf: (sid) => this.guilds.guildOf(sid),
    wanted: (sid) => this.law.wanted(sid) > 0,
    travel: (sid, map, spot, sound) => {
      const p = this.state.players.get(sid);
      if (p) this.travel(sid, p, map, spot, sound === undefined ? "doorOpen" : sound);
    },
    notifyNear: (sid, type, msg) => {
      const p = this.state.players.get(sid);
      if (p) this.notifyNear(p.map, p.x, p.y, type, msg);
    },
    sessions: () => this.clients.map((c) => c.sessionId),
    wardMap: this.maps[WARD_MAP]!,
    movedOut: (ownerId, plot) => this.home.movedOut(ownerId, plot),
  });
  /** Guilds and guild chat (task 3.5). */
  readonly guilds: Guilds = new Guilds({
    account: (sid) => this.accountBySession.get(sid),
    client: (sid) => this.clients.find((c) => c.sessionId === sid),
    player: (sid) => this.state?.players.get(sid),
    reject: (client, reason) => this.reject(client, reason),
    sendWallet: (client) => this.inn.sendWallet(client),
    findPeer: (sid, pid) => this.social.findPeer(sid, pid),
    nearBoard: (sid) => this.quests.nearBoard(sid),
    notifyNear: (sid, type, msg) => {
      const p = this.state.players.get(sid);
      if (p) this.notifyNear(p.map, p.x, p.y, type, msg);
    },
    hasAssets: (guildId) => this.guildHall.hasAssets(guildId),
  });
  /** Guild treasuries and halls (task 3.6d). */
  /** Friendship, courting, weddings and NPC spouses (task 3.7a). */
  readonly romance: Romance = new Romance({
    account: (sid) => this.accountBySession.get(sid),
    client: (sid) => this.clients.find((c) => c.sessionId === sid),
    player: (sid) => this.state?.players.get(sid),
    reject: (client, reason) => this.reject(client, reason),
    near: (client, npc) => !!this.npcs?.isNear(client, npc),
    npc: (id) => {
      const d = NPC_DEFS.find((n) => n.id === id);
      if (d) return { name: d.name, title: d.title, frame: d.frame };
      const s = this.state?.npcs.get(id);
      return s ? { name: s.name, title: s.title, frame: s.frame } : undefined;
    },
    suitor: (sid, npc) => {
      const a = this.accountBySession.get(sid);
      if (!a || this.npcs?.isChild(npc) !== false) return "not courtable";
      return this.society.courtable(npc, a.id);
    },
    giftable: (npc) => this.npcs?.isChild(npc) === false && this.society.has(npc),
    tie: (sid, npc, kind) => {
      const a = this.accountBySession.get(sid);
      if (a) this.society.tiePlayer(npc, a.id, kind, { name: a.name, dob: a.dob });
    },
    untie: (sid, npc) => {
      const a = this.accountBySession.get(sid);
      if (a) this.society.untiePlayer(npc, a.id);
    },
    gave: (sid, npc, taste) => {
      const words = { loved: "brought me just the gift I'd hoped for", liked: "brought me a kind gift", neutral: "brought me a little gift", disliked: "gave me a gift I didn't care for" } as const;
      this.societyDeed(sid, npc, words[taste], taste === "disliked" ? -1 : 1, taste === "loved" ? 3 : taste === "liked" ? 2 : 1);
    },
    ownsHouse: async (accountId) => (await getAccountStore().houses()).some((h) => h.ownerId === accountId),
    sendWallet: (client) => this.inn.sendWallet(client),
    refreshInventory: (sid) => this.inventory.refresh(sid),
    notifyNear: (sid, type, msg) => {
      const p = this.state.players.get(sid);
      if (p) this.notifyNear(p.map, p.x, p.y, type, msg);
    },
    broadcast: (type, msg) => this.broadcast(type, msg),
    helped: (sid, npc) => this.quests.recall(sid, npc).helped,
    playerMarried: (sid) => this.bonds.married(sid),
  });
  readonly guildHall: GuildHall = new GuildHall({
    maps: this.maps,
    account: (sid) => this.accountBySession.get(sid),
    client: (sid) => this.clients.find((c) => c.sessionId === sid),
    player: (sid) => this.state?.players.get(sid),
    reject: (client, reason) => this.reject(client, reason),
    sendWallet: (client) => this.inn.sendWallet(client),
    refreshInventory: (sid) => this.inventory.refresh(sid),
    guildOf: (sid) => this.guilds.guildOf(sid),
    rankOf: (sid) => this.guilds.rankOf(sid),
    onlineOf: (guildId) => this.guilds.onlineOf(guildId),
    tagOf: (guildId) => this.guilds.tagOf(guildId),
    travel: (sid, map, spot, sound) => {
      const p = this.state.players.get(sid);
      if (p) this.travel(sid, p, map, spot, sound === undefined ? "doorOpen" : sound);
    },
    notifyNear: (sid, type, msg) => {
      const p = this.state.players.get(sid);
      if (p) this.notifyNear(p.map, p.x, p.y, type, msg);
    },
  });
  /** The inn: room rental, beds and chests. */
  private readonly inn: Inn = new Inn({
    map: this.map,
    mapName: START_MAP,
    position: (sid) => this.state.players.get(sid),
    account: (sid) => this.accountBySession.get(sid),
    reject: (client, reason) => this.reject(client, reason),
    npcPosition: (id) => this.npcs?.position(id),
    wanted: (sid): boolean => this.law.wanted(sid) > 0,
  });
  /** Inn staff with daily routines and dialogue (created once the state exists). */
  private npcs: Npcs | null = null;
  /** Fighting: attacks, dodges, guard/parry, statuses, downed/revive (created once the state exists). */
  combat: Combat | null = null;
  /** Players whose skills changed since the last save. */
  private readonly skillsDirty = new Set<string>();
  /** Players whose gear wore down since the last save. */
  private readonly wearDirty = new Set<string>();
  /** Bags and equipment (task 2.7). */
  readonly inventory = new Inventory({
    account: (sid) => this.accountBySession.get(sid),
    client: (sid) => this.clients.find((c) => c.sessionId === sid),
    player: (sid) => this.state.players.get(sid),
    combat: () => this.combat,
    maps: this.maps,
    reject: (client, reason) => this.reject(client, reason),
    sendWallet: (client) => this.inn.sendWallet(client),
  });

  /** Hunger, thirst, warmth, cooking and camps (task 2.8). */
  survival!: Survival;
  /** Gathering spots, fishing and recipes (task 2.9). */
  crafting!: Crafting;
  /** NPC shops (task 2.9). */
  /** Task 5.2: festivals and rare world events. */
  readonly events: WorldEvents = new WorldEvents({
    broadcast: (type, msg) => this.broadcast(type, msg),
    client: (sid) => this.clients.find((c) => c.sessionId === sid),
    account: (sid) => this.accountBySession.get(sid),
    reject: (client, reason) => this.reject(client, reason),
    nearBoard: (sid) => this.quests.nearBoard(sid) || this.nearNpcSid(sid, "priestess"),
    refreshInventory: (sid) => this.inventory.refresh(sid),
    wakeBoss: () => this.combat?.wakeBosses(),
  });

  /** Task 5.3: emotes and portal cosmetics. */
  readonly cosmetics = new Cosmetics({
    account: (sid) => this.accountBySession.get(sid),
    reject: (client, reason) => this.reject(client, reason),
    showEmote: (sid, id) => {
      const p = this.state.players.get(sid);
      if (p) this.notifyNear(p.map, p.x, p.y, "emote", { id: sid, emote: id });
    },
  });

  private readonly vendors = new Vendors({
    sellBonus: (def) => this.events.sellMult(def),
    account: (sid) => this.accountBySession.get(sid),
    reject: (client, reason) => this.reject(client, reason),
    nearNpc: (client, npc) => this.npcs?.isNear(client, npc) ?? false,
    sendWallet: (client) => this.inn.sendWallet(client),
    refreshInventory: (sid) => this.inventory.refresh(sid),
    traded: (sid, npc) => {
      this.quests.remember(sid, npc, "traded", 1);
      const a = this.accountBySession.get(sid);
      if (a) this.society.warm(npc, a.id, 3, "trade");
      if (npc === "fence") this.reps.apply(sid, { standing: { thieves: 2 } }, "fence");
    },
    allowed: (sid, vendor) => vendor !== "fence" || this.law.knownToFence(sid),
    refuses: (sid, npc) => this.opinions.refuses(sid, npc),
    standing: (sid, npc) => (VENDOR_FACTION[npc] ? this.reps.points(sid, VENDOR_FACTION[npc]) : 0),
  });
  /** Standing, Fame and Infamy (task 3.3). */
  readonly reps = new Reputations({
    account: (sid) => this.accountBySession.get(sid),
    client: (sid) => this.clients.find((c) => c.sessionId === sid),
    player: (sid) => this.state?.players.get(sid),
    titlesChanged: (sid) => this.combat?.sendSkills(sid),
    notifyNear: (sid, type, msg) => {
      const p = this.state.players.get(sid);
      if (p) this.notifyNear(p.map, p.x, p.y, type, msg);
    },
  });
  /** Crime and the law (task 3.4). */
  readonly law: Law = new Law({
    maps: this.maps,
    account: (sid) => this.accountBySession.get(sid),
    client: (sid) => this.clients.find((c) => c.sessionId === sid),
    player: (sid) => this.state?.players.get(sid),
    sessions: () => [...this.accountBySession.keys()],
    reject: (client, reason) => this.reject(client, reason),
    sendWallet: (client) => this.inn.sendWallet(client),
    reps: this.reps,
    npcs: () => this.npcs ?? undefined,
    perform: (sid, action, ms) => this.combat?.perform(sid, action, ms, Date.now()) ?? false,
    stealth: (sid) => this.combat?.skillLevel(sid, "stealth") ?? 1,
    practise: (sid, skill, amount) => this.combat?.practiseSkill(sid, skill, amount),
    downed: (sid) => this.combat?.isDowned(sid) ?? false,
    nearBoard: (sid): boolean => this.quests.nearBoard(sid) || this.nearNpcSid(sid, "priestess"),
    lifted: (sid, npc) => this.notables?.lifted(sid, npc),
    remember: (sid, npc, event, weight, note) => {
      this.quests.remember(sid, npc, event, weight, note);
      if (event === "robbed") this.societyDeed(sid, npc, "was caught with a hand in a purse", -1, 3);
    },
    crimeSeen: (sid) => {
      const town = this.townOfMapName(this.state.players.get(sid)?.map ?? "") ?? "crossroads";
      this.societyDeed(sid, town, "was seen breaking the law", -1, 3);
    },
    findPeer: (sid, pid) => this.social.findPeer(sid, pid),
    notifyNear: (sid, type, msg) => {
      const p = this.state.players.get(sid);
      if (p) this.notifyNear(p.map, p.x, p.y, type, msg);
    },
    place: (sid, map, spot) => {
      const p = this.state.players.get(sid);
      if (p) this.travel(sid, p, map, spot, null);
    },
  });
  /** Notable figures: the Velvet Hand, heroes, legends, the Gravecaller, the Ashen Killer (docs/NOTABLE_FIGURES.md). */
  readonly notables: Notables = new Notables({
    maps: this.maps,
    society: this.society,
    npcs: () => this.npcs ?? undefined,
    quests: () => this.quests ?? undefined,
    combat: () => {
      const c = this.combat;
      return c ? {
        cull: (map, x, y, r, max) => c.cull(map, x, y, r, max),
        perform: (sid, action, ms) => c.perform(sid, action, ms),
        skillLevel: (sid, skill) => c.skillLevel(sid, skill),
        practiseSkill: (sid, skill, amount) => c.practiseSkill(sid, skill, amount),
        isDowned: (sid) => c.isDowned(sid),
        inFight: (sid) => c.inFight(sid),
      } : undefined;
    },
    wanted: (sid) => this.law.wanted(sid),
    held: (sid) => this.law.held(sid),
    crime: (sid, stars, effect) => this.law.crime(sid, stars, effect),
    infamy: (sid) => this.reps.of(sid).infamy,
    apply: (sid, effect, why) => this.reps.apply(sid, effect, why),
    account: (sid) => this.accountBySession.get(sid),
    client: (sid) => this.clients.find((c) => c.sessionId === sid),
    player: (sid) => this.state?.players.get(sid),
    sessions: () => [...this.accountBySession.keys()],
    reject: (client, reason) => this.reject(client, reason),
    reward: (accountId, coins, reason) => getAccountStore().reward(accountId, coins, reason),
    sendWallet: (client) => this.inn.sendWallet(client),
    news: (kind, subjects, text) => void news().post(kind, subjects, text),
    load: (key) => getAccountStore().meta(key),
    save: (key, value) => getAccountStore().saveMeta(key, value),
  });
  /** Quests, the board, bounties and NPC memory (task 2.10). */
  quests!: Quests;
  /** NPC jobs (task 3.2). */
  jobs!: Jobs;
  /** Player trades and the Trading Post (task 3.1). */
  market!: Market;
  /** Rented farm plots (task 2.11). */
  farming!: Farming;

  override onCreate() {
    this.state = new WorldState();
    this.survival = new Survival({
      ate: (sid) => this.saga.deed(sid, "eat"),
      learning: (sid) => this.saga.current(sid)?.chapter === "Prologue",
      homeward: (client, item) => this.home.homeward(client, item),
      mountSpeed: (sid) => this.mounts.speedFactor(sid),
      state: this.state,
      maps: this.maps,
      account: (sid) => this.accountBySession.get(sid),
      client: (sid) => this.clients.find((c) => c.sessionId === sid),
      reject: (client, reason) => this.reject(client, reason),
      combat: () => this.combat,
      weather: (map?: string) => this.weatherAt(map).kind,
      refreshInventory: (sid) => this.inventory.refresh(sid),
      notifyNear: (map, x, y, type, msg) => this.notifyNear(map, x, y, type, msg),
    });
    this.crafting = new Crafting({
      gathered: (sid) => {
        this.saga.deed(sid, "gather");
        this.wildkin.gathered(sid);
      },
      forageBonus: (sid) => this.wildkin.forageBonus(sid),
      homeStation: (p, station, range) => {
        const sid = [...this.state.players.entries()].find(([, q]) => q === p)?.[0];
        return !!sid && (this.home.stationNear(p, sid, station, range) || this.guildHall.stationNear(p, sid, station, range));
      },
      state: this.state,
      maps: this.maps,
      nameOf: (sid) => this.state.players.get(sid)?.name ?? "",
      deed: (sid, deed) => this.reps.deed(sid, deed),
      account: (sid) => this.accountBySession.get(sid),
      client: (sid) => this.clients.find((c) => c.sessionId === sid),
      reject: (client, reason) => this.reject(client, reason),
      combat: () => this.combat,
      fireNear: (map, x, y) => this.survival.fireNear(map, x, y, FIRE_WARM_RANGE) !== null,
      refreshInventory: (sid) => this.inventory.refresh(sid),
      notifyNear: (map, x, y, type, msg) => this.notifyNear(map, x, y, type, msg),
    });
    this.farming = new Farming({
      growthBonus: () => this.events.growthMult(),
      state: this.state,
      maps: this.maps,
      account: (sid) => this.accountBySession.get(sid),
      client: (sid) => this.clients.find((c) => c.sessionId === sid),
      sessionOf: (accountId) => this.sessionsByAccount.get(accountId),
      deed: (sid, deed) => this.reps.deed(sid, deed),
      reject: (client, reason) => this.reject(client, reason),
      combat: () => this.combat,
      weather: (map?: string) => this.weatherAt(map).kind,
      sendWallet: (client) => this.inn.sendWallet(client),
      refreshInventory: (sid) => this.inventory.refresh(sid),
      notifyNear: (map, x, y, type, msg) => this.notifyNear(map, x, y, type, msg),
    });
    void this.farming.load().catch(() => undefined);
    void this.housing.load().catch(() => undefined);
    // The society reads the realm (rulers, wars, laws), so it wakes up after it.
    // The Crossroads' and Millbrook's families join the society before it wakes (their saved lives load onto them).
    for (const name of ["crossroads", "millbrook"]) if (this.maps[name]) this.registerPopulation(name, this.maps[name]);
    this.notables.register();
    void this.realm.load().catch(() => undefined).then(() => this.society.load()).catch(() => undefined).then(() => this.notables.load()).catch(() => undefined);
    void this.stalls.load().catch(() => undefined);
    void this.events.load().catch(() => undefined);
    this.jobs = new Jobs({
      account: (sid) => this.accountBySession.get(sid),
      client: (sid) => this.clients.find((c) => c.sessionId === sid),
      reject: (client, reason) => this.reject(client, reason),
      nearNpc: (client, npc) => this.npcs?.isNear(client, npc, JOB_RANGE) ?? false,
      holdNpc: (npc, ms) => this.npcs?.hold(npc, ms),
      deed: (sid, deed) => {
        this.reps.deed(sid, deed);
        const npc = JOBS[deed.slice(4) as JobId]?.npc;
        if (npc) this.societyDeedOnce(sid, "job", npc, "worked a hard shift at my side", 1, 2);
      },
      practise: (sid, skill, amount) => this.combat?.practiseSkill(sid, skill as SkillId, amount),
      sendWallet: (client) => this.inn.sendWallet(client),
      busy: (sid) => (this.combat?.isDowned(sid) ?? false) || this.market.isTrading(sid) || this.law.held(sid),
      notifyNear: (sid, type, msg) => {
        const p = this.state.players.get(sid);
        if (p) this.notifyNear(p.map, p.x, p.y, type, msg);
      },
    });
    this.market = new Market({
      maps: this.maps,
      account: (sid) => this.accountBySession.get(sid),
      nameOf: (sid) => this.state.players.get(sid)?.name ?? "Someone",
      client: (sid) => this.clients.find((c) => c.sessionId === sid),
      player: (sid) => this.state.players.get(sid),
      reject: (client, reason) => this.reject(client, reason),
      sendWallet: (client) => this.inn.sendWallet(client),
      refreshInventory: (sid) => this.inventory.refresh(sid),
      findPeer: (sid, pid) => this.social.findPeer(sid, pid),
      pidOf: (sid) => this.social.pidOf(sid),
      downed: (sid) => (this.combat?.isDowned(sid) ?? false) || this.law.held(sid),
      notifyNear: (map, x, y, type, msg) => this.notifyNear(map, x, y, type, msg),
    });
    this.quests = new Quests({
      state: this.state,
      maps: this.maps,
      account: (sid) => this.accountBySession.get(sid),
      client: (sid) => this.clients.find((c) => c.sessionId === sid),
      reject: (client, reason) => this.reject(client, reason),
      nearNpc: (client, npc) => this.npcs?.isNear(client, npc) ?? false,
      areas: () => this.combat?.areaStatus() ?? [],
      deed: (sid, deed) => this.reps.deed(sid, deed),
      helped: (sid, npc) => {
        const title = this.quests.recall(sid, npc).helped[0];
        this.societyDeed(sid, npc, title ? `helped with “${title}”` : "lent a hand when it was needed", 1, 3);
        return this.romance.helped(sid, npc);
      },
      done: (sid, id) => this.notables.done(sid, id),
      npcName: (id) => this.notables.name(id) ?? this.state.npcs.get(id)?.name,
      traderShortOf: (def) => this.vendors.isShortOf("trader", def),
      practise: (sid, skill, amount) => this.combat?.practiseSkill(sid, skill, amount),
      sendWallet: (client) => this.inn.sendWallet(client),
      refreshInventory: (sid) => this.inventory.refresh(sid),
      notifyNear: (map, x, y, type, msg) => this.notifyNear(map, x, y, type, msg),
    });
    this.publishWeather();
    this.npcs = new Npcs({
      map: this.map,
      mapName: START_MAP,
      maps: this.maps,
      state: this.state,
      position: (sid) => this.state.players.get(sid),
      account: (sid) => this.accountBySession.get(sid),
      isRented: (accountId) => this.inn.isRented(accountId),
      reject: (client, reason) => this.reject(client, reason),
      broadcast: (type, msg) => this.broadcast(type, msg),
      recall: (sid, npc) => this.quests.recall(sid, npc),
      met: (sid, npc) => this.quests.remember(sid, npc, "met", 3),
      questOptions: (sid, npc) => [
        ...this.quests.npcOptions(sid, npc),
        ...this.jobs.npcOptions(npc),
        ...(npc === "innkeeper" || npc === "host" ? [{ id: "stable", label: "🐴 Show me the stable" }] : []),
      ],
      renown: (sid) => ({ infamy: this.reps.of(sid).infamy, wanted: this.law.wanted(sid) }),
      talked: (sid, npc) => {
        this.romance.talked(sid, npc);
        this.saga.deed(sid, `talk:${npc}`);
      },
      hello: (sid, npc) => this.romance.hello(sid, npc),
      mood: (sid, npc, title) => ({ feel: this.opinions.feeling(sid, npc), hello: this.opinions.greeting(sid, npc), watch: this.opinions.watchLine(sid, npc, title) }),
      afterTalk: (sid, npc) => void this.opinions.maybeGift(sid, npc).catch(() => undefined),
      rumour: (sid, npc) => this.quests.rumour(sid, npc) ?? this.notables.rumour(sid, npc),
      notableLine: (sid, npc) => this.notables.line(sid, npc),
      notableOptions: (sid, npc) => this.notables.options(sid, npc),
      lifeLine: (sid, npc, talks) => {
        const a = this.accountBySession.get(sid);
        return a ? this.society.talkLine(npc, a.id, { talks, who: { name: a.name, dob: a.dob } }) : null;
      },
      freeTalk: () => this.aiTalk.enabled,
      romanceOptions: (sid, npc) => [
        ...this.romance.options(sid, npc),
        ...(npc === OFFICIANT ? [{ id: "orphanage:open", label: "🧸 Visit the orphanage" }, { id: "legacy:open", label: "🕯️ The family register" }] : []),
        ...(crownKingdomOf(npc) ? [{ id: "realm:open", label: "👑 Matters of the realm" }] : []),
      ],
    });

    for (const pop of this.populations.values()) this.npcs.addTownsfolk(pop.map, this.maps[pop.map]!, pop.villagers);

    this.combat = new Combat({
      companionBlock: (sid, now) => this.wildkin.guardBlock(sid, now),
      lessonSpecial: (sid) => this.saga.wants(sid, "special"),
      regenBonus: (sid) => this.wildkin.regenBonus(sid),
      trainingHit: (sid) => this.saga.deed(sid, "hit_dummy"),
      practiceBonus: (sid) => this.home.bonus(sid) * this.bonds.bonus(sid),
      eventActive: (id) => this.notables.eventActive(id) ?? this.events.active(id as RareEventId),
      eventXp: (skill) => this.events.xpMult(skill),
      state: this.state,
      maps: this.maps,
      account: (sid) => this.accountBySession.get(sid),
      client: (sid) => this.clients.find((c) => c.sessionId === sid),
      reject: (client, reason) => this.reject(client, reason),
      weatherFire: (map) => (isIndoorMap(map) ? 1 : this.weatherAt(map).effects.fire),
      notifyNear: (map, x, y, type, msg) => this.notifyNear(map, x, y, type, msg),
      wake: (sid) => this.wakeUp(sid),
      sendWallet: (client) => this.inn.sendWallet(client),
      skillsChanged: (sid) => this.skillsDirty.add(sid),
      gearChanged: (sid) => this.wearDirty.add(sid),
      onLoot: (sid, accountId, items) => void this.inventory.loot(sid, accountId, items, "loot").catch(() => undefined),
      atWar: () => this.realm.atWar(),
      onWarKill: (sids) => void this.realm.warKill(sids).catch(() => undefined),
      onWorldBoss: (event, name, map, heroes) => this.worldBoss(event, name, map, heroes),
      onKill: (kind, sids) => {
        this.quests.onKill(kind, sids);
        this.saga.onKill(kind, sids);
        this.notables.onKill(kind, sids);
        this.wildkin.killed(sids);
        void this.laws.onKill(kind, sids).catch(() => undefined);
        for (const sid of sids) {
          this.reps.deed(sid, "kill");
          // Keeping the monsters away from a town: its folk think the better of you.
          const town = this.townOfMapName(this.state.players.get(sid)?.map ?? "");
          if (town) this.societyDeedOnce(sid, "protect", town, "kept the monsters away from town", 1, 2);
        }
      },
      extraTitles: (sid) => this.reps.titles(sid),
      wanted: (sid) => this.law.wanted(sid),
      shielded: (sid) => this.law.shielded(sid),
      learning: (sid) => this.saga.current(sid)?.chapter === "Prologue",
      duelling: (a, b) => this.realm.duelling(a, b),
      downedBy: async (sid, killer, danger) => {
        await this.realm.downed(sid, killer).catch(() => undefined);
        await this.law.downed(sid, killer, danger);
      },
      titleChanged: (sid, title) => {
        const account = this.accountBySession.get(sid);
        if (account) void getAccountStore().setTitle(account.id, title).catch(() => undefined);
      },
    });
    // Skill practice is saved every little while (and when you leave), not on every hit.
    this.clock.setInterval(() => void this.saveSkills(), SKILL_SAVE_MS);
    this.clock.setInterval(() => void this.saveNeeds(), NEEDS_SAVE_MS);
    this.clock.setInterval(() => void this.quests.saveDirty(), NEEDS_SAVE_MS);
    this.clock.setInterval(() => void this.reps.saveDirty(), NEEDS_SAVE_MS);
    this.clock.setInterval(() => void this.law.saveDirty(), NEEDS_SAVE_MS);
    this.clock.setInterval(() => this.law.update(), 500);
    this.clock.setInterval(() => this.restSeated(), 1000);
    this.clock.setInterval(() => this.waystones.update(), 1000);
    this.clock.setInterval(() => this.mounts.update(), 200);
    this.clock.setInterval(() => this.wildkin.update(), 200);
    this.clock.setInterval(() => void this.guildHall.update().catch(() => undefined), 1000);
    this.clock.setInterval(() => void this.romance.update().catch(() => undefined), 60_000);
    this.clock.setInterval(() => this.bonds.update(), 2000);
    this.clock.setInterval(() => void this.family.update().catch(() => undefined), 2000);
    this.clock.setInterval(() => void this.realm.tick().catch(() => undefined), 60_000);
    this.clock.setInterval(() => void this.stalls.tick().catch(() => undefined), 60_000);
    this.clock.setInterval(() => this.society.tick(), 10_000);
    this.clock.setInterval(() => void this.society.save(), 5 * 60_000);
    this.clock.setInterval(() => this.notables.update(), 1000);
    this.clock.setInterval(() => void this.notables.save(), 60_000);
    this.service = new TableService({
      state: this.state,
      maps: this.maps,
      account: (sid) => this.accountBySession.get(sid),
      client: (sid) => this.clients.find((c) => c.sessionId === sid),
      reject: (client, reason) => this.reject(client, reason),
      sendWallet: (client) => this.inn.sendWallet(client),
      seat: (sid) => {
        const s = this.seated.get(sid);
        return s?.pose === "sitting" ? s.target : undefined;
      },
      walkNpc: (id, to) => this.npcs?.chase(id, to),
      holdNpc: (id, ms) => this.npcs?.hold(id, ms),
      npcPosition: (id) => this.npcs?.position(id),
      startEating: (sid) => !!this.combat?.perform(sid, "eating", 1800),
      nourish: (client, def) => this.survival.nourish(client, def),
      wouldHelp: (sid, def) => this.survival.wouldHelp(sid, def),
      notifyNear: (map, x, y, type, msg) => this.notifyNear(map, x, y, type, msg),
    });
    this.clock.setInterval(() => this.service?.update(), 250);
    this.clock.setInterval(() => void this.housing.update().catch(() => undefined), 5000);
    this.clock.setInterval(() => {
      this.quests.update();
      this.saga.update();
      this.guide.update(this.state.players.keys());
      this.home.update();
    }, 1000);
    this.clock.setInterval(() => this.farming.update(Date.now()), 1000);
    this.clock.setInterval(() => void this.farming.saveDirty(), NEEDS_SAVE_MS);
    this.clock.setInterval(() => this.market.update(), 1000);
    this.clock.setInterval(() => this.jobs.update(), 500);
    // Old listings become parcels for their sellers; old orders give their coins back.
    this.clock.setInterval(() => void getAccountStore().expireMarket(Date.now()).catch(() => undefined), 60_000);

    this.handle("attack", (client, msg) => (this.law.held(client.sessionId) ? this.reject(client, "held") : this.combat?.attack(client, msg)));
    this.handle("dodge", (client, msg) => (this.law.held(client.sessionId) ? this.reject(client, "held") : this.combat?.dodge(client, msg)));
    this.handle("guard", (client, msg) => this.combat?.guard(client, msg));
    this.handle("jump", (client) => (this.law.held(client.sessionId) ? this.reject(client, "held") : this.combat?.jump(client)));
    // Crime and the law (task 3.4).
    this.handle("pickpocket", (client, msg) => void this.law.pickpocket(client, msg).catch(() => undefined));
    this.handle("arrestChoice", (client, msg) => void this.law.arrestChoice(client, msg).catch(() => undefined));
    this.handle("breakRock", (client) => this.law.breakRock(client));
    this.handle("bountyPost", (client, msg) => void this.law.bountyPost(client, msg).catch(() => undefined));
    this.handle("mostWanted", (client) => void this.law.mostWanted(client).catch(() => undefined));
    this.handle("pardon", (client, msg) => void this.law.pardon(client, msg).catch(() => undefined));
    this.handle("guildCreate", (client, msg) => void this.guilds.create(client, msg).catch(() => undefined));
    this.handle("guildInvite", (client, msg) => this.guilds.invite(client, msg));
    this.handle("guildRespond", (client, msg) => void this.guilds.respond(client, msg).catch(() => undefined));
    this.handle("guildLeave", (client) => void this.guilds.leaveGuild(client).catch(() => undefined));
    this.handle("guildKick", (client, msg) => void this.guilds.kick(client, msg).catch(() => undefined));
    this.handle("guildRank", (client, msg) => void this.guilds.rank(client, msg).catch(() => undefined));
    this.handle("guildMotd", (client, msg) => void this.guilds.motd(client, msg).catch(() => undefined));
    this.handle("guildInfo", (client) => void this.guilds.sendInfo(client).catch(() => undefined));
    this.handle("guildTreasury", (client, msg) => void this.guildHall.treasury(client, msg).catch(() => undefined));
    this.handle("guildHallBuy", (client) => void this.guildHall.buyHall(client).catch(() => undefined));
    this.handle("guildUpgrade", (client, msg) => void this.guildHall.upgrade(client, msg).catch(() => undefined));
    this.handle("guildBanner", (client, msg) => void this.guildHall.banner(client, msg).catch(() => undefined));
    this.handle("guildHallInfo", (client) => void this.guildHall.sendInfo(client).catch(() => undefined));
    this.handle("guildChestOpen", (client) => void this.guildHall.openChest(client).catch(() => undefined));
    this.handle("guildChestPut", (client, msg) => void this.guildHall.chest(client, msg.item, true).catch(() => undefined));
    this.handle("guildChestTake", (client, msg) => void this.guildHall.chest(client, msg.item, false).catch(() => undefined));
    this.handle("npcGift", (client, msg) => void this.romance.gift(client, msg).catch(() => undefined));
    this.handle("romance", (client, msg) => void this.romance.act(client, msg).catch(() => undefined));
    this.handle("heartsInfo", (client) => this.romance.sendView(client));
    this.handle("friendRequest", (client, msg) => void this.bonds.request(client, msg).catch(() => undefined));
    this.handle("friendRespond", (client, msg) => void this.bonds.respond(client, msg).catch(() => undefined));
    this.handle("friendRemove", (client, msg) => void this.bonds.remove(client, msg).catch(() => undefined));
    this.handle("bondRequest", (client, msg) => void this.bonds.bondRequest(client, msg).catch(() => undefined));
    this.handle("bondRespond", (client, msg) => void this.bonds.bondRespond(client, msg).catch(() => undefined));
    this.handle("bondEnd", (client, msg) => void this.bonds.end(client, msg).catch(() => undefined));
    this.handle("friendsInfo", (client) => this.bonds.sendView(client.sessionId));
    this.handle("orphanage", (client) => void this.family.orphanage(client).catch(() => undefined));
    this.handle("adopt", (client, msg) => void this.family.adopt(client, msg).catch(() => undefined));
    this.handle("familyName", (client, msg) => void this.family.setName(client, msg).catch(() => undefined));
    this.handle("familyCrest", (client, msg) => void this.family.setCrest(client, msg).catch(() => undefined));
    this.handle("childPlay", (client, msg) => void this.family.play(client, msg).catch(() => undefined));
    this.handle("familyInfo", (client) => this.family.sendView(client));
    this.handle("realmInfo", (client, msg) => this.realm.sendView(client, msg));
    this.handle("claimThrone", (client, msg) => void this.realm.claim(client, msg).catch(() => undefined));
    this.handle("abdicate", (client, msg) => void this.realm.abdicate(client, msg).catch(() => undefined));
    this.handle("appoint", (client, msg) => void this.realm.appoint(client, msg).catch(() => undefined));
    this.handle("dismiss", (client, msg) => void this.realm.dismiss(client, msg).catch(() => undefined));
    this.handle("setPolicy", (client, msg) => void this.realm.setPolicy(client, msg).catch(() => undefined));
    this.handle("knight", (client, msg) => void this.realm.knight(client, msg).catch(() => undefined));
    this.handle("setStyle", (client, msg) => void this.realm.setStyle(client, msg).catch(() => undefined));
    this.handle("proclaim", (client, msg) => void this.realm.proclaim(client, msg).catch(() => undefined));
    this.handle("standForCrown", (client, msg) => void this.realm.stand(client, msg).catch(() => undefined));
    this.handle("vote", (client, msg) => void this.realm.vote(client, msg).catch(() => undefined));
    this.handle("rebel", (client, msg) => void this.realm.rebel(client, msg).catch(() => undefined));
    this.handle("pledge", (client, msg) => void this.realm.pledge(client, msg).catch(() => undefined));
    this.handle("challenge", (client, msg) => void this.realm.challenge(client, msg).catch(() => undefined));
    this.handle("grant", (client, msg) => void this.realm.grant(client, msg).catch(() => undefined));
    this.handle("declareWar", (client, msg) => void this.realm.declareWar(client, msg).catch(() => undefined));
    this.handle("suePeace", (client, msg) => void this.realm.suePeace(client, msg).catch(() => undefined));
    this.handle("stallOpen", (client, msg) => void this.stalls.open(client, msg).catch(() => undefined));
    this.handle("stallRent", (client, msg) => void this.stalls.rent(client, msg).catch(() => undefined));
    this.handle("stallName", (client, msg) => void this.stalls.name(client, msg).catch(() => undefined));
    this.handle("stallStock", (client, msg) => void this.stalls.stock(client, msg).catch(() => undefined));
    this.handle("stallTake", (client, msg) => void this.stalls.take(client, msg).catch(() => undefined));
    this.handle("stallBuy", (client, msg) => void this.stalls.buy(client, msg).catch(() => undefined));
    this.handle("stallLeave", (client, msg) => void this.stalls.leave(client, msg).catch(() => undefined));
    this.handle("retire", (client, msg) => void this.family.retire(client, msg).catch(() => undefined));
    this.handle("greatHouses", (client) => void this.family.sendGreatHouses(client).catch(() => undefined));
    this.handle("calendar", (client) => this.events.send(client));
    this.handle("festivalGift", (client) => void this.events.gift(client).catch(() => undefined));
    this.handle("emote", (client, msg) => void this.cosmetics.emote(client, msg.id).catch(() => undefined));
    this.handle("adReward", (client) => void this.cosmetics.adReward(client).catch(() => undefined));
    this.handle("cosmetics", (client) => void this.cosmetics.send(client).catch(() => undefined));
    this.handle("answerChallenge", (client, msg) => void this.realm.answerChallenge(client, msg).catch(() => undefined));
    this.handle("pray", (client) => this.pray(client));
    this.handle("sit", (client, msg) => this.sit(client, msg.target));
    this.handle("stand", (client) => this.standUp(client.sessionId));
    this.handle("orderMeal", (client, msg) => void this.service?.order(client, msg).catch(() => undefined));
    this.handle("eatDish", (client, msg) => this.service?.eat(client, msg));
    this.handle("waystoneTravel", (client, msg) => void this.waystones.travel(client, msg).catch(() => undefined));
    this.handle("stableOpen", (client) => this.mounts.open(client));
    this.handle("buyMount", (client, msg) => void this.mounts.buy(client, msg).catch(() => undefined));
    this.handle("mountUp", (client, msg) => this.mounts.mountUp(client, msg));
    this.handle("mountDown", (client) => this.mounts.mountDown(client));
    this.handle("befriend", (client, msg) => void this.wildkin.befriend(client, msg).catch(() => undefined));
    this.handle("npcAsk", (client, msg) => void this.aiTalk.ask(client, msg).catch(() => undefined));
    this.handle("accuse", (client, msg) => this.notables.accuse(client, msg));
    this.handle("notableAct", (client, msg) => this.notables.act(client, msg));
    this.handle("kinJournal", (client) => this.wildkin.journal(client));
    this.handle("kinCompanion", (client, msg) => this.wildkin.setCompanion(client, msg));
    this.handle("kinRename", (client, msg) => this.wildkin.rename(client, msg));
    this.handle("kinRelease", (client, msg) => this.wildkin.release(client, msg));
    this.handle("houseBuy", (client, msg) => void this.housing.buy(client, msg).catch(() => undefined));
    this.handle("houseAccess", (client, msg) => void this.housing.access(client, msg).catch(() => undefined));
    this.handle("houseDeposit", (client, msg) => void this.housing.coins(client, msg.coins, true).catch(() => undefined));
    this.handle("houseWithdraw", (client, msg) => void this.housing.coins(client, msg.coins, false).catch(() => undefined));
    this.handle("houseAdmit", (client, msg) => this.housing.admit(client, msg));
    this.handle("houseWake", (client) => void this.housing.wake(client).catch(() => undefined));
    this.handle("houseAbandon", (client) => void this.housing.abandon(client).catch(() => undefined));
    this.handle("houseInfo", (client) => void this.housing.sendInfo(client).catch(() => undefined));
    this.handle("revive", (client, msg) => this.combat?.revive(client, msg));
    this.handle("respawn", (client) => void this.combat?.respawn(client));
    this.handle("equip", (client, msg) => this.combat?.equip(client, msg));
    this.handle("special", (client, msg) => (this.law.held(client.sessionId) ? this.reject(client, "held") : this.combat?.special(client, msg)));
    this.handle("skills", (client) => this.combat?.skillSheet(client));
    this.handle("setTitle", (client, msg) => this.combat?.setTitle(client, msg));
    this.handle("reputation", (client) => this.reps.send(client));
    this.handle("lowerSkill", (client, msg) => this.combat?.lowerSkill(client, msg));
    this.handle("inventory", (client) => void this.inventory.request(client).catch(() => undefined));
    this.handle("moveItem", (client, msg) => void this.inventory.move(client, msg).catch(() => undefined));
    this.handle("discardItem", (client, msg) => void this.inventory.discard(client, msg).catch(() => undefined));
    this.handle("repairItem", (client, msg) => void this.inventory.repair(client, msg).catch(() => undefined));
    this.handle("useItem", (client, msg) => void this.survival.useItem(client, msg).catch(() => undefined));
    this.handle("drink", (client) => this.survival.drink(client));
    this.handle("cook", (client, msg) => void this.survival.cook(client, msg).catch(() => undefined));
    this.handle("craft", (client, msg) => void this.crafting.craft(client, msg).catch(() => undefined));
    this.handle("shopOpen", (client, msg) => void this.vendors.open(client, msg).catch(() => undefined));
    this.handle("buy", (client, msg) => void this.vendors.buy(client, msg).catch(() => undefined));
    this.handle("sell", (client, msg) => void this.vendors.sell(client, msg).catch(() => undefined));
    this.handle("boardOpen", (client) => this.quests.openBoard(client));
    this.handle("questAccept", (client, msg) => this.quests.accept(client, msg));
    this.handle("questTurnIn", (client, msg) => void this.quests.turnIn(client, msg).catch(() => undefined));
    this.handle("questAbandon", (client, msg) => this.quests.abandon(client, msg));
    this.handle("questTrack", (client, msg) => this.guide.track(client, msg));
    this.handle("sagaSkip", (client) => this.saga.skip(client));
    this.handle("furniturePlace", (client, msg) => void this.home.place(client, msg).catch(() => undefined));
    this.handle("furniturePickup", (client, msg) => void this.home.pickup(client, msg).catch(() => undefined));
    this.handle("chestOpen", (client) => void this.home.openChest(client).catch(() => undefined));
    this.handle("chestPut", (client, msg) => void this.home.chest(client, msg, true).catch(() => undefined));
    this.handle("chestTake", (client, msg) => void this.home.chest(client, msg, false).catch(() => undefined));
    this.handle("questLog", (client) => this.quests.sendLog(client.sessionId));
    this.handle("plotRent", (client, msg) => void this.farming.rent(client, msg).catch(() => undefined));
    this.handle("plant", (client, msg) => void this.farming.plant(client, msg).catch(() => undefined));
    this.handle("water", (client, msg) => void this.farming.water(client, msg).catch(() => undefined));
    this.handle("harvest", (client, msg) => void this.farming.harvest(client, msg).catch(() => undefined));
    this.handle("marketOpen", (client) => void this.market.open(client).catch(() => undefined));
    this.handle("marketList", (client, msg) => void this.market.list(client, msg).catch(() => undefined));
    this.handle("marketBuy", (client, msg) => void this.market.buy(client, msg).catch(() => undefined));
    this.handle("marketCancel", (client, msg) => void this.market.cancelListing(client, msg).catch(() => undefined));
    this.handle("orderPost", (client, msg) => void this.market.post(client, msg).catch(() => undefined));
    this.handle("orderFill", (client, msg) => void this.market.fill(client, msg).catch(() => undefined));
    this.handle("orderCancel", (client, msg) => void this.market.cancelOrder(client, msg).catch(() => undefined));
    this.handle("parcelCollect", (client) => void this.market.collect(client).catch(() => undefined));
    this.handle("tradeInvite", (client, msg) => this.market.invite(client, msg));
    this.handle("tradeRespond", (client, msg) => this.market.respond(client, msg));
    this.handle("tradeOffer", (client, msg) => void this.market.offer(client, msg).catch(() => undefined));
    this.handle("tradeAccept", (client) => void this.market.accept(client).catch(() => undefined));
    this.handle("tradeCancel", (client) => this.market.cancel(client));
    this.handle("jobStart", (client, msg) => void this.jobs.start(client, msg).catch(() => undefined));
    this.handle("jobAnswer", (client, msg) => this.jobs.answer(client, msg));
    this.handle("jobQuit", (client) => this.jobs.quit(client));

    this.handle("ping", (client, msg) => {
      client.send("pong", { n: msg.n });
    });

    this.handle("input", (client, msg) => {
      const queue = this.queues.get(client.sessionId);
      if (!queue) return;
      if (msg.seq <= (this.lastSeq.get(client.sessionId) ?? 0)) return this.reject(client, "old input");
      this.lastSeq.set(client.sessionId, msg.seq);
      if (queue.length >= MAX_QUEUED_INPUTS) return; // too fast: dropped
      queue.push(msg);
    });

    this.handle("chat", (client, msg) => this.social.chat(client, msg));
    this.handle("block", (client, msg) => void this.social.block(client, msg));
    this.handle("unblock", (client, msg) => void this.social.unblock(client, msg));
    this.handle("report", (client, msg) => void this.social.report(client, msg));
    this.handle("partyInvite", (client, msg) => this.social.partyInvite(client, msg));
    this.handle("partyRespond", (client, msg) => this.social.partyRespond(client, msg));
    this.handle("partyLeave", (client) => this.social.partyLeave(client));
    // Party voice, adults only (task 5.4): the server only passes set-up notes, never audio.
    this.handle("voiceJoin", (client) => void this.social.voiceJoin(client).catch(() => undefined));
    this.handle("voiceLeave", (client) => this.social.voiceLeave(client));
    this.handle("voiceSignal", (client, msg) => this.social.voiceSignal(client, msg));
    this.handle("interact", (client, msg) => {
      if (this.npcs?.has(msg.target)) void this.npcs.talk(client, msg.target);
      else if (msg.target.startsWith("stall_") && stallDef(msg.target.slice(6))) void this.stalls.open(client, { stall: msg.target.slice(6) as StallId }).catch(() => undefined);
      else if (msg.target.startsWith("weapon_rack")) this.combat?.openRack(client, msg.target);
      else if (msg.target.startsWith("anvil")) client.send("openCraft", { station: "anvil" });
      else if (msg.target === "guild_chest") void this.guildHall.openChest(client).catch(() => undefined);
      else if (msg.target.startsWith("gh_")) {
        // A guild hall station: only if the hall has that upgrade and you're beside it.
        const p = this.state.players.get(client.sessionId);
        const station = msg.target.slice(3);
        if (p && this.guildHall.stationNear(p, client.sessionId, station, STATION_RANGE)) client.send("openCraft", { station });
        else this.reject(client, "too far");
      }
      else if (this.crafting.stationOf(msg.target)) client.send("openCraft", { station: this.crafting.stationOf(msg.target) });
      else if (this.quests.isBoard(msg.target)) this.quests.openBoard(client);
      else if (this.farming.isPlot(msg.target)) client.send("openPlot", { plot: msg.target });
      else if (this.market.isPost(msg.target)) void this.market.open(client).catch(() => undefined);
      else if (this.crafting.isNode(msg.target)) this.crafting.gather(client, msg.target);
      else if (this.crafting.isFishingSpot(msg.target)) this.crafting.fish(client, msg.target);
      else if (this.isFire(client, msg.target)) client.send("openCraft", { station: "fire" });
      else if (this.chests.isChest(client.sessionId, msg.target)) void this.chests.open(client, msg.target).catch(() => undefined);
      else void this.inn.useRoom(client, msg.target);
    });
    this.handle("requestSong", (client, msg) => void this.npcs?.requestSong(client, msg));
    this.handle("rentRoom", (client) => void this.inn.rentRoom(client));
    this.handle("rest", (client, msg) => void this.inn.rest(client, msg));
    this.handle("chest", (client, msg) => void this.inn.chest(client, msg));

    // Any message type we don't know about is refused.
    this.onMessage("*", (client, type) => {
      this.reject(client, `unknown message type: ${String(type).slice(0, 32)}`);
    });

    this.setSimulationInterval(() => this.tick(), 1000 / TICK_RATE);
    // Share the server clock once a second (clients run the world clock from it).
    this.clock.setInterval(() => {
      this.state.serverMs = Date.now();
      const valley = this.weather.update();
      if (this.peakWeather.update() || valley) this.publishWeather();
    }, 1000);
  }

  /** Only players with a valid device token (from the account API) may enter. */
  override async onAuth(_client: Client, options: unknown): Promise<Account> {
    const token = (options as { token?: unknown } | null)?.token;
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{20,100}$/.test(token)) throw new ServerError(401, "unknown_token");
    const account = await getAccountStore().byToken(token);
    if (!account) throw new ServerError(401, "unknown_token");
    if (ageGroup(account.dob) === "child") throw new ServerError(403, "too_young");
    return account;
  }

  /** Is this player standing near an NPC? (Pardons at the chapel, task 3.6a.) */
  private nearNpcSid(sid: string, npc: string): boolean {
    const client = this.clients.find((c) => c.sessionId === sid);
    return !!client && !!this.npcs?.isNear(client, npc);
  }

  /** Who is sitting or lying where (seat key → so two people never share one chair). */
  private readonly seated = new Map<string, { key: string; target: string; pose: Pose; hp: number }>();
  /** Table service at the inns (owner request). */
  private service: TableService | null = null;

  /**
   * Sit on a chair, stool or pew, lie on a bed, or sit by a campfire (owner request). The client
   * names the seat; the server checks it exists on your map, is close, and is free, then puts you on it.
   */
  private sit(client: Client, target: string) {
    const sid = client.sessionId;
    const p = this.state.players.get(sid);
    const map = p && this.maps[p.map];
    if (!p || !map) return;
    if (this.law.held(sid)) return this.reject(client, "held");
    const point = map.points.find((pt) => pt.name === target) ?? this.home.seatPoint(sid, p.map, target);
    const camp = this.state.camps.get(target);
    let pose: Pose;
    let spot: { x: number; y: number; faceX: number; faceY: number };
    let key: string;
    if (point && (SEAT_TYPES as readonly string[]).includes(point.type)) {
      if (Math.hypot(point.x - p.x, point.y - p.y) > SIT_RANGE) return this.reject(client, "too far");
      const s = seatSpot(point.type, point.x, point.y);
      pose = point.type === "bed" ? "lying" : "sitting";
      spot = { x: s.x, y: s.y, faceX: 0, faceY: s.faceY };
      key = `${this.whereOf(sid, p.map)}:${target}`;
      for (const [other, seat] of this.seated) if (other !== sid && seat.key === key) return this.reject(client, "seat taken");
    } else {
      const fire = point?.type === "campfire" ? point : camp && camp.map === p.map ? { x: camp.x + 8, y: camp.y + 14 } : undefined;
      if (!fire) return this.reject(client, "no seat");
      const d = Math.hypot(fire.x - p.x, fire.y - p.y);
      if (d > FIRE_SIT_RANGE) return this.reject(client, "too far");
      pose = "sittingFire";
      spot = { x: p.x, y: p.y, faceX: d ? Math.round(((fire.x - p.x) / d) * 100) : 0, faceY: d ? Math.round(((fire.y - p.y) / d) * 100) : 100 };
      key = `${sid}:fire`; // any number can sit round a fire
    }
    if (!this.combat?.perform(sid, pose, 350)) return this.reject(client, "busy");
    Object.assign(p, { x: spot.x, y: spot.y, faceX: spot.faceX, faceY: spot.faceY });
    this.queues.set(sid, []);
    this.seated.set(sid, { key, target, pose, hp: p.hp });
  }

  private standUp(sid: string) {
    if (!this.seated.delete(sid)) return;
    this.combat?.clearPose(sid);
  }

  /** Once a second: resting mends a little; getting hit or doing anything else stands you up. */
  private restSeated() {
    for (const [sid, seat] of [...this.seated]) {
      const p = this.state.players.get(sid);
      if (!p || !isPose(p.action) || p.action !== seat.pose) {
        this.seated.delete(sid);
        continue;
      }
      if (p.hp < seat.hp) {
        this.standUp(sid);
        continue;
      }
      const r = POSE_REST[seat.pose];
      this.combat?.restore(sid, r.hp, r.stamina);
      seat.hp = p.hp;
    }
  }

  /** Last blessing per account (task 3.6a): once every BLESSING_COOLDOWN_MS, even across log-ins. */
  private readonly blessedAt = new Map<string, number>();

  /** Kneel before the priestess: health and stamina back, a little favour with the Church. */
  private pray(client: Client) {
    const sid = client.sessionId;
    if (!this.npcs?.isNear(client, "priestess")) return this.reject(client, "too far");
    if (this.law.held(sid)) return this.reject(client, "held");
    const account = this.accountBySession.get(sid);
    if (!account) return;
    const now = Date.now();
    if (now - (this.blessedAt.get(account.id) ?? 0) < BLESSING_COOLDOWN_MS) return this.reject(client, "already blessed");
    if (!this.combat?.perform(sid, "praying", 2200, now)) return this.reject(client, "busy");
    this.blessedAt.set(account.id, now);
    this.combat.restore(sid, 9999, 9999);
    this.reps.deed(sid, "prayer");
    const p = this.state.players.get(sid);
    if (p) this.notifyNear(p.map, p.x, p.y, "blessed", { id: sid });
  }

  override async onJoin(client: Client, _options: unknown, account: Account) {
    this.joinCounter += 1;
    // Same account joining again (another tab, device, or a page reload): the newer one wins.
    const previous = this.sessionsByAccount.get(account.id);
    if (previous) {
      const waiting = this.waitingReconnect.get(previous);
      if (waiting) waiting.reject(new Error("joined again")); // its character leaves now, not in 30s
      else this.clients.find((c) => c.sessionId === previous)?.leave(4001, "signed in elsewhere");
    }
    this.sessionsByAccount.set(account.id, client.sessionId);
    this.accountBySession.set(client.sessionId, account);
    void getAccountStore().touch(account.id);
    const player = new PlayerState();
    player.name = account.name || `Traveller ${this.joinCounter}`;
    Object.assign(player, storedAppearance(account) ?? DEFAULT_APPEARANCE);
    player.colour = (this.joinCounter - 1) % COLOUR_COUNT;
    // Wake in your rented bed, or arrive inside the Crossroads Inn at a spawn point.
    const spawns = this.map.points.filter((p) => p.type === "spawn");
    const spot = (await this.inn.wakePoint(account)) ?? spawns[(this.joinCounter - 1) % Math.max(1, spawns.length)];
    player.map = START_MAP;
    player.x = spot?.x ?? this.map.pixelWidth / 2;
    player.y = spot?.y ?? this.map.pixelHeight / 2;
    player.pid = await this.social.add(client, account, player.name);
    this.state.players.set(client.sessionId, player);
    this.combat?.addPlayer(client.sessionId, player);
    // Back where you logged out, holding the practice weapon you had (jail, below, still wins).
    const last = this.lastPlaceOf(await getAccountStore().lastPlace(account.id).catch(() => ""));
    if (last?.weapon) this.combat?.lendWeapon(client.sessionId, last.weapon);
    // Logged out by your rented bed: you wake in it (as before). Anywhere else: right where you were.
    const nearBed = !!spot && last?.spot?.map === START_MAP && Math.hypot(last.spot.x - spot.x, last.spot.y - spot.y) <= 48 && spot.type === "inn_room";
    if (last?.spot && !nearBed) this.place(client.sessionId, player, last.spot.map, last.spot.x, last.spot.y, null);
    // Reputation first: a title you wear may come from it. Then the law (jail on return).
    await this.reps.join(client.sessionId);
    await this.law.join(client.sessionId);
    await this.guilds.join(client.sessionId);
    await this.guildHall.load(this.guilds.guildOf(client.sessionId)).catch(() => undefined);
    await this.romance.load(client.sessionId).catch(() => undefined);
    await this.bonds.load(client.sessionId).catch(() => undefined);
    await this.family.load(client.sessionId).catch(() => undefined);
    this.realm.join(client.sessionId);
    this.stalls.join(client);
    await this.waystones.join(client.sessionId);
    await this.mounts.join(client.sessionId);
    this.wildkin.join(client.sessionId);
    this.home.join(client.sessionId);
    const saved = await getAccountStore().skills(account.id);
    this.combat?.loadSkills(client.sessionId, saved.xp, saved.title);
    await this.inventory.join(client.sessionId);
    await this.survival.join(client.sessionId);
    await this.quests.join(client.sessionId);
    this.saga.join(client.sessionId);
    // The client sets up its combat handlers right after joining: tell it about its weapon then.
    this.clock.setTimeout(() => this.combat?.sendWeapon(client.sessionId), 1000);
    this.queues.set(client.sessionId, []);
    this.lastSeq.set(client.sessionId, 0);
    this.state.playerCount = this.state.players.size;
    this.refreshView(client, true);
    // Everyone nearby sees the newcomer at once (not at the next view update).
    for (const other of this.clients) if (other !== client) this.refreshView(other);
    await this.inn.sendWallet(client);
    this.events.send(client);
    await this.cosmetics.send(client);
  }

  /** Connection dropped (phone locked, network blip): keep the character for a while so the player can reconnect. */
  override onDrop(client: Client) {
    this.queues.set(client.sessionId, []); // stand still while away
    const waiting = this.allowReconnection(client, RECONNECT_SECONDS);
    this.waitingReconnect.set(client.sessionId, waiting);
    waiting.then(
      () => this.waitingReconnect.delete(client.sessionId),
      () => this.waitingReconnect.delete(client.sessionId),
    );
  }

  /** Back after a drop: same character, same place. Re-attach chat/party and resend private info. */
  override async onReconnect(client: Client) {
    this.social.rebind(client);
    this.refreshView(client, true);
    await this.inn.sendWallet(client);
    this.quests.sendLog(client.sessionId);
  }

  override onLeave(client: Client) {
    const account = this.accountBySession.get(client.sessionId);
    this.accountBySession.delete(client.sessionId);
    if (account && this.sessionsByAccount.get(account.id) === client.sessionId) {
      this.sessionsByAccount.delete(account.id);
      this.cosmetics.forget(account.id);
    }
    this.social.remove(client.sessionId);
    this.guilds.leave(client.sessionId);
    this.housing.leave(client.sessionId);
    this.seated.delete(client.sessionId);
    this.waystones.leave(client.sessionId);
    void this.wildkin.leave(client.sessionId).finally(() => this.mounts.leave(client.sessionId));
    this.guide.leave(client.sessionId);
    this.inventory.forget(client.sessionId);
    this.home.leave(client.sessionId);
    this.guildHall.leave(client.sessionId);
    this.romance.leave(client.sessionId);
    this.bonds.leave(client.sessionId);
    this.family.leave(client.sessionId);
    this.realm.leave(client.sessionId);
    const retired = this.retired.delete(client.sessionId);
    if (account && !retired) void this.saveSkillsOf(client.sessionId, account.id);
    const here = this.state.players.get(client.sessionId);
    if (account && here) {
      const place = { map: here.map, x: Math.round(here.x), y: Math.round(here.y), weapon: this.combat?.borrowedWeapon(client.sessionId) ?? "" };
      void getAccountStore().saveLastPlace(account.id, JSON.stringify(place)).catch(() => undefined);
    }
    if (account) void this.inventory.saveWear(client.sessionId, account.id).catch(() => undefined);
    this.crafting.cancel(client.sessionId);
    this.market.leave(client.sessionId);
    this.jobs.leave(client.sessionId);
    const law = this.law.leave(client.sessionId);
    if (account && law) void getAccountStore().saveLaw(account.id, law).catch(() => undefined);
    const rep = this.reps.leave(client.sessionId);
    if (account && rep && !retired) void getAccountStore().saveReputation(account.id, rep).catch(() => undefined);
    this.saga.leave(client.sessionId);
    const journal = this.quests.leave(client.sessionId);
    if (account && journal) void getAccountStore().saveJournal(account.id, journal).catch(() => undefined);
    const needs = this.survival.leave(client.sessionId);
    if (account && needs && !retired) void getAccountStore().saveNeeds(account.id, needs).catch(() => undefined);
    this.combat?.removePlayer(client.sessionId);
    this.state.players.delete(client.sessionId);
    this.queues.delete(client.sessionId);
    this.moveBudget.delete(client.sessionId);
    this.lastSeq.delete(client.sessionId);
    this.forgetAsks(client.sessionId);
    this.state.playerCount = this.state.players.size;
  }

  /** Advance the world one tick: apply at most one queued input per player; NPCs go about their day. */
  tick() {
    if (this.tickCount % (TICK_RATE * 5) === 0) void this.events.tick().catch(() => undefined);
    const now = Date.now();
    this.npcs?.update(1 / TICK_RATE);
    // The story counts what you just did (play-test bug: taking a weapon from the rack never
    // counted, because the brief "equip" action had ended in the fight update before it was seen).
    this.saga.watch();
    this.combat?.update(now, 1 / TICK_RATE);
    this.saga.watch();
    this.survival.update(now);
    this.crafting.update(now);
    this.state.players.forEach((player, sessionId) => {
      // Late clumps of steps (slow connections) are caught up on, a few per tick, never faster
      // than one step per tick over time.
      const queue = this.queues.get(sessionId);
      let budget = Math.min(MOVE_BURST, (this.moveBudget.get(sessionId) ?? 0) + 1);
      // (Going through a door empties the queue: stop there.)
      while (budget >= 1 && queue && queue.length > 0 && this.queues.get(sessionId) === queue) {
        budget -= 1;
        this.step(sessionId, player, queue.shift()!, now);
      }
      this.moveBudget.set(sessionId, budget);
    });
    this.tickCount += 1;
    if (this.tickCount % VIEW_EVERY_TICKS === 0) for (const client of this.clients) this.refreshView(client);
  }

  /** Apply one movement step (the server decides where it really takes you). */
  private step(sessionId: string, player: PlayerState, input: PendingInput, now: number) {
    {
      // Any step gets you up off a chair or out of bed.
      if ((input.x !== 0 || input.y !== 0) && this.seated.has(sessionId)) this.standUp(sessionId);
      // Downed, stunned, rolling or mid-swing: the step is used up but you don't walk.
      if ((this.combat && !this.combat.canMove(sessionId, now)) || this.law.held(sessionId)) {
        player.ack = input.seq;
        return;
      }
      const map = this.maps[player.map] ?? this.map;
      // Hungry, parched or freezing: shorter steps; riding: longer (the owner's client predicts the same).
      const speed = this.survival.speed(sessionId) * (this.combat?.moveFactor(sessionId, now) ?? 1);
      const before = { x: player.x, y: player.y };
      const next = applyScaledInput(player, input, speed, this.home.gridFor(sessionId, player.map) ?? map.grid);
      player.x = next.x;
      player.y = next.y;
      player.ack = input.seq;
      if (player.mount) this.mounts.rode(sessionId, Math.hypot(next.x - before.x, next.y - before.y));
      // Stepped into a doorway: the server moves you to the other map (the client never picks).
      const door = doorAt(map, player.x, player.y);
      if (door) {
        // Ward and house doors are decided by who owns the house and who may come in.
        const dest = this.guildHall.door(sessionId, player.map, door.name) ?? this.housing.door(sessionId, player.map, door.name) ?? { map: door.to, spot: door.spot };
        this.travel(sessionId, player, dest.map, dest.spot);
      }
    }
  }

  /** Send an event to every client that can see (x, y) on that map. */
  private notifyNear(map: string, x: number, y: number, type: string, msg: unknown) {
    // Inside houses only the same house hears it (events name who did them; no name, nobody).
    const from = map === HOUSE_MAP ? this.housing.instance(String((msg as { id?: unknown } | null)?.id ?? "")) : undefined;
    for (const c of this.clients) {
      const p = this.state.players.get(c.sessionId);
      if (map === HOUSE_MAP && (from === undefined || this.housing.instance(c.sessionId) !== from)) continue;
      if (p && p.map === map && Math.hypot(p.x - x, p.y - y) <= VIEW_RANGE_LEAVE) c.send(type, msg);
    }
  }

  /** After falling: wake at your camp (if its fire still burns), your rented bed, or the inn's hall. */
  private async wakeUp(sessionId: string) {
    const player = this.state.players.get(sessionId);
    const account = this.accountBySession.get(sessionId);
    if (!player) return;
    const camp = account ? this.survival.campSpot(account.id) : null;
    if (camp) return this.place(sessionId, player, camp.map, camp.x, camp.y, null);
    // Last slept in your own bed at home: wake there (unless the house is locked up or gone).
    const rest = account ? (await getAccountStore().wallet(account.id)).restPoint : null;
    if (rest === HOME_SPAWN && this.housing.goHome(sessionId) === "ok") return;
    const bed = account ? await this.inn.wakePoint(account) : undefined;
    const spawns = this.map.points.filter((p) => p.type === "spawn");
    const spot = bed ?? spawns[Math.floor(Math.random() * spawns.length)];
    if (spot) this.travel(sessionId, player, START_MAP, spot.name, null);
  }

  /**
   * Task 5.1: a world boss woke or fell. Everyone online hears it; its fall goes to the Herald
   * with the heroes' names (minors are never named publicly — the Herald takes care of that).
   */
  private worldBoss(event: "awake" | "slain", name: string, map: string, heroes: string[]) {
    const where = MAP_TITLES[map as WorldMapName] ?? map;
    const players = heroes.map((sid) => ({ sid, p: this.state.players.get(sid), a: this.accountBySession.get(sid) })).filter((h) => h.p && h.a);
    this.broadcast("worldBoss", { event, name, map, where, heroes: players.map((h) => h.p!.name).slice(0, 12) });
    if (event !== "slain") return;
    const subjects = players.slice(0, 6).map((h) => ({ name: h.p!.name, dob: h.a!.dob }));
    void news().post("boss", subjects, (...names) => `🐉 ${name} has fallen in ${where}!${names.length ? ` Heroes of the realm: ${names.join(", ")}${players.length > 6 ? ` and ${players.length - 6} more` : ""}.` : ""}`);
    for (const h of players) this.reps.apply(h.sid, { fame: WORLD_BOSS_FAME }, `slew ${name}`);
  }

  /** Copy the weather into the shared state (everyone sees the same sky). */
  publishWeather() {
    this.state.weather = this.weather.kind;
    this.state.weatherPrev = this.weather.previous;
    this.state.weatherSince = this.weather.since;
    this.state.peakWeather = this.peakWeather.kind;
    this.state.peakWeatherPrev = this.peakWeather.previous;
    this.state.peakWeatherSince = this.peakWeather.since;
  }

  /** The weather over a map: the valley's, or the mountains' own. */
  weatherAt(map?: string): WeatherSystem {
    return map && SNOWY_MAPS.includes(map) ? this.peakWeather : this.weather;
  }

  /**
   * Where you logged out, if it's still a fair place to come back to: a real map (not a house
   * instance), standing room, and not knocked down mid-fight (the server saved it, never the client).
   */
  private lastPlaceOf(raw: string): { spot?: { map: string; x: number; y: number }; weapon?: string } | null {
    if (!raw) return null;
    let v: unknown;
    try {
      v = JSON.parse(raw);
    } catch {
      return null;
    }
    const o = v as { map?: unknown; x?: unknown; y?: unknown; weapon?: unknown };
    const weapon = typeof o.weapon === "string" ? o.weapon : "";
    const map = typeof o.map === "string" ? this.ensureMap(o.map) : undefined;
    const x = Number(o.x);
    const y = Number(o.y);
    const ok = !!map && o.map !== HOUSE_MAP && o.map !== GUILD_HALL_MAP && Number.isFinite(x) && Number.isFinite(y) && x > 0 && y > 0 && x < map.pixelWidth && y < map.pixelHeight && !feetBlocked(map.grid, x, y);
    return { weapon, spot: ok ? { map: o.map as string, x, y } : undefined };
  }

  /** Which copy of a map someone is in (houses and guild halls are private copies). */
  private whereOf(sid: string, map: string): string {
    return map === GUILD_HALL_MAP ? this.guildHall.where(sid, map) : this.housing.where(sid, map);
  }

  /** Move a player to an arrival point on another map (through a door). */
  /**
   * A generated region or dungeon floor (docs/WORLDS_AND_KINGDOMS.md) is built the first time
   * someone goes there: its collision, gathering spots, monsters and Wildkin join the world.
   */
  ensureMap(mapName: string): GameMap | undefined {
    const have = this.maps[mapName];
    if (have || !isGeneratedMap(mapName)) return have;
    let map: GameMap;
    try {
      map = loadMap(mapName);
    } catch {
      return undefined;
    }
    this.maps[mapName] = map;
    const made = worldMap(mapName);
    if (made) {
      const biome = made.kind === "dungeon" ? "dungeon" : made.biome;
      this.combat?.addSpawns(monsterSpawnsFor(mapName, map, biome, made.danger));
      if (made.kind === "region") this.wildkin.addSpawns(kinSpawnsFor(mapName, map, made.biome));
    }
    this.crafting.addMap(mapName, map);
    // A kingdom's capital: its townsfolk, steward and merchant move in.
    const region = /^r_(-?\d+)_(-?\d+)$/.exec(mapName);
    const capital = region ? capitalAt(Number(region[1]), Number(region[2])) : null;
    if (capital && capital !== "vale") {
      const folk = capitalTownsfolk(mapName, map, capital);
      this.npcs?.addTownsfolk(mapName, map, folk);
      for (const p of folk) this.society.register(p.def, capital);
      // And the families who live in its homes.
      const pop = this.registerPopulation(mapName, map);
      if (pop) this.npcs?.addTownsfolk(mapName, map, pop.villagers);
    }
    // Notable figures who belong there arrive (a capital's cutpurse and acolyte, the lost queen).
    this.notables.mapLoaded(mapName);
    return map;
  }

  /** The towns' households (world/population.ts), by map: who they are, and their ties in the society. */
  private readonly populations = new Map<string, TownPopulation>();

  private registerPopulation(mapName: string, map: GameMap): TownPopulation | null {
    if (this.populations.has(mapName)) return this.populations.get(mapName)!;
    const pop = townPopulation(mapName, map);
    if (!pop) return null;
    for (const v of pop.villagers) this.society.register(v.def, pop.kingdom, pop.town, { years: v.years, family: v.family, child: v.role === "child", elder: v.role === "elder" });
    this.society.registerFamily(pop.villagers.map((v) => ({ id: v.def.id, kin: v.kin })));
    this.populations.set(mapName, pop);
    return pop;
  }

  private travel(sessionId: string, player: PlayerState, mapName: string, spotName: string, sound: string | null = "doorOpen") {
    const target = this.ensureMap(mapName);
    const spot = target?.points.find((p) => p.name === spotName);
    if (!target || !spot) return; // a broken door goes nowhere
    this.place(sessionId, player, mapName, spot.x, spot.y, sound);
  }

  /** Put a player at (x, y) on a map (doors, waking up). */
  private place(sessionId: string, player: PlayerState, mapName: string, x: number, y: number, sound: string | null) {
    const spot = { x, y };
    player.map = mapName;
    player.x = spot.x;
    player.y = spot.y;
    this.queues.set(sessionId, []); // inputs typed on the old map are dropped
    this.combat?.onTravel(sessionId);
    this.crafting.cancel(sessionId);
    this.housing.arrived(sessionId, mapName);
    this.guildHall.arrived(sessionId, mapName);
    this.standUp(sessionId);
    const client = this.clients.find((c) => c.sessionId === sessionId);
    if (client) {
      client.send("travel", { map: mapName, x: spot.x, y: spot.y, ack: player.ack });
      if (sound) client.send("sound", { name: sound });
      // Same view object: the people left behind are removed from this client (a new view wouldn't).
      this.refreshView(client);
    }
  }

  /**
   * Interest management: this client sees itself, plus players and NPCs on the
   * same map within view range (they stay until a bit further, so nothing flickers).
   */
  private refreshView(client: Client, fresh = false) {
    const me = this.state.players.get(client.sessionId);
    if (!me) return;
    if (fresh || !client.view) client.view = new StateView();
    const view = client.view;
    // Fog and storms shorten sight outdoors: you really can't see (or be seen) as far.
    const sight = isIndoorMap(me.map) ? 1 : this.weatherAt(me.map).effects.sight;
    const sees = (o: { x: number; y: number; map: string }) => {
      if (o.map !== me.map) return false;
      const d = Math.hypot(o.x - me.x, o.y - me.y);
      return view.has(o as never) ? d <= VIEW_RANGE_LEAVE * sight : d <= VIEW_RANGE * sight;
    };
    const apply = (o: PlayerState | NpcState | MobState | WildKinState | CampState | NodeState | DishState | FurnitureState, visible: boolean) => {
      if (visible && !view.has(o)) view.add(o);
      else if (!visible && view.has(o)) view.remove(o);
    };
    // Players in a house interior only see the others in the same house.
    const here = this.whereOf(client.sessionId, me.map);
    this.state.players.forEach((p, sid) => apply(p, p === me || (sees(p) && this.whereOf(sid, p.map) === here)));
    // Villagers indoors for the night are out of sight.
    this.state.npcs.forEach((n) => apply(n, sees(n) && n.activity !== "home"));
    this.state.mobs.forEach((m) => apply(m, sees(m) && (this.combat?.mobVisible(m) ?? true)));
    this.state.wildkin.forEach((k) => apply(k, sees(k)));
    this.state.camps.forEach((c) => apply(c, sees(c)));
    this.state.nodes.forEach((n) => apply(n, sees(n)));
    this.state.plots.forEach((n) => apply(n, sees(n)));
    this.state.dishes.forEach((d) => apply(d, sees(d)));
    this.state.furniture.forEach((f) => apply(f, f.map === me.map && `${f.map}#${f.inst}` === here));
  }

  /** The room is closing (server restart): save what changed. */
  override async onDispose() {
    await this.wildkin.saveAll();
    await this.saveSkills();
    await this.saveNeeds();
    await this.quests.saveDirty();
    await this.farming.saveDirty();
    await this.society.save();
    await this.notables.save();
  }

  /** Save everyone's hunger, thirst and warmth. */
  async saveNeeds() {
    for (const [sid, n] of this.survival.all()) {
      const account = this.accountBySession.get(sid);
      if (account) await getAccountStore().saveNeeds(account.id, n).catch(() => undefined);
    }
  }

  /** Save skill practice (and gear wear) for everyone whose skills changed since the last save. */
  async saveSkills() {
    for (const sid of [...this.wearDirty]) {
      this.wearDirty.delete(sid);
      await this.inventory.saveWear(sid).catch(() => undefined);
    }
    const sids = [...this.skillsDirty];
    for (const sid of sids) {
      const account = this.accountBySession.get(sid);
      if (account) await this.saveSkillsOf(sid, account.id);
    }
  }

  private async saveSkillsOf(sid: string, accountId: string) {
    if (!this.skillsDirty.has(sid)) return;
    const xp = this.combat?.skillsOf(sid);
    this.skillsDirty.delete(sid);
    if (xp) await getAccountStore().saveSkills(accountId, { ...xp } as Record<string, number>).catch(() => this.skillsDirty.add(sid));
  }

  /** Sessions whose character just passed on (task 4.4): they're leaving; nothing more is done or saved for them. */
  private readonly retired = new Set<string>();

  /**
   * Task 4.4: pass the line on. Everything the old character has in memory is saved first, then
   * one store transaction rewrites the account as the heir; the session then closes (nothing
   * of the old character is saved over it) and the player comes back as the heir.
   */
  private async retireCharacter(sid: string, input: { childId: string; name: string; title: string }) {
    const account = this.accountBySession.get(sid);
    const client = this.clients.find((c) => c.sessionId === sid);
    if (!account || !client || this.retired.has(sid)) return;
    const oldName = this.state.players.get(sid)?.name || account.name;
    await this.saveSkillsOf(sid, account.id);
    await getAccountStore().saveReputation(account.id, JSON.stringify(this.reps.of(sid))).catch(() => undefined);
    const r = await getAccountStore().retire(account.id, { ...input, now: Date.now() }, LEGACY_MIN_MS);
    if (!r.ok) return this.reject(client, r.why);
    this.retired.add(sid);
    void treasury().income(r.tax, "inherit", account.id).catch(() => undefined);
    await this.realm.inherit(account.id, oldName, r.heir).catch(() => undefined);
    const fam = parseFamily(r.set.family);
    const line = fam.name ? `the ${fam.name} line` : "the family line";
    void news().post("family", [{ name: oldName, dob: account.dob }, { name: r.heir, dob: account.dob }], (o, h) => `🕯️ ${o} has passed on ${line} after ${Math.max(1, Math.round((r.ancestor.to - r.ancestor.from) / 86_400_000))} days. ${h} carries it on — generation ${fam.line.length + 1}.`);
    client.send("legacy", { from: oldName, to: r.heir, family: fam.name, gen: fam.line.length + 1, look: JSON.parse(r.set.appearance), oldLook: r.ancestor.look, tax: r.tax });
    const p = this.state.players.get(sid);
    if (p) this.notifyNear(p.map, p.x, p.y, "passing", { id: sid });
    this.clock.setTimeout(() => client.leave(4002, "passed on"), 1500);
  }

  /** Register a handler that only ever sees messages that passed the shared Zod schema. */
  private handle<T extends ClientMessageType>(type: T, fn: (client: Client, msg: ClientMessage<T>) => void) {
    this.onMessage(type, (client, payload: unknown) => {
      if (this.retired.has(client.sessionId)) return;
      const parsed = parseClientMessage(type, payload);
      if (!parsed.ok) return this.reject(client, parsed.reason);
      const run = () => fn(client, parsed.data as ClientMessage<T>);
      const gap = REQUEST_GAP_MS[type];
      if (gap) this.throttled(client.sessionId, type, gap, run);
      else run();
    });
  }

  /**
   * "Show me" requests that read the database (bag, shop, skills, quests) are answered at most
   * once per gap per player: extra asks inside the gap fold into one answer at the gap's end,
   * so spamming them can't hammer the database but the screen still ends up up to date.
   */
  private readonly lastAsk = new Map<string, number>();
  private readonly pendingAsk = new Map<string, ReturnType<typeof setTimeout>>();
  private throttled(sid: string, type: string, gap: number, run: () => void) {
    const key = `${sid}:${type}`;
    if (this.pendingAsk.has(key)) return;
    const wait = (this.lastAsk.get(key) ?? 0) + gap - Date.now();
    const go = () => {
      this.pendingAsk.delete(key);
      if (!this.state.players.has(sid)) return;
      this.lastAsk.set(key, Date.now());
      run();
    };
    if (wait <= 0) go();
    else this.pendingAsk.set(key, setTimeout(go, wait));
  }

  private forgetAsks(sid: string) {
    for (const [key, timer] of this.pendingAsk) {
      if (!key.startsWith(`${sid}:`)) continue;
      clearTimeout(timer);
      this.pendingAsk.delete(key);
    }
    for (const key of this.lastAsk.keys()) if (key.startsWith(`${sid}:`)) this.lastAsk.delete(key);
  }

  /** A fire you can cook at: a campfire point, the inn's hearth or a camp — and you're beside it. */
  private isFire(client: Client, target: string): boolean {
    const p = this.state.players.get(client.sessionId);
    if (!p) return false;
    const map = this.maps[p.map];
    const named = map?.points.some((pt) => pt.name === target && (pt.type === "campfire" || pt.name === "fireplace")) || this.state.camps.has(target);
    return !!named && this.survival.fireNear(p.map, p.x, p.y, FIRE_WARM_RANGE) !== null;
  }

  /** Tell the client its message was refused. */
  private reject(client: Client, reason: string) {
    client.send("rejected", { reason });
  }
}
