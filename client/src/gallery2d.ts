/**
 * Development-only 2D gallery (client/gallery2d/index.html): the same fixed scenes as the 3D
 * gallery (tools/art/scenes.json), drawn by the real 2D game code (map, characters, monsters,
 * farms, gathering spots, camps, lighting, weather) with a stand-in server, so the art director
 * can photograph the 2D view (`npm run shots -- <folder> --2d`).
 *
 *   /gallery2d/?scene=inn          one of the scenes in tools/art/scenes.json
 *   &walk=1                        (trailer) you stroll to the right and the camera follows
 *   window.__galleryReady          true once the map around the camera has been built
 */
import Phaser from "phaser";
import { INDOOR_MAPS, WEAPONS, type Appearance, type WeaponId } from "@talesreach/shared";
import { loadArt, SHEETS } from "./art";
import { WORLD_ZOOM } from "./display";
import { ASSET_BASE } from "./portal";
import { StreamedMap } from "./worldMap";
import { Lighting } from "./lighting";
import { WeatherView } from "./weather";
import { CharacterView } from "./character";
import { dollBackTexture, dollTexture } from "./doll";
import { CombatView, type FighterView, type MobView } from "./combatView";
import { FarmView, type PlotView } from "./farmView";
import { GatherView, type NodeView } from "./gatherView";
import { FurnitureView, type FurnitureState } from "./furnitureView";
import { drawCampfire, drawCampTent } from "./monsterArt";
import { cast, farmThings, kinCast, lifeThings, pickScene, PLAYERS } from "./galleryScenes";
import { drawKin } from "./kinArt";
import type { SnapEntity } from "./three/view3d";
import { maybeRecord } from "./galleryRecord";
import { declutterLabels } from "./labels";

const DEPTH = { ground: 0, walls: 1, decor: 2, furniture: 3, above: 100_000, weather: 120_000, lighting: 150_000, flash: 160_000, labels: 200_000, marker: 2.5 } as const;
const PLAYER_RADIUS = 6;
const TITLES: Record<string, string> = {
  innkeeper: "Innkeeper", server: "Server", bard: "Bard", trader: "Trader", guard_1: "Watch", guard_2: "Watch",
  fence: "Fence", smith: "Smith", grocer: "Grocer", priestess: "Priestess", captain: "Captain", miller: "Miller",
};

const scene = pickScene();
const params = new URLSearchParams(location.search);
const walking = params.has("walk");

/** A stand-in for the game server: views register for messages; the gallery sends a few. */
class FakeRoom {
  sessionId = "p0";
  state: { players?: Map<string, unknown> } = {};
  private readonly handlers = new Map<string, ((m: unknown) => void)[]>();
  onMessage(type: string, cb: (m: unknown) => void) {
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), cb]);
    return () => undefined;
  }
  send() {}
  emit(type: string, m: unknown) {
    for (const cb of this.handlers.get(type) ?? []) cb(m);
  }
}
/** Any method call on this does nothing (the combat buttons, toasts…). */
const nothing = new Proxy({}, { get: () => () => undefined });

class GalleryScene extends Phaser.Scene {
  private world!: StreamedMap;
  private lighting!: Lighting;
  private weather!: WeatherView;
  private readonly room = new FakeRoom();
  private readonly views = new Map<string, CharacterView>();
  private readonly homes = new Map<CharacterView, { x: number; y: number }>();
  private readonly labels: { view: CharacterView; label: Phaser.GameObjects.Text; dy: number }[] = [];
  private readonly bubbles: { box: Phaser.GameObjects.Container; label: Phaser.GameObjects.Text }[] = [];
  private combat!: CombatView;
  private gather!: GatherView;
  private me!: CharacterView;
  private meX = 0;
  private meY = 0;

  constructor() {
    super("gallery");
  }

  preload() {
    loadArt(this);
  }

