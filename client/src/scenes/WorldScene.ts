import { isGeneratedName } from "../mapSource";
import { isTouchDevice } from "../display";
import Phaser from "phaser";
import type { Room } from "@colyseus/sdk";
import {
  STALLS,
  STALL_RANGE,
  stallAt,
  type StallSign,
  Interpolator,
  MOVE_STEP_SECONDS,
  PLAYER_RADIUS,
  PLAYER_SPEED,
  Predictor,
  findPath,
  isBlockedTile,
  START_MAP,
  WEATHER_LABELS,
  SNOWY_MAPS,
  BODY_FRAMES,
  OUTFIT_FRAMES,
  LEG_FRAMES,
  HAIR_COLOUR_ORIGINS,
  CHAR_COLS,
  EMOTE_ICONS,
  type EmoteId,
  type WeatherKind,
  zoneAt,
  type Appearance,
  INTERACT_RANGE,
  BOARD_RANGE,
  MARKET_RANGE,
  WORLD_DAY_MS,
  worldTime,
  type GameMap,
  type MapZone,
  type Vec2,
  JOB_IDS,
  FACTIONS,
  type FactionId,
  type JobId,
  GUILD_BANNER_COLOURS,
  GUILD_CHEST_RANGE,
  GUILD_HALL_MAP,
  GUILD_UPGRADES,
  GUILD_UPGRADE_IDS,
  STATION_RANGE,
  hallStations,
  type GiftTaste,
  CREST_COLOURS, EMBLEM_ICONS, STAGE_SCALE, parseCrest, type HouseholdView,
  levelFromXp,
  type SkillId,
  KIN,
  isKinSpecies, isIndoorMap, KINGDOMS, kingdomOfMap, ITEMS } from "@talesreach/shared";
import { isAuthError, joinWorld, wakeServer } from "../net";
import { account } from "../account";
import { showAgeGate } from "../ui/ageGate";
import { showCreator } from "../ui/creator";
import { playCutscene, type CutsceneStep } from "../ui/cutscene";
import { declutterLabels } from "../labels";
import { ApiError } from "../account";
import { SocialUI } from "../ui/social";
import { DPR } from "../display";
import { Ambient } from "../ambient";
import { Lighting } from "../lighting";
import { StreamedMap } from "../worldMap";
import { WeatherView } from "../weather";
import { Hud } from "../ui/hud";
import { WORLD_ZOOM } from "../display";
import { SHEETS, loadArt } from "../art";
import { childTexture, dollBackTexture, dollKey, dollTexture } from "../doll";
import type { UIScene } from "./UIScene";
import { CharacterView, snap } from "../character";
import { audio, type AmbienceLayer, type Mood, type Surface } from "../audio";
import { CombatView, type FighterView, type MobView } from "../combatView";
import { CombatUi } from "../ui/combatUi";
import { SkillsPanel } from "../ui/skillsPanel";
import { InventoryPanel } from "../ui/inventoryPanel";
import { SurvivalView } from "../survivalView";
import { GatherView } from "../gatherView";
import { CraftPanel } from "../ui/craftPanel";
import { ShopPanel } from "../ui/shopPanel";
import { QuestPanel } from "../ui/questPanel";
import { QuestView } from "../questView";
import { FarmView } from "../farmView";
import { FarmPanel } from "../ui/farmPanel";
import { MarketPanel } from "../ui/marketPanel";
import { StallPanel } from "../ui/stallPanel";
import { TradePanel } from "../ui/tradePanel";
import { JobPanel } from "../ui/jobPanel";
import { LawPanel } from "../ui/lawPanel";
import { GuildPanel } from "../ui/guildPanel";
import { HeartsPanel } from "../ui/heartsPanel";
import { RealmPanel } from "../ui/realmPanel";
import { CalendarPanel } from "../ui/calendarPanel";
import { t } from "../i18n";
import { EmotePanel } from "../ui/emotePanel";
import { InputStepper } from "../core/inputStepper";
import { prefs, tooSlowFor3d } from "../prefs";
import type { Snapshot, SnapEntity, SnapThing, View3D } from "../three/view3d";
import { VoiceChat } from "../ui/voiceChat";
import { gameplayStart } from "../portal";
import { HousePanel } from "../ui/housePanel";
import { MealPanel } from "../ui/mealPanel";
import { Minimap } from "../ui/minimap";
import { WaystonePanel } from "../ui/waystonePanel";
import { StablePanel } from "../ui/stablePanel";
import { KinPanel } from "../ui/kinPanel";
import { AiTalkBox } from "../ui/aiTalkBox";
import { WildkinView } from "../wildkinView";
import { QuestArrow } from "../ui/questArrow";
import { FurnitureView } from "../furnitureView";
import { HomeUi } from "../ui/buildPanel";
import { DishesView } from "../dishView";
import { legacyPlaying } from "../ui/familyTab";
import { TargetLock, type LockInfo, type LockKind } from "../targetLock";
import { float3d, takeFloats3d } from "../fx3d";
import { levelBand, isPose, questScene, seatSpot, SAGA_BY_ID, QUEST_BY_ID, type QuestMoment, FIRE_SIT_RANGE, SEAT_TYPES, SIT_RANGE, TABLE_MENUS, WAYSTONES, WAYSTONE_RANGE, type QuestTarget, type WardSign } from "@talesreach/shared";

/** Shape of the state the server sends (kept loose: the server owns it). */
interface PlayerView extends Appearance {
  name: string;
  title?: string;
  /** Wanted stars, Fame and Infamy (tasks 3.3–3.4). */
  wanted?: number;
  /** Guild tag (task 3.5). */
  guildTag?: string;
  /** Married to a villager (task 3.7a). */
  spouse?: string;
  /** Family name and crest code (task 3.7c). */
  family?: string;
  crest?: string;
  /** Rank word and office (task 4.1). */
  noble?: string;
  office?: string;
  /** Character level (sum of skill levels earned). */
  level?: number;
  fame?: number;
  infamy?: number;
  pid: string;
  colour: number;
  x: number;
  y: number;
  ack: number;
}
interface WorldView {
  serverMs: number;
  bardSong: number;
  bardSongSeq: number;
  weather: string;
  weatherPrev: string;
  weatherSince: number;
  peakWeather?: string;
  peakWeatherPrev?: string;
  peakWeatherSince?: number;
  npcs: { forEach(cb: (n: NpcView, id: string) => void): void };
  mobs?: { forEach(cb: (m: MobView, id: string) => void): void };
  players: {
    forEach(cb: (p: PlayerView & FighterView, id: string) => void): void;
    get(id: string): (PlayerView & FighterView) | undefined;
  };
}

interface NpcView {
  name: string;
  title: string;
  frame: number;
  x: number;
  y: number;
  activity: string;
}
interface NpcAvatar {
  view: CharacterView;
  label: Phaser.GameObjects.Text;
  interp: Interpolator;
  name: string;
  activity: string;
  /** Countdown to the next floating effect (music notes, zzz). */
  fx: number;
  /** Sprite frame (the 3D view takes its colours from it). */
  frame: number;
  /** Age band (shared AGE_*): children are drawn shorter (doll.ts childTexture). */
  age: number;
  /** Sitting on a bench (elders by the well). */
  sitting: boolean;
  /** Asleep in a bed near their sleeping spot (drawn lying in it, in 2D and 3D). */
  inBed: boolean;
}

interface Avatar {
  view: CharacterView;
  pid: string;
  name: string;
  /** Speech bubble over the head, if they said something recently. */
  bubble?: Phaser.GameObjects.Container;
  /** What the bubble says (the 3D view draws its own bubble). */
  said?: string;
  /** Which look the view is showing (players can change it later). */
  look: string;
  /** Title shown above the name (from skill milestones). */
  title: string;
  /** Wanted stars shown with the name (task 3.4). */
  wanted: number;
  guildTag: string;
  spouse: string;
  family: string;
  noble: string;
  /** Character level shown by the name (0 = not drawn yet). */
  level: number;
  label: Phaser.GameObjects.Text;
  interp: Interpolator;
}

/** A reputation change, as the server reports it (task 3.3). */
interface RepGain {
  changes: { id: string; name: string; delta: number; standing: string; rose: boolean; fell: boolean }[];
  fame: number;
  infamy: number;
  newTitles: { id: string; text: string }[];
}

/** Workshops you can use (task 3.2): the action button's words for each. */
const WORKSHOP_LABELS: Record<string, string> = {
  workbench: "🪚 Workbench",
  loom: "🧵 Loom",
  alchemy: "⚗️ Alchemy table",
  brewery: "🍺 Brewing barrel",
};
/** What a built guild hall station looks like (task 3.6d). */
const STATION_ICONS: Record<string, string> = { anvil: "⚒️", workbench: "🪚", loom: "🧵", alchemy: "⚗️", brewery: "🍺" };
const STEP_PX = PLAYER_SPEED * MOVE_STEP_SECONDS;
/** Draw order: map layers below characters, tree tops above, names on top of everything. */
const DEPTH = { ground: 0, walls: 1, decor: 2, furniture: 3, above: 100_000, weather: 120_000, lighting: 150_000, flash: 160_000, labels: 200_000, marker: 2.5 } as const;

/** Play-test: on a phone held sideways (short screen), 2D name tags were huge. Smaller there. */
const LABEL_SCALE = typeof window !== "undefined" && window.innerHeight <= 440 ? 0.7 : 1;

/** A villager's look as the server sent it (the same creator parts players use). */
function npcAppearance(n: { body?: number; legs?: number; outfit?: number; hairStyle?: number; hairColour?: number; beard?: number; hat?: number }): Appearance {
  return { body: n.body ?? 0, legs: n.legs ?? 0, outfit: n.outfit ?? 0, hairStyle: n.hairStyle ?? 0, hairColour: n.hairColour ?? 0, beard: n.beard ?? 0, hat: n.hat ?? 0 };
}

export class WorldScene extends Phaser.Scene {
  /** Crime and the law UI (task 3.4). */
  private lawPanel: LawPanel | null = null;
  guildPanel: GuildPanel | null = null;
  housePanel: HousePanel | null = null;
  /** Table service (owner request): dishes on the tables and the Order button. */
  private dishes: DishesView | null = null;
  private mealPanel: MealPanel | null = null;
  /** The mini-map in the corner and the big map (owner request). */
  private minimap: Minimap | null = null;
  /** Waystones this character has found (filled by the server). */
  waystonesFound = new Set<string>();
  /** Where the quest arrow points on this map (null: none). */
  questTarget: { x: number; y: number; label: string } | null = null;
  private questArrow: QuestArrow | null = null;
  private furnitureView: FurnitureView | null = null;
  private homeUi: HomeUi | null = null;
  private waystonePanel: WaystonePanel | null = null;
  private stablePanel: StablePanel | null = null;
  private wildkinView: WildkinView | null = null;
  private kinPanel: KinPanel | null = null;
  private aiTalkBox: AiTalkBox | null = null;
  /** Skill practice as last sent by the server (for numbers shown outside the skills sheet). */
  private skillXp: Partial<Record<SkillId, number>> = {};
  private waystoneArt: Phaser.GameObjects.GameObject[] = [];
  /** Player stalls (task 4.3): what's drawn, and the latest signs from the server. */
  private stallArt: Phaser.GameObjects.GameObject[] = [];
  private stallSigns: StallSign[] = [];
  private stallPanel: StallPanel | null = null;
  /** The guild hall I'm in (task 3.6d): its tag, banner colour and upgrades, and what's drawn for it. */
  private hallLook: { tag: string; banner: number; upgrades: string[] } | null = null;
  private hallArt: Phaser.GameObjects.GameObject[] = [];
  /** Friendship and family (task 3.7a): the 💞 sheet; my spouse standing in my cottage. */
  private hearts: HeartsPanel | null = null;
  /** The Kingdom of the Vale (task 4.1). */
  private realmPanel: RealmPanel | null = null;
  /** Festivals and rare events (task 5.2). */
  private calendar: CalendarPanel | null = null;
  private rareNow = "";
  private atHome = false;
  private spouseArt: { view: CharacterView; label: Phaser.GameObjects.Text; timer: Phaser.Time.TimerEvent } | null = null;
  /** Who lives in the cottage we're in (task 3.7c): children wandering, the crest over the hearth. */
  private household: HouseholdView | null = null;
  private childArt: { id: string; view: CharacterView; label: Phaser.GameObjects.Text; timer: Phaser.Time.TimerEvent; at: () => { x: number; y: number }; scale: number }[] = [];
  private houseCrest: Phaser.GameObjects.Container | null = null;
  /** Tapped a waystone that's a walk away: open it once we arrive. */
  private pendingStone: { id: string; x: number; y: number } | null = null;
  /** Who owns which cottage on the ward street (task 3.6b), and the labels drawn for them. */
  private wardSigns: WardSign[] = [];
  /** Tapped a chair, bed or campfire that's a walk away: sit once we get there. */
  private pendingSit: { target: string; x: number; y: number; range: number } | null = null;
  private houseLabels: Phaser.GameObjects.GameObject[] = [];
  private room: Room | null = null;
  private avatars = new Map<string, Avatar>();
  private map!: GameMap;
  /** The map being shown, streamed in chunks around the camera. */
  private world: StreamedMap | null = null;
  private streamTimer = 0;
  /** Going through a door: no input until the new map is ready. */
  private travelling = false;
  /** Rain, fog, snow, storms (the server picks; we draw). */
  private weatherView: WeatherView | null = null;
  /** The current place's own ambience (fire in the inn, forest outdoors); weather adds rain/wind. */
  private zoneAmbience: AmbienceLayer = "forest";
  /** Your own character: predicted locally, corrected by the server. */
  private predictor: Predictor | null = null;
  /** Visual offset that fades out so server corrections never look like a jump. */
  private correction: Vec2 = { x: 0, y: 0 };
  /** The opt-in 3D beta view (3D upgrade step 2), loaded only when switched on. */
  private view3d: View3D | null = null;
  private view3dLoading = false;
  private readonly frameColours = new Map<number, number>();
  /** Fixed-rate movement input, shared with the 3D view (3D upgrade step 1). */
  private readonly stepper = new InputStepper();
  /** Tap-to-move route (world-pixel waypoints) and how long we've made no progress. */
  private path: Vec2[] = [];
  private stuckMs = 0;
  private lastPathPos: Vec2 | null = null;
  private zone: MapZone | undefined;
  private surface: Surface = "wood";
  private social: SocialUI | null = null;
  private statusTimer = 0;
  private hud: Hud | null = null;
  private lighting: Lighting | null = null;
  /** Server clock minus local clock, so everyone shares one world time. */
  private serverOffset = 0;
  private night = false;
  private clockTimer = 0;
  /** Development only: `?hour=22` jumps the clock to that hour to check day/night. */
  private readonly devTimeShift = devHourShift();
  /** NPCs (inn staff) as the server reports them. */
  private readonly npcs = new Map<string, NpcAvatar>();
  private bardSongSeq = -1;
  /** Fighting: mobs, danger markers, swings and hits (the server decides; we show). */
  private combat: CombatView | null = null;
  /** Tap a character to lock onto them (owner request). */
  private lock: TargetLock | null = null;
  private combatUi: CombatUi | null = null;
  private survival: SurvivalView | null = null;
  private gather: GatherView | null = null;
  private questView: QuestView | null = null;
  private farm: FarmView | null = null;

  constructor() {
    super("world");
  }

  preload() {
    const status = document.getElementById("status");
    this.load.on(Phaser.Loader.Events.PROGRESS, (v: number) => {
      if (status) status.textContent = `Loading the world… ${Math.round(v * 100)}%`;
    });
    loadArt(this);
  }

  create() {
    this.cameras.main.setZoom(WORLD_ZOOM);
    // Every little pop-up over the world (picked herbs, caught fish, zzz, sneezes, sparkles, emotes…)
    // is a short text drawn on top of everything. When the 3D view is on, copy each one over to it,
    // so nothing the 2D view shows goes missing in 3D.
    const makeText = this.add.text.bind(this.add);
    this.add.text = ((x: number, y: number, text: string | string[], style?: Phaser.Types.GameObjects.Text.TextStyle) => {
      const made = makeText(x, y, text, style);
      if (this.view3d?.visible)
        queueMicrotask(() => {
          const s = Array.isArray(text) ? text.join(" ") : text;
          if (!made.active || made.depth < 200_000 || made.parentContainer || !s.trim() || s.length > 32) return;
          if (made.alpha === 0 && /[a-z]{3}/i.test(s)) return; // a name tag waiting to fade in, not a pop-up
          const view = this.cameras.main.worldView;
          if (made.y < view.y + 4) return; // petals and stars falling from the top of the screen
          float3d(s, made.x, made.y + 24, typeof made.style.color === "string" ? made.style.color : "#ffffff", s.length <= 2);
        });
      return made;
    }) as typeof this.add.text;
    this.weatherView = new WeatherView(this, DEPTH.weather, DEPTH.flash);
    this.scene.launch("ui");
    // The UI scene starts on the next tick; hook its taps once it exists.
    this.events.once(Phaser.Scenes.Events.UPDATE, () => this.hookTaps());
    void this.start();
  }

  /** Show the inn (where everyone arrives), then sign in and join the world. */
  private async start() {
    const status = document.getElementById("status");
    try {
      await this.switchMap(START_MAP);
    } catch {
      if (status) status.textContent = "Couldn't load the map — check your connection and reload.";
      return;
    }
    const spawn = this.map.points.find((p) => p.type === "spawn");
    this.cameras.main.centerOn(spawn?.x ?? this.map.pixelWidth / 2, spawn?.y ?? this.map.pixelHeight / 2);
    await this.connect();
  }

  /** Show another map (a door, or the opening scene). Its chunks stream in around `around`. */
  private async switchMap(name: string, around?: { x: number; y: number }) {
    if (this.world?.name === name) return;
    this.lock?.clear();
    const next = await StreamedMap.load(this, name, DEPTH, around);
    this.world?.destroy();
    this.world = next;
    this.map = next.map;
    const cam = this.cameras.main;
    cam.setBounds(0, 0, this.map.pixelWidth, this.map.pixelHeight);
    if (this.lighting) this.lighting.setLights(next.lights);
    else this.lighting = new Lighting(this, next.lights, DEPTH.lighting);
    this.zone = undefined; // pick music for the new place
    this.path = [];
    this.combat?.clearMobs();
    this.survival?.clear();
    this.gather?.clear();
    this.questView?.clear();
    this.farm?.clear();
    this.dishes?.clear();
    this.furnitureView?.clear();
    this.drawHouseLabels();
    this.drawWaystones();
    this.drawStalls();
    // Birds, hens and fireflies (looks only).
    this.ambient ??= new Ambient(this);
    this.ambient.setMap(this.map, name, !isIndoorMap(name), prefs.get().quality);
    this.drawGuildHall();
    this.atHome = false;
    this.drawSpouse();
    this.household = null;
    this.kingdomBanner(name);
    this.drawChildren();
  }

  /**
   * Fade the world to black (or back). Waits on a plain timer, never on the 2D camera's event:
   * in 3D the 2D camera is hidden and never finishes its fade, which used to leave you stuck
   * (unable to move) after walking through a door.
   */
  private fadeWorld(dark: boolean, ms: number): Promise<void> {
    const cam = this.cameras.main;
    // (Forced, so a fade left half-done by the hidden 3D-mode camera can't block the next one.)
    if (this.view3d?.visible) cam.resetFX();
    else if (dark) cam.fade(ms, 0, 0, 0, true);
    else cam.fadeFrom(ms, 0, 0, 0, true);
    this.view3d?.fade(dark, ms);
    return new Promise((done) => setTimeout(done, ms + 20));
  }

  /** The server moved us through a door: fade out, show the other map, fade in. */
  private async travel(msg: { map: string; x: number; y: number; ack: number }) {
    this.travelling = true;
    this.path = [];
    await this.fadeWorld(true, 160);
    try {
      await this.switchMap(msg.map, msg);
    } finally {
      this.predictor?.teleport({ x: msg.x, y: msg.y }, msg.ack, this.map.grid);
      this.correction = { x: 0, y: 0 };
      const me = this.room ? this.avatars.get(this.room.sessionId) : undefined;
      if (me && this.predictor) me.view.root.setPosition(this.predictor.position.x, this.predictor.position.y);
      void this.fadeWorld(false, 260);
      this.travelling = false;
      // Play-test: after "Wake at the inn" the screen stayed black until you moved. Whatever
      // happened in between (two moves at once, a hidden tab), make sure the world shows again.
      setTimeout(() => {
        if (this.travelling) return;
        this.cameras.main.resetFX();
        this.view3d?.fade(false, 0);
      }, 700);
    }
  }

  private hookTaps() {
    const ui = this.scene.get("ui") as UIScene;
    if (!ui.moveInput) {
      this.time.delayedCall(50, () => this.hookTaps());
      return;
    }
    ui.moveInput.onTap((sx, sy) => {
      // In the 3D view, a tap lands where it touches the 3D floor.
      const p = (this.view3d?.visible ? this.view3d.screenToWorld(sx, sy, this.scale.width, this.scale.height) : null) ?? this.cameras.main.getWorldPoint(sx, sy);
      // In 3D, things you tap the top of (chairs, beds, tables, stalls, barrels) are tried first at
      // seat height: a tap on a seat would otherwise land on the floor just behind it.
      const raised = this.view3d?.visible ? this.view3d.screenToWorld(sx, sy, this.scale.width, this.scale.height, 0.45) : null;
      const spots: Vec2[] = raised ? [raised, p] : [p];
      const onThing = (f: (q: Vec2) => unknown) => spots.some((q) => !!f(q));
      // Build mode (and the storage barrel) at home come first.
      if (onThing((q) => this.homeUi?.tap(q))) return;
      // Tapping a monster locks onto it, and swings at it if it's in reach (else you walk there).
      // (In 3D you tap their body, which stands above the ground: try body height first.)
      const atMob = spots.find((q) => this.combat?.mobAt(q)) ?? p;
      const mob = this.combat?.mobAt(atMob);
      if (mob) this.lock?.set("mob", mob);
      if (this.combat?.tapAttack(atMob)) return;
      // Tapped another player: lock onto them and open their menu instead of walking there.
      const atOther = spots.find((q) => this.playerAt(q.x, q.y)) ?? p;
      const other = this.playerAt(atOther.x, atOther.y);
      const otherId = other ? [...this.avatars].find(([, a]) => a === other)?.[0] : undefined;
      if (otherId) this.lock?.set("player", otherId);
      // A villager: lock onto them too (you still walk over to talk).
      const npc = !mob && !other ? spots.map((q) => this.npcAt(q.x, q.y)).find(Boolean) : undefined;
      if (npc) this.lock?.set("npc", npc);
      if (other && this.social) {
        const st = otherId ? this.room?.state.players?.get(otherId) : undefined;
        this.social.openPlayerMenu(other.pid, other.name, sx / DPR, sy / DPR, st ? { fame: st.fame ?? 0, infamy: st.infamy ?? 0, guildTag: st.guildTag ?? "" } : undefined);
      }
      else if (onThing((q) => this.dishes?.tapAt(q))) return;
      else if (onThing((q) => this.tapWaystone(q))) return;
      else if (onThing((q) => this.tapStall(q))) return;
      else if (onThing((q) => this.tapGuildHall(q))) return;
      else if (!onThing((q) => this.trySit(q))) {
        this.pendingSit = null;
        this.walkTo(p);
      }
    });
  }