  async create() {
    const cam = this.cameras.main;
    // The game's own zoom; the moves line-up gets a closer look (whole-number zoom keeps pixels crisp).
    const closeUp = scene.cast === "riders" || scene.cast === "wildkin" ? 3 / WORLD_ZOOM : scene.cast.startsWith("moves") ? ((scene.zoom ?? 1) < 0.6 ? 3 : 2) / WORLD_ZOOM : 1;
    cam.setZoom(WORLD_ZOOM * closeUp);
    const T = 16;
    const centre = { x: scene.x * T, y: scene.y * T };
    this.world = await StreamedMap.load(this, scene.map, DEPTH, centre);
    cam.setBounds(0, 0, this.world.map.pixelWidth, this.world.map.pixelHeight);
    cam.centerOn(centre.x, centre.y);
    this.lighting = new Lighting(this, this.world.lights, DEPTH.lighting);
    this.weather = new WeatherView(this, DEPTH.weather, DEPTH.flash);

    (window as unknown as { __gallery2d: unknown }).__gallery2d = this; // (for poking at in devtools)
    const mapName = () => scene.map;
    const avatar = (id: string) => this.views.get(id);
    const entities = cast(scene);
    const ents = new Map(entities.map((e) => [e.id, e]));
    for (const e of entities) this.addFigure(e);
    if (scene.cast === "wildkin")
      for (const k of kinCast(scene)) {
        const g = this.add.graphics().setPosition(k.x, k.y).setScale(k.face, 1).setDepth(k.y);
        let ph = 0;
        this.time.addEvent({ delay: 60, loop: true, callback: () => drawKin(g, k.species, (ph = (ph + 0.04) % 1), k.species.length % 2 === 0, performance.now() / 1000) });
        drawKin(g, k.species, 0, false, 0);
      }
    this.me = this.views.get("p0")!;
    this.meX = ents.get("p0")!.x;
    this.meY = ents.get("p0")!.y;

    // Monsters and fighting moves: the real combat view, fed a pretend server update.
    this.combat = new CombatView(this, {
      room: this.room as never,
      map: () => this.world.map,
      mapName,
      myPosition: () => ({ x: this.meX, y: this.meY }),
      moveDirection: () => ({ x: 0, y: 0 }),
      avatar,
      serverNow: () => Date.now(),
    }, nothing as never);
    const fighters = new Map<string, FighterView>();
    for (const e of entities)
      if (e.kind === "player")
        fighters.set(e.id, { pid: e.id, name: e.name, map: scene.map, x: e.x, y: e.y, hp: 100, maxHp: 100, stamina: 100, action: e.action ?? "", actionSeq: e.action ? 1 : 0, faceX: 0, faceY: 1, statuses: "", downedUntil: 0, weapon: e.action === "guard" ? "sword" : "" });
    const mobs = (hp: number) => {
      const out = new Map<string, MobView>();
      for (const e of entities)
        if (e.kind === "mob")
          out.set(e.id.slice(4), { kind: e.mobKind!, name: e.name, map: scene.map, x: e.x, y: e.y, hp, maxHp: 100, action: "", actionSeq: 0, faceX: -1, faceY: 0, statuses: "", telegraph: "", teleReach: 0, teleArc: 0, teleStart: 0, teleAt: 0 });
      return out;
    };
    if (scene.cast.startsWith("moves")) for (const e of entities) if (e.weapon && fighters.has(e.id)) fighters.get(e.id)!.weapon = e.weapon;
    // The combat view looks players up in the room's state (to know where they face).
    this.room.state = { players: fighters };
    for (const e of entities) {
      const f = fighters.get(e.id);
      if (f && scene.cast.startsWith("moves")) {
        f.faceX = 100;
        f.faceY = 0;
      }
    }
    this.combat.sync({ players: fighters, mobs: mobs(100) });
    // A knock so the health bars show (the 3D gallery shows them too).
    this.combat.sync({ players: fighters, mobs: mobs(70) });
    // The moves line-up: everyone repeats their move (with its swing trail) so any photo catches it.
    if (scene.cast.startsWith("moves")) {
      const replay = () => {
        for (const e of entities) {
          const f = fighters.get(e.id);
          if (!f || !e.action) continue;
          f.actionSeq += 1;
          const m = /^(attack|special)(\d)$/.exec(e.action);
          const w = WEAPONS[(e.weapon ?? "unarmed") as WeaponId];
          const move = m && w ? (m[1] === "attack" ? w.combo : w.specials)[Number(m[2]) - 1] : undefined;
          if (move) this.room.emit("swing", { id: e.id, step: Number(m![2]) - 1, move: move.id, landed: false });
        }
        this.combat.sync({ players: fighters, mobs: mobs(70) });
      };
      // Play everyone's move once the map is ready, then hold the frame mid-move for the photo.
      this.time.delayedCall(2750, () => {
        replay();
        this.time.delayedCall(110, () => this.tweens.pauseAll());
      });
    }

    // Farm plots, gathering spots, furniture and camps.
    const things = (scene.cast === "life" ? lifeThings(scene).things : scene.cast === "farms" ? farmThings().things : []) ?? [];
    const plots = new Map<string, PlotView>();
    const nodes = new Map<string, NodeView>();
    const furniture = new Map<string, FurnitureState>();
    for (const t of things) {
      if (t.kind === "plot") plots.set(t.id, { map: scene.map, x: t.x, y: t.y, owner: t.owner ?? "", until: Date.now() + 86_400_000, crops: t.sub, resting: false });
      else if (t.kind === "node") nodes.set(t.id, { kind: t.sub, map: scene.map, x: t.x, y: t.y, left: Math.round((t.amount ?? 1) * 10), max: 10 });
      else if (t.kind === "furniture") furniture.set(t.id, { map: scene.map, inst: 0, x: t.x, y: t.y, def: t.sub });
      else if (t.kind === "camp") {
        drawCampTent(this, t.x, t.y + 4);
        drawCampfire(this, t.x - 14, t.y + 10);
      }
    }
    const farmHost = { room: this.room as never, mapName, myName: () => PLAYERS[0]!.name, avatar, toast: () => undefined };
    new FarmView(this, farmHost).sync({ plots });
    this.gather = new GatherView(this, { room: this.room as never, mapName, avatar, toast: () => undefined });
    this.gather.sync({ nodes });
    new FurnitureView(this, { mapName, grid: () => this.world.map.grid }).sync({ furniture });

    // Everyday actions in the "life" scene: chopping, picking, fishing, chatting, jumping.
    for (const e of entities) {
      if (e.gesture?.kind === "swing") this.room.emit("gathering", { id: e.id, node: "n1", kind: "log" });
      if (e.gesture?.kind === "crouch") this.room.emit("gathering", { id: e.id, node: "n2", kind: "herb" });
      if (e.say) this.bubble(e.id, e.say);
      if (e.action === "jump") this.views.get(e.id)?.hop(10, 5000);
    }
    if (scene.cast === "life") for (const l of lifeThings(scene).lines ?? []) this.room.emit("fishing", { id: l.id, x: l.x, y: l.y });

    // Ready once the chunks are drawn and the little animations have settled.
    setTimeout(() => ((window as unknown as { __galleryReady: boolean }).__galleryReady = true), scene.cast.startsWith("moves") ? 3100 : 2500);
    document.title = `2D gallery — ${scene.label}`;
  }