  /** A villager under a world point. */
  private npcAt(x: number, y: number): string | undefined {
    for (const [id, a] of this.npcs) {
      const f = a.view.feet;
      // Generous: their head and name count too (villagers walk about).
      if (Math.abs(x - f.x) <= 11 && y >= f.y - 26 && y <= f.y + 6) return id;
    }
    return undefined;
  }

  /** What the lock-on shows for a character (null once they've gone). */
  private lockInfo(kind: LockKind, id: string): LockInfo | null {
    if (kind === "mob") {
      const m = this.combat?.mobInfo(id);
      if (!m || m.map !== this.world?.name) return null;
      return { name: m.name, sub: "Hostile", hp: m.hp, maxHp: m.maxHp, pos: m.pos, hurtable: true, down: m.down };
    }
    if (kind === "player") {
      const view = this.avatars.get(id)?.view;
      const st = this.room?.state.players?.get(id);
      if (!view || !st || st.map !== this.world?.name) return null;
      const pos = view.feet;
      const hurtable = !!this.combat?.canHurt(pos);
      const stars = st.wanted ? ` · ${"★".repeat(st.wanted)} Wanted` : "";
      const sub = hurtable ? "⚔ Lawless land: you can fight" : `${st.guildTag ? `[${st.guildTag}] ` : ""}Traveller${stars}`;
      return { name: st.name || "Traveller", sub, hp: st.hp, maxHp: st.maxHp, pos, hurtable, down: st.downedUntil > 0 };
    }
    const a = this.npcs.get(id);
    if (!a) return null;
    const n = this.room?.state.npcs?.get?.(id) as NpcView | undefined;
    return { name: a.name, sub: n?.title ?? "", pos: a.view.feet, hurtable: false };
  }

  /** Another player's avatar under a world point (sprite area above their feet). */
  private playerAt(x: number, y: number): Avatar | undefined {
    const room = this.room;
    if (!room) return undefined;
    for (const [id, a] of this.avatars) {
      if (id === room.sessionId) continue;
      const fx = a.view.root.x;
      const fy = a.view.root.y;
      if (Math.abs(x - fx) <= 9 && y >= fy - 16 && y <= fy + 5) return a;
    }
    return undefined;
  }

  /** Show a speech bubble over a player's head (pops in, fades after a few seconds). */
  private bubble(pid: string, text: string) {
    const a = [...this.avatars.values()].find((v) => v.pid === pid);
    if (!a) return;
    a.bubble?.destroy();
    const short = text.length > 60 ? `${text.slice(0, 57)}…` : text;
    const label = this.add
      .text(0, 0, short, {
        fontFamily: "system-ui, sans-serif",
        fontSize: "9px",
        color: "#3b2a1a",
        wordWrap: { width: 110 },
        align: "center",
      })
      .setOrigin(0.5, 1)
      .setResolution(WORLD_ZOOM);
    const w = label.width + 8;
    const h = label.height + 4;
    const bg = this.add.graphics();
    bg.fillStyle(0xfbf3e2, 0.95).fillRoundedRect(-w / 2, -h - 2, w, h, 4);
    bg.lineStyle(1, 0x8a6542, 1).strokeRoundedRect(-w / 2, -h - 2, w, h, 4);
    bg.fillStyle(0xfbf3e2, 0.95).fillTriangle(-3, -2, 3, -2, 0, 2);
    label.setPosition(0, -4);
    const bubble = this.add.container(0, 0, [bg, label]).setDepth(DEPTH.labels + 1).setScale(0.4).setAlpha(0);
    a.bubble = bubble;
    a.said = short;
    this.tweens.add({ targets: bubble, scale: 1, alpha: 1, duration: 160, ease: "Back.easeOut" });
    this.tweens.add({
      targets: bubble,
      alpha: 0,
      delay: 4500 + Math.min(text.length * 40, 3000),
      duration: 400,
      onComplete: () => {
        bubble.destroy();
        if (a.bubble === bubble) {
          a.bubble = undefined;
          a.said = undefined;
        }
      },
    });
  }

  /** Tap-to-move: plan a route around walls and furniture, and show where we're going. */
  /** Tapped a chair, stool, pew, bed or campfire? Sit (or lie) on it, walking over first if needed. */
  private trySit(at: Vec2): boolean {
    const room = this.room;
    const me = this.predictor?.position;
    if (!room || !me) return false;
    let seat: { target: string; x: number; y: number; range: number } | null = null;
    for (const pt of [...this.map.points, ...(this.furnitureView?.seats() ?? [])]) {
      const isSeat = (SEAT_TYPES as readonly string[]).includes(pt.type);
      if (!isSeat && pt.type !== "campfire") continue;
      // A bed is two tiles tall (the point is its head).
      const dy = pt.type === "bed" ? Math.min(Math.abs(at.y - pt.y), Math.abs(at.y - pt.y - 16)) : Math.abs(at.y - pt.y);
      if (Math.abs(at.x - pt.x) <= 8 && dy <= 8) {
        seat = { target: pt.name, x: pt.x, y: pt.y, range: isSeat ? SIT_RANGE : FIRE_SIT_RANGE };
        break;
      }
    }
    if (!seat) {
      room.state.camps?.forEach((c: { map: string; x: number; y: number }, id: string) => {
        if (!seat && c.map === this.world?.name && Math.hypot(at.x - (c.x + 8), at.y - (c.y + 14)) <= 10) seat = { target: id, x: c.x + 8, y: c.y + 14, range: FIRE_SIT_RANGE };
      });
    }
    if (!seat) return false;
    const s: { target: string; x: number; y: number; range: number } = seat;
    this.showMarker({ x: s.x, y: s.y });
    if (Math.hypot(me.x - s.x, me.y - s.y) <= s.range - 6) {
      room.send("sit", { target: s.target });
      this.pendingSit = null;
      this.path = [];
    } else {
      this.pendingSit = s;
      this.walkTo(this.seatApproach(s, me) ?? { x: s.x, y: s.y + (s.range === FIRE_SIT_RANGE ? 14 : 0) });
    }
    return true;
  }

  /**
   * Where to stand to sit on a seat: an open floor tile right beside it that you can walk to.
   * (Walking at the chair or bed itself — they're solid — could end on the far side of the table,
   * too far away to sit, so nothing happened.)
   */
  private seatApproach(s: { x: number; y: number; range: number }, me: Vec2): Vec2 | null {
    const grid = this.map.grid;
    const t = grid.tile;
    const sx = Math.floor(s.x / t);
    const sy = Math.floor(s.y / t);
    const spots: { p: Vec2; d: number }[] = [];
    for (let dy = -2; dy <= 2; dy++)
      for (let dx = -2; dx <= 2; dx++) {
        if (isBlockedTile(grid, sx + dx, sy + dy)) continue;
        const p = { x: (sx + dx) * t + t / 2, y: (sy + dy) * t + t / 2 };
        if (Math.hypot(p.x - s.x, p.y - s.y) > s.range - 12) continue;
        spots.push({ p, d: Math.hypot(p.x - me.x, p.y - me.y) });
      }
    spots.sort((a, b) => a.d - b.d);
    for (const { p } of spots.slice(0, 8)) if (findPath(grid, me, p).length > 0) return p;
    return null;
  }

  /** Arrived next to the seat we were walking to: sit down. */
  private checkPendingSit() {
    const s = this.pendingSit;
    const me = this.predictor?.position;
    if (!s || !me) return;
    const close = Math.hypot(me.x - s.x, me.y - s.y) <= s.range - 8;
    // Close enough (or the walk ended): stop and sit down.
    if (!close && this.path.length > 0) return;
    this.pendingSit = null;
    this.path = [];
    if (!close && Math.hypot(me.x - s.x, me.y - s.y) > s.range - 2) return;
    // The server sees you a moment behind where your screen does: asking the instant you arrive
    // got "too far" (so tapping a bed across the room did nothing). Stop, let it catch up, then
    // ask — and ask once more a little later in case the first was still early.
    const room = this.room;
    const ask = () => {
      const p = room?.state.players?.get(room.sessionId) as { action?: string } | undefined;
      if (!room || this.pendingSit || this.path.length || (p?.action && isPose(p.action))) return;
      room.send("sit", { target: s.target });
    };
    this.time.delayedCall(250, ask);
    this.time.delayedCall(700, ask);
  }

  private walkTo(target: Vec2) {
    if (!this.predictor) return;
    // Getting up from a chair or bed: start from where the server sat you (the guess on this
    // screen can be stuck inside the solid bed or wall, and then no route was ever found).
    const st = this.room?.state.players?.get(this.room.sessionId) as { action?: string; x: number; y: number } | undefined;
    if (st?.action && isPose(st.action)) this.predictor.position = { x: st.x, y: st.y };
    const route = findPath(this.map.grid, this.predictor.position, target);
    if (route.length === 0) {
      audio.play("error", { volume: 0.4 });
      return;
    }
    // End exactly where tapped if that spot is open, else at the nearest open tile centre.
    const t = this.map.grid.tile;
    const last = route[route.length - 1]!;
    if (Math.floor(target.x / t) === Math.floor(last.x / t) && Math.floor(target.y / t) === Math.floor(last.y / t)) {
      route[route.length - 1] = { x: target.x, y: target.y };
    }
    this.path = route;
    this.stuckMs = 0;
    this.lastPathPos = null;
    this.showMarker(route[route.length - 1]!);
  }

  /** A small ring that pulses where you tapped (every action is animated). */
  private showMarker(p: Vec2) {
    const ring = this.add.ellipse(snap(p.x), snap(p.y + 2), 12, 6).setStrokeStyle(1, 0xfff3c4, 0.9).setDepth(DEPTH.marker);
    this.tweens.add({
      targets: ring,
      scaleX: 0.3,
      scaleY: 0.3,
      alpha: 0,
      duration: 500,
      ease: "Quad.easeIn",
      onComplete: () => ring.destroy(),
    });
  }

  private async connect() {
    const say = (text: string, fadeAfterMs = 0) => {
      const el = document.getElementById("status");
      if (!el) return;
      el.textContent = text;
      el.classList.remove("faded");
      clearTimeout(this.statusTimer);
      if (fadeAfterMs) this.statusTimer = window.setTimeout(() => el.classList.add("faded"), fadeAfterMs);
    };
    const uiRoot = document.getElementById("ui");
    const waiting = (secs: number) =>
      say(t("waking.secs", { secs }));
    try {
      say(t("waking"));
      await wakeServer(waiting);
      let room: Room | null = null;
      for (let attempt = 0; attempt < 3 && !room; attempt++) {
        // First visit (or the account was lost): date of birth, then a guest account.
        if (!account.token && uiRoot) {
          say("");
          await showAgeGate(uiRoot);
        }
        // No character yet: the opening scene, then the character creator.
        if (uiRoot && !(await this.hasCharacter())) {
          say("");
          await this.playOpening(uiRoot);
          await showCreator(uiRoot, this.textures.get(SHEETS.chars.key).getSourceImage() as CanvasImageSource);
        }
        say(t("waking"));
        try {
          room = await joinWorld(account.token ?? "", waiting);
        } catch (err) {
          if (!isAuthError(err)) throw err;
          // The server forgot this device (e.g. it restarted without a database): quietly re-register.
          await account.recover();
        }
      }
      if (!room) throw new Error("could not sign in");
      this.room = room;
      say("Welcome to the Crossroads Inn!", 5000);
      // (New players learn the controls from the Prologue; the old card is for those past it.)
      const joinedAt = Date.now();
      room.onMessage("saga", (m: { chapter: string }) => {
        this.inPrologue = m.chapter === "Prologue";
        if (uiRoot && m.chapter !== "Prologue") showHowToPlay(uiRoot);
      });
      this.bossNewsAfter = joinedAt + 14_000;
      room.onMessage("pong", () => undefined);
      room.onMessage("travel", (m: { map: string; x: number; y: number; ack: number }) => void this.travel(m));
      if (uiRoot) {
        const ui = this.scene.get("ui") as UIScene;
        this.social = new SocialUI(uiRoot, room, {
          bubble: (pid, text) => this.bubble(pid, text),
          isMe: (pid) => room.state?.players?.get(room.sessionId)?.pid === pid,
          typing: (on) => {
            if (ui.moveInput) ui.moveInput.typing = on;
          },
          canGuildInvite: () => this.guildPanel?.canInvite() ?? false,
          isFriend: (pid) => this.hearts?.isFriend(pid) ?? false,
        });
      }
      room.onStateChange(() => this.onServerUpdate(room));
      if (uiRoot) this.hud = new Hud(uiRoot, room);
      if (uiRoot) {
        const ui = this.scene.get("ui") as UIScene;
        const combatUi = new CombatUi(uiRoot, {
          attack: () => this.combat?.attack(),
          special: (slot) => this.combat?.special(slot),
          dodge: () => this.combat?.dodge(),
          jump: () => this.combat?.jump(),
          guard: (on) => this.combat?.guard(on),
          revive: () => this.combat?.revive(),
          respawn: () => this.combat?.respawn(),
        });
        this.bossToast = (text) => combatUi.toast(text);
        this.combatUi = combatUi;
        new SkillsPanel(uiRoot, room);
        const bag = new InventoryPanel(uiRoot, room, {
          myPosition: () => this.predictor?.position ?? null,
          map: () => this.map,
          nearFire: () => {
            const me = this.predictor?.position;
            return !!me && !!this.survival?.fireNear(me);
          },
        });
        this.survival = new SurvivalView(this, {
          room,
          map: () => this.map,
          mapName: () => this.world?.name ?? "",
          myPosition: () => this.predictor?.position ?? null,
          avatar: (id) => this.avatars.get(id)?.view,
          items: () => bag.contents,
          vitals: () => combatUi.vitalsBox,
          setExtraLights: (lights) => this.lighting?.setExtra(lights),
          toast: (text) => combatUi.toast(text),
          smith: (id) => {
            const view = this.avatars.get(id)?.view;
            const anvil = view ? this.map.points.find((p) => p.type === "anvil" && Math.hypot(p.x - view.root.x, p.y - view.root.y) < 60) : undefined;
            this.gather?.smith(id, anvil ? { x: anvil.x, y: anvil.y } : null);
          },
        }, uiRoot);
        this.gather = new GatherView(this, {
          room,
          mapName: () => this.world?.name ?? "",
          avatar: (id) => this.avatars.get(id)?.view,
          toast: (text) => combatUi.toast(text),
        });
        new CraftPanel(uiRoot, room, { items: () => bag.contents, openBag: () => bag.show() });
        new ShopPanel(uiRoot, room, { items: () => bag.contents, coins: () => this.hud?.wallet.coins ?? 0, toast: (text) => combatUi.toast(text) });
        // Trading with other players (task 3.1).
        new MarketPanel(uiRoot, room, { items: () => bag.contents, coins: () => this.hud?.wallet.coins ?? 0, toast: (text) => combatUi.toast(text) });
        this.stallPanel = new StallPanel(uiRoot, room, { items: () => bag.contents, coins: () => this.hud?.wallet.coins ?? 0, toast: (text) => combatUi.toast(text) });
        room.onMessage("stallSigns", (s: StallSign[]) => {
          this.stallSigns = s;
          this.drawStalls();
        });
        room.onMessage("stallOpened", (m: { stall: string }) => this.stallRibbon(m.stall));
        room.onMessage("stallSale", (m: { stall: string }) => {
          const s = STALLS.find((x) => x.id === m.stall);
          if (s && s.map === this.world?.name) this.coinShower(stallAt(s).x, stallAt(s).y - 6);
        });
        room.onMessage("royalGrant", (m: { id: string }) => {
          const v = this.avatars.get(m.id)?.view;
          if (v) this.coinShower(v.feet.x, v.feet.y - 14);
        });
        new TradePanel(uiRoot, room, { items: () => bag.contents, coins: () => this.hud?.wallet.coins ?? 0, toast: (text) => combatUi.toast(text) });
        room.onMessage("tradeCheer", (m: { x: number; y: number }) => this.coinShower(m.x, m.y));
        // Crime and the law (task 3.4).
        const law = new LawPanel(uiRoot, room, {
          toast: (text) => combatUi.toast(text),
          coins: () => this.hud?.wallet.coins ?? 0,
          flash: (kind) => this.lawFlash(kind),
        });
        this.lawPanel = law;
        room.onMessage("caught", (m: { id: string; npc: string }) => this.exclaim(this.npcs.get(m.npc)?.view, "❗"));
        room.onMessage("arrestScene", (m: { id: string; guard: string }) => {
          this.exclaim(this.npcs.get(m.guard)?.view, "⛓️");
          this.avatars.get(m.id)?.view.crouch(900);
        });
        room.onMessage("rockBroken", () => undefined);
        // Guilds (task 3.5).
        this.guildPanel = new GuildPanel(uiRoot, room, {
          toast: (text) => combatUi.toast(text),
          coins: () => this.hud?.wallet.coins ?? 0,
          isMe: (pid) => this.room?.state.players?.get(this.room.sessionId)?.pid === pid,
          bag: () => bag.contents,
        });
        room.onMessage("guildHallHere", (m: { tag: string; banner: number; upgrades: string[] }) => {
          const fresh = !this.hallLook;
          const banner = this.hallLook && this.hallLook.banner !== m.banner;
          this.hallLook = m;
          this.drawGuildHall(fresh || banner ? "banner" : undefined);
        });
        room.onMessage("hallUpgraded", (m: { id: string }) => {
          if (this.hallLook && !this.hallLook.upgrades.includes(m.id)) this.hallLook.upgrades.push(m.id);
          this.drawGuildHall(m.id);
        });
        room.onMessage("hallChest", (m: { id: string }) => this.avatars.get(m.id)?.view.bob(1, -2, 120));
        room.onMessage("guildCheer", (m: { id: string }) => this.guildCheer(m.id));
        // Friendship, courting, weddings (task 3.7a).
        this.realmPanel = new RealmPanel(uiRoot, room, { toast: (text) => combatUi.toast(text) });
        room.onMessage("crowned", (m: { id: string }) => this.crowning(m.id));
        room.onMessage("knighted", (m: { id: string; by: string }) => this.knighting(m.id, m.by));
        room.onMessage("appointed", (m: { id: string }) => this.appointing(m.id));
        room.onMessage("rebelBanner", (m: { id: string }) => this.raiseBanner(m.id, "🚩", 0xff6a50));
        room.onMessage("pledged", (m: { id: string; side: string }) => this.raiseBanner(m.id, m.side === "rebel" ? "🚩" : "👑", m.side === "rebel" ? 0xff6a50 : 0xffd76a, true));
        room.onMessage("gauntlet", (m: { id: string }) => this.gauntlet(m.id));
        this.hearts = new HeartsPanel(uiRoot, room, {
          toast: (text) => combatUi.toast(text),
          bag: () => bag.contents,
          reaction: () => undefined,
          sheet: () => (this.textures.exists(SHEETS.chars.key) ? (this.textures.get(SHEETS.chars.key).getSourceImage() as CanvasImageSource) : null),
        });
        room.onMessage("giftGiven", (m: { id: string; npc: string; taste: GiftTaste }) => this.giftHearts(m.id, m.npc, m.taste));
        room.onMessage("romanceGlow", (m: { id: string; npc: string; kind: string }) => this.romanceGlow(m.id, m.npc, m.kind));
        room.onMessage("weddingScene", (m: { id: string; npc?: string; name: string; frame?: number; partner?: string; players?: boolean }) =>
          m.players && m.partner ? this.playerWedding(m.id, m.partner) : this.weddingScene({ id: m.id, npc: m.npc ?? "", name: m.name, frame: m.frame ?? 0 }),
        );
        room.onMessage("bondGlow", (m: { a: string; b: string; kind: string }) => this.bondGlow(m.a, m.b, m.kind));
        room.onMessage("hearts", () => this.drawSpouse());
        room.onMessage("atHome", (m: { home: boolean }) => {
          this.atHome = m.home;
          this.drawSpouse();
        });
        // Families (task 3.7c).
        room.onMessage("household", (v: HouseholdView | null) => {
          this.household = v;
          this.drawChildren();
        });
        room.onMessage("adoptScene", (m: { id: string; name: string; look: Appearance }) => this.adoptScene(m.id, m.name, m.look));
        room.onMessage("childPlay", (m: { id: string; child: string }) => this.childPlay(m.id, m.child));
        room.onMessage("crestGlow", (m: { id: string }) => this.crestGlow(m.id));
        room.onMessage("passing", (m: { id: string }) => this.passing(m.id));
        room.onMessage("worldBoss", (m: WorldBossNews) => this.worldBossNews(m));
        // Festivals and rare world events (task 5.2).
        this.calendar = new CalendarPanel(uiRoot, room, { toast: (text) => combatUi.toast(text), effect: (kind, id) => this.eventEffect(kind, id) });
        room.onMessage("calendar", (v: { rare: { id: string } | null }) => (this.rareNow = v.rare?.id ?? ""));
        // Emotes and portal cosmetics (task 5.3).
        new EmotePanel(uiRoot, room, { toast: (text) => combatUi.toast(text) });
        room.onMessage("emote", (m: { id: string; emote: EmoteId }) => this.playEmote(m.id, m.emote));
        gameplayStart();
        // Party voice, adults only (task 5.4).
        const voice = new VoiceChat(room, {
          toast: (text) => combatUi.toast(text),
          report: (pid, name) => this.social?.openReport(pid, name),
          myPid: () => room.state?.players?.get(room.sessionId)?.pid ?? "",
        });
        if (this.social) this.social.partyExtra = voice.box;
        // While Comet Day lasts, a comet crosses the sky now and then.
        this.time.addEvent({ delay: 40_000, loop: true, callback: () => this.rareNow === "comet_day" && this.eventEffect("rare", "comet_day") });
        // Houses (task 3.6b).
        this.housePanel = new HousePanel(uiRoot, room, {
          toast: (text) => combatUi.toast(text),
          coins: () => this.hud?.wallet.coins ?? 0,
          mapName: () => this.world?.name ?? "",
          signs: (signs) => {
            this.wardSigns = signs;
            this.drawHouseLabels();
          },
        });
        // Table service at the inns (owner request).
        const myPid = () => this.room?.state.players?.get(this.room.sessionId)?.pid ?? "";
        this.dishes = new DishesView(this, {
          room,
          mapName: () => this.world?.name ?? "",
          myPid,
          myPosition: () => this.predictor?.position,
          avatar: (id) => this.avatars.get(id)?.view,
          npcView: (id) => this.npcs.get(id)?.view,
          toast: (text) => combatUi.toast(text),
        });
        this.mealPanel = new MealPanel(uiRoot, room, {
          toast: (text) => combatUi.toast(text),
          coins: () => this.hud?.wallet.coins ?? 0,
          mapName: () => this.world?.name ?? "",
          sittingOnChair: () => this.room?.state.players?.get(this.room.sessionId)?.action === "sitting",
          waiterName: () => {
            const menu = TABLE_MENUS[this.world?.name ?? ""];
            return (menu && this.room?.state.npcs?.get(menu.waiter)?.name) || "The server";
          },
          kitchenOpen: () => {
            const menu = TABLE_MENUS[this.world?.name ?? ""];
            const w = menu ? (this.room?.state.npcs?.get(menu.waiter) as { activity?: string; map?: string } | undefined) : undefined;
            return !!w && w.map === this.world?.name && w.activity !== "resting" && w.activity !== "sleeping";
          },
        });
        room.onMessage("houseBought", (m: { id: string; plot: number }) => this.houseBought(m.id, m.plot));
        room.onMessage("knocking", (m: { id: string }) => this.knocking(m.id));
        room.onMessage("strongbox", (m: { id: string }) => {
          const v = this.avatars.get(m.id)?.view;
          if (v) this.coinShower(v.feet.x, v.feet.y - 6);
        });
        // The chapel's blessing (task 3.6a): a column of golden light and rising sparks.
        room.onMessage("blessed", (m: { id: string }) => this.blessing(m.id));
        room.onMessage("rejected", (m: { reason: string }) => {
          if (m.reason === "already blessed") combatUi.toast("You've been blessed recently. Come back a little later.");
        });
        room.onMessage("needsDowned", () => combatUi.toast("You collapsed from hunger, thirst or cold… Eat, drink and keep warm out in the wilds!"));
        // Reputation (task 3.3): little "+8 🏘️" floats for every gain; a banner when standing rises.
        room.onMessage("repGain", (m: RepGain) => this.repGain(m, (text) => combatUi.toast(text)));
        room.onMessage("repCheer", (m: { id: string }) => this.jobCheer(m.id, "promoted"));
        // NPC jobs (task 3.2).
        const jobs = new JobPanel(uiRoot, room, { toast: (text) => combatUi.toast(text), cheer: (id, kind) => this.jobCheer(id, kind) });
        const quests = new QuestPanel(uiRoot, room, { items: () => bag.contents, toast: (text) => combatUi.toast(text) });
        // The optional quest arrow: the server says where it points on this map.
        this.questArrow = new QuestArrow(uiRoot);
        room.onMessage("questTarget", (t: QuestTarget | null) => {
          this.questTarget = t;
          this.questArrow?.set(t);
        });
        // Quest cutscenes (both views): taking a quest, finishing its last task, handing it in.
        room.onMessage("questAccepted", (m: { id: string }) => void this.playQuestScene(uiRoot, m.id, "accept"));
        room.onMessage("questProgress", (m: { id: string; have: number; need: number }) => {
          if (m.have >= m.need) void this.playQuestScene(uiRoot, m.id, "ready");
        });
        room.onMessage("questDone", (m: { id: string }) => void this.playQuestScene(uiRoot, m.id, "done"));
        // The main story: each new step opens with its scene (the first one as you arrive).
        room.onMessage("sagaStep", (m: { id: string | null }) => {
          if (m.id) this.time.delayedCall(1800, () => void this.playQuestScene(uiRoot, m.id!, "saga"));
        });
        let sagaSeen = false;
        room.onMessage("saga", (m: { id: string; index: number; objectives: { have: number }[] }) => {
          if (sagaSeen) return;
          sagaSeen = true;
          // A brand-new arrival: the opening scene.
          if (m.index === 0 && m.objectives.every((o) => o.have === 0)) this.time.delayedCall(2500, () => void this.playQuestScene(uiRoot, m.id, "saga"));
        });
        if (this.hud)
          this.hud.onChoice = (id, speaker) => {
            if (this.hearts?.choose(id)) return true;
            if (this.realmPanel?.choose(id)) return true;
            if (this.calendar?.choose(id)) return true;
            if (id.startsWith("quest:")) quests.offer(id.slice(6), speaker);
            else if (id.startsWith("pickpocket:")) this.lawPanel?.pickpocket(id.slice(11));
            else if (id === "stable") this.stablePanel?.open();
            else if (id.startsWith("ask:")) this.aiTalkBox?.open(id.slice(4), speaker);
            else if (id === "pray") room.send("pray", {});
            else if (id === "pardonList") room.send("mostWanted", {});
            else if (id.startsWith("job:") && (JOB_IDS as readonly string[]).includes(id.slice(4))) jobs.start(id.slice(4) as JobId);
            else if (id.startsWith("turnin:")) room.send("questTurnIn", { id: id.slice(7) });
            else if (/^notable:(spar|warrant|arrest):/.test(id)) {
              // Notable figures: spar with a hero, take a warrant, arrest a thief (the server checks it all).
              const [, act, npc] = id.split(":");
              room.send("notableAct", { npc, act });
            } else if (id.startsWith("accuse:")) {
              if (confirm(`Accuse ${speaker} of being the Ashen Killer? If you're wrong, the whole town will hear of it.`)) room.send("accuse", { npc: id.slice(7) });
            } else return false;
            return true;
          };
        this.questView = new QuestView(this, {
          room,
          npc: (id) => {
            const a = this.npcs.get(id);
            return a ? { x: a.view.root.x, y: a.view.root.y } : undefined;
          },
          avatar: (id) => this.avatars.get(id)?.view,
          markers: () => quests.markers(),
        });
        const myName = () => this.room?.state.players?.get(this.room.sessionId)?.name ?? "";
        // The mini-map (owner request).
        this.minimap = new Minimap(uiRoot, {
          mapName: () => this.world?.name ?? "",
          me: () => {
            const pos = this.predictor?.position;
            const st = this.room?.state.players?.get(this.room.sessionId);
            const face = this.combat?.facingDirection() ?? { x: (st?.faceX ?? 0) / 100, y: (st?.faceY ?? 100) / 100 };
            return pos ? { x: pos.x, y: pos.y, faceX: face.x, faceY: face.y } : undefined;
          },
          points: () => this.map?.points ?? [],
          zones: () => this.map?.zones ?? [],
          players: () => {
            const out: { x: number; y: number; party: boolean }[] = [];
            const here = this.world?.name;
            this.room?.state.players?.forEach((p: { map: string; x: number; y: number; pid: string }, id: string) => {
              if (id !== this.room?.sessionId && p.map === here) out.push({ x: p.x, y: p.y, party: this.social?.inParty(p.pid) ?? false });
            });
            return out;
          },
          npcs: () => {
            const { offers, ready } = quests.markers();
            const out: { x: number; y: number; name: string; mark: "" | "!" | "?" }[] = [];
            const here = this.world?.name;
            this.room?.state.npcs?.forEach((n: { map: string; x: number; y: number; name: string }, id: string) => {
              if (n.map === here) out.push({ x: n.x, y: n.y, name: n.name, mark: ready.includes(id) ? "?" : offers.includes(id) ? "!" : "" });
            });
            return out;
          },
          mobs: () => {
            const out: { x: number; y: number }[] = [];
            const here = this.world?.name;
            this.room?.state.mobs?.forEach((m: { map: string; x: number; y: number; hp: number }) => {
              if (m.map === here && m.hp > 0) out.push({ x: m.x, y: m.y });
            });
            return out;
          },
          waystones: () =>
            (this.map?.points ?? [])
              .filter((p) => p.type === "waystone")
              .map((p) => ({ x: p.x, y: p.y, name: WAYSTONES.find((w) => w.point === p.name)?.name ?? "Waystone", found: this.waystonesFound.has(WAYSTONES.find((w) => w.point === p.name)?.id ?? "") })),
          questTarget: () => this.questTarget,
        });
        // Furniture, build mode, the storage barrel, Rested, the Homeward charm (task 3.6c).
        this.furnitureView = new FurnitureView(this, { mapName: () => this.world?.name ?? "", grid: () => this.map?.grid });
        this.homeUi = new HomeUi(uiRoot, this, room, this.furnitureView, {
          toast: (text) => combatUi.toast(text),
          bag: () => bag.contents,
          points: () => this.map?.points ?? [],
          myPosition: () => this.predictor?.position,
          walkTo: (p) => this.walkTo(p),
          path: () => this.path.length,
          stopWalking: () => {
            this.path = [];
          },
        });
        room.onMessage("placed", (m: { key?: string }) => m.key && this.furnitureView?.placed(m.key));
        room.onMessage("pickedUp", (m: { key: string }) => this.furnitureView?.pickedUp(this.furnitureView.where(m.key)));
        room.onMessage("restedGlow", (m: { id: string }) => this.waystoneGlow(m.id, 0xffd34d, 16));
        room.onMessage("homewardCast", (m: { id: string }) => this.waystoneGlow(m.id, 0x7fd8ff, 24));
        // Mounts (owner request 2026-12-12): Marta's stable and the saddle button.
        this.stablePanel = new StablePanel(uiRoot, room, {
          toast: (text) => combatUi.toast(text),
          coins: () => this.hud?.wallet.coins ?? 0,
          mapName: () => this.world?.name ?? "",
          riding: () => (room.state.players?.get(room.sessionId) as { mount?: string } | undefined)?.mount ?? "",
          ridingLevel: () => this.skillLevel("riding"),
        });
        room.onMessage("mounting", (m: { id: string }) => this.avatars.get(m.id)?.view.crouch(500));
        room.onMessage("chestLoot", (m: { coins: number; items: { def: string; qty: number }[] }) => {
          audio.play("coins", { volume: 0.6 });
          const what = m.items.map((i) => `${ITEMS[i.def]?.icon ?? ""} ${ITEMS[i.def]?.name ?? i.def}${i.qty > 1 ? ` ×${i.qty}` : ""}`).join(", ");
          combatUi.toast(`📦 Treasure! 🪙 ${m.coins}${what ? ` and ${what}` : ""}.`);
        });
        room.onMessage("rejected", (m: { reason: string }) => {
          if (m.reason === "chest empty") combatUi.toast("📦 Empty — you've already opened this one today. It fills again tomorrow.");
        });
        room.onMessage("skills", (m: { xp?: Partial<Record<SkillId, number>> }) => {
          if (m.xp) this.skillXp = m.xp;
        });
        // Waystones (owner request).
        this.waystonePanel = new WaystonePanel(uiRoot, room, {
          toast: (text) => combatUi.toast(text),
          coins: () => this.hud?.wallet.coins ?? 0,
          found: () => this.waystonesFound,
        });
        room.onMessage("waystones", (m: { found: string[] }) => {
          this.waystonesFound = new Set(m.found);
          this.drawWaystones();
        });
        room.onMessage("waystoneFound", (m: { id: string; found: string[] }) => {
          this.waystonesFound = new Set(m.found);
          this.drawWaystones();
          const w = WAYSTONES.find((s) => s.id === m.id);
          audio.play("jingleQuest", { volume: 0.4 });
          combatUi.toast(`🔷 You found the ${w?.name ?? ""} waystone! Tap any waystone to travel here.`);
        });
        room.onMessage("attuned", (m: { id: string }) => this.waystoneGlow(m.id, 0x7fd8ff, 14));
        room.onMessage("waystoneCast", (m: { id: string }) => this.waystoneGlow(m.id, 0x9fe6ff, 22));
        room.onMessage("waystoneArrive", (m: { id: string }) => this.time.delayedCall(350, () => this.waystoneGlow(m.id, 0xffffff, 10)));
        const farm = new FarmView(this, {
          room,
          mapName: () => this.world?.name ?? "",
          myName,
          avatar: (id) => this.avatars.get(id)?.view,
          toast: (text) => combatUi.toast(text),
        });
        this.farm = farm;
        // Wildkin (owner request 2026-12-12): wild creatures, companions and the journal.
        this.wildkinView = new WildkinView(this, room, {
          mapName: () => this.world?.name ?? "",
          avatar: (id) => {
            const v = this.avatars.get(id)?.view;
            return v ? { x: v.feet.x, y: v.feet.y, face: v.facing } : undefined;
          },
          floatText: (text, x, y, colour = "#ffffff") => {
            const t = this.add.text(x, y, text, { fontFamily: "system-ui, sans-serif", fontSize: "9px", color: colour, stroke: "#000000", strokeThickness: 2 }).setOrigin(0.5, 1).setResolution(4).setDepth(y + 1000);
            this.tweens.add({ targets: t, y: y - 14, alpha: 0, duration: 900, ease: "Quad.easeOut", onComplete: () => t.destroy() });
            float3d(text, x, y, colour);
          },
        });
        this.kinPanel = new KinPanel(uiRoot, room, { toast: (text) => combatUi.toast(text) });
        this.aiTalkBox = new AiTalkBox(uiRoot, room, {
          toast: (text) => combatUi.toast(text),
          typing: (on) => {
            const ui = this.scene.get("ui") as UIScene;
            if (ui.moveInput) ui.moveInput.typing = on;
          },
        });
        if (this.hud)
          this.hud.onUse = (target) => {
            if (!target.startsWith("wild:")) return false;
            const id = target.slice(5);
            const w = (room.state as unknown as { wildkin?: Map<string, { species: string }> }).wildkin?.get(id);
            if (w) this.kinPanel?.offerTo(id, w.species);
            return true;
          };
        new FarmPanel(uiRoot, room, {
          plot: (id) => farm.plot(id),
          items: () => bag.contents,
          myName,
          season: () => worldTime(Date.now() + this.serverOffset + this.devTimeShift).season,
          serverNow: () => Date.now() + this.serverOffset,
        });
        this.combat = new CombatView(this, {
          room,
          map: () => this.map,
          mapName: () => this.world?.name ?? "",
          myPosition: () => this.predictor?.position ?? null,
          moveDirection: () => ui.moveInput?.direction() ?? { x: 0, y: 0 },
          avatar: (id) => this.avatars.get(id)?.view,
          serverNow: () => Date.now() + this.serverOffset,
        }, combatUi);
        this.lock = new TargetLock(this, uiRoot, {
          myPosition: () => this.predictor?.position ?? null,
          enemiesNear: (me, range) => this.combat?.enemiesNear(me, range) ?? [],
          resolve: (kind, id) => this.lockInfo(kind, id),
        });
        this.combat.lockedAim = () => this.lock?.aim() ?? null;
      }
      // Phone locked or signal lost: the game reconnects by itself (the server keeps your place).
      room.onDrop(() => say("Connection lost — reconnecting…"));
      room.onReconnect(() => say("Reconnected!", 3000));
      room.onLeave((code) => {
        this.room = null;
        if (code === 4001) {
          say("You're playing on another device or tab now.");
          return;
        }
        if (code === 4002) {
          // Task 4.4: passed the family on — come back as the heir once the scene has played.
          const wait = () => (legacyPlaying ? setTimeout(wait, 200) : location.reload());
          setTimeout(wait, 600);
          return;
        }
        // Couldn't reconnect in time: start fresh (you'll be back at the inn or your bed).
        say("Connection lost — rejoining…");
        setTimeout(() => location.reload(), 1500);
      });
    } catch {
      say("Could not reach the world. Please try again in a few minutes.");
    }
  }

  /** True if this account already has a name (the creator is done). Recovers a forgotten account. */
  private async hasCharacter(): Promise<boolean> {
    try {
      return (await account.me()).name !== "";
    } catch (err) {
      if (err instanceof ApiError && err.status === 401 && (await account.recover())) {
        return (await account.me()).name !== "";
      }
      return false;
    }
  }

  /** The opening: a short, skippable glide from the crossroads into the inn (docs/DESIGN_NOTES.md). */
  /** True while a quest cutscene is on screen (so two never stack). */
  private questSceneOn = false;
  private ambient?: Ambient;

  /**
   * A quest's cutscene, in whichever view you're using: the 2D camera and the 3D camera both
   * glide to the quest giver and back. Only words and camera; the server already decided the rest.
   */
  private async playQuestScene(root: HTMLElement, id: string, moment: QuestMoment | "saga") {
    const script = moment === "saga" ? SAGA_BY_ID[id]?.scene : questScene(id, moment);
    if (!script || this.questSceneOn || !this.room) return;
    const me = this.avatars.get(this.room.sessionId);
    if (!me) return;
    const giverId = (moment === "saga" ? SAGA_BY_ID[id]?.npc : QUEST_BY_ID[id]?.giver) ?? "";
    const giver = this.npcs.get(giverId);
    const you = () => ({ x: me.view.feet.x, y: me.view.feet.y });
    const steps: CutsceneStep[] = [];
    for (const s of script) {
      if ("narrate" in s) steps.push({ narrate: s.narrate });
      else if ("say" in s) steps.push({ say: s.say, speaker: giver?.name ?? "" });
      else {
        // Look at the giver only if they're here on this map.
        const at = s.look === "giver" ? (giver ? { x: giver.view.feet.x, y: giver.view.feet.y - 8 } : null) : you();
        if (at) steps.push({ pan: at, ms: s.ms, wait: true });
      }
    }
    if (!steps.some((s) => "narrate" in s || "say" in s)) return;
    this.questSceneOn = true;
    // Play-test: a scene that started mid-conversation ate the choice you were making ("Any work
    // in the stables?"). Let the conversation finish first (up to a minute), then play it.
    for (let i = 0; i < 300 && this.hud?.dialogOpen; i++) await new Promise((r) => setTimeout(r, 200));
    this.hud?.closeDialog();
    const cam = this.cameras.main;
    cam.stopFollow();
    const pan = (x: number, y: number, ms: number) => {
      cam.pan(x, y, ms, "Sine.easeInOut", true);
      this.view3d?.pan(x, y, ms);
    };
    try {
      await playCutscene(root, steps, { pan });
    } finally {
      // Back to following you.
      const home = you();
      pan(home.x, home.y, 350);
      await new Promise((r) => setTimeout(r, 360));
      cam.startFollow(me.view.root, true, 1, 1);
      this.view3d?.release();
      this.questSceneOn = false;
    }
  }

  private async playOpening(root: HTMLElement) {
    const cam = this.cameras.main;
    const at = (tx: number, ty: number) => ({ x: tx * 16 + 8, y: ty * 16 + 8 });
    // Outside first: the crossroads, then the inn's door; then step inside.
    const crossroads = at(64, 78);
    try {
      await this.switchMap("crossroads", crossroads);
    } catch {
      return; // no map, no scene: go straight to the creator
    }
    cam.centerOn(crossroads.x, crossroads.y);
    audio.setMood("day");
    const steps: CutsceneStep[] = [
      { narrate: "All the roads of the realm meet at one place." },
      { pan: at(56, 66), ms: 3500 },
      { narrate: "The Crossroads Inn — a warm fire, cold ale, and more stories than tables." },
      { pan: at(53, 59), ms: 2500 },
    ];
    const skipped = await playCutscene(root, steps, { pan: (x, y, ms) => cam.pan(x, y, ms, "Sine.easeInOut") });
    // Through the door: fade, and you're inside.
    await this.fadeWorld(true, 300);
    audio.play("doorOpen", { volume: 0.6 });
    await this.switchMap(START_MAP).catch(() => undefined);
    const hall = this.map.points.find((p) => p.name === "inn_entry") ?? at(19, 15);
    cam.centerOn(hall.x, hall.y);
    void this.fadeWorld(false, 400);
    audio.setMood("tavern");
    // Play-test: "Skip" skipped one line at a time. Skipping the first part skips the whole opening.
    if (skipped) return;
    await playCutscene(root, [
      { pan: { x: hall.x, y: hall.y - 80 }, ms: 2500 },
      { narrate: "You arrive with a few coins, worn boots, and a name nobody here knows… yet." },
      { narrate: "So — who are you, traveller?" },
    ], { pan: (x, y, ms) => cam.pan(x, y, ms, "Sine.easeInOut") });
  }

  /** Runs every time a server update arrives. */
  private onServerUpdate(room: Room) {
    const state = room.state as WorldView | undefined;
    if (!state?.players) return;
    if (state.serverMs) this.serverOffset = state.serverMs - Date.now();
    const now = performance.now();
    const seen = new Set<string>();

    state.players.forEach((p, id) => {
      seen.add(id);
      const isMe = id === room.sessionId;
      let a = this.avatars.get(id);
      if (!a) {
        a = this.createAvatar(p, isMe);
        this.avatars.set(id, a);
        if (isMe) {
          this.predictor = new Predictor({ x: p.x, y: p.y }, this.map.grid);
          this.cameras.main.startFollow(a.view.root, true, 1, 1);
        }
      }
      if (isMe && this.predictor && !this.travelling) {
        const fix = this.predictor.reconcile({ x: p.x, y: p.y }, p.ack);
        this.correction.x -= fix.x;
        this.correction.y -= fix.y;
      } else {
        a.interp.add(now, { x: p.x, y: p.y });
      }
      if ((p.title ?? "") !== a.title || (p.wanted ?? 0) !== a.wanted || (p.guildTag ?? "") !== a.guildTag || (p.level ?? 1) !== a.level || (p.spouse ?? "") !== a.spouse || (p.family ?? "") !== a.family || `${p.noble ?? ""}|${p.office ?? ""}` !== a.noble) {
        const newlyWanted = (p.wanted ?? 0) > a.wanted;
        const levelled = a.level > 0 && (p.level ?? 1) > a.level;
        const newBand = levelled && levelBand(p.level ?? 1) !== levelBand(a.level);
        a.title = p.title ?? "";
        a.wanted = p.wanted ?? 0;
        a.guildTag = p.guildTag ?? "";
        a.spouse = p.spouse ?? "";
        a.family = p.family ?? "";
        a.noble = `${p.noble ?? ""}|${p.office ?? ""}`;
        a.level = p.level ?? 1;
        a.label.setText(nameLine(p.name, a.title, isMe, a.wanted, a.guildTag, a.level, a.spouse, a.family, p.noble ?? "", p.office ?? ""));
        // Criminals' names glow red; otherwise the higher your level, the brighter your name.
        const band = levelBand(a.level);
        a.label.setColor(a.wanted > 0 ? "#ff8a7a" : band.from > 1 ? band.colour : "#f3e6c8");
        if (band.glow && !a.wanted) a.label.setShadow(0, 0, band.glow, 6, true, true);
        else a.label.setShadow(0, 0, "#000000", 0, false, false);
        if (newlyWanted || newBand) this.tweens.add({ targets: a.label, scale: { from: newBand ? 1.6 : 1.35, to: 1 }, duration: newBand ? 700 : 400, ease: "Back.easeOut" });
        else if (levelled) this.tweens.add({ targets: a.label, scale: { from: 1.15, to: 1 }, duration: 260, ease: "Quad.easeOut" });
      }
      const look = dollKey(p);
      if (look !== a.look) {
        a.view.setTexture(dollTexture(this, p), dollBackTexture(this, p));
        a.look = look;
      }
    });

    this.syncNpcs(state, now);
    this.combat?.sync(state);
    this.survival?.sync(state as never);
    this.gather?.sync(state as never);
    this.farm?.sync(state as never);
    this.dishes?.sync(state as never);
    this.furnitureView?.sync(state as never);
    // Hungry, parched or freezing: you walk slower (the server says how much).
    const mine = state.players.get(room.sessionId) as { speed?: number } | undefined;
    if (this.predictor && mine?.speed) this.predictor.speed = mine.speed / 100;
    // Someone tipped the bard: everyone in the inn hears the requested song.
    if (state.bardSongSeq !== this.bardSongSeq) {
      const first = this.bardSongSeq === -1;
      this.bardSongSeq = state.bardSongSeq;
      if (!first && this.zone?.props.mood === "tavern") audio.playSong("tavern", state.bardSong);
    }

    for (const [id, a] of this.avatars) {
      if (seen.has(id)) continue;
      a.view.destroy();
      a.label.destroy();
      a.bubble?.destroy();
      this.avatars.delete(id);
      this.exactPos.delete(id);
    }
  }