  private addFigure(e: SnapEntity) {
    let view: CharacterView;
    let text: string;
    let style: Phaser.Types.GameObjects.Text.TextStyle;
    let dy: number;
    if (e.kind === "player") {
      const a = e.appearance as Appearance;
      view = new CharacterView(this, dollTexture(this, a), e.x, e.y, e.me);
      view.setTexture(dollTexture(this, a), dollBackTexture(this, a));
      text = `Lv ${3 + ((e.name.length * 7) % 20)} ${e.name}${e.me ? " (you)" : ""}`;
      style = { fontFamily: "system-ui, sans-serif", fontSize: "10px", color: "#f3e6c8", stroke: "#000000", strokeThickness: 3, align: "center" };
      dy = PLAYER_RADIUS + 4;
    } else if (e.kind === "npc") {
      const look = e.appearance as Appearance | undefined;
      view = look ? new CharacterView(this, dollTexture(this, look), e.x, e.y, false) : new CharacterView(this, { key: SHEETS.chars.key, frame: e.npcFrame }, e.x, e.y, false);
      if (look) view.setTexture(dollTexture(this, look), dollBackTexture(this, look));
      text = `${e.name} · ${TITLES[e.npcId ?? ""] ?? ""}`;
      style = { fontFamily: "system-ui, sans-serif", fontSize: "9px", color: "#ffe3a3", stroke: "#000000", strokeThickness: 3 };
      dy = PLAYER_RADIUS + 6;
    } else return;
    view.update(e.x, e.y, 0);
    if (e.mount) view.setMount(e.mount);
    if (e.face) view.face(e.face, 1e9);
    this.views.set(e.id, view);
    this.homes.set(view, { x: e.x, y: e.y });
    const label = this.add.text(e.x, e.y - dy, text, style).setOrigin(0.5, 1).setDepth(DEPTH.labels).setResolution(WORLD_ZOOM * 2);
    this.labels.push({ view, label, dy });
  }