  /** One frame. A bug in any one piece must never stop the whole game drawing (black screen). */
  override update(time: number, deltaMs: number) {
    try {
      this.frame(time, deltaMs);
    } catch (e) {
      if (!this.frameErrorShown) {
        this.frameErrorShown = true;
        console.error("Frame error (the game keeps running):", e);
      }
    }
  }

  private frameErrorShown = false;

  private frame(_time: number, deltaMs: number) {
    const room = this.room;
    if (!room) return;
    this.wildkinView?.update(deltaMs);
    this.sync3d();
    this.streamTimer -= deltaMs;
    if (this.world && this.streamTimer <= 0) {
      this.streamTimer = 250;
      void this.world.stream(this.cameras.main.worldView);
    }
    if (this.travelling) return;
    this.stepInput(room, deltaMs);
    this.checkPendingSit();
    this.checkPendingStone();
    this.draw(room, deltaMs);
    this.combat?.update(deltaMs);
    this.lock?.update(deltaMs);
    this.survival?.update(deltaMs);
    this.gather?.update(deltaMs);
    this.questView?.update(deltaMs);
    this.farm?.update(deltaMs);
    this.dishes?.update(deltaMs);
    this.minimap?.update(deltaMs);
    const v3 = this.view3d?.visible ? this.view3d : null;
    this.questArrow?.update(this.cameras.main, this.game.canvas, this.predictor?.position, v3 ? (x, y) => v3.worldToScreen(x, y) : undefined);
    this.homeUi?.update();
    this.mealPanel?.update();
    this.combatUi?.setPadVisible(!isIndoorMap(this.world?.name ?? ""));
    this.updateZone();
    this.updateWorld(deltaMs);
    // Last: keep names from covering each other, then put speech bubbles above the names.
    this.declutterLabels();
    for (const a of this.avatars.values()) a.bubble?.setPosition(a.label.x, snap(a.label.y - a.label.height));
  }

  /** Which way to walk this step: keys/joystick win; otherwise follow a tap-to-move route. */
  private wantedDirection(deltaMs: number): Vec2 {
    const ui = this.scene.get("ui") as UIScene;
    const manual = ui.moveInput?.direction() ?? { x: 0, y: 0 };
    if (manual.x !== 0 || manual.y !== 0) {
      this.path = [];
      this.pendingSit = null;
      return manual;
    }
    const me = this.predictor?.position;
    if (!me || this.path.length === 0) return { x: 0, y: 0 };
    // Drop waypoints we've reached (within a step).
    while (this.path.length) {
      const wp = this.path[0]!;
      const d = Math.hypot(wp.x - me.x, wp.y - me.y);
      if (d > (this.path.length === 1 ? 1.5 : STEP_PX)) break;
      this.path.shift();
    }
    const wp = this.path[0];
    if (!wp) return { x: 0, y: 0 };
    // Give up if something (another player, a wall corner) keeps us from moving.
    if (this.lastPathPos && Math.hypot(me.x - this.lastPathPos.x, me.y - this.lastPathPos.y) < 0.1) {
      this.stuckMs += deltaMs;
      if (this.stuckMs > 600) {
        this.path = [];
        return { x: 0, y: 0 };
      }
    } else this.stuckMs = 0;
    this.lastPathPos = { ...me };
    const dx = wp.x - me.x;
    const dy = wp.y - me.y;
    const d = Math.hypot(dx, dy);
    // Last waypoint: slow the final step so we stop on the spot instead of overshooting.
    const scale = this.path.length === 1 && d < STEP_PX ? d / STEP_PX : 1;
    return { x: Math.round((dx / d) * scale * 100) / 100, y: Math.round((dy / d) * scale * 100) / 100 };
  }

  /**
   * Fixed-rate input: one message per server tick while you're moving.
   * Starts counting the moment you press, so movement begins at once.
   */
  private stepInput(room: Room, deltaMs: number) {
    const predictor = this.predictor;
    if (!predictor) return;
    // Rolling, stunned or knocked down: no walking (the server wouldn't move you anyway).
    // Mid-swing you can walk, at half speed (owner request).
    const dir = this.combat?.locked() ? { x: 0, y: 0 } : this.wantedDirection(deltaMs);
    predictor.slow = this.combat?.moveFactor() ?? 1;
    for (const input of this.stepper.step(predictor, dir, deltaMs)) room.send("input", input);
  }

  private draw(room: Room, deltaMs: number) {
    const now = performance.now();
    // Fade out any server correction over a few frames.
    this.correction.x *= 0.8;
    this.correction.y *= 0.8;
    for (const [id, a] of this.avatars) {
      let pos: Vec2 | null;
      if (id === room.sessionId && this.predictor) {
        // Glide through the step in progress (drawn every frame, not just 20 times a second).
        const ahead = this.stepper.ahead(this.predictor, this.map.grid);
        pos = { x: ahead.x + this.correction.x, y: ahead.y + this.correction.y };
        // On a chair or in bed you're exactly where the server put you: the step glide would push
        // you back out of the (solid) bed or bench, so you lay beside it instead of in it.
        const st = room.state.players?.get(id) as { action?: string; x: number; y: number } | undefined;
        if (st?.action && isPose(st.action) && st.action !== "sittingFire") pos = { x: st.x, y: st.y };
      } else {
        pos = a.interp.sample(now);
      }
      if (!pos) continue;
      // The 3D view gets the exact position (the 2D one is snapped to whole pixels, which in 3D
      // shows as tiny jumps while walking).
      this.exactPos.set(id, pos);
      // Walk/idle animation, facing, depth and pixel snapping all happen in the view.
      a.view.update(pos.x, pos.y, deltaMs);
      // Under a tree crown or a roof you'd vanish: show yourself through it, faded.
      if (id === room.sessionId) {
        const hidden = this.world?.covered(pos.x, pos.y) ?? false;
        if (hidden) a.view.root.setDepth(DEPTH.above + 1);
        a.view.root.setAlpha(hidden ? 0.6 : 1);
      }
      a.label.setPosition(snap(pos.x), snap(pos.y - PLAYER_RADIUS - 6)).setDepth(DEPTH.labels);
    }
  }

  /** When people stand close, lift name labels so they don't cover each other (monsters' too). */
  private declutterLabels() {
    const bodies = [...this.avatars.values()].map((a) => ({ ...a.view.feet, h: 20 })).concat([...this.npcs.values()].map((n) => ({ ...n.view.feet, h: 20 })), this.combat?.bodies() ?? []);
    declutterLabels([...this.avatars.values()].map((a) => a.label).concat([...this.npcs.values()].map((n) => n.label), this.combat?.labels() ?? []), bodies, this.room ? this.avatars.get(this.room.sessionId)?.label : undefined);
  }


  private syncNpcs(state: WorldView, now: number) {
    const seen = new Set<string>();
    state.npcs?.forEach((n, id) => {
      let a = this.npcs.get(id);
      if (!a) {
        // Owner request: villagers look the same in 2D and 3D — both draw them from creator parts.
        const look = npcAppearance(n as unknown as Parameters<typeof npcAppearance>[0]);
        const age = (n as { age?: number }).age ?? 0;
        // Children: the same look, a shorter figure (whole art rows, so it stays crisp).
        const kid = age === 1;
        const front = kid ? childTexture(this, dollTexture(this, look)) : dollTexture(this, look);
        const view = new CharacterView(this, front, n.x, n.y, false);
        view.setTexture(front, kid ? childTexture(this, dollBackTexture(this, look)) : dollBackTexture(this, look));
        const label = this.add
          .text(snap(n.x), snap(n.y - PLAYER_RADIUS - 6 + (kid ? 3 : 0)), `${n.name} · ${n.title}`, {
            fontFamily: "system-ui, sans-serif",
            fontSize: "9px",
            color: "#ffe3a3",
            stroke: "#000000",
            strokeThickness: 3,
          })
          .setOrigin(0.5, 1)
          .setDepth(DEPTH.labels)
          .setResolution(WORLD_ZOOM)
          .setScale(LABEL_SCALE);
        a = { view, label, interp: new Interpolator(150), name: n.name, activity: n.activity, fx: 0, frame: n.frame, age, sitting: false, inBed: false };
        this.npcs.set(id, a);
      }
      a.activity = n.activity;
      a.interp.add(now, { x: n.x, y: n.y });
      seen.add(id);
    });
    // Out of view (or on another map now): gone from the screen.
    for (const [id, a] of this.npcs) {
      if (seen.has(id)) continue;
      a.view.destroy();
      a.label.destroy();
      this.npcs.delete(id);
    }
  }

  /** NPCs walk (with the walk cycle) and show what they're doing: music while performing, zzz while asleep. */
  private updateNpcs(deltaMs: number) {
    const now = performance.now();
    for (const a of this.npcs.values()) {
      const pos = a.interp.sample(now);
      if (!pos) continue;
      // Asleep: lie down in the nearest free bed instead of dozing on your feet.
      const bed = a.activity === "sleeping" ? this.npcBed(pos, a) : null;
      const at = bed ?? pos;
      if (!!bed !== a.inBed) {
        a.inBed = !!bed;
        a.view.setLying(a.inBed, true);
      }
      a.view.update(at.x, at.y, deltaMs);
      a.label.setPosition(snap(at.x), snap(at.y - PLAYER_RADIUS - 6 + (a.age === 1 ? 3 : 0)));
      // Elders sit down on a bench by the well (and get up to walk home).
      const sit = a.activity === "sitting";
      if (sit !== a.sitting) {
        a.sitting = sit;
        a.view.setSitting(sit);
      }
      a.fx -= deltaMs;
      if (a.fx > 0) continue;
      if (a.activity === "performing") {
        a.fx = 700 + Math.random() * 500;
        this.floatSymbol(pos.x + (Math.random() - 0.5) * 10, pos.y - 14, Math.random() < 0.5 ? "♪" : "♫", "#ffe3a3");
      } else if (a.activity === "sleeping") {
        a.fx = 1400;
        this.floatSymbol(at.x + 5, at.y - 14, "z", "#cfe0ff");
      } else if (a.activity === "playing") {
        // Children at play: a skip and a hop (tag, hopscotch).
        a.fx = 700 + Math.random() * 1800;
        a.view.hop(3, 260);
      } else if (a.activity === "learning") {
        a.fx = 2600 + Math.random() * 1600;
        this.floatSymbol(pos.x + 4, pos.y - 12, Math.random() < 0.5 ? "A" : "b", "#fff6d8");
      }
    }
  }

  /**
   * The bed a sleeping villager lies in: the nearest bed within a few tiles of where they sleep that
   * nobody else (player or villager) is lying in. Only how they're drawn — the server keeps them on
   * their spot.
   */
  private npcBed(near: { x: number; y: number }, self: NpcAvatar): { x: number; y: number } | null {
    let best: { x: number; y: number } | null = null;
    let bestD = 80;
    for (const pt of this.map.points) {
      if (pt.type !== "bed") continue;
      const d = Math.hypot(pt.x - near.x, pt.y - near.y);
      if (d >= bestD) continue;
      const spot = seatSpot("bed", pt.x, pt.y);
      const taken = (v: { feet: { x: number; y: number } }) => Math.hypot(v.feet.x - spot.x, v.feet.y - spot.y) < 6;
      const me = this.predictor?.position;
      if (me && Math.hypot(me.x - spot.x, me.y - spot.y) < 6) continue;
      if ([...this.avatars.values()].some((o) => taken(o.view))) continue;
      if ([...this.npcs.values()].some((o) => o !== self && o.inBed && taken(o.view))) continue;
      best = { x: spot.x, y: spot.y };
      bestD = d;
    }
    return best;
  }

  /** A small symbol that drifts up and fades (music notes, sleep). */
  private floatSymbol(x: number, y: number, text: string, colour: string) {
    const t = this.add
      .text(x, y, text, { fontFamily: "serif", fontSize: "9px", color: colour, stroke: "#000000", strokeThickness: 2 })
      .setOrigin(0.5)
      .setDepth(DEPTH.labels - 1)
      .setResolution(WORLD_ZOOM);
    this.tweens.add({ targets: t, y: y - 14, x: x + (Math.random() - 0.5) * 8, alpha: 0, duration: 1800, ease: "Sine.easeOut", onComplete: () => t.destroy() });
  }

  /** A trade done between two players (task 3.1): coins hop between them and sparkle. */
  private repGain(m: RepGain, toast: (text: string) => void) {
    const me = this.room ? this.avatars.get(this.room.sessionId)?.view : undefined;
    const bits = [
      ...m.changes.map((c) => `${c.delta > 0 ? "+" : ""}${c.delta} ${FACTIONS[c.id as FactionId]?.icon ?? ""}`),
      ...(m.fame ? [`+${m.fame} ⭐`] : []),
      ...(m.infamy ? [`+${m.infamy} 💀`] : []),
    ];
    if (me && bits.length) {
      const t = this.add.text(me.feet.x, me.feet.y - 30, bits.join("  "), { fontSize: "7px", color: m.changes.some((c) => c.delta < 0) ? "#ff9a8a" : "#fff2b0", stroke: "#3a2a1a", strokeThickness: 2, resolution: 4 }).setOrigin(0.5).setDepth(200_002);
      this.tweens.add({ targets: t, y: t.y - 14, duration: 1400, ease: "Sine.easeOut" });
      this.tweens.add({ targets: t, alpha: 0, delay: 1000, duration: 500, onComplete: () => t.destroy() });
    }
    for (const c of m.changes) {
      if (c.rose) {
        toast(`${FACTIONS[c.id as FactionId]?.icon ?? ""} The ${c.name} now see you as ${c.standing}!`);
        audio.play("jingleWelcome", { volume: 0.45 });
      } else if (c.fell) toast(`${FACTIONS[c.id as FactionId]?.icon ?? ""} The ${c.name} now see you as ${c.standing}.`);
    }
    for (const t of m.newTitles) toast(`🏅 New title: “${t.text}” — wear it from Skills (📜).`);
  }

  /** Crime and the law on screen: a red flash when caught or arrested, coins when a lift works. */
  private lawFlash(kind: "caught" | "coins" | "arrest" | "free") {
    const me = this.room ? this.avatars.get(this.room.sessionId)?.view : undefined;
    const cam = this.cameras.main;
    if (kind === "caught") {
      cam.flash(200, 255, 80, 60, false);
      this.exclaim(me, "❗");
    } else if (kind === "arrest") {
      cam.shake(220, 0.006);
      cam.flash(260, 255, 60, 40, false);
    } else if (kind === "free") cam.flash(300, 255, 255, 230, false);
    else if (me) this.coinShower(me.feet.x, me.feet.y - 10);
  }

  /** A big "!" (or other mark) pops over someone's head. */
  private exclaim(view: CharacterView | undefined, mark: string) {
    if (!view) return;
    const t = this.add.text(view.feet.x, view.feet.y - 28, mark, { fontSize: "12px", resolution: 4 }).setOrigin(0.5).setDepth(200_002).setScale(0.2);
    this.tweens.add({ targets: t, scale: 1, y: t.y - 6, duration: 220, ease: "Back.easeOut" });
    this.tweens.add({ targets: t, alpha: 0, delay: 1200, duration: 400, onComplete: () => t.destroy() });
  }

  /** A worker's little moments: a nod and a sparkle for a good answer, a hop and stars for a promotion. */
  private jobCheer(id: string, kind: "beat" | "promoted") {
    const view = this.avatars.get(id)?.view;
    if (!view) return;
    if (kind === "beat") {
      view.bob(1, -2, 120);
      const s = this.add.text(view.feet.x + 6, view.feet.y - 26, "✨", { fontSize: "9px", resolution: 4 }).setOrigin(0.5).setDepth(200_001);
      this.tweens.add({ targets: s, y: s.y - 8, alpha: 0, duration: 600, onComplete: () => s.destroy() });
      return;
    }
    view.bob(2, -5, 160);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const s = this.add.text(view.feet.x, view.feet.y - 18, "⭐", { fontSize: "8px", resolution: 4 }).setOrigin(0.5).setDepth(200_001);
      this.tweens.add({ targets: s, x: s.x + Math.cos(a) * 18, y: s.y + Math.sin(a) * 12 - 6, alpha: 0, duration: 900, ease: "Quad.easeOut", onComplete: () => s.destroy() });
    }
  }

  /** Founded or joined a guild, or promoted in one: a shield rises over their head with a little fanfare of sparks. */
  private guildCheer(id: string) {
    const view = this.avatars.get(id)?.view;
    if (!view) return;
    view.bob(2, -5, 160);
    const x = view.feet.x;
    const y = view.feet.y - 26;
    const shield = this.add.text(x, y + 6, "🛡️", { fontSize: "10px", resolution: 4 }).setOrigin(0.5).setDepth(200_001).setScale(0.3).setAlpha(0);
    this.tweens.add({ targets: shield, y, scale: 1, alpha: 1, duration: 380, ease: "Back.easeOut" });
    this.tweens.add({ targets: shield, y: y - 10, alpha: 0, delay: 1300, duration: 500, onComplete: () => shield.destroy() });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const s = this.add.text(x, y, i % 2 ? "✨" : "⭐", { fontSize: "7px", resolution: 4 }).setOrigin(0.5).setDepth(200_001);
      this.tweens.add({ targets: s, x: x + Math.cos(a) * 20, y: y + Math.sin(a) * 14, alpha: 0, delay: 250, duration: 800, ease: "Quad.easeOut", onComplete: () => s.destroy() });
    }
  }

  /** Name signs over each cottage on the ward street; the strongbox inside a house. */
  private drawHouseLabels() {
    for (const o of this.houseLabels) o.destroy();
    this.houseLabels = [];
    const name = this.world?.name;
    if (!this.map || (name !== "ward" && name !== "house")) return;
    for (const pt of this.map.points) {
      if (pt.type === "strongbox") {
        const box = this.add.text(pt.x, pt.y - 2, "🧰", { fontSize: "11px", resolution: 4 }).setOrigin(0.5).setDepth(pt.y + 8);
        this.houseLabels.push(box);
      }
      const m = /^plot_(\d+)_sign$/.exec(pt.name);
      if (!m) continue;
      const sign = this.wardSigns.find((s) => s.plot === Number(m[1]));
      const text = sign ? `${sign.dormant ? "💤 " : ""}${sign.owner}` : "For sale";
      const label = this.add
        .text(pt.x, pt.y - 14, `${m[1]} · ${text}`, { fontFamily: "Georgia, serif", fontSize: "6px", color: sign ? "#fff4d6" : "#ffe28a", backgroundColor: sign ? "#5a3b22cc" : "#2e6b34cc", padding: { x: 2, y: 1 }, resolution: 4 })
        .setOrigin(0.5, 1)
        .setDepth(DEPTH.labels - 2);
      this.houseLabels.push(label);
    }
  }

  /**
   * The guild hall (task 3.6d): the guild's banner (its colour and tag) over the hearth, the shared
   * chest, and each workshop the guild has built — or a dusty outline where one could go. Outside, two
   * pennants mark the Guild Hall door. `pop` makes the newly built thing (or the banner) arrive with a flourish.
   */
  private drawGuildHall(pop?: string) {
    for (const o of this.hallArt) o.destroy();
    this.hallArt = [];
    const name = this.world?.name;
    if (!this.map || (name !== GUILD_HALL_MAP && name !== "ward")) return;
    const look = this.hallLook;
    const colour = Phaser.Display.Color.HexStringToColor(GUILD_BANNER_COLOURS[look?.banner ?? 0] ?? "#b33a3a").color;
    const t = this.time.now / 1000;
    for (const pt of this.map.points) {
      if (pt.type === "guild_flag") {
        // A pennant on a pole that flutters in the wind.
        const g = this.add.graphics().setDepth(pt.y + 4);
        g.fillStyle(0x5a3b22, 1).fillRect(pt.x - 0.5, pt.y - 26, 1.5, 28);
        g.fillStyle(0xc9a227, 1).fillCircle(pt.x + 0.25, pt.y - 27, 1.4);
        const flag = this.add.triangle(pt.x + 1, pt.y - 24, 0, 0, 0, 8, 12, 4, 0xb33a3a).setOrigin(0, 0).setDepth(pt.y + 4);
        this.tweens.add({ targets: flag, scaleX: { from: 1, to: 0.78 }, duration: 700 + (pt.x % 5) * 60, yoyo: true, repeat: -1, ease: "Sine.easeInOut", delay: (t * 1000) % 400 });
        this.hallArt.push(g, flag);
        continue;
      }
      if (name !== GUILD_HALL_MAP || !look) continue;
      if (pt.type === "guild_banner") {
        const g = this.add.graphics().setDepth(pt.y + 2);
        g.fillStyle(0x3b2616, 1).fillRect(pt.x - 12, pt.y - 30, 24, 2);
        g.fillStyle(0xc9a227, 1).fillCircle(pt.x - 12, pt.y - 29, 1.5).fillCircle(pt.x + 12, pt.y - 29, 1.5);
        g.fillStyle(colour, 1).fillRect(pt.x - 9, pt.y - 28, 18, 22);
        g.fillTriangle(pt.x - 9, pt.y - 6, pt.x + 9, pt.y - 6, pt.x, pt.y);
        g.fillStyle(0x000000, 0.18).fillRect(pt.x + 5, pt.y - 28, 4, 22);
        g.lineStyle(1, 0xc9a227, 0.9).strokeRect(pt.x - 8, pt.y - 27, 16, 20);
        const tag = this.add
          .text(pt.x, pt.y - 17, look.tag, { fontFamily: "Georgia, serif", fontStyle: "bold", fontSize: "7px", color: look.banner === 7 ? "#3b2616" : "#fff4d6", resolution: 4 })
          .setOrigin(0.5)
          .setDepth(pt.y + 3);
        const crest = this.add.text(pt.x, pt.y - 9, "🛡️", { fontSize: "6px", resolution: 4 }).setOrigin(0.5).setDepth(pt.y + 3);
        this.hallArt.push(g, tag, crest);
        if (pop === "banner") {
          // The banner unrolls down from its rod.
          for (const o of [g, tag, crest]) {
            const y = o.y;
            o.setAlpha(0).setY(y - 8);
            this.tweens.add({ targets: o, y, alpha: 1, duration: 550, ease: "Back.easeOut" });
          }
        }
        continue;
      }
      if (pt.type === "guild_chest") {
        const chest = this.add.text(pt.x, pt.y - 3, "🗃️", { fontSize: "13px", resolution: 4 }).setOrigin(0.5).setDepth(pt.y + 8);
        this.hallArt.push(chest);
        continue;
      }
      if (!pt.type.startsWith("gh_")) continue;
      const station = pt.type.slice(3);
      const built = hallStations(look.upgrades).includes(station);
      if (built) {
        const icon = this.add.text(pt.x, pt.y - 4, STATION_ICONS[station] ?? "🛠️", { fontSize: "14px", resolution: 4 }).setOrigin(0.5).setDepth(pt.y + 8);
        this.hallArt.push(icon);
        const upgrade = GUILD_UPGRADE_IDS.find((u) => (GUILD_UPGRADES[u].stations as readonly string[]).includes(station));
        if (pop && pop === upgrade) {
          icon.setScale(0.2).setAlpha(0);
          this.tweens.add({ targets: icon, scale: 1, alpha: 1, duration: 500, ease: "Back.easeOut" });
          const ring = this.add.circle(pt.x, pt.y - 4, 4, 0xffd34d, 0.5).setDepth(pt.y + 9).setBlendMode(Phaser.BlendModes.ADD);
          this.tweens.add({ targets: ring, scale: 5, alpha: 0, duration: 700, onComplete: () => ring.destroy() });
          for (let i = 0; i < 6; i++) {
            const a = (i / 6) * Math.PI * 2;
            const s = this.add.text(pt.x, pt.y - 4, "✨", { fontSize: "6px", resolution: 4 }).setOrigin(0.5).setDepth(pt.y + 9);
            this.tweens.add({ targets: s, x: pt.x + Math.cos(a) * 16, y: pt.y - 4 + Math.sin(a) * 10, alpha: 0, duration: 800, ease: "Quad.easeOut", onComplete: () => s.destroy() });
          }
          audio.play("jingleQuest", { volume: 0.35 });
        }
      } else {
        // Not built yet: a dusty outline on the floor.
        const g = this.add.graphics().setDepth(pt.y - 4);
        g.lineStyle(1, 0xd9c39a, 0.35).strokeRect(pt.x - 7, pt.y - 7, 14, 12);
        const q = this.add.text(pt.x, pt.y - 1, "🔒", { fontSize: "6px", resolution: 4 }).setOrigin(0.5).setDepth(pt.y - 3).setAlpha(0.5);
        this.hallArt.push(g, q);
      }
    }
  }

  /** Hearts (or a scowl) float up over a villager who was just given a gift. */
  private giftHearts(id: string, npc: string, taste: GiftTaste) {
    const n = this.npcs.get(npc)?.view;
    const p = this.avatars.get(id)?.view;
    p?.bob(1, -2, 120);
    if (!n) return;
    n.bob(taste === "loved" ? 3 : 1, -3, 140);
    const icon = taste === "loved" ? "❤️" : taste === "liked" ? "💗" : taste === "disliked" ? "💢" : "🙂";
    const count = taste === "loved" ? 6 : taste === "liked" ? 3 : 1;
    const { x, y } = n.feet;
    for (let i = 0; i < count; i++) {
      const s = this.add.text(x + (i - (count - 1) / 2) * 5, y - 26, icon, { fontSize: "8px", resolution: 4 }).setOrigin(0.5).setDepth(200_001).setScale(0.3);
      this.tweens.add({ targets: s, scale: 1, y: y - 40 - Math.random() * 8, x: s.x + (Math.random() - 0.5) * 10, duration: 700, delay: i * 90, ease: "Back.easeOut" });
      this.tweens.add({ targets: s, alpha: 0, delay: 1100 + i * 90, duration: 400, onComplete: () => s.destroy() });
    }
  }

  /** Courting: a ring of hearts. Proposing: you kneel, a ring sparkles, hearts burst. */
  private romanceGlow(id: string, npc: string, kind: string) {
    const p = this.avatars.get(id)?.view;
    const n = this.npcs.get(npc)?.view;
    if (!p) return;
    const at = n ? { x: (p.feet.x + n.feet.x) / 2, y: (p.feet.y + n.feet.y) / 2 - 14 } : { x: p.feet.x, y: p.feet.y - 24 };
    if (kind === "propose") {
      p.crouch(1600);
      const ring = this.add.text(p.feet.x, p.feet.y - 14, "💍", { fontSize: "8px", resolution: 4 }).setOrigin(0.5).setDepth(200_001).setScale(0.2);
      this.tweens.add({ targets: ring, scale: 1.2, y: p.feet.y - 24, duration: 600, ease: "Back.easeOut" });
      this.tweens.add({ targets: ring, alpha: 0, delay: 2200, duration: 500, onComplete: () => ring.destroy() });
      const glint = this.add.circle(p.feet.x, p.feet.y - 24, 3, 0xffffff, 0.8).setDepth(200_002).setBlendMode(Phaser.BlendModes.ADD);
      this.tweens.add({ targets: glint, scale: 4, alpha: 0, delay: 500, duration: 600, onComplete: () => glint.destroy() });
    }
    const hearts = kind === "propose" ? 12 : 8;
    for (let i = 0; i < hearts; i++) {
      const a = (i / hearts) * Math.PI * 2;
      const s = this.add.text(at.x, at.y, i % 3 ? "💕" : "🌹", { fontSize: "7px", resolution: 4 }).setOrigin(0.5).setDepth(200_001).setAlpha(0);
      this.tweens.add({ targets: s, alpha: 1, x: at.x + Math.cos(a) * 22, y: at.y + Math.sin(a) * 14, duration: 700, delay: (kind === "propose" ? 700 : 0) + i * 40, ease: "Quad.easeOut" });
      this.tweens.add({ targets: s, alpha: 0, y: s.y - 30, delay: 1700 + i * 40, duration: 700, onComplete: () => s.destroy() });
    }
    n?.bob(2, -4, 160);
  }

  /**
   * The wedding at the chapel: your betrothed walks in beside you, the bells ring, petals drift down
   * over everyone there and a banner says "Just married!".
   */
  private weddingScene(m: { id: string; npc: string; name: string; frame: number }) {
    const p = this.avatars.get(m.id)?.view;
    if (!p) return;
    const { x, y } = p.feet;
    const partner = new CharacterView(this, { key: SHEETS.chars.key, frame: m.frame }, x + 30, y, false);
    partner.root.setAlpha(0);
    this.tweens.add({ targets: partner.root, alpha: 1, duration: 600 });
    const tag = this.add.text(x + 14, y - PLAYER_RADIUS - 16, `${m.name}`, { fontFamily: "system-ui, sans-serif", fontSize: "10px", color: "#ffd0e6", stroke: "#000000", strokeThickness: 3 }).setOrigin(0.5, 1).setDepth(DEPTH.labels).setResolution(WORLD_ZOOM).setAlpha(0);
    this.tweens.add({ targets: tag, alpha: 1, delay: 600, duration: 400 });
    // They walk up beside you.
    let walked = 0;
    const walk = this.time.addEvent({
      delay: 16,
      repeat: 60,
      callback: () => {
        walked = Math.min(1, walked + 1 / 60);
        partner.update(x + 30 - 16 * walked, y, 16);
        tag.setX(x + 30 - 16 * walked);
      },
    });
    audio.play("jingleQuest", { volume: 0.6 });
    this.time.delayedCall(900, () => audio.play("jingleWelcome", { volume: 0.5 }));
    // Petals over the whole view.
    const cam = this.cameras.main;
    for (let i = 0; i < 40; i++) {
      const px = cam.worldView.x + Math.random() * cam.worldView.width;
      const s = this.add.text(px, cam.worldView.y - 10, i % 4 ? "🌸" : "💮", { fontSize: "6px", resolution: 4 }).setOrigin(0.5).setDepth(200_000);
      this.tweens.add({ targets: s, y: cam.worldView.y + cam.worldView.height + 10, x: px + (Math.random() - 0.5) * 60, angle: 360 * (Math.random() > 0.5 ? 1 : -1), duration: 3000 + Math.random() * 2500, delay: Math.random() * 3000, onComplete: () => s.destroy() });
    }
    this.time.delayedCall(1100, () => {
      p.bob(3, -4, 160);
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        const h = this.add.text(x + 7, y - 20, "💖", { fontSize: "7px", resolution: 4 }).setOrigin(0.5).setDepth(200_001);
        this.tweens.add({ targets: h, x: x + 7 + Math.cos(a) * 26, y: y - 20 + Math.sin(a) * 16, alpha: 0, duration: 1200, ease: "Quad.easeOut", onComplete: () => h.destroy() });
      }
    });
    const banner = document.createElement("div");
    banner.className = "romance-banner wedding";
    banner.innerHTML = `<h2>💒 Just married!</h2><p>The bells ring for ${m.name}.</p>`;
    document.getElementById("ui")?.append(banner);
    banner.animate(
      [{ opacity: 0, transform: "translate(-50%, -50%) scale(0.7)" }, { opacity: 1, transform: "translate(-50%, -50%) scale(1.05)", offset: 0.12 }, { opacity: 1, transform: "translate(-50%, -50%) scale(1)", offset: 0.9 }, { opacity: 0, transform: "translate(-50%, -56%)" }],
      { duration: 5500, easing: "ease-out" },
    ).onfinish = () => banner.remove();
    // Later they head home to your cottage.
    this.time.delayedCall(8000, () => {
      walk.remove();
      this.tweens.add({ targets: [partner.root, tag], alpha: 0, duration: 800, onComplete: () => { partner.destroy(); tag.destroy(); } });
    });
  }

  /** Petals drifting down over the whole view (weddings). */
  private petals(count = 40) {
    const cam = this.cameras.main;
    for (let i = 0; i < count; i++) {
      const px = cam.worldView.x + Math.random() * cam.worldView.width;
      const s = this.add.text(px, cam.worldView.y - 10, i % 4 ? "🌸" : "💮", { fontSize: "6px", resolution: 4 }).setOrigin(0.5).setDepth(200_000);
      this.tweens.add({ targets: s, y: cam.worldView.y + cam.worldView.height + 10, x: px + (Math.random() - 0.5) * 60, angle: 360 * (Math.random() > 0.5 ? 1 : -1), duration: 3000 + Math.random() * 2500, delay: Math.random() * 3000, onComplete: () => s.destroy() });
    }
  }

  /** Two players wed at the chapel (task 3.7b): they turn to each other, hearts, petals, bells. */
  private playerWedding(a: string, b: string) {
    const A = this.avatars.get(a);
    const B = this.avatars.get(b);
    if (!A || !B) return;
    A.view.face(B.view.feet.x - A.view.feet.x, 3000);
    B.view.face(A.view.feet.x - B.view.feet.x, 3000);
    audio.play("jingleQuest", { volume: 0.6 });
    this.time.delayedCall(900, () => audio.play("jingleWelcome", { volume: 0.5 }));
    this.petals();
    const mid = { x: (A.view.feet.x + B.view.feet.x) / 2, y: (A.view.feet.y + B.view.feet.y) / 2 - 20 };
    this.time.delayedCall(700, () => {
      A.view.bob(3, -4, 160);
      B.view.bob(3, -4, 160);
      for (let i = 0; i < 12; i++) {
        const ang = (i / 12) * Math.PI * 2;
        const h = this.add.text(mid.x, mid.y, i % 2 ? "💖" : "💍", { fontSize: "7px", resolution: 4 }).setOrigin(0.5).setDepth(200_001);
        this.tweens.add({ targets: h, x: mid.x + Math.cos(ang) * 30, y: mid.y + Math.sin(ang) * 18, alpha: 0, duration: 1400, ease: "Quad.easeOut", onComplete: () => h.destroy() });
      }
    });
    const banner = document.createElement("div");
    banner.className = "romance-banner wedding";
    banner.innerHTML = `<h2>💒 Just married!</h2><p></p>`;
    banner.querySelector("p")!.textContent = `${A.name} and ${B.name}`;
    document.getElementById("ui")?.append(banner);
    banner.animate(
      [{ opacity: 0, transform: "translate(-50%, -50%) scale(0.7)" }, { opacity: 1, transform: "translate(-50%, -50%) scale(1.05)", offset: 0.12 }, { opacity: 1, transform: "translate(-50%, -50%) scale(1)", offset: 0.9 }, { opacity: 0, transform: "translate(-50%, -56%)" }],
      { duration: 5500, easing: "ease-out" },
    ).onfinish = () => banner.remove();
  }

  /** A new friendship or bond (task 3.7b): a little burst between the two; a proposal: kneel. */
  private bondGlow(a: string, b: string, kind: string) {
    const A = this.avatars.get(a)?.view;
    const B = this.avatars.get(b)?.view;
    if (!A) return;
    if (kind === "propose") {
      A.crouch(1800);
      const ring = this.add.text(A.feet.x, A.feet.y - 14, "💍", { fontSize: "8px", resolution: 4 }).setOrigin(0.5).setDepth(200_001).setScale(0.2);
      this.tweens.add({ targets: ring, scale: 1.2, y: A.feet.y - 24, duration: 600, ease: "Back.easeOut" });
      this.tweens.add({ targets: ring, alpha: 0, delay: 2400, duration: 500, onComplete: () => ring.destroy() });
      return;
    }
    if (!B) return;
    const mid = { x: (A.feet.x + B.feet.x) / 2, y: (A.feet.y + B.feet.y) / 2 - 18 };
    const icon = kind === "best" ? "⭐" : kind === "sibling" ? "🤝" : "✨";
    A.bob(1, -3, 140);
    B.bob(1, -3, 140);
    const big = this.add.text(mid.x, mid.y, kind === "friend" ? "🤝" : icon, { fontSize: "10px", resolution: 4 }).setOrigin(0.5).setDepth(200_001).setScale(0.2);
    this.tweens.add({ targets: big, scale: 1.2, y: mid.y - 8, duration: 500, ease: "Back.easeOut" });
    this.tweens.add({ targets: big, alpha: 0, delay: 1500, duration: 500, onComplete: () => big.destroy() });
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      const s = this.add.text(mid.x, mid.y, icon === "🤝" ? "✨" : icon, { fontSize: "6px", resolution: 4 }).setOrigin(0.5).setDepth(200_001);
      this.tweens.add({ targets: s, x: mid.x + Math.cos(ang) * 20, y: mid.y + Math.sin(ang) * 12, alpha: 0, duration: 900, delay: 200, ease: "Quad.easeOut", onComplete: () => s.destroy() });
    }
  }

  /** My spouse at home: they stand by the hearth and wander between it and the window. */
  private drawSpouse() {
    if (this.spouseArt) {
      this.spouseArt.timer.remove();
      this.spouseArt.view.destroy();
      this.spouseArt.label.destroy();
      this.spouseArt = null;
    }
    const id = this.hearts?.spouse();
    const npc = id ? this.room?.state.npcs?.get(id) : undefined;
    const fire = this.map?.points.find((p) => p.name === "campfire_home");
    if (!this.atHome || !npc || !fire || this.world?.name !== "house") return;
    const spots = [{ x: fire.x + 26, y: fire.y + 10 }, { x: fire.x + 90, y: fire.y + 4 }, { x: fire.x + 60, y: fire.y + 30 }];
    let at = { ...spots[0]! };
    const view = new CharacterView(this, { key: SHEETS.chars.key, frame: npc.frame }, at.x, at.y, false);
    const label = this.add
      .text(at.x, at.y - PLAYER_RADIUS - 6, `${npc.name} 💍`, { fontFamily: "system-ui, sans-serif", fontSize: "10px", color: "#ffd0e6", stroke: "#000000", strokeThickness: 3 })
      .setOrigin(0.5, 1)
      .setDepth(DEPTH.labels)
      .setResolution(WORLD_ZOOM);
    view.root.setAlpha(0);
    this.tweens.add({ targets: view.root, alpha: 1, duration: 500 });
    let target = at;
    let i = 0;
    const timer = this.time.addEvent({
      delay: 16,
      loop: true,
      callback: () => {
        const dx = target.x - at.x;
        const dy = target.y - at.y;
        const d = Math.hypot(dx, dy);
        if (d < 0.5) {
          if (Math.random() < 0.004) target = spots[++i % spots.length]!;
        } else {
          const step = Math.min(d, 0.5);
          at = { x: at.x + (dx / d) * step, y: at.y + (dy / d) * step };
        }
        view.update(at.x, at.y, 16);
        label.setPosition(at.x, at.y - PLAYER_RADIUS - 6);
      },
    });
    this.spouseArt = { view, label, timer };
  }

  /** The children who live here wander about the cottage; the family crest hangs over the hearth (task 3.7c). */
  private drawChildren() {
    for (const c of this.childArt) {
      c.timer.remove();
      c.view.destroy();
      c.label.destroy();
    }
    this.childArt = [];
    this.houseCrest?.destroy();
    this.houseCrest = null;
    const v = this.household;
    const fire = this.map?.points.find((p) => p.name === "campfire_home");
    if (!v || !fire || this.world?.name !== "house") return;
    const crest = parseCrest(v.crest);
    if (crest) {
      this.houseCrest = this.crestArt(crest, fire.x, fire.y - 34).setDepth(DEPTH.labels - 1);
      this.tweens.add({ targets: this.houseCrest, alpha: { from: 0, to: 1 }, duration: 600 });
    }
    v.children.forEach((c, n) => {
      const scale = STAGE_SCALE[c.stage];
      const spots = [
        { x: fire.x - 30 - n * 14, y: fire.y + 22 },
        { x: fire.x + 40 + n * 10, y: fire.y + 40 },
        { x: fire.x - 10 + n * 18, y: fire.y + 56 },
        { x: fire.x + 70, y: fire.y + 18 + n * 8 },
      ];
      let at = { ...spots[n % spots.length]! };
      const view = new CharacterView(this, dollTexture(this, c.look), at.x, at.y, false);
      view.root.setScale(scale).setAlpha(0);
      this.tweens.add({ targets: view.root, alpha: 1, duration: 500, delay: n * 150 });
      const label = this.add
        .text(at.x, at.y - PLAYER_RADIUS * scale - 6, `${c.name}${v.family ? ` ${v.family}` : ""}`, { fontFamily: "system-ui, sans-serif", fontSize: "9px", color: "#ffe9b0", stroke: "#000000", strokeThickness: 3 })
        .setOrigin(0.5, 1)
        .setDepth(DEPTH.labels)
        .setResolution(WORLD_ZOOM);
      let target = at;
      let i = n;
      // Little ones toddle slowly; bigger children dash about.
      const speed = c.stage === "little" ? 0.3 : c.stage === "child" ? 0.7 : 0.5;
      const timer = this.time.addEvent({
        delay: 16,
        loop: true,
        callback: () => {
          const dx = target.x - at.x;
          const dy = target.y - at.y;
          const d = Math.hypot(dx, dy);
          if (d < 0.5) {
            if (Math.random() < (c.stage === "child" ? 0.01 : 0.005)) target = spots[++i % spots.length]!;
          } else {
            const step = Math.min(d, speed);
            at = { x: at.x + (dx / d) * step, y: at.y + (dy / d) * step };
          }
          view.update(at.x, at.y, 16);
          label.setPosition(at.x, at.y - PLAYER_RADIUS * scale - 6);
        },
      });
      this.childArt.push({ id: c.id, view, label, timer, at: () => at, scale });
    });
  }

  /** A crest drawn in the world: shield shape, field, a diagonal stripe, the emblem. */
  private crestArt(c: { shape: string; field: number; stripe: number; emblem: keyof typeof EMBLEM_ICONS }, x: number, y: number): Phaser.GameObjects.Container {
    const g = this.add.graphics();
    const field = Phaser.Display.Color.HexStringToColor(CREST_COLOURS[c.field] ?? "#555555").color;
    const stripe = Phaser.Display.Color.HexStringToColor(CREST_COLOURS[c.stripe] ?? "#999999").color;
    const w = 12;
    const h = 14;
    const outline: Phaser.Types.Math.Vector2Like[] =
      c.shape === "round"
        ? Array.from({ length: 16 }, (_, k) => ({ x: Math.cos((k / 16) * Math.PI * 2) * (w / 2), y: Math.sin((k / 16) * Math.PI * 2) * (h / 2) }))
        : c.shape === "kite"
          ? [{ x: -w / 2, y: -h / 2 }, { x: w / 2, y: -h / 2 }, { x: w / 2, y: 0 }, { x: 0, y: h / 2 + 2 }, { x: -w / 2, y: 0 }]
          : c.shape === "banner"
            ? [{ x: -w / 2, y: -h / 2 }, { x: w / 2, y: -h / 2 }, { x: w / 2, y: h / 2 }, { x: 0, y: h / 2 - 3 }, { x: -w / 2, y: h / 2 }]
            : [{ x: -w / 2, y: -h / 2 }, { x: w / 2, y: -h / 2 }, { x: w / 2, y: 1 }, { x: 0, y: h / 2 }, { x: -w / 2, y: 1 }];
    g.fillStyle(0x2a1e14, 1).fillPoints(outline.map((p) => new Phaser.Math.Vector2(p.x * 1.18, p.y * 1.14)), true);
    g.fillStyle(field, 1).fillPoints(outline.map((p) => new Phaser.Math.Vector2(p.x, p.y)), true);
    g.fillStyle(stripe, 1).fillTriangle(-w / 2, -h / 2 + 3, -w / 2 + 3, -h / 2, w / 2, h / 2 - 3).fillTriangle(-w / 2 + 3, -h / 2, w / 2, h / 2 - 3, w / 2 - 3, h / 2);
    const icon = this.add.text(0, 0, EMBLEM_ICONS[c.emblem], { fontSize: "7px", resolution: 4 }).setOrigin(0.5);
    return this.add.container(x, y, [g, icon]);
  }

  /** Adoption at the chapel: a child runs up, takes your hand, hearts and sparkles. */
  private adoptScene(id: string, name: string, look: Appearance) {
    const p = this.avatars.get(id)?.view;
    if (!p) return;
    let at = { x: p.feet.x - 40, y: p.feet.y + 6 };
    const kid = new CharacterView(this, dollTexture(this, look), at.x, at.y, false);
    kid.root.setScale(STAGE_SCALE.child).setAlpha(0);
    this.tweens.add({ targets: kid.root, alpha: 1, duration: 300 });
    const label = this.add.text(at.x, at.y - 14, name, { fontFamily: "system-ui, sans-serif", fontSize: "9px", color: "#ffe9b0", stroke: "#000000", strokeThickness: 3 }).setOrigin(0.5, 1).setDepth(DEPTH.labels).setResolution(WORLD_ZOOM);
    const goal = () => ({ x: p.feet.x - 12, y: p.feet.y + 2 });
    const timer = this.time.addEvent({
      delay: 16,
      loop: true,
      callback: () => {
        const g = goal();
        const dx = g.x - at.x;
        const dy = g.y - at.y;
        const d = Math.hypot(dx, dy);
        if (d > 0.5) at = { x: at.x + (dx / d) * Math.min(d, 0.9), y: at.y + (dy / d) * Math.min(d, 0.9) };
        kid.update(at.x, at.y, 16);
        label.setPosition(at.x, at.y - 14);
      },
    });
    this.time.delayedCall(900, () => {
      for (let i = 0; i < 10; i++) {
        const ang = (i / 10) * Math.PI * 2;
        const s = this.add.text(at.x + 6, at.y - 10, i % 2 ? "✨" : "💛", { fontSize: "6px", resolution: 4 }).setOrigin(0.5).setDepth(200_001);
        this.tweens.add({ targets: s, x: at.x + 6 + Math.cos(ang) * 18, y: at.y - 10 + Math.sin(ang) * 12 - 6, alpha: 0, duration: 1000, ease: "Quad.easeOut", onComplete: () => s.destroy() });
      }
    });
    this.time.delayedCall(4200, () => {
      this.tweens.add({
        targets: [kid.root, label],
        alpha: 0,
        duration: 600,
        onComplete: () => {
          timer.remove();
          kid.destroy();
          label.destroy();
        },
      });
    });
  }

  /** Spending time together: the child hops about, hearts float up. */
  private childPlay(id: string, child: string) {
    const kid = this.childArt.find((c) => c.id === child);
    const p = this.avatars.get(id)?.view;
    const at = kid ? kid.at() : p ? { x: p.feet.x, y: p.feet.y } : null;
    if (!at) return;
    if (kid) this.tweens.add({ targets: kid.view.root, y: "-=5", duration: 160, yoyo: true, repeat: 3, ease: "Quad.easeOut" });
    for (let i = 0; i < 6; i++) {
      const h = this.add.text(at.x + (Math.random() - 0.5) * 14, at.y - 12, i % 3 ? "❤" : "✨", { fontSize: "6px", color: "#ff8fb8", resolution: 4 }).setOrigin(0.5).setDepth(200_001);
      this.tweens.add({ targets: h, y: h.y - 16 - Math.random() * 8, alpha: 0, delay: i * 120, duration: 900, onComplete: () => h.destroy() });
    }
  }

  /** A new family name or crest: the crest rises over their head and shines. */
  private crestGlow(id: string) {
    const a = this.avatars.get(id);
    const crest = parseCrest(this.room?.state.players.get(id)?.crest ?? "");
    if (!a || !crest) return;
    const art = this.crestArt(crest, a.view.feet.x, a.view.feet.y - 26).setDepth(200_001).setScale(0.2);
    this.tweens.add({ targets: art, scale: 1.3, y: art.y - 8, duration: 600, ease: "Back.easeOut" });
    const shine = this.add.circle(art.x, art.y - 8, 4, 0xfff2b0, 0.8).setDepth(200_002).setBlendMode(Phaser.BlendModes.ADD);
    this.tweens.add({ targets: shine, scale: 4, alpha: 0, delay: 450, duration: 600, onComplete: () => shine.destroy() });
    this.tweens.add({ targets: art, alpha: 0, delay: 2400, duration: 500, onComplete: () => art.destroy() });
  }

  /**
   * Task 5.1: a world boss woke or fell. Everyone sees the banner and hears a distant roar; those
   * in the same place feel the ground shake (waking) or see the sky light up (its fall).
   */
  /** Big news waits until the arrival scene is over (so it doesn't cover the story). */
  private bossNewsAfter = 0;
  /** Still learning the controls: far-away world news is a quiet line, not a big banner. */
  private inPrologue = false;
  private bossToast?: (text: string) => void;
  private worldBossNews(m: WorldBossNews) {
    const wait = Math.max(this.bossNewsAfter - Date.now(), this.questSceneOn ? 4000 : 0);
    if (wait > 0) {
      this.time.delayedCall(wait, () => this.worldBossNews(m));
      return;
    }
    const root = document.getElementById("ui");
    const here = m.map === this.world?.name;
    if (this.inPrologue && !here) {
      this.bossToast?.(m.event === "awake" ? `🐉 Far away, ${m.name} wakes. (A fight for later!)` : `🏆 Far away, ${m.name} has fallen.`);
      return;
    }
    if (root) {
      const b = document.createElement("div");
      b.className = `romance-banner boss-banner ${m.event}`;
      const heroes = m.heroes.length ? `<p class="note">Heroes: ${m.heroes.map(escapeText).join(", ")}</p>` : "";
      b.innerHTML = m.event === "awake"
        ? `<h2>🐉 ${escapeText(m.name)} wakes!</h2><p>A roar rolls down from ${escapeText(m.where)}. Gather your friends — fire won't hurt it, frost will.</p>`
        : `<h2>🏆 ${escapeText(m.name)} has fallen!</h2><p>The realm cheers — the wyrm is slain in ${escapeText(m.where)}.</p>${heroes}`;
      root.append(b);
      b.animate(
        [
          { opacity: 0, transform: "translate(-50%, -50%) scale(0.7)" },
          { opacity: 1, transform: "translate(-50%, -50%) scale(1.06)", offset: 0.12 },
          { opacity: 1, transform: "translate(-50%, -50%) scale(1)", offset: 0.9 },
          { opacity: 0, transform: "translate(-50%, -56%) scale(1)" },
        ],
        { duration: 7000, easing: "ease-out" },
      ).onfinish = () => b.remove();
    }
    if (m.event === "awake") {
      audio.play("thunderFar", { volume: here ? 0.9 : 0.5, detune: -500 });
      audio.play("hitHeavy", { volume: here ? 0.6 : 0.25, detune: -1400 });
      if (here) {
        this.cameras.main.shake(900, 0.008);
        this.cameras.main.flash(500, 120, 30, 10);
      }
    } else {
      audio.play("jingleQuest", { volume: 0.6 });
      if (here) {
        this.cameras.main.flash(700, 255, 210, 120);
        const cam = this.cameras.main;
        for (let i = 0; i < 40; i++) {
          const s = this.add.text(cam.worldView.x + Math.random() * cam.worldView.width, cam.worldView.y - 10, i % 3 ? "✨" : "⭐", { fontSize: "6px", resolution: 4 }).setOrigin(0.5).setDepth(200_003);
          this.tweens.add({ targets: s, y: s.y + cam.worldView.height * (0.5 + Math.random() * 0.5), alpha: 0, duration: 2200 + Math.random() * 1200, delay: Math.random() * 900, onComplete: () => s.destroy() });
        }
      }
    }
  }

  /**
   * 3D upgrade step 2: show the 3D beta view where it's ready (the inn for now), else the 2D view.
   * The 2D scene keeps running underneath either way (input, panels, sounds).
   */
  private tick3dHooked = false;
  private prefs3dHooked = false;

  private sync3d() {
    const want = prefs.get().view === "3d";
    const map = this.world?.name ?? "";
    if (!want) {
      if (this.view3d) {
        this.view3d.destroy();
        this.view3d = null;
      }
      // Always make sure the 2D picture is back (the 3D view had hidden and stopped drawing it).
      // Without this, going 3D → 2D could leave a blank screen.
      if (this.game.canvas.style.opacity === "0") this.game.canvas.style.opacity = "";
      if (!this.cameras.main.visible) {
        this.cameras.main.setVisible(true);
        this.cameras.main.resetFX();
      }
      return;
    }
    if (!this.view3d) {
      if (this.view3dLoading) return;
      this.view3dLoading = true;
      void import("../three/view3d")
        .then(({ View3D, BETA_MAPS }) => {
          const parent = this.game.canvas.parentElement ?? document.body;
          this.view3d = new View3D(parent, () => this.snapshot3d(), prefs.get());
          // Draw the 3D picture in step with the game: right after everyone has moved this frame.
          this.view3d.external = true;
          if (!this.tick3dHooked) this.events.on(Phaser.Scenes.Events.POST_UPDATE, () => this.view3d?.tick());
          this.tick3dHooked = true;
          (this.view3d as View3D & { beta?: string[] }).beta = BETA_MAPS;
          if (!this.prefs3dHooked) prefs.onChange((p) => this.view3d?.setPrefs(p));
          this.prefs3dHooked = true;
        })
        .catch(() => {
          // No 3D here after all (no WebGL, out of memory…): back to 2D, which always works.
          prefs.set({ view: "2d" });
          this.say3d(t("set.view3dFailed"));
        })
        .finally(() => (this.view3dLoading = false));
      return;
    }
    // Too slow on this device (and the player didn't insist on 3D): 2D instead.
    if (this.view3d.visible && tooSlowFor3d(this.view3d.fps(), prefs.get())) {
      prefs.set({ view: "2d" });
      this.say3d(t("set.view3dSlow"));
      return;
    }
    const beta = (this.view3d as View3D & { beta?: string[] }).beta ?? [];
    const on = beta.includes(map) || isGeneratedName(map);
    if (on) void this.view3d.setMap(map);
    if (on !== this.view3d.visible) {
      this.view3d.show(on);
      // The 2D picture hides (it still takes taps and the joystick underneath), and stops being
      // drawn at all: drawing both pictures every frame halved the frame rate and made walking feel draggy.
      this.game.canvas.style.opacity = on ? "0" : "";
      this.cameras.main.setVisible(!on);
      if (!on && map) this.combatUi3dNote(map);
    }
  }

  private say3d(text: string) {
    const el = document.getElementById("status");
    el?.replaceChildren(text);
    window.setTimeout(() => el?.textContent === text && el.replaceChildren(), 6000);
  }

  private noted3d = "";
  /** Light and weather for the 3D view (set every frame by updateWorld). */
  private light3d: Snapshot["light"] = { darkness: 0, gloom: 0, weather: "clear", wet: false };
  /** Emote icons and other words waiting for the 3D view. */
  private readonly fx3dExtra: Snapshot["fx"] = [];
  private combatUi3dNote(map: string) {
    if (this.noted3d === map) return;
    this.noted3d = map;
    document.getElementById("status")?.replaceChildren(t("set.view3dNote"));
    window.setTimeout(() => document.getElementById("status")?.replaceChildren(), 4000);
  }

  /** Average colour of one 16×16 frame of the character sheet (so 3D figures match their 2D look). */
  private frameColour(frame: number | undefined, fallback: number): number {
    if (frame === undefined || frame === null) return fallback;
    const cached = this.frameColours.get(frame);
    if (cached !== undefined) return cached;
    let out = fallback;
    try {
      const img = this.textures.get(SHEETS.chars.key).getSourceImage() as CanvasImageSource;
      const c = document.createElement("canvas");
      c.width = 16;
      c.height = 16;
      const ctx = c.getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(img, (frame % CHAR_COLS) * 17, Math.floor(frame / CHAR_COLS) * 17, 16, 16, 0, 0, 16, 16);
      const d = ctx.getImageData(0, 0, 16, 16).data;
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let i = 0; i < d.length; i += 4)
        if (d[i + 3]! > 200) {
          r += d[i]!;
          g += d[i + 1]!;
          b += d[i + 2]!;
          n++;
        }
      if (n) out = (Math.round(r / n) << 16) | (Math.round(g / n) << 8) | Math.round(b / n);
    } catch {
      /* texture not ready */
    }
    this.frameColours.set(frame, out);
    return out;
  }

  /** Everyone on my map, where the 2D view draws them right now (the 3D view reads this). */
  /** Where each player really is this frame (unsnapped), for the 3D view. */
  private readonly exactPos = new Map<string, Vec2>();

  private snapshot3d(): Snapshot | null {
    const room = this.room;
    if (!room || !this.world) return null;
    const entities: SnapEntity[] = [];
    const now = performance.now();
    const cur = this.lock?.current();
    const locked = cur ? (cur.kind === "player" ? cur.id : `${cur.kind}:${cur.id}`) : "";
    const fight = this.combat?.snapshot3d() ?? { telegraphs: [], shots: [], fx: [], actions: new Map<string, string>() };
    for (const [id, a] of this.avatars) {
      const p = room.state.players?.get(id) as (Appearance & { name: string }) | undefined;
      const hair = HAIR_COLOUR_ORIGINS[p?.hairColour ?? 0];
      entities.push({
        id, kind: "player", name: a.name, me: id === room.sessionId, x: this.exactPos.get(id)?.x ?? a.view.feet.x, y: this.exactPos.get(id)?.y ?? a.view.feet.y,
        skin: this.frameColour(BODY_FRAMES[p?.body ?? 0], 0xe0b090),
        outfit: this.frameColour(OUTFIT_FRAMES[p?.outfit ?? 0], 0x6a5acd),
        legs: this.frameColour(LEG_FRAMES[p?.legs ?? 0], 0x4a3a2a),
        hair: this.frameColour(hair ? hair.row * CHAR_COLS + hair.col : undefined, 0x5a3a1a),
        // Fighting moves first; otherwise sitting on a chair or lying in bed (from the server).
        action: fight.actions.get(id) || ((room.state.players?.get(id) as { action?: string } | undefined)?.action ?? ""),
        actionSeq: (room.state.players?.get(id) as { actionSeq?: number } | undefined)?.actionSeq,
        weapon: (room.state.players?.get(id) as { weapon?: string } | undefined)?.weapon,
        mount: (room.state.players?.get(id) as { mount?: string } | undefined)?.mount || undefined,
        // Owner report: the 3D figure ignored the creator. Pass the chosen look (same as 2D).
        appearance: p ? { body: p.body, legs: p.legs, outfit: p.outfit, hairStyle: p.hairStyle, hairColour: p.hairColour, beard: p.beard, hat: p.hat } : undefined,
        ...this.motion3d(a.view, now),
        heading: this.poseHeading(room.state.players?.get(id) as { action?: string; faceX?: number; faceY?: number } | undefined),
        say: a.said,
        locked: locked === id,
      });
    }
    for (const [id, n] of this.npcs) {
      const colour = this.frameColour(n.frame, 0x8a6a4a);
      const ns = room.state.npcs?.get(id) as Parameters<typeof npcAppearance>[0] | undefined;
      entities.push({ appearance: ns ? npcAppearance(ns) : undefined, id: `npc:${id}`, kind: "npc", name: n.name, me: false, x: n.view.feet.x, y: n.view.feet.y, skin: 0xe0b090, outfit: colour, legs: 0x4a3a2a, hair: 0x4a2a1a, action: n.inBed ? "lying" : n.activity === "sitting" ? "sitting" : "", age: n.age, ...this.motion3d(n.view, now), heading: n.inBed || n.activity === "sitting" ? 0 : undefined, locked: locked === `npc:${id}` });
    }
    for (const m of this.combat?.mobSnapshot() ?? []) {
      let h = 0;
      for (const ch of m.kind) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
      const body = new Phaser.Display.Color().setFromHSV((h % 360) / 360, 0.45, 0.6).color;
      entities.push({ id: `mob:${m.id}`, kind: "mob", name: m.name, me: false, x: m.x, y: m.y, mobKind: m.kind, skin: body, outfit: body, legs: 0x3a2a1a, hair: 0, hp: m.hp, bar: m.bar, size: m.height, action: m.action, locked: locked === `mob:${m.id}` });
    }
    const fx = [...fight.fx, ...this.fx3dExtra.splice(0), ...takeFloats3d()];
    return { map: this.world.name, entities, light: this.light3d, telegraphs: fight.telegraphs, shots: fight.shots, fx, things: this.things3d(), lines: this.gather?.fishingLines() ?? [], critters: this.critters3d(), kin: this.wildkinView?.snapshot() ?? [] };
  }

  private skillLevel(id: SkillId): number {
    return levelFromXp(this.skillXp[id] ?? 0);
  }

  /** The kingdom (or the Wildlands) you were last in; a banner when it changes. */
  private lastLand: string | undefined;

  private kingdomBanner(map: string) {
    if (isIndoorMap(map)) return;
    const k = kingdomOfMap(map);
    const land = k ?? "wild";
    if (this.lastLand === undefined || this.lastLand === land) {
      this.lastLand = land;
      return;
    }
    this.lastLand = land;
    const root = document.getElementById("ui");
    if (!root) return;
    const def = k ? KINGDOMS[k] : null;
    const el = document.createElement("div");
    el.className = "land-banner";
    el.style.setProperty("--b1", `#${(def?.banner[0] ?? 0x3a3a3a).toString(16).padStart(6, "0")}`);
    el.style.setProperty("--b2", `#${(def?.banner[1] ?? 0x9a8a6a).toString(16).padStart(6, "0")}`);
    el.innerHTML = def
      ? `<span class="sigil">${def.sigil}</span><b></b><em></em>`
      : `<span class="sigil">⚔️</span><b>The Wildlands</b><em>No crown rules here. Watch your back.</em>`;
    if (def) {
      el.querySelector("b")!.textContent = def.long.replace(/^the /, "The ");
      el.querySelector("em")!.textContent = `${def.motto} · a land of ${def.theme}`;
    }
    root.append(el);
    audio.play("jingleQuest", { volume: 0.35 });
    setTimeout(() => el.classList.add("leaving"), 4200);
    setTimeout(() => el.remove(), 5000);
  }

  /** Sitting or lying (server pose): the way the server turned you to face, for the 3D figure. */
  private poseHeading(p: { action?: string; faceX?: number; faceY?: number } | undefined): number | undefined {
    if (!p?.action || !isPose(p.action)) return undefined;
    const fx = p.faceX ?? 0;
    const fy = p.faceY ?? 100;
    return Math.atan2(fx, fy);
  }

  /** A figure's latest gesture (swing, cast, crouch, nibble, flinch) and the way it's turned, for the 3D view. */
  private motion3d(view: CharacterView, now: number): Pick<SnapEntity, "gesture" | "face"> {
    const g = view.gesture;
    const k = g ? (now - g.at) / g.ms : 1;
    return {
      gesture: g && k >= 0 && k < 1 ? { kind: g.kind, k } : undefined,
      face: view.faced && now < view.faced.until ? view.faced.dx : undefined,
    };
  }

  /** Things on the ground the 3D view must show: gathering spots, farm plots, placed furniture, dishes, camps. */
  /** Birds, hens and fireflies near you, for the 3D view. */
  private critters3d() {
    const me = this.room ? this.avatars.get(this.room.sessionId)?.view.feet : undefined;
    const indoors = isIndoorMap(this.world?.name ?? "");
    return this.ambient?.snapshot3d(this.time.now, me ? { x: me.x, y: me.y } : null, indoors ? 0 : (this.light3d?.darkness ?? 0)) ?? [];
  }

  private things3d(): SnapThing[] {
    const s = this.room?.state as
      | {
          nodes?: { forEach(cb: (n: { map: string; kind: string; x: number; y: number; left: number; max: number }, id: string) => void): void };
          plots?: { forEach(cb: (p: { map: string; x: number; y: number; owner: string; crops: string }, id: string) => void): void };
          furniture?: { forEach(cb: (f: { map: string; x: number; y: number; def: string }, id: string) => void): void };
          dishes?: { forEach(cb: (d: { map: string; x: number; y: number; def: string }, id: string) => void): void };
          camps?: { forEach(cb: (c: { map: string; x: number; y: number }, id: string) => void): void };
        }
      | undefined;
    const map = this.world?.name ?? "";
    const out: SnapThing[] = [];
    if (!s) return out;
    s.nodes?.forEach((n, id) => n.map === map && out.push({ id: `node:${id}`, kind: "node", x: n.x, y: n.y, sub: n.kind, amount: n.left / Math.max(1, n.max) }));
    s.plots?.forEach((p, id) => p.map === map && out.push({ id: `plot:${id}`, kind: "plot", x: p.x, y: p.y, sub: p.crops, owner: p.owner }));
    s.furniture?.forEach((f, id) => f.map === map && out.push({ id: `furn:${id}`, kind: "furniture", x: f.x, y: f.y, sub: f.def }));
    s.dishes?.forEach((d, id) => d.map === map && out.push({ id: `dish:${id}`, kind: "dish", x: d.x, y: d.y, sub: d.def }));
    s.camps?.forEach((c, id) => c.map === map && out.push({ id: `camp:${id}`, kind: "camp", x: c.x, y: c.y, sub: "" }));
    return out;
  }

  /** Task 5.3: an emote over someone's head — each with its own little animation. */
  private playEmote(id: string, emote: EmoteId) {
    const a = this.avatars.get(id);
    if (!a) return;
    const x = a.view.feet.x;
    const y = a.view.feet.y - 30;
    const txt = (s: string, size: number, dx = 0, dy = 0) => this.add.text(x + dx, y + dy, s, { fontSize: `${size}px`, resolution: 4 }).setOrigin(0.5).setDepth(200_003);
    const icon = txt(EMOTE_ICONS[emote], 10).setScale(0.2);
    this.tweens.add({ targets: icon, scale: 1, y: y - 6, duration: 260, ease: "Back.easeOut" });
    this.tweens.add({ targets: icon, alpha: 0, y: y - 14, delay: 1600, duration: 400, onComplete: () => icon.destroy() });
    switch (emote) {
      case "wave":
        this.tweens.add({ targets: icon, angle: { from: -25, to: 25 }, yoyo: true, repeat: 3, duration: 180 });
        break;
      case "laugh":
        a.view.bob(3, -2, 90);
        this.tweens.add({ targets: icon, scaleX: 1.2, yoyo: true, repeat: 4, duration: 110, delay: 260 });
        break;
      case "cheer":
        a.view.bob(2, -5, 150);
        for (let i = 0; i < 8; i++) {
          const c = txt(i % 2 ? "✨" : "🎊", 5);
          this.tweens.add({ targets: c, x: x + (Math.random() - 0.5) * 30, y: y - 10 - Math.random() * 16, alpha: 0, duration: 800, delay: i * 40, onComplete: () => c.destroy() });
        }
        break;
      case "bow":
        this.tweens.add({ targets: a.view.root, scaleY: 0.85, yoyo: true, duration: 300, hold: 400 });
        break;
      case "fireworks":
        for (let b = 0; b < 3; b++) {
          const bx = x + (b - 1) * 18;
          const by = y - 24 - b * 4;
          const colour = [0xffd84a, 0xff6ad5, 0x6ad8ff][b]!;
          const rocket = this.add.circle(x, y, 1.2, colour).setDepth(200_003);
          this.tweens.add({
            targets: rocket, x: bx, y: by, duration: 500, delay: b * 280, ease: "Quad.easeOut",
            onComplete: () => {
              rocket.destroy();
              audio.play("thud", { volume: 0.25, detune: 900 });
              for (let i = 0; i < 14; i++) {
                const ang = (i / 14) * Math.PI * 2;
                const s = this.add.circle(bx, by, 1, colour).setDepth(200_003).setBlendMode(Phaser.BlendModes.ADD);
                this.tweens.add({ targets: s, x: bx + Math.cos(ang) * 14, y: by + Math.sin(ang) * 14 + 4, alpha: 0, duration: 700, ease: "Cubic.easeOut", onComplete: () => s.destroy() });
              }
            },
          });
        }
        break;
      case "balloons":
        for (let i = 0; i < 5; i++) {
          const b = txt("🎈", 7, (i - 2) * 5, 6);
          this.tweens.add({ targets: b, y: b.y - 60 - Math.random() * 20, x: b.x + (Math.random() - 0.5) * 20, alpha: 0, duration: 2600, delay: i * 120, ease: "Sine.easeIn", onComplete: () => b.destroy() });
        }
        break;
      case "rainbow": {
        const colours = [0xff4a4a, 0xffa24a, 0xffe14a, 0x5ad86a, 0x4aa8ff, 0x9a6aff];
        colours.forEach((c, i) => {
          const arc = this.add.arc(x, y + 14, 22 - i * 2, 180, 360, false).setStrokeStyle(1.6, c, 0.85).setDepth(200_002).setAlpha(0);
          this.tweens.add({ targets: arc, alpha: 1, duration: 300, delay: i * 70, yoyo: true, hold: 1200, onComplete: () => arc.destroy() });
        });
        break;
      }
      case "butterflies":
        for (let i = 0; i < 6; i++) {
          const b = txt("🦋", 5, (Math.random() - 0.5) * 10, 10);
          this.tweens.add({ targets: b, x: b.x + (Math.random() - 0.5) * 50, y: b.y - 30 - Math.random() * 20, duration: 2000, delay: i * 90, ease: "Sine.easeInOut", onComplete: () => b.destroy() });
          this.tweens.add({ targets: b, scaleX: 0.4, yoyo: true, repeat: -1, duration: 120 });
          this.tweens.add({ targets: b, alpha: 0, delay: 1500 + i * 90, duration: 500 });
        }
        break;
      case "lanterns":
        for (let i = 0; i < 4; i++) {
          const l = txt("🏮", 6, (i - 1.5) * 8, 8).setAlpha(0);
          const glow = this.add.circle(l.x, l.y, 5, 0xffb84a, 0.35).setDepth(200_002).setBlendMode(Phaser.BlendModes.ADD);
          this.tweens.add({ targets: [l, glow], alpha: { from: 0, to: 1 }, y: l.y - 50, duration: 3000, delay: i * 200, ease: "Sine.easeOut" });
          this.tweens.add({ targets: [l, glow], alpha: 0, delay: 2600 + i * 200, duration: 600, onComplete: () => { l.destroy(); glow.destroy(); } });
        }
        break;
    }
  }

  /** Task 5.2: the world reacts to a festival or rare event — bunting, a comet, rats, a dragon's shadow. */
  private eventEffect(kind: "festival" | "rare" | "rareEnd" | "gift", id: string) {
    const cam = this.cameras.main;
    const v = cam.worldView;
    const txt = (x: number, y: number, s: string, size: number) => this.add.text(x, y, s, { fontSize: `${size}px`, resolution: 4 }).setOrigin(0.5).setDepth(200_003);
    if (kind === "rare") this.rareNow = id;
    if (kind === "rareEnd") {
      this.rareNow = "";
      return;
    }
    if (kind === "gift") {
      const me = this.room ? this.avatars.get(this.room.sessionId) : undefined;
      if (!me) return;
      const x = me.view.feet.x;
      const y = me.view.feet.y - 14;
      me.view.bob(2, -3, 140);
      for (let i = 0; i < 14; i++) {
        const a = (i / 14) * Math.PI * 2;
        const s = txt(x, y, i % 2 ? "✨" : "🎉", 5);
        this.tweens.add({ targets: s, x: x + Math.cos(a) * 22, y: y + Math.sin(a) * 16 - 8, alpha: 0, duration: 900, ease: "Cubic.easeOut", onComplete: () => s.destroy() });
      }
      return;
    }
    if (kind === "festival") {
      cam.flash(500, 255, 230, 170);
      // Strings of bunting sway down from the top of the view, then lanterns drift up.
      const flags = ["🚩", "🎏", "🏳️", "🎀"];
      for (let i = 0; i < 16; i++) {
        const f = txt(v.x + (i + 0.5) * (v.width / 16), v.y - 6, flags[i % flags.length]!, 7);
        this.tweens.add({ targets: f, y: v.y + 8 + Math.sin(i) * 3, duration: 700, delay: i * 60, ease: "Back.easeOut" });
        this.tweens.add({ targets: f, angle: { from: -10, to: 10 }, yoyo: true, repeat: 5, duration: 500, delay: i * 60 });
        this.tweens.add({ targets: f, alpha: 0, delay: 6000, duration: 900, onComplete: () => f.destroy() });
      }
      for (let i = 0; i < 12; i++) {
        const l = txt(v.x + Math.random() * v.width, v.y + v.height + 10, "🏮", 7).setAlpha(0.9);
        this.tweens.add({ targets: l, y: v.y - 20, x: l.x + (Math.random() - 0.5) * 40, duration: 5000 + Math.random() * 2500, delay: 800 + Math.random() * 2500, onComplete: () => l.destroy() });
      }
      return;
    }
    if (id === "comet_day") {
      // A bright head and a fading tail streak across the sky.
      const sx = v.x - 20;
      const sy = v.y + v.height * (0.1 + Math.random() * 0.2);
      const head = this.add.circle(sx, sy, 3, 0xfff6d0).setDepth(200_003).setBlendMode(Phaser.BlendModes.ADD);
      const halo = this.add.circle(sx, sy, 8, 0x9ad8ff, 0.4).setDepth(200_002).setBlendMode(Phaser.BlendModes.ADD);
      const ex = v.x + v.width + 20;
      const ey = sy + v.height * 0.25;
      this.tweens.add({
        targets: [head, halo], x: ex, y: ey, duration: 2600, ease: "Sine.easeIn",
        onUpdate: () => {
          const t = this.add.circle(head.x, head.y, 2, 0xbfe6ff, 0.8).setDepth(200_002).setBlendMode(Phaser.BlendModes.ADD);
          this.tweens.add({ targets: t, alpha: 0, scale: 0.2, duration: 700, onComplete: () => t.destroy() });
        },
        onComplete: () => { head.destroy(); halo.destroy(); },
      });
      audio.play("select", { volume: 0.35, detune: 900 });
    } else if (id === "rat_plague") {
      // A swarm of rats scurries across the screen.
      for (let i = 0; i < 22; i++) {
        const y = v.y + v.height * (0.3 + Math.random() * 0.65);
        const left = Math.random() < 0.5;
        const r = txt(left ? v.x - 10 : v.x + v.width + 10, y, "🐀", 6).setFlipX(left);
        this.tweens.add({ targets: r, x: left ? v.x + v.width + 20 : v.x - 20, duration: 1800 + Math.random() * 1600, delay: Math.random() * 1500, onComplete: () => r.destroy() });
        this.tweens.add({ targets: r, y: y - 2, yoyo: true, repeat: -1, duration: 90 });
      }
    } else if (id === "dragon_sighting") {
      // A great winged shadow sweeps over the land.
      const d = txt(v.x - 40, v.y + v.height * 0.35, "🐉", 40).setTint(0x000000).setAlpha(0.28).setFlipX(true);
      this.tweens.add({ targets: d, x: v.x + v.width + 60, y: d.y + 30, duration: 4200, ease: "Sine.easeInOut", onComplete: () => d.destroy() });
      this.tweens.add({ targets: d, scaleY: 0.8, yoyo: true, repeat: 7, duration: 260 });
      cam.shake(700, 0.004);
      audio.play("thunderFar", { volume: 0.6, detune: -500 });
    }
  }

  /** Task 4.4: someone passes the family on — a candle, soft light, and they fade gently away. */
  private passing(id: string) {
    const a = this.avatars.get(id);
    if (!a) return;
    const x = a.view.feet.x;
    const y = a.view.feet.y;
    const candle = this.add.text(x, y - 30, "🕯️", { fontSize: "9px", resolution: 4 }).setOrigin(0.5).setDepth(200_002).setAlpha(0);
    this.tweens.add({ targets: candle, alpha: 1, y: y - 34, duration: 700, ease: "Sine.easeOut" });
    const glow = this.add.circle(x, y - 10, 10, 0xfff2c0, 0.5).setDepth(200_001).setBlendMode(Phaser.BlendModes.ADD).setAlpha(0);
    this.tweens.add({ targets: glow, alpha: { from: 0, to: 0.6 }, scale: 2.4, yoyo: true, duration: 900, onComplete: () => glow.destroy() });
    this.tweens.add({ targets: a.view.root, alpha: 0.15, delay: 500, duration: 1000 });
    for (let i = 0; i < 10; i++) {
      const s = this.add.text(x + (Math.random() - 0.5) * 16, y - 6, "✨", { fontSize: "5px", resolution: 4 }).setOrigin(0.5).setDepth(200_001);
      this.tweens.add({ targets: s, y: s.y - 24 - Math.random() * 12, alpha: 0, delay: 300 + i * 90, duration: 1100, onComplete: () => s.destroy() });
    }
    this.tweens.add({ targets: candle, alpha: 0, delay: 2200, duration: 500, onComplete: () => candle.destroy() });
  }

  /** A coronation: a golden crown descends onto their head, light bursts, petals of gold fall. */
  private crowning(id: string) {
    const v = this.avatars.get(id)?.view;
    if (!v) return;
    const x = v.feet.x;
    const top = v.feet.y - 22;
    const crown = this.add.text(x, top - 40, "👑", { fontSize: "10px", resolution: 4 }).setOrigin(0.5).setDepth(200_002).setAlpha(0);
    this.tweens.add({ targets: crown, alpha: 1, y: top, duration: 1400, ease: "Sine.easeOut" });
    this.tweens.add({ targets: crown, alpha: 0, delay: 3600, duration: 600, onComplete: () => crown.destroy() });
    const burst = this.add.circle(x, top, 6, 0xffe08a, 0.9).setDepth(200_001).setBlendMode(Phaser.BlendModes.ADD).setAlpha(0);
    this.tweens.add({ targets: burst, alpha: { from: 0.9, to: 0 }, scale: 7, delay: 1350, duration: 900, onComplete: () => burst.destroy() });
    this.time.delayedCall(1400, () => {
      audio.play("jingleQuest", { volume: 0.6 });
      for (let i = 0; i < 24; i++) {
        const s = this.add.text(x + (Math.random() - 0.5) * 70, top - 30 - Math.random() * 20, i % 3 ? "✨" : "⭐", { fontSize: "5px", resolution: 4 }).setOrigin(0.5).setDepth(200_001);
        this.tweens.add({ targets: s, y: s.y + 40 + Math.random() * 20, x: s.x + (Math.random() - 0.5) * 16, alpha: 0, duration: 1800 + Math.random() * 800, delay: Math.random() * 500, onComplete: () => s.destroy() });
      }
    });
  }

  /** A knighting: the monarch's sword taps each shoulder, then the new knight shines. */
  private knighting(id: string, by: string) {
    const k = this.avatars.get(id)?.view;
    const m = this.avatars.get(by)?.view;
    if (!k) return;
    k.crouch(2200);
    const from = m ? { x: m.feet.x, y: m.feet.y - 14 } : { x: k.feet.x + 16, y: k.feet.y - 20 };
    const sword = this.add.text(from.x, from.y, "🗡️", { fontSize: "8px", resolution: 4 }).setOrigin(0.5).setDepth(200_002);
    const tap = (dx: number, delay: number) =>
      this.tweens.add({ targets: sword, x: k.feet.x + dx, y: k.feet.y - 16, angle: dx > 0 ? 30 : -30, duration: 350, delay, ease: "Quad.easeInOut" });
    tap(6, 100);
    tap(-6, 700);
    tap(6, 1300);
    this.tweens.add({ targets: sword, alpha: 0, delay: 1900, duration: 300, onComplete: () => sword.destroy() });
    this.time.delayedCall(2000, () => {
      const glow = this.add.circle(k.feet.x, k.feet.y - 10, 5, 0xbfe0ff, 0.9).setDepth(200_001).setBlendMode(Phaser.BlendModes.ADD);
      this.tweens.add({ targets: glow, scale: 5, alpha: 0, duration: 800, onComplete: () => glow.destroy() });
      audio.play("jingleQuest", { volume: 0.5 });
    });
  }

  /** A banner is raised over someone (a rebellion, or a pledge): it rises on a pole and flutters. */
  private raiseBanner(id: string, flag: string, color: number, small = false) {
    const v = this.avatars.get(id)?.view;
    if (!v) return;
    const x = v.feet.x + 9;
    const y = v.feet.y - 4;
    const pole = this.add.rectangle(x, y, 1, 0, 0x6b4a2a).setOrigin(0.5, 1).setDepth(200_001);
    const h = small ? 20 : 32;
    this.tweens.add({ targets: pole, height: h, duration: 500, ease: "Quad.easeOut" });
    const f = this.add.text(x + 1, y, flag, { fontSize: small ? "7px" : "10px", resolution: 4 }).setOrigin(0, 1).setDepth(200_002);
    this.tweens.add({ targets: f, y: y - h + 8, duration: 500, ease: "Quad.easeOut" });
    this.tweens.add({ targets: f, scaleX: 0.8, yoyo: true, repeat: 4, delay: 500, duration: 260, ease: "Sine.easeInOut" });
    const glow = this.add.circle(v.feet.x, v.feet.y - 10, 5, color, 0.7).setDepth(200_000).setBlendMode(Phaser.BlendModes.ADD);
    this.tweens.add({ targets: glow, scale: small ? 3 : 6, alpha: 0, delay: 450, duration: 700, onComplete: () => glow.destroy() });
    this.tweens.add({ targets: [pole, f], alpha: 0, delay: small ? 2400 : 3600, duration: 500, onComplete: () => { pole.destroy(); f.destroy(); } });
    if (!small) audio.play("jingleQuest", { volume: 0.45 });
  }

  /** The gauntlet is thrown down: it spins to the ground with a clang and a puff of dust. */
  private gauntlet(id: string) {
    const v = this.avatars.get(id)?.view;
    if (!v) return;
    const g = this.add.text(v.feet.x, v.feet.y - 20, "🧤", { fontSize: "8px", resolution: 4 }).setOrigin(0.5).setDepth(200_002);
    this.tweens.add({ targets: g, x: v.feet.x + 14, y: v.feet.y + 2, angle: 540, duration: 520, ease: "Quad.easeIn" });
    this.time.delayedCall(520, () => {
      audio.play("hit", { volume: 0.5 });
      for (let i = 0; i < 6; i++) {
        const d = this.add.circle(v.feet.x + 14, v.feet.y + 2, 2, 0xcbb8a0, 0.8).setDepth(200_001);
        const a = (i / 6) * Math.PI * 2;
        this.tweens.add({ targets: d, x: d.x + Math.cos(a) * 10, y: d.y + Math.sin(a) * 4, alpha: 0, scale: 2, duration: 500, onComplete: () => d.destroy() });
      }
    });
    this.tweens.add({ targets: g, alpha: 0, delay: 2600, duration: 500, onComplete: () => g.destroy() });
  }

  /** Named to an office: a seal stamps down beside them with a ring of light. */
  private appointing(id: string) {
    const v = this.avatars.get(id)?.view;
    if (!v) return;
    const seal = this.add.text(v.feet.x, v.feet.y - 26, "📜", { fontSize: "9px", resolution: 4 }).setOrigin(0.5).setDepth(200_002).setScale(2.4).setAlpha(0);
    this.tweens.add({ targets: seal, scale: 1, alpha: 1, duration: 380, ease: "Back.easeIn" });
    this.tweens.add({ targets: seal, alpha: 0, y: seal.y - 10, delay: 2200, duration: 500, onComplete: () => seal.destroy() });
    const ring = this.add.circle(v.feet.x, v.feet.y - 8, 4, 0xffd76a, 0.8).setDepth(200_001).setBlendMode(Phaser.BlendModes.ADD);
    this.tweens.add({ targets: ring, scale: 5, alpha: 0, delay: 380, duration: 700, onComplete: () => ring.destroy() });
  }

  /** Tapped the hall banner (opens the Hall tab) or the hall chest (open it, or walk over). */
  private tapGuildHall(at: Vec2): boolean {
    if (this.world?.name !== GUILD_HALL_MAP || !this.map) return false;
    const banner = this.map.points.find((p) => p.type === "guild_banner" && Math.abs(at.x - p.x) <= 11 && at.y >= p.y - 30 && at.y <= p.y + 2);
    if (banner) {
      this.guildPanel?.openHall();
      return true;
    }
    const chest = this.map.points.find((p) => p.type === "guild_chest" && Math.abs(at.x - p.x) <= 10 && Math.abs(at.y - p.y) <= 10);
    const me = this.predictor?.position;
    if (!chest || !me) return false;
    if (Math.hypot(me.x - chest.x, me.y - chest.y) <= GUILD_CHEST_RANGE - 6) {
      this.path = [];
      this.room?.send("guildChestOpen", {});
    } else this.walkTo({ x: chest.x, y: chest.y + 18 });
    return true;
  }

  /** The waystones on this map: a grey standing stone with a rune that glows once you've found it. */
  private drawWaystones() {
    for (const o of this.waystoneArt) o.destroy();
    this.waystoneArt = [];
    if (!this.map) return;
    // Treasure chests out in the wilds and dungeons (generated places): an iron-banded chest.
    for (const pt of this.map.points.filter((p) => p.type === "chest")) {
      const g = this.add.graphics().setDepth(pt.y + 4);
      g.fillStyle(0x000000, 0.25).fillEllipse(pt.x, pt.y + 5, 14, 4);
      g.fillStyle(0x6a4424, 1).fillRect(pt.x - 6, pt.y - 5, 12, 9);
      g.fillStyle(0x7a5030, 1).fillRect(pt.x - 6, pt.y - 8, 12, 4);
      g.fillStyle(0x3a3a40, 1).fillRect(pt.x - 4, pt.y - 8, 1, 12).fillRect(pt.x + 3, pt.y - 8, 1, 12);
      g.fillStyle(0xd9b44a, 1).fillRect(pt.x - 1, pt.y - 4, 2, 3);
      this.waystoneArt.push(g);
    }
    for (const pt of this.map.points.filter((p) => p.type === "waystone")) {
      const w = WAYSTONES.find((s) => s.point === pt.name);
      const found = !!w && this.waystonesFound.has(w.id);
      const g = this.add.graphics().setDepth(pt.y + 6);
      g.fillStyle(0x000000, 0.25).fillEllipse(pt.x, pt.y + 7, 14, 5);
      g.fillStyle(0x6f6a64, 1).fillRect(pt.x - 5, pt.y - 16, 10, 23);
      g.fillStyle(0x8d8780, 1).fillRect(pt.x - 4, pt.y - 18, 8, 3).fillRect(pt.x - 3, pt.y - 20, 6, 2);
      g.fillStyle(0x56514c, 1).fillRect(pt.x + 2, pt.y - 15, 3, 22);
      const rune = this.add.text(pt.x - 0.5, pt.y - 7, "ᛟ", { fontFamily: "serif", fontSize: "9px", color: found ? "#8fe6ff" : "#4a4642", resolution: 4 }).setOrigin(0.5).setDepth(pt.y + 7);
      this.waystoneArt.push(g, rune);
      if (found) {
        const glow = this.add.circle(pt.x, pt.y - 7, 7, 0x7fd8ff, 0.25).setDepth(pt.y + 7).setBlendMode(Phaser.BlendModes.ADD);
        this.tweens.add({ targets: glow, alpha: { from: 0.12, to: 0.4 }, scale: { from: 0.8, to: 1.2 }, duration: 1400, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
        this.waystoneArt.push(glow);
      }
      if (w) this.waystoneArt.push(this.add.text(pt.x, pt.y - 26, w.name, { fontFamily: "Georgia, serif", fontSize: "6px", color: "#cfefff", backgroundColor: "#1c2a33aa", padding: { x: 2, y: 1 }, resolution: 4 }).setOrigin(0.5, 1).setDepth(DEPTH.labels - 2));
    }
  }

  /**
   * Player stalls (task 4.3): a counter with a striped awning (green when kept, grey for rent) and
   * the sign the keeper painted. The Millbrook Inn's counter gets the inn's name on a board.
   */
  private drawStalls() {
    for (const o of this.stallArt) o.destroy();
    this.stallArt = [];
    for (const s of STALLS) {
      if (s.map !== this.world?.name) continue;
      const { x, y } = stallAt(s);
      const sign = this.stallSigns.find((z) => z.id === s.id);
      const open = !!sign?.open;
      const label = (text: string, dy: number) =>
        this.add.text(x, y + dy, text, { fontFamily: "Georgia, serif", fontSize: "6px", color: open ? "#fff3c4" : "#d8d0c0", backgroundColor: open ? "#5a3a1ccc" : "#3a3530aa", padding: { x: 2, y: 1 }, resolution: 4 }).setOrigin(0.5, 1).setDepth(DEPTH.labels - 2);
      if (s.kind === "inn") {
        this.stallArt.push(label(`🍺 ${sign?.name ?? s.name}${open ? "" : " · for lease"}`, -14));
        continue;
      }
      const g = this.add.graphics().setDepth(y + 6);
      g.fillStyle(0x000000, 0.22).fillEllipse(x, y + 7, 20, 5);
      g.fillStyle(0x7a5230, 1).fillRect(x - 9, y - 2, 18, 8);
      g.fillStyle(0x9b6b3d, 1).fillRect(x - 9, y - 3, 18, 2);
      g.fillStyle(0x5b3a20, 1).fillRect(x - 8, y - 16, 2, 14).fillRect(x + 6, y - 16, 2, 14);
      const stripes = open ? [0x3f8f4a, 0xf2ead2] : [0x8a8680, 0xd8d3c8];
      for (let i = 0; i < 5; i++) g.fillStyle(stripes[i % 2]!, 1).fillRect(x - 11 + i * 4.4, y - 20, 4.4, 5);
      for (let i = 0; i < 5; i++) g.fillStyle(stripes[i % 2]!, 1).fillTriangle(x - 11 + i * 4.4, y - 15, x - 6.6 + i * 4.4, y - 15, x - 8.8 + i * 4.4, y - 13);
      this.stallArt.push(g, label(open ? sign!.name : "For rent", -21));
    }
  }

  /** Tapped a stall: open it if close, or walk up to it first. */
  private tapStall(at: Vec2): boolean {
    const s = STALLS.find((z) => z.map === this.world?.name && Math.abs(at.x - stallAt(z).x) <= 12 && at.y >= stallAt(z).y - 22 && at.y <= stallAt(z).y + 8);
    const me = this.predictor?.position;
    if (!s || !me) return false;
    const spot = stallAt(s);
    this.pendingSit = null;
    if (Math.hypot(me.x - spot.x, me.y - spot.y) <= STALL_RANGE - 6) {
      this.path = [];
      this.stallPanel?.open(s.id);
    } else this.walkTo({ x: spot.x, y: spot.y + 16 });
    return true;
  }

  /** A stall opens for business: bunting and a little cheer. */
  private stallRibbon(id: string) {
    const s = STALLS.find((z) => z.id === id);
    if (!s || s.map !== this.world?.name) return;
    const { x, y } = stallAt(s);
    const colours = [0xe05050, 0xf2c94c, 0x4fa3e0, 0x6fcf6f];
    for (let i = 0; i < 14; i++) {
      const c = this.add.rectangle(x + (Math.random() - 0.5) * 8, y - 18, 2, 3, colours[i % 4]!).setDepth(DEPTH.labels - 1);
      const a = Math.random() * Math.PI * 2;
      this.tweens.add({ targets: c, x: x + Math.cos(a) * 22, y: y - 30 + Math.random() * 30, angle: 360 * (Math.random() - 0.5), alpha: 0, duration: 1200 + Math.random() * 500, ease: "Quad.easeOut", onComplete: () => c.destroy() });
    }
    audio.play("jingleQuest", { volume: 0.35 });
  }

  /** Tapped a waystone: open it if close, or walk up to it first. */
  private tapWaystone(at: Vec2): boolean {
    const pt = this.map?.points.find((p) => p.type === "waystone" && Math.abs(at.x - p.x) <= 9 && at.y >= p.y - 22 && at.y <= p.y + 8);
    const w = pt && WAYSTONES.find((s) => s.point === pt.name);
    const me = this.predictor?.position;
    if (!pt || !w || !me) return false;
    this.pendingSit = null;
    if (Math.hypot(me.x - pt.x, me.y - pt.y) <= WAYSTONE_RANGE - 6) {
      this.path = [];
      this.waystonePanel?.open(w.id);
    } else {
      this.pendingStone = { id: w.id, x: pt.x, y: pt.y };
      this.walkTo({ x: pt.x, y: pt.y + 24 });
    }
    return true;
  }

  private checkPendingStone() {
    const s = this.pendingStone;
    const me = this.predictor?.position;
    if (!s || !me) return;
    const close = Math.hypot(me.x - s.x, me.y - s.y) <= WAYSTONE_RANGE - 8;
    if (!close && this.path.length > 0) return;
    this.pendingStone = null;
    this.path = [];
    if (close) this.waystonePanel?.open(s.id);
  }

  /** Blue light rising round someone: finding a stone, travelling, arriving. */
  private waystoneGlow(id: string, colour: number, size: number) {
    const view = this.avatars.get(id)?.view;
    if (!view) return;
    const x = view.feet.x;
    const y = view.feet.y;
    const ring = this.add.ellipse(x, y + 1, size, size * 0.45).setStrokeStyle(1.2, colour, 0.9).setDepth(y + 1);
    this.tweens.add({ targets: ring, scale: { from: 0.3, to: 1.6 }, alpha: 0, duration: 900, ease: "Quad.easeOut", onComplete: () => ring.destroy() });
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const m = this.add.circle(x + Math.cos(a) * 6, y, 1, colour, 0.9).setDepth(DEPTH.labels - 1).setBlendMode(Phaser.BlendModes.ADD);
      this.tweens.add({ targets: m, x: x + Math.cos(a + 1.5) * 3, y: y - 20 - Math.random() * 8, alpha: 0, delay: i * 40, duration: 900, ease: "Sine.easeOut", onComplete: () => m.destroy() });
    }
    if (id === this.room?.sessionId) audio.play("jingleWelcome", { volume: 0.25, detune: 600 });
  }

  /** Bought a house: keys rise over them and fireworks pop above the roof. */
  private houseBought(id: string, plot: number) {
    const view = this.avatars.get(id)?.view;
    if (id === this.room?.sessionId) this.housePanel?.celebrate(plot);
    if (!view) return;
    view.bob(2, -5, 160);
    const x = view.feet.x;
    const y = view.feet.y - 26;
    const key = this.add.text(x, y + 6, "🗝️", { fontSize: "10px", resolution: 4 }).setOrigin(0.5).setDepth(200_001).setScale(0.3).setAlpha(0);
    this.tweens.add({ targets: key, y, scale: 1, alpha: 1, angle: 360, duration: 500, ease: "Back.easeOut" });
    this.tweens.add({ targets: key, y: y - 10, alpha: 0, delay: 1500, duration: 500, onComplete: () => key.destroy() });
    for (let burst = 0; burst < 3; burst++) {
      const bx = x + (burst - 1) * 22;
      const by = y - 30 - burst * 6;
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        const s = this.add.text(bx, by, ["🎆", "✨", "⭐"][i % 3]!, { fontSize: "6px", resolution: 4 }).setOrigin(0.5).setDepth(200_001).setAlpha(0);
        this.tweens.add({ targets: s, alpha: { from: 1, to: 0 }, x: bx + Math.cos(a) * 16, y: by + Math.sin(a) * 12, delay: 300 + burst * 350, duration: 800, ease: "Quad.easeOut", onComplete: () => s.destroy() });
      }
    }
  }

  /** Knocking on a locked door: a little lean forward and "knock knock" marks. */
  private knocking(id: string) {
    const view = this.avatars.get(id)?.view;
    if (!view) return;
    view.bob(2, -2, 90);
    for (let i = 0; i < 2; i++) {
      const t = this.add.text(view.feet.x + 8, view.feet.y - 26 - i * 6, "✊", { fontSize: "7px", resolution: 4 }).setOrigin(0.5).setDepth(200_001).setAlpha(0);
      this.tweens.add({ targets: t, alpha: { from: 1, to: 0 }, x: t.x + 4, delay: i * 220, duration: 500, onComplete: () => t.destroy() });
    }
    if (id === this.room?.sessionId) audio.play("doorOpen", { volume: 0.25, detune: 600 });
  }

  private blessing(id: string) {
    const view = this.avatars.get(id)?.view;
    if (!view) return;
    const x = view.feet.x;
    const y = view.feet.y;
    const beam = this.add.rectangle(x, y - 20, 14, 44, 0xffe6a0, 0.0).setDepth(y + 60).setBlendMode(Phaser.BlendModes.ADD);
    this.tweens.add({ targets: beam, fillAlpha: 0.45, duration: 300, yoyo: true, hold: 900, onComplete: () => beam.destroy() });
    for (let i = 0; i < 10; i++) {
      const s = this.add.text(x + (Math.random() - 0.5) * 16, y, i % 3 ? "✨" : "💛", { fontSize: "6px", resolution: 4 }).setOrigin(0.5).setDepth(DEPTH.labels - 1);
      this.tweens.add({ targets: s, y: y - 30 - Math.random() * 10, alpha: 0, delay: i * 90, duration: 1000, ease: "Sine.easeOut", onComplete: () => s.destroy() });
    }
    if (id === this.room?.sessionId) {
      audio.play("jingleQuest", { volume: 0.4 });
      this.combatUi?.toast("🙏 The Dawn's light mends your wounds.");
    }
  }

  private coinShower(x: number, y: number) {
    for (let i = 0; i < 10; i++) {
      const t = this.add
        .text(x, y - 10, i % 3 === 0 ? "✨" : "🪙", { fontFamily: "serif", fontSize: "8px" })
        .setOrigin(0.5)
        .setDepth(DEPTH.labels - 1)
        .setResolution(WORLD_ZOOM)
        .setScale(0.4);
      const a = (i / 10) * Math.PI * 2;
      this.tweens.add({
        targets: t,
        x: x + Math.cos(a) * 18,
        y: y - 18 + Math.sin(a) * 8,
        scale: 1,
        alpha: { from: 1, to: 0 },
        duration: 700 + i * 30,
        ease: "Quad.easeOut",
        onComplete: () => t.destroy(),
      });
    }
  }

  /** Clock, lighting, staff idling, and the action button for whatever is close by. */
  private updateWorld(deltaMs: number) {
    const time = worldTime(Date.now() + this.serverOffset + this.devTimeShift);
    const me = this.predictor?.position ?? null;
    const indoors = isIndoorMap(this.world?.name ?? "");
    const state = this.room?.state as WorldView | undefined;
    // Up in the mountains the sky is the mountains' own (task 5.1).
    const peak = state && SNOWY_MAPS.includes(this.world?.name ?? "") ? { weather: state.peakWeather ?? state.weather, weatherPrev: state.peakWeatherPrev ?? state.weatherPrev, weatherSince: state.peakWeatherSince ?? state.weatherSince } : null;
    const sky = devWeather() ?? peak ?? state;
    if (sky && this.weatherView) {
      this.weatherView.update(deltaMs, sky, Date.now() + this.serverOffset, indoors);
      const wet = this.weatherView.wet && !indoors;
      for (const a of this.avatars.values()) a.view.wet = wet;
    }
    // Clouds and storms darken the day outdoors.
    const gloom = indoors ? 0 : (this.weatherView?.gloom ?? 0);
    this.light3d = { darkness: time.darkness, gloom, weather: this.weatherView?.kind ?? "clear", wet: !!this.weatherView?.wet };
    this.lighting?.update(deltaMs, Math.min(1, time.darkness + gloom * (1 - time.darkness)), me, this.zone?.props.mood === "tavern");
    this.updateNpcs(deltaMs);
    this.ambient?.update(this.time.now, me, indoors ? 0 : time.darkness);
    // Night falls: outdoor music changes (the inn keeps its own tunes).
    const night = time.darkness > 0.5;
    if (night !== this.night) {
      this.night = night;
      this.zone = undefined; // re-pick music for the current place
    }
    this.clockTimer -= deltaMs;
    if (this.clockTimer <= 0) {
      this.clockTimer = 1000;
      const kind = this.weatherView?.kind as WeatherKind | undefined;
      if (kind && this.hud) this.hud.setWeather(WEATHER_LABELS[kind].icon, indoors ? `${WEATHER_LABELS[kind].name} outside` : WEATHER_LABELS[kind].name);
      this.hud?.setTime(time);
      this.applyAmbience();
    }
    if (me && this.hud) {
      let best: { name: string; label: string; d: number } | null = null;
      // People first: talk to whoever is closest.
      for (const [id, a] of this.npcs) {
        const d = Math.hypot(a.view.root.x - me.x, a.view.root.y - me.y);
        if (d > INTERACT_RANGE - 4 || (best && d >= best.d)) continue;
        best = { name: id, label: `Talk to ${a.name}`, d };
      }
      for (const p of this.map.points) {
        if (p.type === "weapon_rack" || p.type === "anvil") {
          const d = Math.hypot(p.x - me.x, p.y - me.y);
          if (d <= INTERACT_RANGE && (!best || d < best.d)) best = { name: p.name, label: p.type === "anvil" ? "Anvil (smith & mend)" : "Weapon rack", d };
          continue;
        }
        if (p.type in WORKSHOP_LABELS) {
          const d = Math.hypot(p.x - me.x, p.y - me.y);
          if (d <= INTERACT_RANGE && (!best || d < best.d)) best = { name: p.name, label: WORKSHOP_LABELS[p.type]!, d };
          continue;
        }
        if (p.type === "guild_chest" || p.type.startsWith("gh_")) {
          const station = p.type.slice(3);
          if (p.type !== "guild_chest" && !hallStations(this.hallLook?.upgrades ?? []).includes(station)) continue;
          const d = Math.hypot(p.x - me.x, p.y - me.y);
          const label = p.type === "guild_chest" ? "🗃️ Guild chest" : station === "anvil" ? "⚒️ Anvil (smith & mend)" : WORKSHOP_LABELS[station] ?? station;
          if (d <= (p.type === "guild_chest" ? GUILD_CHEST_RANGE - 4 : STATION_RANGE - 2) && (!best || d < best.d)) best = { name: p.name, label, d };
          continue;
        }
        if (p.type === "market") {
          const d = Math.hypot(p.x - me.x, p.y - me.y);
          if (d <= MARKET_RANGE - 4 && (!best || d < best.d)) best = { name: p.name, label: "🏪 Trading Post", d };
          continue;
        }
        if (p.type === "chest") {
          const d = Math.hypot(p.x - me.x, p.y - me.y);
          if (d <= 24 && (!best || d < best.d)) best = { name: p.name, label: "📦 Open the chest", d };
          continue;
        }
        if (p.type === "quest_board") {
          const d = Math.hypot(p.x - me.x, p.y - me.y);
          if (d <= BOARD_RANGE - 2 && (!best || d < best.d)) best = { name: p.name, label: "📌 Quest board", d };
          continue;
        }
        if (p.type === "water") {
          // Fishing: only when nothing closer wants you.
          const d = Math.hypot(p.x - me.x, p.y - me.y) + 10;
          if (d <= 30 && (!best || d < best.d)) best = { name: p.name, label: "🎣 Fish", d };
          continue;
        }
        if (p.type !== "inn_room") continue;
        const d = Math.hypot(p.x - me.x, p.y - me.y);
        if (d > INTERACT_RANGE - 4 || (best && d >= best.d)) continue;
        const label = this.hud.wallet.roomUntil > Date.now() + this.serverOffset ? "Your room" : "Inn room";
        best = { name: p.name, label, d };
      }
      for (const s of STALLS) {
        if (s.map !== this.world?.name) continue;
        const at = stallAt(s);
        const d = Math.hypot(at.x - me.x, at.y + 12 - me.y);
        const sign = this.stallSigns.find((x) => x.id === s.id);
        if (d <= STALL_RANGE - 4 && (!best || d < best.d)) best = { name: `stall_${s.id}`, label: sign?.open ? `${s.kind === "inn" ? "🍺" : "⛺"} ${sign.name}` : `⛺ ${s.kind === "inn" ? "Lease the inn" : "Stall for rent"}`, d };
      }
      const plot = this.farm?.nearest(me);
      if (plot && (!best || plot.d < best.d)) best = { name: plot.id, label: plot.label, d: plot.d };
      const node = this.gather?.nearest(me, INTERACT_RANGE + 4);
      if (node && (!best || node.d < best.d)) best = { name: node.id, label: node.label, d: node.d };
      const wild = this.wildkinView?.nearest(me);
      if (wild && isKinSpecies(wild.species) && (!best || wild.d < best.d)) best = { name: `wild:${wild.id}`, label: `🤝 Befriend ${KIN[wild.species].name}`, d: wild.d };
      const fire = this.survival?.fireNear(me) ? this.survival.nearestFire(me) : null;
      if (fire && (!best || fire.d + 8 < best.d)) best = { name: fire.name, label: "🔥 Cook at the fire", d: fire.d + 8 };
      this.hud.setAction(best);
    }
  }

  /** Music, ambience and footstep sound follow where you are (inside the inn or outdoors). */
  private updateZone() {
    const me = this.predictor?.position;
    if (!me) return;
    const zone = zoneAt(this.map, me.x, me.y);
    if (zone === this.zone) return;
    this.zone = zone;
    // Capitals' towns say "town": the cheerful daytime music suits them.
    const rawMood = zone?.props.mood === "town" ? "day" : zone?.props.mood;
    const zoneMood = (rawMood as Mood | undefined) ?? "day";
    const mood: Mood = zoneMood === "day" && this.night ? "night" : zoneMood;
    const amb = (zone?.props.ambience as AmbienceLayer | undefined) ?? "forest";
    this.surface = (zone?.props.surface as Surface | undefined) ?? "grass";
    audio.setMood(mood);
    this.zoneAmbience = amb;
    this.applyAmbience();
  }

  /** The place's ambience plus the weather's rain and wind (muffled indoors). */
  private applyAmbience() {
    const indoors = isIndoorMap(this.world?.name ?? "");
    const weather = this.weatherView?.ambience(indoors) ?? {};
    // Rain drowns out the birds.
    const base = this.zoneAmbience === "forest" ? Math.max(0.2, 1 - (weather.rain ?? 0)) : 1;
    audio.setAmbience({ ...weather, [this.zoneAmbience]: Math.max(base, weather[this.zoneAmbience] ?? 0) });
  }

  private createAvatar(p: PlayerView, isMe: boolean): Avatar {
    const view = new CharacterView(this, dollTexture(this, p), p.x, p.y, isMe, isMe ? () => audio.footstep(this.surface) : undefined);
    view.setTexture(dollTexture(this, p), dollBackTexture(this, p));
    const label = this.add
      .text(p.x, p.y - PLAYER_RADIUS - 4, nameLine(p.name, "", isMe), {
        fontFamily: "system-ui, sans-serif",
        fontSize: "10px",
        color: "#f3e6c8",
        stroke: "#000000",
        strokeThickness: 3,
        align: "center",
      })
      .setOrigin(0.5, 1)
      .setDepth(DEPTH.labels)
      .setResolution(WORLD_ZOOM)
      .setScale(LABEL_SCALE);
    return { view, pid: p.pid, name: p.name, look: dollKey(p), title: "", wanted: 0, guildTag: "", spouse: "", family: "", noble: "", level: 0, label, interp: new Interpolator(100) };
  }
}