  /** A chat bubble, styled as in the game. */
  private bubble(id: string, text: string) {
    const view = this.views.get(id)!;
    const name = this.labels.find((l) => l.view === view)!.label;
    const label = this.add
      .text(0, 0, text, { fontFamily: "system-ui, sans-serif", fontSize: "9px", color: "#3b2a1a", wordWrap: { width: 110 }, align: "center" })
      .setOrigin(0.5, 1)
      .setResolution(WORLD_ZOOM * 2);
    const w = label.width + 8;
    const h = label.height + 4;
    const bg = this.add.graphics();
    bg.fillStyle(0xfbf3e2, 0.95).fillRoundedRect(-w / 2, -h - 2, w, h, 4);
    bg.lineStyle(1, 0x8a6542, 1).strokeRoundedRect(-w / 2, -h - 2, w, h, 4);
    bg.fillStyle(0xfbf3e2, 0.95).fillTriangle(-3, -2, 3, -2, 0, 2);
    label.setPosition(0, -4);
    this.bubbles.push({ box: this.add.container(view.feet.x, view.feet.y - 30, [bg, label]).setDepth(DEPTH.labels + 1), label: name });
  }

  override update(_t: number, dt: number) {
    if (!this.world) return;
    if (walking && this.me) {
      this.meX += dt * 0.06;
      this.cameras.main.centerOn(this.meX, this.meY);
      void this.world.stream(this.cameras.main.worldView);
    }
    this.me?.update(this.meX, this.meY, dt);
    // As in the game: under a tree crown or roof you show through it, faded.
    if (this.me) {
      const hidden = this.world.covered(this.meX, this.meY);
      if (hidden) this.me.root.setDepth(DEPTH.above + 1);
      this.me.root.setAlpha(hidden ? 0.6 : 1);
    }
    // (Each stands at its own spot: its feet also carry a lunge's step, which would add up.)
    for (const v of this.views.values()) if (v !== this.me) v.update(this.homes.get(v)?.x ?? v.feet.x, this.homes.get(v)?.y ?? v.feet.y, dt);
    for (const l of this.labels) l.label.setPosition(l.view.feet.x, l.view.feet.y - l.dy);
    // As in the game: monsters (and their names) move first, then all names are tidied.
    this.combat?.update(dt);
    // As in the game: names step aside so they never pile up, and chat sits above the name.
    const bodies = [...this.views.values()].map((v) => ({ ...v.feet, h: 20 })).concat(this.combat?.bodies() ?? []);
    declutterLabels(this.labels.map((l) => l.label).concat(this.combat?.labels() ?? []), bodies, this.labels.find((l) => l.view === this.me)?.label);
    for (const b of this.bubbles) b.box.setPosition(b.label.x, b.label.y - b.label.height);
    this.gather?.update(dt);
    const indoors = INDOOR_MAPS.includes(scene.map);
    this.lighting?.update(dt, scene.dark ?? 0.08, { x: this.meX, y: this.meY }, indoors);
    const w = scene.weather ?? "clear";
    this.weather?.update(dt, { weather: w, weatherPrev: w, weatherSince: 0 }, Date.now(), indoors);
  }
}

new Phaser.Game({
  type: Phaser.WEBGL,
  parent: "game",
  backgroundColor: "#1b1611",
  scale: { mode: Phaser.Scale.NONE, width: 1280, height: 720 },
  pixelArt: true,
  roundPixels: true,
  loader: { baseURL: ASSET_BASE },
  scene: [GalleryScene],
  preserveDrawingBuffer: true,
} as Phaser.Types.Core.GameConfig);

maybeRecord(() => document.querySelector<HTMLCanvasElement>("#game canvas"));