/** A player's name label: their title (if any) above the name. */
function nameLine(name: string, title: string, isMe: boolean, wanted = 0, guildTag = "", level = 1, spouse = "", family = "", noble = "", office = ""): string {
  const icon = office === "monarch" ? "👑 " : office === "knight" ? "⚔️ " : office ? "⚜️ " : "";
  const full = `${icon}${noble ? `${noble} ` : ""}${family ? `${name} ${family}` : name}`;
  const n = `${wanted > 0 ? `${"★".repeat(wanted)} ` : ""}Lv ${level} ${guildTag ? `[${guildTag}] ` : ""}${isMe ? `${full} (you)` : full}${spouse ? " 💍" : ""}`;
  return title ? `« ${title} »
${n}` : n;
}

/** Development builds only: `?weather=storm` shows that weather (visuals only; the server still decides). */
function devWeather(): { weather: string; weatherPrev: string; weatherSince: number } | null {
  if (!import.meta.env.DEV) return null;
  const w = new URLSearchParams(location.search).get("weather");
  return w ? { weather: w, weatherPrev: w, weatherSince: 0 } : null;
}

/** Development builds only: shift the clock so `?hour=H` is the current world hour. */
function devHourShift(): number {
  if (!import.meta.env.DEV) return 0;
  const hour = Number(new URLSearchParams(location.search).get("hour"));
  if (!Number.isFinite(hour) || hour < 0 || hour >= 24 || !location.search.includes("hour=")) return 0;
  const now = worldTime(Date.now());
  return ((hour - (now.hour + now.minute / 60)) / 24) * WORLD_DAY_MS;
}

/** A one-time "how to play" card for new players (remembered on this device). */
function showHowToPlay(root: HTMLElement) {
  const KEY = "talesreach.seenHowTo";
  try {
    if (localStorage.getItem(KEY)) return;
  } catch {
    return;
  }
  const touch = isTouchDevice();
  const card = document.createElement("div");
  card.className = "howto panel";
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-label", "How to play");
  card.innerHTML = `<h3>How to play</h3>
    <ul>
      <li>${touch ? "<b>Walk:</b> drag your thumb on the left side, or tap where you want to go." : "<b>Walk:</b> WASD or arrow keys, or click where you want to go."}</li>
      <li><b>Talk:</b> walk up to someone and press the button that appears${touch ? "" : " (or E)"}.</li>
      <li>${touch ? "<b>Fight:</b> ⚔️ attacks the nearest foe, 💨 rolls away, hold 🛡️ to guard. Guard just before a hit lands to parry!" : "<b>Fight:</b> J or click a foe to attack, X to roll, Space to jump, hold Shift or the right mouse button to guard. Guard just before a hit lands to parry!"}</li>
      <li><b>Weapons:</b> borrow a sword, bow or fire staff from the rack in the training yard east of the inn. Use it to unlock its three special moves${touch ? "" : " (keys 1, 2 and 3)"}. Tap anyone to lock on${touch ? "" : " (Tab picks the next foe, Esc lets go)"}.</li>
      <li><b>Chat:</b> 💬 ${touch ? "button" : "button or Enter"}. Tap a player to invite, mute, block or report.</li>
      <li><b>Rest:</b> rent a room from Marta the innkeeper to wake up in your own bed.</li>
      <li><b>Wildkin:</b> peaceful creatures roam the wilds. Walk up slowly, stand still and offer a treat to befriend one — it follows you and helps. Your journal is 🐾${touch ? "" : " (N)"}.</li>
      <li><b>Mounts:</b> Marta keeps a stable (ask her). Ride outdoors with 🐴${touch ? "" : " (R)"}.</li>
    </ul>
    <button class="btn" type="button">Got it!</button>`;
  root.append(card);
  card.querySelector("button")!.addEventListener("click", () => {
    try {
      localStorage.setItem(KEY, "1");
    } catch {
      // storage blocked: the card may show again next time
    }
    card.remove();
  });
}

/** Task 5.1: a world boss woke or fell (sent to everyone online). */
interface WorldBossNews {
  event: "awake" | "slain";
  name: string;
  map: string;
  where: string;
  heroes: string[];
}

function escapeText(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
