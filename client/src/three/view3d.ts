import { mapFile } from "../mapSource";
import { buildSites, DOOR_SIGNS, SITE_TYPES, type SitePoint } from "./sites";
import * as THREE from "three";
import { CHAR_COLS, CHUNK_TILES, JUMP, NO_COLOUR, WEAPONS, type Move, type WeaponId, kindAt, parseTerrain, parseTiledMap, rgb24, type Appearance, type Terrain, isIndoorMap } from "@talesreach/shared";
import { ASSET_BASE } from "../portal";
import type { Prefs, Quality } from "../prefs";
import { BETA_MAPS, FURNITURE_HEIGHT, SHEET_LAYOUT, buildChunk, tileRect, type ChunkData, type MeshArrays } from "./voxels";
import { NPC_LOOKS, VS, buildPerson, lookAtAge, lookFromAppearance, lookFromNpcFrame, weaponExtras, type Figure3, type FramePixels } from "./characters";
import { buildMonster } from "./monsters";
import { animateSteed3, buildSteed3, type Steed3 } from "./steed3d";
import { animateKin3, buildKin3, type Kin3 } from "./kin3d";
import { voxMesh } from "./voxelKit";
import { buildTownscape, findTownscape, type PolyMesh, type Townscape } from "./buildings";
import { buildProps, type PropKind } from "./props";
import { buildThing, thingKey, type SnapThing } from "./things";
import type { AmbientCritter3d } from "../ambient";
export type { SnapThing };

/** Props big enough to hide a person (they trigger the see-through silhouette). */
const TALL_PROPS = new Set<PropKind>(["pine", "oak", "fruit", "dead", "deadTall", "pillar", "tentL"]);

/**
 * The 3D view (3D upgrade, steps 2–3). It draws the same live world the 2D view does — same
 * server, same positions, same maps — in voxels made from the game's own CC0 tiles (see voxels.ts).
 * The 2D scene keeps running underneath (input, panels, sounds); this only draws.
 * Loaded on demand, so players who stay in 2D never download it.
 */
export { BETA_MAPS };

export interface SnapEntity {
  id: string;
  kind: "player" | "npc" | "mob";
  name: string;
  me: boolean;
  /** World pixels (16 per tile), feet position. */
  x: number;
  y: number;
  /** 0xRRGGBB colours for a person's skin, clothes, legs and hair; a monster's body. */
  skin: number;
  outfit: number;
  legs: number;
  hair: number;
  /** Monsters: health 0..1 and how visible the bar is; their size in pixels. */
  hp?: number;
  bar?: number;
  size?: number;
  /** What they're doing ("attack1", "guard", "dodge", "downed", "sitting"…). */
  action?: string;
  /** Counts up with every new action (so a second swing of the same kind plays again). */
  actionSeq?: number;
  /** Players: the weapon in hand ("sword", "bow", "staff"; "unarmed"). */
  weapon?: string;
  /** Players: the mount they're riding (shared/mounts.ts kind), if any. */
  mount?: string;
  /** Art gallery only: hold the action at this many seconds in (a still frame of a move). */
  actionAge?: number;
  /** Players: their chosen look (hair, beard, hat, outfit… — drawn from the same character sheet as 2D). */
  appearance?: Appearance;
  /** Villagers: age band (shared AGE_*; children are drawn smaller, elders stoop a touch). */
  age?: number;
  /** Villagers: who they are (for their own look) and their 2D sprite. */
  npcId?: string;
  npcFrame?: number;
  /** Monsters: what kind (each kind has its own model). */
  mobKind?: string;
  /** A body gesture under way (swing, cast, crouch, bob, hurt) and how far through it is (0..1). */
  gesture?: { kind: string; k: number };
  /** Turned left (-1) or right (1) on purpose (at a tree, a fishing spot…). */
  face?: number;
  /** Sitting or lying: the exact way the seat or bed faces (radians, 0 = towards the camera). */
  heading?: number;
  /** What their speech bubble says right now. */
  say?: string;
  /** You have them targeted (a ring under their feet). */
  locked?: boolean;
}
export interface SnapTelegraph {
  kind: string;
  x: number;
  y: number;
  angle: number;
  half: number;
  reach: number;
  width: number;
  t: number;
}
export interface Snapshot {
  map: string;
  entities: SnapEntity[];
  light: { darkness: number; gloom: number; weather: string; wet: boolean };
  telegraphs: SnapTelegraph[];
  shots: { x: number; y: number; look: string }[];
  fx: { text: string; colour: string; x: number; y: number; big: boolean }[];
  /** Gathering spots, crops, placed furniture, dishes, camps. */
  things?: SnapThing[];
  /** Fishing lines: who is fishing and where their bobber floats (world pixels). */
  lines?: { id: string; x: number; y: number }[];
  /** Birds, hens and fireflies (only for looks; from the client's own ambient life). */
  critters?: AmbientCritter3d[];
  /** Wildkin: wild ones and companions (docs/MOUNTS_AND_KIN.md), where the 2D view has them. */
  kin?: { id: string; species: string; x: number; y: number; face: number; name?: string }[];
}

const TILE_PX = 16;

/** How a move animates (each weapon swings its own way). */
type MoveAnim = "slash" | "backslash" | "lunge" | "jab" | "cross" | "hook" | "spin" | "spinlow" | "bash" | "overhead" | "draw" | "cast" | "slam" | "raise" | "palm";
interface MoveStyle {
  anim: MoveAnim;
  move: Move;
}
const MOVE_ANIM: Record<string, MoveAnim> = {
  jab: "jab", cross: "cross", haymaker: "hook", sweep: "spinlow", ironfist: "lunge", thunderpalm: "palm",
  slash1: "slash", slash2: "backslash", thrust: "lunge", bash: "bash", whirlwind: "spin", cleave: "overhead",
  firebolt: "cast", frostnova: "slam", fireball: "cast", meteor: "raise",
};
/** Seconds each kind of move takes to play. */
const STYLE_TIME: Record<MoveAnim, number> = {
  slash: 0.3, backslash: 0.3, lunge: 0.4, jab: 0.2, cross: 0.22, hook: 0.45, spin: 0.5, spinlow: 0.5, bash: 0.35, overhead: 0.55, draw: 0.5, cast: 0.4, slam: 0.5, raise: 0.8, palm: 0.45,
};
/** The colour of each kind of damage (trails, rings, sparks). */
const PHYSICAL = { core: 0xf3e6c8, edge: 0x5a4128 };
const TYPE_COLOUR: Record<string, { core: number; edge: number }> = {
  slash: PHYSICAL, blunt: PHYSICAL, pierce: PHYSICAL,
  fire: { core: 0xffd27a, edge: 0xe0561e },
  frost: { core: 0xbfefff, edge: 0x5fb8e8 },
  lightning: { core: 0xfff36b, edge: 0x8a5a00 },
};
const e3 = (t: number) => 1 - (1 - t) ** 3;

/** "attack2" with a sword → the Backslash and how it moves. */
function moveStyle(weapon: string | undefined, action: string): MoveStyle | null {
  const w = WEAPONS[(weapon ?? "unarmed") as WeaponId] ?? WEAPONS.unarmed;
  const m = /^(attack|special)(\d)$/.exec(action);
  if (!m) return null;
  const move = (m[1] === "attack" ? w.combo : w.specials)[Number(m[2]) - 1];
  if (!move) return null;
  const anim = MOVE_ANIM[move.id] ?? (w.id === "bow" ? "draw" : w.id === "staff" ? "cast" : "slash");
  return { anim, move };
}

interface Burst {
  obj: THREE.Object3D;
  born: number;
  delay: number;
  life: number;
  step: (k: number, obj: THREE.Object3D) => void;
  owner?: string;
}
const INDOOR_BG = 0x1b1611;
const DAY_SKY = new THREE.Color(0x9cc8e6);
const DUSK_SKY = new THREE.Color(0xe0a070);
const NIGHT_SKY = new THREE.Color(0x0c1324);
const GLOOM_SKY = new THREE.Color(0x5f6872);
/** Chunks kept around you (1 = the 3×3 around your chunk). */
const CHUNK_RADIUS = 1;

type PartName = "head" | "torso" | "armL" | "armR" | "legL" | "legR";
const PART_NAMES: PartName[] = ["head", "torso", "armL", "armR", "legL", "legR"];
const EMPTY_GEOMETRY = new THREE.BufferGeometry();
const CHAR_SHEET = "art/kenney-roguelike-characters/roguelikeChar_transparent.png";

interface Figure {
  root: THREE.Group;
  pose: THREE.Group;
  head: THREE.Mesh;
  quadruped: boolean;
  legL: THREE.Mesh;
  legR: THREE.Mesh;
  armL: THREE.Mesh;
  armR: THREE.Mesh;
  body: THREE.Group;
  label: THREE.Sprite;
  /** Where the name sits when nothing crowds it. */
  labelY: number;
  bar: { bg: THREE.Sprite; fill: THREE.Sprite } | null;
  last: THREE.Vector2;
  walk: number;
  speed: number;
  heading: number;
  key: string;
  action: string;
  actAt: number;
  seq: number;
  /** Art gallery: a move held still at this age. */
  frozen?: number;
  /** The see-through guard shield (made the first time they guard). */
  shield?: THREE.Mesh;
  /** Speech bubble over the head. */
  bubble?: { text: string; sprite: THREE.Sprite };
  /** The mount under a rider (docs/MOUNTS_AND_KIN.md). */
  steed?: Steed3;
}

interface Floater {
  sprite: THREE.Sprite;
  age: number;
  life: number;
  rise: number;
}

/** Where the cut-away is: x, z of the player; on (>0); 1 = indoors (dolls' house), 0 = outdoors (x-ray). */
const cutUniform = { value: new THREE.Vector4(0, 0, 0, 0) };
const cutWide = { value: 0 };
const cutCam = { value: new THREE.Vector3() };
/** 0 by day, 1 in deep night (outdoors): drives the night colour grade. */
const nightUniform = { value: 0 };

/**
 * Vertex colours, plus snow: floor tiles flagged as snow (blue above 3, see mottle in voxels.ts)
 * turn their grey snow pixels into clean, softly varied white, so no tile grid shows and the grey
 * edges beside paths become snow too. Coloured pixels (earth, paths) keep their colour.
 */
const SNOW_COLOUR = `#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
  vec4 vcol = vColor;
  if (vcol.b > 3.0) {
    vcol.b -= 4.0;
    vec3 tx = diffuseColor.rgb;
    float sat = max(tx.r, max(tx.g, tx.b)) - min(tx.r, min(tx.g, tx.b));
    float warmth = tx.r - tx.b;
    float snowy = 1.0 - smoothstep(0.13, 0.24, warmth);
    // See-through gaps in a path-edge picture (drawn to sit over other ground) are snow too.
    snowy = max(snowy, 1.0 - step(0.5, diffuseColor.a));
    diffuseColor.rgb = mix(tx * 1.15, vec3(0.74, 0.78, 0.86), snowy);
    diffuseColor.a = 1.0;
  }
  diffuseColor *= vcol;
#endif`;

/**
 * Crisp tile pixels without jagged stairs ("sharp bilinear"): each texel is drawn as a solid
 * block and only the one screen pixel where two texels meet is blended. Plain smooth filtering
 * (what we had) made the whole 3D world look blurry up close.
 */
const SHARP_MAP = `#ifdef USE_MAP
  vec2 tSz = vec2(textureSize(map, 0));
  vec2 tUv = vMapUv * tSz;
  vec2 tSeam = floor(tUv + 0.5);
  tUv = tSeam + clamp((tUv - tSeam) / max(fwidth(tUv), vec2(1e-4)), -0.5, 0.5);
  diffuseColor *= texture2D(map, tUv / tSz);
#endif`;

/**
 * Never let a wall, roof or tree hide you, but never open anything that isn't hiding you either.
 * Indoors the whole front wall opens like a dolls' house. Outdoors only what lies on the line from
 * you to the camera turns see-through: a round window with a soft dotted rim.
 */
function withCutaway<M extends THREE.Material>(mat: M, overhead: boolean, night = true, shore = false): M {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uCut = cutUniform;
    sh.uniforms.uCutWide = cutWide;
    sh.uniforms.uCam = cutCam;
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWorld3;")
      .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvWorld3 = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    const indoor = overhead
      ? "if (length(vWorld3.xz - uCut.xy) < 3.4) discard;"
      : "if (vWorld3.y > 0.45 && vWorld3.z > uCut.y + 0.55 && vWorld3.z < uCut.y + uCut.z && abs(vWorld3.x - uCut.x) < uCutWide) discard;";
    const test = `if (uCut.z > 0.0) {
    if (uCut.w > 0.5) { ${indoor} }
    else if (vWorld3.y > 0.3) {
      vec3 cP = vec3(uCut.x, 0.7, uCut.y);
      vec3 cD = normalize(uCam - cP);
      vec3 cW = vWorld3 - cP;
      float cT = dot(cW, cD);
      float cR = length(cW - cD * cT);
      float cMax = ${overhead ? "1.6" : "1.05"};
      if (cT > 0.4) {
        // A soft edge over the last third of a tile: fine noise (no visible pattern), not a dotted grid.
        float fade = (cR - cMax) / 0.7;
        if (fade < 1.0) {
          float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          if (fade < ign) discard;
        }
      }
    }
  }`;
    sh.uniforms.uNight = nightUniform;
    // Night grade: as it gets dark, the world's colours drain toward cool moonlight (people and
    // monsters are not graded, so they stay easy to see). Lit windows skip it.
    const grade = night
      ? "\n  float nLum = dot(gl_FragColor.rgb, vec3(0.3, 0.59, 0.11));\n  gl_FragColor.rgb = mix(gl_FragColor.rgb, nLum * vec3(0.72, 0.9, 1.45), uNight * 0.7 * (1.0 - clamp((gl_FragColor.r - gl_FragColor.b) * 9.0, 0.0, 0.85)));"
      : "";
    // The shore (ground only): cut land away past the smooth water line, damp just before it.
    sh.uniforms.uShore = shoreTex;
    sh.uniforms.uShoreSize = shoreSize;
    sh.uniforms.uShoreOn = shoreOn;
    sh.uniforms.uSnow = snowTex;
    sh.uniforms.uSnowOn = snowOn;
    const shoreCut = shore
      ? "\n  float shoreM = uShoreOn > 0.5 && abs(vWorld3.y) < 0.03 ? texture2D(uShore, vWorld3.xz / uShoreSize).r : 0.0;\n  if (shoreM > 0.5) discard;"
      : "";
    // Bank land: the 2D tiles' drawn water rims are painted over with the colour of the land around
    // (sand on a beach, grass by a pond), then the ground darkens toward the water.
    const shoreDamp = shore
      ? "\n  vec3 landCol = pow(texture2D(uShore, vWorld3.xz / uShoreSize).gba, vec3(2.2));\n  float paleRim = step(0.02, shoreM) * smoothstep(0.04, 0.14, diffuseColor.b - diffuseColor.r);\n  diffuseColor.rgb = mix(diffuseColor.rgb, landCol, paleRim);\n  diffuseColor.rgb *= mix(1.0, 0.6, smoothstep(0.18, 0.5, shoreM));" +
        // Snow country: snow drifts over the corners of grass patches along a soft, slightly ragged curve.
        "\n  if (uSnowOn > 0.5 && abs(vWorld3.y) < 0.03 && diffuseColor.g > diffuseColor.r + 0.02) {\n    float sn = (fract(sin(dot(floor(vWorld3.xz * 6.0), vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.12;\n    float cover = smoothstep(0.46, 0.56, texture2D(uSnow, vWorld3.xz / uShoreSize).r + sn);\n    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.7, 0.74, 0.82), cover);\n  }"
      : "";
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vWorld3;\nuniform vec4 uCut;\nuniform float uCutWide;\nuniform vec3 uCam;\nuniform float uNight;${SHORE_PARS}`)
      .replace("void main() {", `void main() {\n  ${test}${shoreCut}`)
      .replace("#include <color_fragment>", SNOW_COLOUR + shoreDamp)
      .replace("#include <opaque_fragment>", `#include <opaque_fragment>${grade}`)
      .replace("#include <map_fragment>", SHARP_MAP);
  };
  mat.customProgramCacheKey = () => (overhead ? "cut-over" : "cut") + (night ? "-n" : "") + (shore ? "-s" : "");
  return mat;
}

/**
 * The shore: a small picture of the map, one pixel per tile, white where there is water. Read
 * with smooth filtering it makes a soft field whose half-way line is a smooth curve through the
 * tile corners; land is cut away beyond it (showing the water sheet below), darkened as damp sand
 * just before it, and the water foams just past it. No stair-steps.
 */
const shoreTex = { value: new THREE.DataTexture(new Uint8Array(4), 1, 1) as THREE.Texture };
const shoreSize = { value: new THREE.Vector2(1, 1) };
const shoreOn = { value: 0 };
/** Snow country: one pixel per tile, white where the ground is snow (softly blurred), for round snow edges. */
const snowTex = { value: new THREE.DataTexture(new Uint8Array(4), 1, 1) as THREE.Texture };
const snowOn = { value: 0 };
function setShore(t: Terrain | null, indoors: boolean) {
  shoreTex.value.dispose();
  if (!t || indoors) {
    shoreTex.value = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    shoreOn.value = 0;
    return;
  }
  // A gentle 3×3 blur rounds the corners of ponds and bays; straight shores stay where they are.
  const water = (x: number, y: number) => {
    const cx = Math.min(t.w - 1, Math.max(0, x));
    const cy = Math.min(t.h - 1, Math.max(0, y));
    return kindAt(t, cx, cy) === "w" ? 1 : 0;
  };
  const px = new Uint8Array(t.w * t.h * 4);
  for (let y = 0; y < t.h; y++)
    for (let x = 0; x < t.w; x++) {
      let v = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) v += water(x + dx, y + dy) * (dx ? 1 : 2) * (dy ? 1 : 2);
      const i = (y * t.w + x) * 4;
      px[i] = Math.round((v / 16) * 255);
      // The colour of the land around (green, sand, snow…), to paint over the 2D tiles' drawn water rims.
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const ax = x + dx;
          const ay = y + dy;
          if (ax < 0 || ay < 0 || ax >= t.w || ay >= t.h || kindAt(t, ax, ay) === "w") continue;
          const c = t.ground[ay * t.w + ax] ?? NO_COLOUR;
          if (c === NO_COLOUR) continue;
          r += (c >> 8) & 15;
          g += (c >> 4) & 15;
          b += c & 15;
          n++;
        }
      if (n) {
        px[i + 1] = Math.round((r / n) * 17);
        px[i + 2] = Math.round((g / n) * 17);
        px[i + 3] = Math.round((b / n) * 17);
      }
    }
  const tex = new THREE.DataTexture(px, t.w, t.h);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  shoreTex.value = tex;
  shoreSize.value.set(t.w, t.h);
  shoreOn.value = 1;
}
function setSnow(t: Terrain, on: boolean) {
  snowTex.value.dispose();
  snowOn.value = on ? 1 : 0;
  if (!on) {
    snowTex.value = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    return;
  }
  const grass = (x: number, y: number) => {
    const c = t.ground[Math.min(t.h - 1, Math.max(0, y)) * t.w + Math.min(t.w - 1, Math.max(0, x))] ?? NO_COLOUR;
    return c !== NO_COLOUR && ((c >> 4) & 15) > ((c >> 8) & 15) + 1 && ((c >> 4) & 15) > (c & 15) + 1;
  };
  const px = new Uint8Array(t.w * t.h * 4);
  for (let y = 0; y < t.h; y++)
    for (let x = 0; x < t.w; x++) {
      let v = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) v += (grass(x + dx, y + dy) ? 0 : 1) * (dx ? 1 : 2) * (dy ? 1 : 2);
      px[(y * t.w + x) * 4] = Math.round((v / 16) * 255);
    }
  const tex = new THREE.DataTexture(px, t.w, t.h);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  snowTex.value = tex;
}
const SHORE_PARS = "\nuniform sampler2D uSnow;\nuniform float uSnowOn;\nuniform sampler2D uShore;\nuniform vec2 uShoreSize;\nuniform float uShoreOn;";

/** Seconds since start, for moving water. */
const timeUniform = { value: 0 };

/**
 * Living water: slow crossing ripples that catch the light, and foam lapping where it meets land
 * (shore corners carry a vertex colour above 1, see voxels.ts). Graded for night like the world.
 */
function waterLook<M extends THREE.Material>(mat: M): M {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = timeUniform;
    sh.uniforms.uNight = nightUniform;
    sh.uniforms.uShore = shoreTex;
    sh.uniforms.uShoreSize = shoreSize;
    sh.uniforms.uShoreOn = shoreOn;
    sh.uniforms.uSnow = snowTex;
    sh.uniforms.uSnowOn = snowOn;
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWorldW;")
      .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvWorldW = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWorldW;\nuniform float uTime;\nuniform float uNight;" + SHORE_PARS)
      // Calm the 2D tile's white dashes and drawn pond rims (the shader draws its own foam): mostly
      // a deep sea colour, and the light pixels fully so.
      .replace("#include <map_fragment>", "#include <map_fragment>\n  float wl = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));\n  diffuseColor.rgb = mix(mix(diffuseColor.rgb, vec3(0.03, 0.2, 0.26), 0.74), vec3(0.04, 0.24, 0.3), smoothstep(0.25, 0.6, wl));")
      .replace(
        "#include <opaque_fragment>",
        `#include <opaque_fragment>
  vec2 wp = vWorldW.xz;
  float r1 = sin(wp.x * 1.2 + uTime * 0.6 + sin(wp.y * 0.9 + uTime * 0.3) * 1.8);
  float r2 = sin(wp.y * 1.5 - uTime * 0.5 + sin(wp.x * 0.7 - uTime * 0.2) * 1.8);
  float glint = smoothstep(0.9, 1.0, r1 * r2) * 0.7;
  float shoreW = texture2D(uShore, wp / uShoreSize).r;
  // Near the bank: murky green shallows, and only a thin moving lap of foam right at the edge
  // (a wide white ring read as ice round the ponds).
  float shallow = uShoreOn > 0.5 ? 1.0 - smoothstep(0.5, 0.9, shoreW) : 0.0;
  float foam = uShoreOn > 0.5 ? 1.0 - smoothstep(0.5, 0.58, shoreW) : clamp((vColor.g - 1.0) * 2.0, 0.0, 1.0);
  float lap = foam * (0.5 + 0.5 * sin(uTime * 1.6 + (wp.x + wp.y) * 2.2 - shoreW * 9.0));
  float day = 1.0 - uNight * 0.65;
  gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.16, 0.3, 0.24) * day, shallow * 0.55);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.8, 0.88, 0.86) * day, lap * 0.4);
  gl_FragColor.rgb += glint * vec3(0.16, 0.2, 0.22) * day;
  gl_FragColor.a = min(1.0, gl_FragColor.a + lap * 0.25);
  float wLum = dot(gl_FragColor.rgb, vec3(0.3, 0.59, 0.11));
  gl_FragColor.rgb = mix(gl_FragColor.rgb, wLum * vec3(0.72, 0.9, 1.45), uNight * 0.7);`,
      );
  };
  mat.customProgramCacheKey = () => "water";
  return mat;
}

/**
 * Colour-grade the 2D sheet's grass for 3D: its neon lime (almost no blue) under real sunlight
 * reads as acid; turn lime pixels into a softer meadow green. Only clearly lime pixels change.
 */
function gradeGrass(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i]!;
    const g = d[i + 1]!;
    const b = d[i + 2]!;
    if (d[i + 3]! < 200 || g < 90 || g < r + 25 || g < b + 70) continue;
    d[i] = r * 0.78;
    d[i + 1] = g * 0.9;
    d[i + 2] = b + (g - b) * 0.32;
  }
  ctx.putImageData(img, 0, 0);
}

/** Painted words on a board (door signs), a flat plane facing the camera side. */
function signBoard(text: string, w: number, x: number, y: number, z: number): THREE.Mesh {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#7a4e26";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = "#fff1cf";
  ctx.font = "bold 30px Georgia, serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, c.width / 2, c.height / 2 + 2, c.width - 16);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, w / 4), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
  mesh.position.set(x, y, z);
  return mesh;
}

function polyGeometry(m: PolyMesh): THREE.BufferGeometry | null {
  if (!m.idx.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(m.pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(m.nrm, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(m.col, 3));
  g.setIndex(m.idx);
  g.computeBoundingSphere();
  return g;
}

function geometryOf(m: MeshArrays): THREE.BufferGeometry | null {
  if (!m.idx.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(m.pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(m.uv, 2));
  g.setAttribute("color", new THREE.Float32BufferAttribute(m.col, 3));
  g.setIndex(m.idx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(url));
    img.src = url;
  });
}

export class View3D {
  readonly canvas: HTMLCanvasElement;
  /** Driven by the game's own frame loop (tick) instead of a timer of its own. */
  external = false;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(42, 1, 0.1, 200);
  private readonly world = new THREE.Group();
  private readonly fxGroup = new THREE.Group();
  /** Things on the ground that come and go (gathering spots, crops, furniture, dishes, camps). */
  private readonly thingGroup = new THREE.Group();
  private readonly things = new Map<string, { key: string; obj: THREE.Object3D }>();
  private readonly thingLights = new Map<string, { x: number; z: number; radius: number; strength: number; flicker: number; chunk: string }>();
  /** Fishing lines (rod tip → bobber) and their bobbers. */
  private readonly linePool: { line: THREE.Line; bob: THREE.Mesh }[] = [];
  /** The ring under whoever you've targeted. */
  private lockRing: THREE.Mesh | null = null;
  private readonly figures = new Map<string, Figure>();
  private terrain: Terrain | null = null;
  private townscape: Townscape | null = null;
  private mapName = "";
  private indoors = false;
  private readonly chunks = new Map<string, THREE.Group | "loading">();
  /** Window glass and lanterns: dark glass by day, warm light by night (see updateLight). */
  private readonly glowMat = withCutaway(new THREE.MeshBasicMaterial({ vertexColors: true }), false, false);
  private lightSources: { x: number; z: number; radius: number; strength: number; flicker: number; chunk: string }[] = [];
  private running = false;
  private lastT = 0;
  private clock = 0;
  private readonly camTarget = new THREE.Vector3();
  /** A cutscene camera move in progress (see pan()). */
  private panTo: THREE.Vector3 | null = null;
  private panFrom = new THREE.Vector3();
  private panT0 = 0;
  private panMs = 1;
  private readonly hemi: THREE.HemisphereLight;
  private readonly lantern: THREE.PointLight;
  private readonly sun: THREE.DirectionalLight;
  private readonly lamps: THREE.PointLight[] = [];
  private readonly raycaster = new THREE.Raycaster();
  private readonly floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private atlas: { tex: THREE.Texture; w: number; h: number; rpgH: number } | null = null;
  private atlasLoading: Promise<void> | null = null;
  private mats: { solid: THREE.Material; cutout: THREE.Material; overhead: THREE.Material; models: THREE.Material; hiders: THREE.Material; water: THREE.MeshLambertMaterial; lava: THREE.MeshBasicMaterial } | null = null;
  private readonly floaters: Floater[] = [];
  private readonly teleGroup = new THREE.Group();
  private readonly teleMats = {
    edge: new THREE.MeshBasicMaterial({ color: 0xff2a1a, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide }),
    fill: new THREE.MeshBasicMaterial({ color: 0xff3a20, transparent: true, opacity: 0.4, depthWrite: false, side: THREE.DoubleSide }),
    heal: new THREE.MeshBasicMaterial({ color: 0x8fe38a, transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide }),
  };
  private readonly teleGeoms = new Map<string, THREE.BufferGeometry>();
  private readonly shotPool: THREE.Mesh[] = [];
  private weather: { kind: string; points: THREE.Points | THREE.LineSegments; speed: Float32Array } | null = null;
  private flash = 0;
  private quality: Quality;
  private shadows: boolean;
  private reduced: boolean;
  private fpsCap: number;
  private lastDraw = 0;
  /** Frames drawn per second, measured over the last few seconds (0 until known). */
  private measured = { fps: 0, frames: 0, since: 0, shownFor: 0 };

  constructor(
    private readonly container: HTMLElement,
    private readonly snapshot: () => Snapshot | null,
    p: Pick<Prefs, "quality" | "shadows" | "effects" | "fpsCap">,
  ) {
    this.quality = p.quality;
    this.shadows = p.shadows;
    this.reduced = p.effects === "reduced";
    this.fpsCap = p.fpsCap;
    const quality = p.quality;
    this.canvas = document.createElement("canvas");
    this.canvas.className = "view3d";
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: quality !== "low", powerPreference: "high-performance", stencil: true });
    this.renderer.setClearColor(INDOOR_BG);
    this.renderer.shadowMap.enabled = this.shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // Gentle film-like tone mapping that keeps colours true (no blown-out highlights in bright sun).
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.scene.background = new THREE.Color(INDOOR_BG);
    this.scene.fog = new THREE.Fog(INDOOR_BG, 24, 52);
    this.scene.add(this.world, this.thingGroup, this.fxGroup, this.teleGroup);

    this.hemi = new THREE.HemisphereLight(0xf4f0ff, 0x4a3a2a, 1.6);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff0d8, 1.5);
    this.sun.position.set(-8, 18, 6);
    this.sun.castShadow = this.shadows;
    this.sun.shadow.mapSize.set(quality === "high" ? 2048 : 1024, quality === "high" ? 2048 : 1024);
    this.sun.shadow.bias = -0.0008;
    const s = this.sun.shadow.camera;
    s.left = -22;
    s.right = 22;
    s.top = 22;
    s.bottom = -22;
    s.far = 60;
    this.scene.add(this.sun, this.sun.target);
    // A warm glow that follows you, like lamplight.
    this.lantern = new THREE.PointLight(0xff7a28, 0, 10, 1.3);
    this.scene.add(this.lantern);
    // Torches, candles and hearths nearby (a fixed few, moved to the closest each frame).
    for (let i = 0; i < (quality === "low" ? 2 : 5); i++) {
      const l = new THREE.PointLight(0xff8a38, 0, 6, 1.6);
      this.lamps.push(l);
      this.scene.add(l);
    }

    container.append(this.canvas);
    window.addEventListener("resize", this.resize);
    this.resize();
  }

  /** Settings changed: quality, shadows, effects, frame-rate cap. */
  setPrefs(p: Pick<Prefs, "quality" | "shadows" | "effects" | "fpsCap">) {
    const rebuild = p.quality !== this.quality || p.shadows !== this.shadows;
    this.quality = p.quality;
    this.reduced = p.effects === "reduced";
    this.fpsCap = p.fpsCap;
    if (p.shadows !== this.shadows) {
      this.shadows = p.shadows;
      this.renderer.shadowMap.enabled = p.shadows;
      this.sun.castShadow = p.shadows;
      this.scene.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        for (const x of Array.isArray(m) ? m : m ? [m] : []) x.needsUpdate = true;
      });
    }
    // Rebuild the chunks (their shadow flags) and the rain/snow (its amount).
    if (rebuild && this.terrain) {
      for (const g of this.chunks.values()) if (g !== "loading") {
        this.world.remove(g);
        this.disposeGroup(g);
      }
      this.chunks.clear();
      this.lightSources = [];
    }
    if (this.weather) {
      this.scene.remove(this.weather.points);
      this.weather.points.geometry.dispose();
      this.weather = null;
    }
    this.resize();
  }

  private readonly resize = () => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    const cap = this.quality === "low" ? 1 : this.quality === "medium" ? 1.5 : 2;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cap));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  };

  /** Fade the 3D picture to black (doors) or back. */
  /** A cutscene camera move: glide to a world point (pixels), held there until release(). */
  pan(x: number, y: number, ms: number) {
    this.panFrom = this.camTarget.clone();
    this.panTo = new THREE.Vector3(x / TILE_PX, 0, y / TILE_PX);
    this.panT0 = performance.now();
    this.panMs = Math.max(1, ms);
  }

  /** The camera goes back to following you. */
  release() {
    this.panTo = null;
  }

  fade(dark: boolean, ms: number) {
    this.canvas.style.transition = `filter ${ms}ms linear`;
    this.canvas.style.filter = dark ? "brightness(0)" : "";
  }

  show(on: boolean) {
    this.canvas.hidden = !on;
    if (on && !this.running) {
      this.running = true;
      this.lastT = performance.now();
      if (!this.external) requestAnimationFrame(this.frame);
    }
    if (!on) this.running = false;
    this.measured = { fps: 0, frames: 0, since: 0, shownFor: 0 };
  }

  get visible(): boolean {
    return this.running;
  }

  /** Screen position (game canvas pixels) → world pixels on the floor, for tap-to-walk. */
  /**
   * Where a tap lands in the world (2D pixels). `at` is the height to aim at: 0 for the floor; a
   * little above it for things you tap the top of (a chair seat, a bed, a table), since the camera
   * looks down at an angle and a tap on a seat would otherwise land on the floor behind it.
   */
  screenToWorld(sx: number, sy: number, width: number, height: number, at = 0): { x: number; y: number } | null {
    const ndc = new THREE.Vector2((sx / width) * 2 - 1, -(sy / height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hit = new THREE.Vector3();
    const plane = at ? new THREE.Plane(new THREE.Vector3(0, 1, 0), -at) : this.floorPlane;
    if (!this.raycaster.ray.intersectPlane(plane, hit)) return null;
    return { x: hit.x * TILE_PX, y: hit.z * TILE_PX };
  }

  /**
   * Where a world point (2D pixels, `at` tiles above the floor) shows on the 3D canvas, in page
   * pixels; `behind` when it's behind the camera. (The quest arrow uses this in the 3D view.)
   */
  worldToScreen(x: number, y: number, at = 0.6): { x: number; y: number; behind: boolean } {
    const v = new THREE.Vector3(x / TILE_PX, at, y / TILE_PX).project(this.camera);
    const r = this.canvas.getBoundingClientRect();
    return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height, behind: v.z > 1 };
  }

  // ------------------------------------------------------------------ the world
  /** Both Kenney sheets in one texture (rpg on top, indoor below), crisp pixels. */
  private loadAtlas(): Promise<void> {
    if (this.atlasLoading) return this.atlasLoading;
    this.atlasLoading = Promise.all(SHEET_LAYOUT.map((s) => loadImage(`${ASSET_BASE}${s.url}`))).then(([rpg, indoor]) => {
      const c = document.createElement("canvas");
      c.width = Math.max(rpg!.width, indoor!.width);
      c.height = rpg!.height + indoor!.height;
      const ctx = c.getContext("2d")!;
      ctx.drawImage(rpg!, 0, 0);
      ctx.drawImage(indoor!, 0, rpg!.height);
      gradeGrass(ctx, c.width, rpg!.height);
      const tex = new THREE.CanvasTexture(c);
      tex.flipY = false;
      // Linear filtering plus the "sharp bilinear" lookup in the shader (SHARP_MAP): crisp pixels, smooth seams.
      tex.magFilter = THREE.LinearFilter;
      tex.minFilter = THREE.LinearFilter;
      tex.generateMipmaps = false;
      tex.colorSpace = THREE.SRGBColorSpace;
      this.atlas = { tex, w: c.width, h: c.height, rpgH: rpg!.height };
      const base = { map: tex, vertexColors: true, alphaTest: 0.5 };
      this.mats = {
        solid: withCutaway(new THREE.MeshLambertMaterial(base), false, true, true),
        cutout: withCutaway(new THREE.MeshLambertMaterial({ ...base, side: THREE.DoubleSide }), false, true, true),
        overhead: withCutaway(new THREE.MeshLambertMaterial({ ...base, side: THREE.DoubleSide }), true),
        // Built 3D models (houses, ruins, props): plain vertex colours; outsides only, so a cut-away shows what is behind.
        models: withCutaway(new THREE.MeshLambertMaterial({ vertexColors: true }), false),
        // Things big enough to hide someone (buildings, ruin walls, trees, pillars): they mark the
        // stencil, and hidden people/monsters show as silhouettes only there — never behind a crate.
        hiders: withCutaway(new THREE.MeshLambertMaterial({ vertexColors: true, stencilWrite: true, stencilRef: 1, stencilZPass: THREE.ReplaceStencilOp }), false),
        water: waterLook(new THREE.MeshLambertMaterial({ map: tex, vertexColors: true, transparent: true, opacity: 0.85, emissive: 0x0a2a40 })),
        lava: new THREE.MeshBasicMaterial({ map: tex, vertexColors: true, color: 0xffd0a0 }),
      };
    });
    return this.atlasLoading;
  }

  private readonly uvOf = (gid: number) => {
    const a = this.atlas;
    const r = a ? tileRect(gid, a.rpgH) : null;
    if (!a || !r) return null;
    const e = 0.55;
    return [(r.x + e) / a.w, (r.y + e) / a.h, (r.x + 16 - e) / a.w, (r.y + 16 - e) / a.h] as const;
  };

  async setMap(name: string) {
    if (name === this.mapName) return;
    this.mapName = name;
    this.indoors = isIndoorMap(name);
    this.clearWorld();
    const [raw] = await Promise.all([mapFile(name, "terrain"), this.loadAtlas()]);
    if (!raw || this.mapName !== name) return;
    const t = parseTerrain(raw as never);
    if (this.mapName !== name) return;
    this.terrain = t;
    setShore(t, this.indoors);
    setSnow(t, name === "highpass");
    // Real 3D buildings and ruins for the whole map (a few thousand triangles; always shown).
    this.townscape = findTownscape(t, name);
    const built = buildTownscape(this.townscape);
    const town = polyGeometry(built.solid);
    if (town && this.mats) {
      const mesh = new THREE.Mesh(town, this.mats.hiders);
      mesh.castShadow = this.shadows;
      mesh.receiveShadow = this.shadows;
      this.world.add(mesh);
    }
    const glow = polyGeometry(built.glow);
    if (glow) this.world.add(new THREE.Mesh(glow, this.glowMat));
    // Door lanterns give real light at night.
    for (const l of built.lamps) this.lightSources.push({ x: l.x, z: l.z, radius: 3.2, strength: 0.75, flicker: 0.06, chunk: "town" });
    void this.addSites(name);
    // A bed of the map's commonest ground colour underneath, so see-through tile edges never show the sky.
    const count = new Map<number, number>();
    for (const c of t.ground) if (c !== NO_COLOUR) count.set(c, (count.get(c) ?? 0) + 1);
    const common = [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (common !== undefined) {
      // Indoors, outside the walls is darkness (a floor-coloured sheet there read as a brown void).
      const mat = this.indoors
        ? new THREE.MeshBasicMaterial({ color: new THREE.Color(INDOOR_BG).convertSRGBToLinear() })
        : new THREE.MeshLambertMaterial({ color: new THREE.Color(rgb24(common)).convertSRGBToLinear() });
      const bed = new THREE.Mesh(new THREE.PlaneGeometry(t.w + 40, t.h + 40), mat);
      bed.rotation.x = -Math.PI / 2;
      bed.position.set(t.w / 2, -0.6, t.h / 2);
      bed.receiveShadow = this.shadows;
      this.world.add(bed);
    }
  }

  /**
   * The map's working places (weapon racks, anvils, wells, quest boards, tents, waystones, door
   * signs…), which the 2D view draws in code from the map's points: built here from the same points.
   */
  private async addSites(name: string) {
    const meta = await mapFile(name, "meta").catch(() => null);
    if (!meta || this.mapName !== name) return;
    const map = parseTiledMap(meta as never);
    if (this.mapName !== name || !this.mats) return;
    const points: SitePoint[] = map.points.filter((p) => SITE_TYPES.has(p.type)).map((p) => ({ type: p.type, x: p.x, y: p.y }));
    for (const z of map.zones) {
      const text = z.type === "door" ? DOOR_SIGNS[String(z.props.to)] : undefined;
      if (text) points.push({ type: "door_sign", x: z.x + z.width / 2, y: z.y + z.height, text });
    }
    const built = buildSites(points);
    const geo = polyGeometry(built.poly);
    if (geo) {
      const mesh = new THREE.Mesh(geo, this.mats.models);
      mesh.castShadow = this.shadows;
      mesh.receiveShadow = this.shadows;
      this.world.add(mesh);
    }
    for (const l of built.lights) this.lightSources.push({ ...l, chunk: "town" });
    for (const sign of built.signs) this.world.add(signBoard(sign.text, sign.w, sign.x, sign.y, sign.z));
  }

  private clearWorld() {
    for (const o of [...this.world.children]) this.disposeGroup(o);
    this.world.clear();
    for (const id of [...this.things.keys()]) this.removeThing(id);
    this.chunks.clear();
    this.lightSources = [];
    this.terrain = null;
  }

  private disposeGroup(o: THREE.Object3D) {
    o.traverse((c) => (c as THREE.Mesh).geometry?.dispose());
  }

  /** Keep the chunks around you built; let go of far ones. */
  private streamChunks(px: number, pz: number) {
    const t = this.terrain;
    if (!t || !this.mats) return;
    const ccx = Math.floor(px / CHUNK_TILES);
    const ccy = Math.floor(pz / CHUNK_TILES);
    const cols = Math.ceil(t.w / CHUNK_TILES);
    const rows = Math.ceil(t.h / CHUNK_TILES);
    for (let cy = ccy - CHUNK_RADIUS; cy <= ccy + CHUNK_RADIUS; cy++)
      for (let cx = ccx - CHUNK_RADIUS; cx <= ccx + CHUNK_RADIUS; cx++) {
        if (cx < 0 || cy < 0 || cx >= cols || cy >= rows) continue;
        const key = `${cx}_${cy}`;
        if (!this.chunks.has(key)) this.loadChunk(key);
      }
    for (const [key, g] of [...this.chunks]) {
      const [cx = 0, cy = 0] = key.split("_").map(Number);
      if (Math.abs(cx - ccx) <= CHUNK_RADIUS + 1 && Math.abs(cy - ccy) <= CHUNK_RADIUS + 1) continue;
      if (g !== "loading") {
        this.world.remove(g);
        this.disposeGroup(g);
      }
      this.chunks.delete(key);
      this.lightSources = this.lightSources.filter((l) => l.chunk !== key);
    }
  }

  private loadChunk(key: string) {
    const map = this.mapName;
    this.chunks.set(key, "loading");
    void mapFile<ChunkData>(map, { chunk: key })
      .then((chunk) => {
        if (!chunk || map !== this.mapName || !this.terrain || !this.mats || this.chunks.get(key) !== "loading") {
          if (this.chunks.get(key) === "loading") this.chunks.delete(key);
          return;
        }
        const built = buildChunk(chunk, this.terrain, this.uvOf, map, this.townscape?.covered);
        const group = new THREE.Group();
        const add = (m: MeshArrays, mat: THREE.Material, cast: boolean, receive = true) => {
          const g = geometryOf(m);
          if (!g) return;
          const mesh = new THREE.Mesh(g, mat);
          mesh.castShadow = cast && this.shadows;
          mesh.receiveShadow = receive && this.shadows;
          group.add(mesh);
        };
        add(built.solid, this.mats.solid, true);
        add(built.cutout, this.mats.cutout, true);
        add(built.overhead, this.mats.overhead, true, false);
        add(built.water, this.mats.water, false);
        add(built.lava, this.mats.lava, false, false);
        const popt = { snow: map === "highpass", dry: map === "ruins" };
        for (const tall of [true, false]) {
          const props = polyGeometry(buildProps(built.props.filter((p) => TALL_PROPS.has(p.kind) === tall), popt));
          if (!props) continue;
          const mesh = new THREE.Mesh(props, tall ? this.mats.hiders : this.mats.models);
          mesh.castShadow = this.shadows;
          mesh.receiveShadow = this.shadows;
          group.add(mesh);
        }
        this.world.add(group);
        this.chunks.set(key, group);
        for (const l of built.lights) this.lightSources.push({ ...l, chunk: key });
      })
      .catch(() => {
        if (this.chunks.get(key) === "loading") this.chunks.delete(key);
      });
  }

  // ------------------------------------------------------------------ people and monsters
  /** The character sheet's pixels, so 3D people take their colours and patterns from their 2D sprites. */
  private sheet: { data: Uint8ClampedArray; w: number } | null = null;
  /** Camera distance multiplier (1 = normal; the art gallery uses less for close-ups). */
  zoom = 1;
  private sheetLoading = false;
  private readonly figureGeoms = new Map<string, { parts: Partial<Record<PartName, THREE.BufferGeometry>>; model: Figure3 & { scale?: number; quadruped?: boolean } }>();
  private readonly figureMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  /** Silhouettes drawn only where something stands in front (depth test reversed). */
  private readonly ghostMats: Record<string, THREE.MeshBasicMaterial> = Object.fromEntries(
    ([["me", 0x7fd8ff], ["player", 0xc8e8ff], ["npc", 0xffe0a0], ["mob", 0xff5a4a]] as const).map(([k, c]) => [
      k,
      new THREE.MeshBasicMaterial({
        color: c,
        // See-through, so a hidden monster reads as a shape behind the wall, not a painted blob.
        transparent: true,
        opacity: k === "me" ? 0.7 : 0.5,
        depthFunc: THREE.GreaterDepth,
        depthWrite: false,
        stencilWrite: true,
        stencilFunc: THREE.EqualStencilFunc,
        stencilRef: 1,
        stencilFail: THREE.KeepStencilOp,
        stencilZFail: THREE.KeepStencilOp,
        stencilZPass: THREE.KeepStencilOp,
      }),
    ]),
  );

  private readonly pixels: FramePixels = (frame) => {
    const s = this.sheet;
    if (!s) return null;
    const cx = (frame % CHAR_COLS) * 17;
    const cy = Math.floor(frame / CHAR_COLS) * 17;
    const out = new Uint8ClampedArray(16 * 16 * 4);
    for (let y = 0; y < 16; y++) out.set(s.data.subarray(((cy + y) * s.w + cx) * 4, ((cy + y) * s.w + cx + 16) * 4), y * 64);
    return out;
  };

  private loadSheet() {
    if (this.sheetLoading) return;
    this.sheetLoading = true;
    void loadImage(`${ASSET_BASE}${CHAR_SHEET}`).then((img) => {
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(img, 0, 0);
      this.sheet = { data: ctx.getImageData(0, 0, img.width, img.height).data, w: img.width };
      // Rebuild anyone drawn before the sheet arrived.
      for (const id of [...this.figures.keys()]) this.removeFigure(id);
      this.figureGeoms.clear();
      for (const id of [...this.kinFigs.keys()]) this.dropKin(id);
    });
  }

  /** The model for an entity (cached: everyone wearing the same look shares one set of meshes). */
  private modelFor(e: SnapEntity): { key: string; parts: Partial<Record<PartName, THREE.BufferGeometry>>; model: Figure3 & { scale?: number; quadruped?: boolean } } {
    let key: string;
    let build: () => Figure3 & { scale?: number; quadruped?: boolean };
    if (e.kind === "mob") {
      key = `mob|${e.mobKind ?? e.name}`;
      build = () => buildMonster(e.mobKind ?? "", 1);
    } else if (e.kind === "npc") {
      const a = e.appearance;
      key = a ? `npc|${Object.values(a).join(",")}|${e.age ?? 0}|${this.sheet ? 1 : 0}` : `npc|${e.npcId ?? e.name}|${e.age ?? 0}|${this.sheet ? 1 : 0}`;
      build = () => buildPerson(lookAtAge(a ? lookFromAppearance(a, this.pixels) : lookFromNpcFrame(e.npcId ?? e.name, e.npcFrame, this.pixels), e.age), 2);
    } else {
      const a = e.appearance;
      const held = weaponExtras(e.weapon);
      key = `p|${a ? Object.values(a).join(",") : e.name}|${held.join(",")}|${this.sheet ? 1 : 0}`;
      build = () => {
        const look = a ? lookFromAppearance(a, this.pixels) : NPC_LOOKS.server!;
        return buildPerson({ ...look, extras: [...look.extras, ...held] }, 3);
      };
    }
    let g = this.figureGeoms.get(key);
    if (!g) {
      const model = build();
      const parts: Partial<Record<PartName, THREE.BufferGeometry>> = {};
      for (const name of PART_NAMES) {
        const v = model[name];
        if (!v.size) continue;
        const m = voxMesh(v, VS, model.pivots[name]);
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.Float32BufferAttribute(m.pos, 3));
        geo.setAttribute("normal", new THREE.Float32BufferAttribute(m.nrm, 3));
        geo.setAttribute("color", new THREE.Float32BufferAttribute(m.col, 3));
        geo.setIndex(m.idx);
        geo.computeBoundingSphere();
        parts[name] = geo;
      }
      g = { parts, model };
      this.figureGeoms.set(key, g);
    }
    return { key, ...g };
  }

  private figure(e: SnapEntity): Figure {
    if (!this.sheet) this.loadSheet();
    const { key, parts, model } = this.modelFor(e);
    const fullKey = `${key}|${e.name}|${e.me}`;
    const old = this.figures.get(e.id);
    if (old && old.key === fullKey) return old;
    if (old) this.removeFigure(e.id);
    const root = new THREE.Group();
    const pose = new THREE.Group();
    const body = new THREE.Group();
    root.add(pose);
    pose.add(body);
    const scale = model.scale ?? 1;
    body.scale.setScalar(scale);
    const mesh = (name: PartName): THREE.Mesh => {
      const geo = parts[name] ?? EMPTY_GEOMETRY;
      const m = new THREE.Mesh(geo, this.figureMat);
      const p = model.pivots[name];
      m.position.set(p[0] * VS, p[1] * VS, p[2] * VS);
      m.castShadow = this.shadows;
      m.renderOrder = 2;
      // Seen through walls and trees as a coloured silhouette, so danger (and you) is never hidden.
      const ghost = new THREE.Mesh(geo, this.ghostMats[e.me ? "me" : e.kind]);
      ghost.renderOrder = 1;
      m.add(ghost);
      body.add(m);
      return m;
    };
    const head = mesh("head");
    mesh("torso");
    const armL = mesh("armL");
    const armR = mesh("armR");
    const legL = mesh("legL");
    const legR = mesh("legR");
    const top = model.top * VS * scale;
    const label = this.textSprite(e.name, e.me ? "#9fe3ff" : e.kind === "npc" ? "#ffe3a3" : e.kind === "mob" ? "#ff9a8a" : "#f3e6c8", 30, e.me ? 64 : 72);
    const labelY = top + 0.2 + label.scale.y / 2;
    label.position.y = labelY;
    label.userData.text = e.name;
    root.add(label);
    let bar: Figure["bar"] = null;
    if (e.kind === "mob") {
      const bg = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0x000000, transparent: true, opacity: 0.6, depthTest: false }));
      bg.scale.set(0.9, 0.08, 1);
      bg.position.y = labelY + label.scale.y / 2 + 0.06;
      bg.renderOrder = 11;
      const fill = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0x7fc85a, transparent: true, depthTest: false }));
      fill.center.set(0, 0.5);
      fill.scale.set(0.86, 0.05, 1);
      fill.position.set(-0.43, labelY + label.scale.y / 2 + 0.06, 0);
      fill.renderOrder = 12;
      root.add(bg, fill);
      bar = { bg, fill };
    }
    this.scene.add(root);
    // Standing still, nobody stares straight at the camera: animals stand side-on so you see their
    // shape, people turn a little (each their own way).
    let h = 0;
    for (const ch of e.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    const side = h & 1 ? 1 : -1;
    const sideOn = model.quadruped || /serpent|wyrm|crab|lurker/.test(e.mobKind ?? "");
    const heading = sideOn ? side * (Math.PI / 2 - 0.35) : e.me ? 0 : side * (0.15 + ((h >> 3) % 5) * 0.08);
    root.rotation.y = heading;
    const f: Figure = { root, pose, head, legL, legR, armL, armR, body, label, labelY, bar, last: new THREE.Vector2(e.x, e.y), walk: 0, speed: 0, heading, key: fullKey, action: e.kind === "player" ? "" : (e.action ?? ""), actAt: -10, seq: -1, quadruped: !!model.quadruped };
    this.figures.set(e.id, f);
    // Arrive with a little pop.
    root.scale.setScalar(0.01);
    return f;
  }

  /** Names never pile on top of each other: crowded ones step up a line, or hide if still crowded (you and monsters first). */
  private declutterLabels(me: SnapEntity | null) {
    const placed: [number, number, number, number][] = [];
    /** Names already shown (a row of three "Training dummy"s needs the name only once). */
    const named: { text: string; r: [number, number, number, number] }[] = [];
    const v = new THREE.Vector3();
    const list = [...this.figures.entries()].map(([id, f]) => {
      const pri = me && id === me.id ? -1e9 : f.bar ? -1e6 : 0;
      return { f, d: pri + f.root.position.distanceToSquared(this.camTarget) };
    });
    list.sort((a, b) => a.d - b.d);
    const centre = new THREE.Vector3();
    const size = new THREE.Vector3();
    const right = new THREE.Vector3();
    const h = this.renderer.domElement.clientHeight || 720;
    const w = this.renderer.domElement.clientWidth || 1280;
    // Speech bubbles first, at a fixed spot over the speaker's head: names then keep out of their way.
    right.setFromMatrixColumn(this.camera.matrixWorld, 0).normalize();
    for (const { f } of list) {
      const b = f.bubble?.sprite;
      if (!b) continue;
      b.position.set(0, f.labelY + f.label.scale.y * 1.4 + b.scale.y / 2, 0);
      b.updateWorldMatrix(true, false);
      b.getWorldPosition(centre);
      b.getWorldScale(size);
      v.copy(centre).addScaledVector(right, -size.x / 2).project(this.camera);
      const lx = (v.x * 0.5 + 0.5) * w;
      v.copy(centre).addScaledVector(right, size.x / 2).project(this.camera);
      const rx = (v.x * 0.5 + 0.5) * w;
      v.copy(centre).project(this.camera);
      const cy = (-v.y * 0.5 + 0.5) * h;
      const hh = ((rx - lx) * (size.y / size.x)) / 2;
      placed.push([lx, cy - hh, rx, cy + hh]);
    }
    for (const { f } of list) {
      const s = f.label.scale;
      // Try above the head, then nudged sideways, then higher. Monsters' names are never hidden
      // (a crowded villager's name may be).
      const hostile = !!f.bar;
      const tries: [number, number][] = [];
      // Monsters may climb higher still: their name must show, but never on top of another.
      // Monsters: straight up a little (far up, perspective drifts the name away from its owner),
      // then only a small sideways nudge (a big one landed over the wrong creature).
      if (hostile) {
        for (let step = 0; step < 4; step++) tries.push([step, 0]);
        for (let step = 0; step < 3; step++) for (const side of [-1, 1]) tries.push([step, side]);
      } else for (let step = 0; step < 4; step++) for (const side of [0, -1, 1]) tries.push([step, side]);
      let shown = false;
      for (let t = 0; t <= tries.length && !shown; t++) {
        const last = t === tries.length;
        if (last && !hostile) break;
        const [step, side] = last ? [0, 0] : tries[t]!;
        const y = f.labelY + step * s.y * 0.9;
        // Measure the label where it really is: project its left and right edges (in world space,
        // so any scaling or turning of the figure is included).
        f.label.position.set(0, y, 0);
        f.label.updateWorldMatrix(true, false);
        f.label.getWorldPosition(centre);
        f.label.getWorldScale(size);
        right.setFromMatrixColumn(this.camera.matrixWorld, 0).normalize();
        if (side) {
          centre.addScaledVector(right, side * size.x * (hostile ? 0.3 : 0.55));
          if (f.label.parent) f.label.position.copy(f.label.parent.worldToLocal(centre.clone()));
        }
        right.multiplyScalar(size.x / 2);
        v.copy(centre).sub(right).project(this.camera);
        const lx = (v.x * 0.5 + 0.5) * w;
        v.copy(centre).add(right).project(this.camera);
        const rx = (v.x * 0.5 + 0.5) * w;
        v.copy(centre).project(this.camera);
        const cx = (lx + rx) / 2;
        const cy = (-v.y * 0.5 + 0.5) * h;
        const hw = (rx - lx) / 2 + 6;
        const hh = ((rx - lx) * (size.y / size.x)) / 2 - 2;
        const r: [number, number, number, number] = [cx - hw, cy - hh, cx + hw, cy + hh];
        // A sideways nudge must not push the name off the screen (straight up is always allowed).
        const offScreen = side !== 0 && (r[0] < 2 || r[2] > w - 2);
        if (!last && (offScreen || placed.some((p) => r[0] < p[2] && r[2] > p[0] && r[1] < p[3] && r[3] > p[1]))) continue;
        if (last) {
          // Out of room: a monster whose twin's name is already shown close by needs no second one.
          const text = f.label.userData.text as string | undefined;
          const span = r[2] - r[0];
          if (named.some((n) => n.text === text && Math.abs((n.r[0] + n.r[2]) / 2 - cx) < span * 2.5 && Math.abs((n.r[1] + n.r[3]) / 2 - cy) < span)) break;
        }
        placed.push(r);
        named.push({ text: (f.label.userData.text as string) ?? "", r });
        if (f.bar && f.label.parent) {
          // The bar sits just above the name, laid out along the screen (whichever way the figure faces).
          const parent = f.label.parent;
          const at = centre.clone();
          at.y += size.y / 2 + 0.06;
          f.bar.bg.position.copy(parent.worldToLocal(at.clone()));
          right.normalize();
          f.bar.fill.position.copy(parent.worldToLocal(at.addScaledVector(right, -0.43)));
          placed.push([cx - hw, cy - hh - 12, cx + hw, cy - hh]);
        }
        shown = true;
      }
      f.label.visible = shown;
    }
  }

  private textSprite(text: string, colour: string, px: number, perUnit = 64): THREE.Sprite {
    const c = document.createElement("canvas");
    const ctx = c.getContext("2d")!;
    const font = `bold ${px}px system-ui, sans-serif`;
    ctx.font = font;
    const w = Math.ceil(ctx.measureText(text).width) + 16;
    const h = Math.ceil(px * 1.45);
    c.width = w;
    c.height = h;
    ctx.font = font;
    ctx.lineWidth = Math.max(4, px / 5);
    ctx.strokeStyle = "#000";
    ctx.fillStyle = colour;
    ctx.textBaseline = "middle";
    ctx.strokeText(text, 8, h / 2 + 1);
    ctx.fillText(text, 8, h / 2 + 1);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
    s.scale.set(w / perUnit, h / perUnit, 1);
    s.renderOrder = 10;
    return s;
  }

  private disposeSprite(s: THREE.Sprite) {
    s.material.map?.dispose();
    s.material.dispose();
  }

  private removeFigure(id: string) {
    const f = this.figures.get(id);
    if (!f) return;
    this.scene.remove(f.root);
    if (f.steed) this.dropSteed(f);
    // Meshes share cached geometry; only the name label and health bar are this figure's own.
    f.root.traverse((c) => {
      if (c instanceof THREE.Sprite) this.disposeSprite(c);
    });
    this.figures.delete(id);
  }

  private readonly kinFigs = new Map<string, { k: Kin3; last: THREE.Vector2; speed: number; walk: number; heading: number; label?: THREE.Sprite }>();

  /** Wildkin: build, move and animate each wild one and companion; drop those gone. */
  private syncKin(list: NonNullable<Snapshot["kin"]>, dt: number) {
    const seen = new Set<string>();
    for (const e of list) {
      seen.add(e.id);
      let f = this.kinFigs.get(e.id);
      if (f && f.k.species !== e.species) {
        this.dropKin(e.id);
        f = undefined;
      }
      if (!f) {
        const k = buildKin3(e.species, this.shadows);
        if (!k) continue;
        this.scene.add(k.group);
        f = { k, last: new THREE.Vector2(e.x, e.y), speed: 0, walk: 0, heading: e.face < 0 ? -Math.PI / 2 : Math.PI / 2 };
        if (e.name) {
          f.label = this.textSprite(e.name, "#ffe9b0", 24, 56);
          f.label.position.y = k.height + 0.25;
          k.group.add(f.label);
        }
        this.kinFigs.set(e.id, f);
      }
      const dx = e.x - f.last.x;
      const dy = e.y - f.last.y;
      const moved = Math.hypot(dx, dy);
      f.speed += ((dt > 0 ? moved / dt : 0) - f.speed) * Math.min(1, dt * 10);
      if (moved > 0.05) f.heading = Math.atan2(dx, dy);
      f.last.set(e.x, e.y);
      f.walk += dt * (f.speed > 8 ? Math.min(16, f.speed / 5) : 0);
      let turn = f.heading - f.k.group.rotation.y;
      turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      f.k.group.rotation.y += turn * Math.min(1, dt * 10);
      f.k.group.position.set(e.x / TILE_PX, 0, e.y / TILE_PX);
      animateKin3(f.k, f.walk, f.speed, this.clock);
    }
    for (const id of [...this.kinFigs.keys()]) if (!seen.has(id)) this.dropKin(id);
  }

  private dropKin(id: string) {
    const f = this.kinFigs.get(id);
    if (!f) return;
    this.scene.remove(f.k.group);
    if (f.label) this.disposeSprite(f.label);
    this.kinFigs.delete(id);
  }

  /** Riding: build (or swap, or drop) the steed, move its legs, and sit the rider in the saddle. */
  private ride(f: Figure, e: SnapEntity) {
    if (f.steed && f.steed.kind !== e.mount) this.dropSteed(f);
    if (!e.mount) return;
    if (!f.steed) {
      const st = buildSteed3(e.mount, this.shadows);
      if (!st) return;
      f.steed = st;
      f.root.add(st.group);
    }
    animateSteed3(f.steed, f.walk, f.speed, this.clock);
    // Astride: thighs forward and out, hands low on the reins, rocking with the gait.
    const rock = f.steed.body.position.y - f.steed.bodyRest;
    f.pose.position.y = f.steed.seat - 0.32 + rock;
    f.legL.rotation.x = -1.25;
    f.legR.rotation.x = -1.25;
    f.legL.rotation.z = -0.35;
    f.legR.rotation.z = 0.35;
    f.armL.rotation.x = -0.7;
    f.armR.rotation.x = -0.7;
    f.body.position.y = 0;
  }

  private dropSteed(f: Figure) {
    if (!f.steed) return;
    f.root.remove(f.steed.group);
    f.steed.group.traverse((c) => {
      if (c instanceof THREE.Mesh) c.geometry.dispose();
    });
    f.steed = undefined;
    f.legL.rotation.z = 0;
    f.legR.rotation.z = 0;
  }

  /** Arms, legs and body for what someone is doing: walking, swinging, guarding, rolling, lying, sitting. */
  private animate(f: Figure, e: SnapEntity, dt: number) {
    const action = e.action ?? "";
    const seq = e.actionSeq ?? f.seq;
    if (action !== f.action || seq !== f.seq) {
      f.action = action;
      f.seq = seq;
      f.actAt = this.clock;
      if (e.kind === "player") this.moveFx(f, e);
    }
    f.frozen = e.actionAge;
    if (e.actionAge !== undefined) f.actAt = this.clock - e.actionAge;
    const age = this.clock - f.actAt;
    // The guard shield shows while guarding.
    if (f.shield) {
      f.shield.visible = action === "guard";
      if (f.shield.visible) f.shield.lookAt(this.camera.position);
    }
    const walking = f.speed > 8;
    f.walk += dt * (walking ? Math.min(14, f.speed / 6) : 0);
    const swing = walking ? Math.sin(f.walk) * 0.7 : f.legL.rotation.x * 0.8;
    f.legL.rotation.x = swing;
    f.legR.rotation.x = -swing;
    f.armL.rotation.x = -swing * 0.8;
    f.armR.rotation.x = swing * 0.8;
    f.armL.rotation.z = 0;
    f.armR.rotation.z = 0;
    f.body.position.y = walking ? Math.abs(Math.sin(f.walk)) * 0.06 : 0;
    f.pose.rotation.set(0, 0, 0);
    f.pose.position.set(0, 0, 0);
    if (e.kind === "player" && (e.mount || f.steed)) this.ride(f, e);

    if (e.kind === "mob") {
      if (/attack|strike|bite|charge|slam|claw|breath|cast|throw|swipe|tail/.test(action) && age < 0.6) {
        // Lunge forward and back.
        const k = Math.sin(Math.min(1, age / 0.5) * Math.PI);
        f.pose.position.z = k * 0.35;
        f.pose.rotation.x = k * 0.25;
      } else if (action === "down" || action === "dead") {
        f.pose.rotation.z = Math.min(1, age * 4) * (Math.PI / 2);
        f.pose.position.y = 0.1;
      } else if (action === "stunned") {
        f.pose.rotation.z = Math.sin(this.clock * 9) * 0.12;
      }
      return;
    }
    const style = e.kind === "player" ? moveStyle(e.weapon, action) : null;
    if (style) {
      this.strike(f, style, age);
    } else if (action.startsWith("attack") || action.startsWith("special")) {
      // A swing: the weapon arm goes up and comes down across.
      const k = Math.min(1, age / 0.32);
      f.armR.rotation.x = -2.6 * Math.sin(k * Math.PI) - (k < 0.5 ? 0.4 : 0);
      f.armR.rotation.z = -0.3 * Math.sin(k * Math.PI);
      f.pose.position.z = Math.sin(k * Math.PI) * 0.12;
    } else if (action === "guard") {
      f.armL.rotation.x = -1.5;
      f.armR.rotation.x = -1.2;
      f.armL.rotation.z = -0.35;
    } else if (action === "dodge") {
      // A tucked forward roll, turning about the hips (so the body never sinks into the ground).
      const k = Math.min(1, age / 0.4);
      const t = k * Math.PI * 2;
      const h = 0.5;
      f.pose.rotation.x = t;
      f.pose.position.set(0, h - h * Math.cos(t) + Math.sin(k * Math.PI) * 0.12, -h * Math.sin(t) + k * 0.3);
      const tuck = Math.sin(k * Math.PI);
      f.legL.rotation.x = -1.4 * tuck;
      f.legR.rotation.x = -1.4 * tuck;
      f.armL.rotation.x = -1.1 * tuck;
      f.armR.rotation.x = -1.1 * tuck;
    } else if (action === "jump") {
      // Up and down again, knees tucked at the top, arms thrown up.
      const k = Math.min(1, age / (JUMP.durationMs / 1000));
      const up = Math.sin(k * Math.PI);
      f.pose.position.y = up * 0.65;
      f.legL.rotation.x = -up * 0.9;
      f.legR.rotation.x = -up * 0.6;
      f.armL.rotation.x = -up * 2.2;
      f.armR.rotation.x = -up * 2.2;
    } else if (action === "downed" || action === "lying") {
      f.pose.rotation.x = -Math.PI / 2;
      // In bed you lie on top of it (beds stand FURNITURE_HEIGHT tall); knocked down, on the ground.
      f.pose.position.set(0, action === "lying" ? 0.2 + FURNITURE_HEIGHT * 0.85 : 0.2, -0.6);
      f.legL.rotation.x = 0;
      f.legR.rotation.x = 0;
    } else if (action === "sitting" || action === "sittingFire") {
      f.legL.rotation.x = -Math.PI / 2;
      f.legR.rotation.x = -Math.PI / 2;
      // On a chair or bench you sit on its seat; by a campfire, on the ground.
      f.pose.position.y = action === "sitting" ? -0.3 + FURNITURE_HEIGHT * 0.6 : -0.3;
    } else if (action === "reviving") {
      f.pose.position.y = -0.2;
      f.armL.rotation.x = -1.2 + Math.sin(this.clock * 8) * 0.2;
      f.armR.rotation.x = -1.2 - Math.sin(this.clock * 8) * 0.2;
    } else if (action === "stunned") {
      f.pose.rotation.z = Math.sin(this.clock * 9) * 0.1;
    } else if (action === "equip" && age < 0.4) {
      f.armR.rotation.x = -Math.sin((age / 0.4) * Math.PI) * 1.6;
    } else if (!action) this.gesture(f, e);
  }

  /** Everyday moves the 2D figure makes too: chopping, casting, kneeling to pick or cook, eating, flinching. */
  private gesture(f: Figure, e: SnapEntity) {
    if (this.fishing.has(e.id)) {
      // Holding the rod out over the water.
      f.armR.rotation.x = -0.9;
      f.armL.rotation.x = -0.6;
    }
    const g = e.gesture;
    if (!g) return;
    const k = g.k;
    const env = Math.min(1, k * 6, (1 - k) * 6);
    switch (g.kind) {
      case "swing":
        f.armR.rotation.x = -2.6 * Math.sin(k * Math.PI) - (k < 0.5 ? 0.4 : 0);
        f.armL.rotation.x = -1.6 * Math.sin(k * Math.PI);
        f.pose.position.z = Math.sin(k * Math.PI) * 0.1;
        break;
      case "cast":
        // Rod back over the shoulder, then flicked forward.
        f.armR.rotation.x = k < 0.4 ? 0.9 * (k / 0.4) : 0.9 - ((k - 0.4) / 0.6) * 1.8;
        break;
      case "crouch":
        f.pose.position.y = -0.28 * env;
        f.legL.rotation.x = -0.9 * env;
        f.legR.rotation.x = -0.9 * env;
        f.armR.rotation.x = -0.9 * env + Math.sin(this.clock * 9) * 0.15 * env;
        f.armL.rotation.x = -0.7 * env;
        break;
      case "bob":
        // Nibble, nibble: hand to mouth, little bobs.
        f.armR.rotation.x = -2 * env;
        f.pose.position.y = Math.abs(Math.sin(k * Math.PI * 6)) * 0.05;
        break;
      case "hurt":
        f.pose.rotation.x = -0.3 * Math.sin(k * Math.PI);
        break;
    }
  }

  /** Who is fishing right now (set each frame from the lines). */
  private fishing = new Set<string>();

  // ------------------------------------------------------------------ things on the ground
  private syncThings(list: SnapThing[]) {
    if (!this.mats) return;
    const seen = new Set<string>();
    for (const t of list) {
      seen.add(t.id);
      const key = thingKey(t);
      const have = this.things.get(t.id);
      if (have?.key === key) continue;
      if (have) this.removeThing(t.id);
      const built = buildThing(t, this.uvOf);
      const group = new THREE.Group();
      const poly = built.poly ? polyGeometry(built.poly) : null;
      if (poly) {
        const m = new THREE.Mesh(poly, this.mats.models);
        m.castShadow = m.receiveShadow = this.shadows;
        group.add(m);
      }
      const tiles = built.tiles ? geometryOf(built.tiles) : null;
      if (tiles) {
        const m = new THREE.Mesh(tiles, this.mats.cutout);
        m.castShadow = m.receiveShadow = this.shadows;
        group.add(m);
      }
      this.thingGroup.add(group);
      this.things.set(t.id, { key, obj: group });
      if (built.light) this.thingLights.set(t.id, { ...built.light, chunk: t.id });
    }
    for (const id of [...this.things.keys()]) if (!seen.has(id)) this.removeThing(id);
  }

  private removeThing(id: string) {
    const t = this.things.get(id);
    if (!t) return;
    this.thingGroup.remove(t.obj);
    // Materials are shared; only the geometry is this thing's own.
    t.obj.traverse((c) => {
      if (c instanceof THREE.Mesh) c.geometry.dispose();
    });
    this.things.delete(id);
    this.thingLights.delete(id);
  }

  /** Fishing lines: a sagging line from the rod tip out to a red-and-white bobber on the water. */
  private drawLines(list: { id: string; x: number; y: number }[]) {
    this.fishing = new Set(list.map((l) => l.id));
    while (this.linePool.length < list.length) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(13 * 3), 3));
      // The first stretch (hand → tip) is the wooden rod; the rest is pale line.
      const cols = new Float32Array(13 * 3).fill(0.85);
      cols.set([0.35, 0.22, 0.1, 0.35, 0.22, 0.1]);
      geo.setAttribute("color", new THREE.Float32BufferAttribute(cols, 3));
      const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ vertexColors: true }));
      const bob = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), new THREE.MeshLambertMaterial({ color: 0xe0402a }));
      this.fxGroup.add(line, bob);
      this.linePool.push({ line, bob });
    }
    this.linePool.forEach((p, i) => {
      const l = list[i];
      const f = l ? this.figures.get(l.id) : undefined;
      p.line.visible = p.bob.visible = !!(l && f);
      if (!l || !f) return;
      const bob = new THREE.Vector3(l.x / TILE_PX, -0.08 + Math.sin(this.clock * 3 + i) * 0.02, l.y / TILE_PX);
      p.bob.position.copy(bob);
      // The rod tip: out in front of them, above head height.
      const h = f.root.rotation.y;
      const tip = new THREE.Vector3(f.root.position.x + Math.sin(h) * 0.9, 1.7, f.root.position.z + Math.cos(h) * 0.9);
      const mid = tip.clone().lerp(bob, 0.5);
      mid.y = Math.min(tip.y, bob.y) + 0.25;
      const curve = new THREE.QuadraticBezierCurve3(tip, mid, bob);
      const pos = p.line.geometry.getAttribute("position") as THREE.BufferAttribute;
      // 13 points: the rod (hand → tip, brown would need a second line; the first point is the hand), then the line.
      const hand = new THREE.Vector3(f.root.position.x + Math.sin(h) * 0.3, 0.95, f.root.position.z + Math.cos(h) * 0.3);
      pos.setXYZ(0, hand.x, hand.y, hand.z);
      for (let k = 0; k < 12; k++) {
        const q = curve.getPoint(k / 11);
        pos.setXYZ(k + 1, q.x, q.y, q.z);
      }
      pos.needsUpdate = true;
      p.line.geometry.computeBoundingSphere();
    });
  }

  /** A slowly turning ring under the one you've targeted (red for monsters, gold for people). */
  private drawLockRing(list: SnapEntity[]) {
    const e = list.find((x) => x.locked);
    const f = e ? this.figures.get(e.id) : undefined;
    if (!this.lockRing) {
      const geo = new THREE.RingGeometry(0.55, 0.68, 28, 1, 0, Math.PI * 1.7);
      geo.rotateX(-Math.PI / 2);
      this.lockRing = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffd24a, transparent: true, opacity: 0.85, depthWrite: false }));
      this.lockRing.renderOrder = 5;
      this.fxGroup.add(this.lockRing);
    }
    this.lockRing.visible = !!(e && f);
    if (!e || !f) return;
    const r = (e.size ?? 16) / 24;
    this.lockRing.scale.setScalar(e.kind === "mob" ? Math.max(1, r) : 1);
    this.lockRing.position.set(f.root.position.x, 0.04, f.root.position.z);
    this.lockRing.rotation.y = this.clock * 1.5;
    (this.lockRing.material as THREE.MeshBasicMaterial).color.setHex(e.kind === "mob" ? 0xff5a4a : 0xffd24a);
  }

  /** A speech bubble over their head while they're saying something. */
  private updateBubble(f: Figure, say: string | undefined) {
    if ((f.bubble?.text ?? "") === (say ?? "")) {
      return;
    }
    if (f.bubble) {
      f.root.remove(f.bubble.sprite);
      this.disposeSprite(f.bubble.sprite);
      f.bubble = undefined;
    }
    if (!say) return;
    const sprite = this.bubbleSprite(say);
    f.root.add(sprite);
    f.bubble = { text: say, sprite };
    sprite.position.set(0, f.labelY + f.label.scale.y * 1.4 + sprite.scale.y / 2, 0);
  }

  private bubbleSprite(text: string): THREE.Sprite {
    const px = 30;
    const c = document.createElement("canvas");
    const ctx = c.getContext("2d")!;
    const font = `${px}px system-ui, sans-serif`;
    ctx.font = font;
    // Wrap to about 14 em.
    const maxW = px * 11;
    const lines: string[] = [];
    let cur = "";
    for (const word of text.split(/\s+/)) {
      const next = cur ? `${cur} ${word}` : word;
      if (ctx.measureText(next).width > maxW && cur) {
        lines.push(cur);
        cur = word;
      } else cur = next;
    }
    if (cur) lines.push(cur);
    const w = Math.ceil(Math.max(...lines.map((l) => ctx.measureText(l).width))) + 28;
    const lh = Math.ceil(px * 1.25);
    const h = lines.length * lh + 22 + 12;
    c.width = w;
    c.height = h;
    ctx.font = font;
    const bh = h - 12;
    ctx.fillStyle = "rgba(251,243,226,0.96)";
    ctx.strokeStyle = "#8a6542";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(2, 2, w - 4, bh - 4, 14);
    ctx.moveTo(w / 2 - 10, bh - 3);
    ctx.lineTo(w / 2, h - 2);
    ctx.lineTo(w / 2 + 10, bh - 3);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#3b2a1a";
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    lines.forEach((l, i) => ctx.fillText(l, w / 2, 13 + lh * (i + 0.5)));
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
    s.scale.set(w / 80, h / 80, 1);
    s.renderOrder = 11;
    return s;
  }

  // ------------------------------------------------------------------ effects
  /** How each kind of move moves the body (each weapon swings its own way). */
  private strike(f: Figure, style: MoveStyle, age: number) {
    const dur = STYLE_TIME[style.anim];
    const k = Math.min(1, age / dur);
    const e = (t: number) => t * t * (3 - 2 * t);
    const arc = Math.sin(k * Math.PI);
    const p = f.pose;
    switch (style.anim) {
      case "slash":
      case "backslash": {
        const dir = style.anim === "slash" ? 1 : -1;
        f.armR.rotation.x = -1.45;
        f.armR.rotation.z = dir * (-1.25 + 2.2 * e(k));
        p.rotation.y = dir * (0.55 - 1.1 * e(k));
        p.position.z = arc * 0.12;
        f.legL.rotation.x = -0.35 * arc;
        break;
      }
      case "lunge": {
        const back = k < 0.3;
        f.armR.rotation.x = back ? 0.5 * (k / 0.3) : -1.6;
        p.position.z = back ? -0.06 : Math.sin(((k - 0.3) / 0.7) * Math.PI) * 0.34;
        f.legL.rotation.x = back ? 0 : -0.7 * Math.sin(((k - 0.3) / 0.7) * Math.PI);
        f.legR.rotation.x = back ? 0 : 0.4 * Math.sin(((k - 0.3) / 0.7) * Math.PI);
        break;
      }
      case "jab":
        f.armR.rotation.x = -1.6 * arc;
        p.position.z = arc * 0.08;
        p.rotation.y = -0.2 * arc;
        break;
      case "cross":
        f.armL.rotation.x = -1.6 * arc;
        p.position.z = arc * 0.1;
        p.rotation.y = 0.3 * arc;
        break;
      case "hook": {
        const wind = k < 0.4;
        f.armR.rotation.x = -1.3;
        f.armR.rotation.z = wind ? -1.3 * (k / 0.4) : -1.3 + 2.6 * e((k - 0.4) / 0.6);
        p.rotation.y = wind ? 0.6 * (k / 0.4) : 0.6 - 1.3 * e((k - 0.4) / 0.6);
        break;
      }
      case "spin":
      case "spinlow":
        p.rotation.y = e(k) * Math.PI * 2;
        f.armR.rotation.z = -1.4 * arc;
        f.armL.rotation.z = 1.4 * arc;
        f.armR.rotation.x = -0.4;
        if (style.anim === "spinlow") {
          p.position.y = -0.25 * arc;
          f.legR.rotation.x = -1.3 * arc;
        }
        break;
      case "bash":
        f.armL.rotation.x = -1.5 * Math.min(1, k * 3);
        f.armL.rotation.z = -0.4;
        p.position.z = arc * 0.38;
        p.rotation.x = 0.12 * arc;
        break;
      case "overhead": {
        const up = k < 0.5;
        f.armR.rotation.x = up ? -3.0 * e(k / 0.5) : -3.0 + 2.6 * e((k - 0.5) / 0.5);
        f.armL.rotation.x = f.armR.rotation.x * 0.8;
        p.position.y = up ? 0.18 * (k / 0.5) : 0.18 * (1 - (k - 0.5) / 0.5);
        p.rotation.x = up ? -0.1 : 0.3 * Math.sin(((k - 0.5) / 0.5) * Math.PI);
        break;
      }
      case "draw": {
        // Bow up, string drawn back to the cheek, loose.
        f.armL.rotation.x = -1.55;
        f.armR.rotation.x = -1.5;
        f.armR.rotation.z = k < 0.8 ? 0.5 * e(k / 0.8) : 0.5 * (1 - (k - 0.8) / 0.2);
        p.rotation.y = 0.35;
        p.position.z = k >= 0.8 ? -0.05 : 0;
        break;
      }
      case "cast":
        f.armR.rotation.x = -1.2 - 1.0 * arc;
        f.armL.rotation.x = -0.8 * arc;
        p.position.y = 0.05 * arc;
        p.position.z = k > 0.5 ? 0.1 * arc : 0;
        break;
      case "slam": {
        const up = k < 0.45;
        f.armR.rotation.x = up ? -2.9 * e(k / 0.45) : -2.9 + 2.6 * e((k - 0.45) / 0.55);
        f.armL.rotation.x = f.armR.rotation.x;
        p.position.y = up ? 0.12 * (k / 0.45) : -0.18 * Math.sin(((k - 0.45) / 0.55) * Math.PI);
        break;
      }
      case "raise":
        f.armR.rotation.x = -3.0 * Math.min(1, k * 3);
        f.armL.rotation.x = -3.0 * Math.min(1, k * 3);
        p.position.y = 0.12 * arc;
        p.rotation.x = -0.12 * arc;
        break;
      case "palm":
        f.armR.rotation.x = -1.6 * Math.min(1, k * 2.5);
        f.armL.rotation.x = -1.6 * Math.min(1, k * 2.5);
        p.position.z = arc * 0.3;
        f.legL.rotation.x = -0.6 * arc;
        break;
    }
  }

  // ------------------------------------------------------------------ birds, hens, fireflies
  // Tiny voxel models of the 2D view's ambient life (owner request: "the world is somewhat
  // empty"). The 2D code decides where each one is and when it flees; this only draws them.
  private critterPool: Record<AmbientCritter3d["kind"], THREE.Group[]> = { bird: [], chicken: [], firefly: [] };
  private critterMats = new Map<number, THREE.MeshLambertMaterial>();

  private critterMat(colour: number) {
    let m = this.critterMats.get(colour);
    if (!m) {
      m = new THREE.MeshLambertMaterial({ color: colour }); // (raw, like the voxel models' vertex colours)
      this.critterMats.set(colour, m);
    }
    return m;
  }

  /** A box of the model: w×h×d in voxels of 1/32 tile, centred at (x, y, z) voxels. */
  private vox(g: THREE.Object3D, colour: number, x: number, y: number, z: number, w: number, h: number, d: number) {
    const m = new THREE.Mesh(this.cubeGeo, this.critterMat(colour));
    const V = 1 / 32;
    m.scale.set(w * V, h * V, d * V);
    m.position.set(x * V, y * V, z * V);
    m.castShadow = this.shadows;
    g.add(m);
    return m;
  }

  private makeCritter(kind: AmbientCritter3d["kind"]) {
    const g = new THREE.Group();
    if (kind === "bird") {
      // A sparrow: brown body, pale breast, dark cap, yellow beak, and two wings that flap.
      // (Lighter than the 2D sprite: small dark things in 3D read as holes on the grass.)
      this.vox(g, 0x9a7048, 0, 3, 0, 4, 3, 6);
      this.vox(g, 0xe2cca8, 0, 2.5, 1.5, 3, 2, 3);
      this.vox(g, 0x9a7048, 0, 5.5, 2.5, 3, 3, 3);
      this.vox(g, 0x5a3a24, 0, 7, 2.5, 3, 1, 3);
      this.vox(g, 0xe8b440, 0, 5.5, 4.5, 1, 1, 2);
      this.vox(g, 0x4a3220, 0, 4, -4, 2, 1, 3);
      this.vox(g, 0x2e241c, -0.8, 0.5, 0, 0.6, 1.5, 0.6);
      this.vox(g, 0x2e241c, 0.8, 0.5, 0, 0.6, 1.5, 0.6);
      const wingL = new THREE.Group();
      const wingR = new THREE.Group();
      this.vox(wingL, 0x7a5434, -2, 0, 0, 4, 1, 4);
      this.vox(wingR, 0x7a5434, 2, 0, 0, 4, 1, 4);
      wingL.position.set(-2 / 32, 4.5 / 32, 0);
      wingR.position.set(2 / 32, 4.5 / 32, 0);
      g.add(wingL, wingR);
      g.userData.wings = [wingL, wingR];
    } else if (kind === "chicken") {
      // A hen: white body and tail, red comb and wattle, yellow beak and legs.
      const body = new THREE.Group();
      this.vox(body, 0xf4efe4, 0, 6, 0, 6, 5, 8);
      this.vox(body, 0xe8e0d0, 0, 8, -4.5, 4, 4, 2);
      this.vox(body, 0xcfc6b4, -3.2, 6, -0.5, 0.6, 3, 5);
      this.vox(body, 0xcfc6b4, 3.2, 6, -0.5, 0.6, 3, 5);
      const head = new THREE.Group();
      this.vox(head, 0xf4efe4, 0, 0, 0, 3, 4, 3);
      this.vox(head, 0xd8402e, 0, 2.5, 0, 1, 1.5, 3);
      this.vox(head, 0xd8402e, 0, -1.5, 1.8, 1, 1.5, 0.8);
      this.vox(head, 0xe8b440, 0, 0, 2.2, 1, 1, 1.5);
      this.vox(head, 0x2e241c, -1.6, 0.6, 0.6, 0.3, 0.8, 0.8);
      this.vox(head, 0x2e241c, 1.6, 0.6, 0.6, 0.3, 0.8, 0.8);
      head.position.set(0, 10 / 32, 4 / 32);
      body.add(head);
      this.vox(g, 0xe8b440, -1.5, 1.5, 0, 0.8, 3, 0.8);
      this.vox(g, 0xe8b440, 1.5, 1.5, 0, 0.8, 3, 0.8);
      g.add(body);
      g.userData.head = head;
    } else {
      // A firefly: a little glowing cube (unlit, so it shows in the dark).
      const m = new THREE.Mesh(this.cubeGeo, new THREE.MeshBasicMaterial({ color: 0xf4ffb0, transparent: true, depthWrite: false }));
      m.scale.setScalar(0.06);
      const halo = new THREE.Mesh(this.cubeGeo, new THREE.MeshBasicMaterial({ color: 0xd8ff6a, transparent: true, opacity: 0.25, depthWrite: false, blending: THREE.AdditiveBlending }));
      halo.scale.setScalar(0.16);
      g.add(m, halo);
      g.userData.glow = [m, halo];
    }
    // A touch bigger than life, so they read at the game's camera distance on a phone.
    g.scale.setScalar(kind === "bird" ? 1.8 : kind === "chicken" ? 1.35 : 1);
    this.scene.add(g);
    return g;
  }

  private drawCritters(list: AmbientCritter3d[]) {
    const used: Record<AmbientCritter3d["kind"], number> = { bird: 0, chicken: 0, firefly: 0 };
    for (const c of list) {
      const pool = this.critterPool[c.kind];
      const g = pool[used[c.kind]] ?? (pool[used[c.kind]] = this.makeCritter(c.kind));
      used[c.kind]++;
      g.visible = c.alpha > 0.02;
      g.position.set(c.x / TILE_PX, c.air / TILE_PX, c.y / TILE_PX);
      if (c.kind === "bird") {
        const [l, r] = g.userData.wings as THREE.Group[];
        const flap = c.pose === 1 ? 0.9 : c.pose === 2 ? -0.5 : 0;
        l!.rotation.z = flap;
        r!.rotation.z = -flap;
        // Facing: sideways while sitting (as in 2D), heading off when flying.
        g.rotation.y = c.flip ? -Math.PI / 2 : Math.PI / 2;
        g.rotation.x = c.pose === 3 ? 0.35 : c.air > 0 ? -0.25 : 0;
      } else if (c.kind === "chicken") {
        g.rotation.y = c.flip ? -Math.PI / 2 : Math.PI / 2;
        (g.userData.head as THREE.Group).rotation.x = c.pose === 1 ? 0.9 : 0;
        (g.userData.head as THREE.Group).position.y = (c.pose === 1 ? 7 : 10) / 32;
      } else {
        const [dot, halo] = g.userData.glow as THREE.Mesh[];
        (dot!.material as THREE.MeshBasicMaterial).opacity = c.alpha;
        (halo!.material as THREE.MeshBasicMaterial).opacity = 0.3 * c.alpha;
      }
    }
    for (const kind of Object.keys(this.critterPool) as AmbientCritter3d["kind"][])
      this.critterPool[kind].forEach((g, i) => (g.visible = g.visible && i < used[kind]));
  }

  // ------------------------------------------------------------------ move effects
  // (Art review 2026-12-11: effects are built from small cubes like the world, in a real
  // fire/frost/lightning palette, drawn normally (not glowing over grass), small, and under the names.)
  private bursts: Burst[] = [];
  private cubeGeo = new THREE.BoxGeometry(1, 1, 1);
  private burstMat(colour: number, opacity: number) {
    return new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity, depthWrite: false });
  }

  private addBurst(obj: THREE.Object3D, life: number, step: (k: number, obj: THREE.Object3D) => void, owner?: string, delay = 0) {
    obj.visible = delay <= 0;
    obj.traverse((c) => (c.renderOrder = 9)); // under the name labels
    this.bursts.push({ obj, born: this.clock + delay, delay, life, step, owner });
  }

  /** A cube of an effect (its own material, so it can fade). */
  private bit(colour: number, size: number, opacity = 1) {
    const m = new THREE.Mesh(this.cubeGeo, this.burstMat(colour, opacity));
    m.scale.setScalar(size);
    return m;
  }

  /** Cubes along an arc (a swing trail or a ring): bright inner row, darker outer row. */
  private cubeArc(c: { core: number; edge: number }, radius: number, start: number, span: number, n: number, size: number) {
    const g = new THREE.Group();
    const bits: { m: THREE.Mesh; t: number }[] = [];
    for (let i = 0; i < n; i++) {
      const t = n === 1 ? 0 : i / (n - 1);
      const a = start + span * t;
      // The leading three cubes are bigger and near-white: the "edge" of the swing.
      const tip = span < Math.PI * 1.9 && i >= n - 3;
      for (const [r, col, s] of [[radius, tip ? 0xfffbe8 : c.core, tip ? size * 1.35 : size], [radius + size, c.edge, size]] as const) {
        const m = this.bit(col, s);
        m.position.set(Math.sin(a) * r, 0, Math.cos(a) * r);
        m.rotation.y = a;
        g.add(m);
        bits.push({ m, t });
      }
    }
    g.userData.bits = bits;
    return g;
  }

  /** Swept reveal: cubes appear along the arc with k, the oldest fading first; all gone by the end. */
  private sweep(g: THREE.Group, k: number, reverse = false) {
    for (const { m, t } of g.userData.bits as { m: THREE.Mesh; t: number }[]) {
      const tt = reverse ? 1 - t : t;
      // Sweep in over the first third, hold the whole stroke, fade over the last third.
      const shown = k * 3 - tt;
      const op = shown < 0 ? 0 : 0.95 * (k < 0.66 ? 1 : (1 - k) / 0.34);
      (m.material as THREE.MeshBasicMaterial).opacity = op;
      m.visible = op > 0.02;
    }
  }

  /** A new move: its swing trail, ring, flash or dust (players only). */
  private moveFx(f: Figure, e: SnapEntity) {
    const action = e.action ?? "";
    if (action === "guard") {
      if (!f.shield) {
        // A hexagonal ward in front, turned to face the camera so it always reads.
        const disc = new THREE.Mesh(new THREE.CircleGeometry(0.36, 6), new THREE.MeshBasicMaterial({ color: 0x9fd3ff, transparent: true, opacity: 0.4, depthWrite: false, side: THREE.DoubleSide }));
        const rim = new THREE.Mesh(new THREE.RingGeometry(0.31, 0.38, 6), new THREE.MeshBasicMaterial({ color: 0xe8f6ff, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide }));
        disc.add(rim);
        disc.position.set(0, 0.95, 0.5);
        disc.renderOrder = 9;
        rim.renderOrder = 9;
        f.pose.add(disc);
        f.shield = disc;
      }
      return;
    }
    if (action === "dodge" || action === "jump") {
      if (this.reduced) return;
      this.dust(f, 0, e.id);
      if (action === "jump") this.dust(f, JUMP.durationMs / 1000, e.id);
      return;
    }
    const style = moveStyle(e.weapon, action);
    if (!style) return;
    const c = TYPE_COLOUR[style.move.type] ?? TYPE_COLOUR.slash!;
    const special = action.startsWith("special");
    const a = style.anim;
    const dur = STYLE_TIME[a];
    const holder = new THREE.Group();
    f.root.add(holder);
    if (a === "slash" || a === "backslash" || a === "hook") {
      // A 120° crescent of cubes swept round at waist height.
      const span = (special ? 2.4 : 2.1);
      const arc = this.cubeArc(c, special ? 0.95 : 0.8, -span / 2, span, special ? 14 : 12, 0.14);
      arc.position.y = 0.85;
      holder.add(arc);
      const rev = a === "backslash";
      this.addBurst(holder, dur + 0.25, (k) => this.sweep(arc, k, rev), e.id);
    } else if (a === "overhead") {
      // Executioner's Cleave: an upright crescent from above the head to the ground in front.
      const arc = this.cubeArc(c, 0.95, Math.PI * 0.05, Math.PI * 0.85, 13, 0.14);
      arc.rotation.z = Math.PI / 2;
      arc.rotation.y = Math.PI / 2;
      arc.position.set(0, 0.95, 0.15);
      holder.add(arc);
      this.addBurst(holder, dur + 0.25, (k) => this.sweep(arc, k), e.id);
    } else if (a === "lunge" || a === "jab" || a === "cross" || a === "bash" || a === "palm") {
      // A short line of cubes forward and a little burst of cubes at the tip.
      const len = a === "jab" || a === "cross" ? 0.7 : a === "palm" ? 1.1 : 1.0;
      const x = a === "cross" ? -0.25 : 0.25;
      const line: THREE.Mesh[] = [];
      for (let i = 0; i < 7; i++) {
        const m = this.bit(i % 2 ? c.edge : c.core, 0.13);
        m.position.set(x, 0.92, 0.3 + (len * i) / 6);
        holder.add(m);
        line.push(m);
      }
      const tip: THREE.Mesh[] = [];
      for (let i = 0; i < (a === "palm" ? 8 : 5); i++) {
        const m = this.bit(i % 2 ? c.edge : 0xffffff, 0.16);
        m.userData.ang = (i / (a === "palm" ? 8 : 5)) * Math.PI * 2;
        holder.add(m);
        tip.push(m);
      }
      if (a === "palm") {
        // Thunder Palm: a zigzag bolt of white-cored cubes out of the hands.
        for (let i = 0; i < 8; i++) {
          const m = this.bit(i % 2 ? c.edge : 0xffffff, 0.14);
          m.position.set((i % 4 < 2 ? 0.12 : -0.12) + x * 0.2, 0.95 + (i % 3) * 0.06, 0.4 + i * 0.12);
          holder.add(m);
          line.push(m);
        }
      }
      this.addBurst(holder, 0.3, (k) => {
        line.forEach((m, i) => {
          (m.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.95 - k * 1.4 - (6 - i) * 0.05);
        });
        for (const m of tip) {
          const r = (a === "palm" ? 0.4 : 0.25) * e3(k);
          m.position.set(x + Math.cos(m.userData.ang) * r, 0.92 + Math.sin(m.userData.ang) * r, 0.3 + len);
          (m.material as THREE.MeshBasicMaterial).opacity = 0.95 * (1 - k);
        }
      }, e.id, dur * 0.35);
    } else if (a === "spin" || a === "spinlow" || a === "slam") {
      // A ring of cubes rolling out over the ground (Whirlwind, Leg Sweep, Frost Nova).
      const max = a === "slam" ? 1.6 : 1.2;
      const ring = this.cubeArc(c, 1, 0, Math.PI * 2 * (35 / 36), 36, 0.15);
      ring.position.y = a === "spinlow" ? 0.2 : 0.1;
      holder.add(ring);
      const bits = ring.userData.bits as { m: THREE.Mesh; t: number }[];
      const home = bits.map((b) => b.m.position.clone());
      this.addBurst(holder, 0.5, (k) => {
        const r = 0.35 + (max - 0.35) * e3(k);
        bits.forEach((b, i) => {
          b.m.position.set(home[i]!.x * r, 0, home[i]!.z * r);
          (b.m.material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - k);
        });
        ring.rotation.y = a === "slam" ? 0 : k * 1.2;
      }, e.id, a === "slam" ? dur * 0.5 : 0.05);
      if (a === "slam" && !this.reduced) this.shards(f, c, max, dur * 0.5);
    } else if (a === "raise") {
      // Meteor: a burning voxel rock falls in front, trailing cubes.
      const rock = new THREE.Group();
      rock.add(this.bit(0x6a3a22, 0.32), this.bit(c.edge, 0.22));
      (rock.children[1] as THREE.Mesh).position.set(0.1, 0.12, 0.1);
      const tail: THREE.Mesh[] = [];
      for (let i = 0; i < 5; i++) {
        const m = this.bit(i % 2 ? c.core : c.edge, 0.14 - i * 0.015);
        holder.add(m);
        tail.push(m);
      }
      holder.add(rock);
      this.addBurst(holder, dur + 0.15, (k) => {
        const fall = Math.min(1, k * 1.15);
        const y = 3.2 - 3.0 * fall * fall;
        const z = 1.6 + 0.4 * (1 - fall);
        rock.position.set(0, y, z);
        rock.rotation.set(k * 4, k * 3, 0);
        tail.forEach((m, i) => {
          m.position.set(0, y + 0.22 * (i + 1), z + 0.06 * (i + 1));
          (m.material as THREE.MeshBasicMaterial).opacity = (1 - i * 0.16) * (fall >= 1 ? 0 : 1);
        });
        rock.visible = fall < 1;
      }, e.id);
    } else {
      // Casting or drawing a bow: a small flickering cluster of cubes gathers at the hand.
      const hand = a === "draw" ? new THREE.Vector3(-0.3, 1.0, 0.55) : new THREE.Vector3(0.3, 1.05, 0.55);
      const core = this.bit(c.core, 0.14);
      const orbit: THREE.Mesh[] = [];
      for (let i = 0; i < 4; i++) orbit.push(this.bit(c.edge, 0.07));
      core.position.copy(hand);
      holder.add(core, ...orbit);
      this.addBurst(holder, dur + 0.08, (k) => {
        const grow = Math.min(1, k * 2) * (k > 0.85 ? (1 - k) / 0.15 : 1);
        core.scale.setScalar(0.14 * (0.5 + grow));
        (core.material as THREE.MeshBasicMaterial).opacity = 0.95 * grow;
        orbit.forEach((m, i) => {
          const ang = k * 9 + (i / 4) * Math.PI * 2;
          m.position.set(hand.x + Math.cos(ang) * 0.17, hand.y + Math.sin(ang) * 0.17, hand.z);
          (m.material as THREE.MeshBasicMaterial).opacity = 0.9 * grow;
        });
      }, e.id);
    }
  }

  /** Little brown cubes of dust kicked up at the feet (a roll, a jump, a landing). */
  private dust(f: Figure, delay: number, owner?: string) {
    const holder = new THREE.Group();
    holder.position.copy(f.root.position);
    const puffs: THREE.Mesh[] = [];
    for (let i = 0; i < 4; i++) {
      const m = this.bit(i % 2 ? 0xb89466 : 0x6e5238, 0.18, 0.9);
      const ang = (i / 4) * Math.PI * 2 + 0.4;
      m.userData.dir = new THREE.Vector2(Math.cos(ang), Math.sin(ang));
      holder.add(m);
      puffs.push(m);
    }
    this.scene.add(holder);
    this.addBurst(holder, 0.45, (k) => {
      for (const m of puffs) {
        const d = m.userData.dir as THREE.Vector2;
        m.position.set(d.x * 0.42 * e3(k), 0.06 + 0.16 * Math.sin(k * Math.PI), d.y * 0.42 * e3(k));
        m.scale.setScalar(0.18 * (1 - k * 0.5));
        (m.material as THREE.MeshBasicMaterial).opacity = 0.9 * (k < 0.6 ? 1 : (1 - k) / 0.4);
      }
    }, owner, delay);
  }

  /** Six upright ice shards at the edge of Frost Nova. */
  private shards(f: Figure, c: { core: number; edge: number }, reach: number, delay: number) {
    const holder = new THREE.Group();
    holder.position.copy(f.root.position);
    const bits: THREE.Mesh[] = [];
    for (let i = 0; i < 6; i++) {
      const m = this.bit(i % 2 ? c.edge : c.core, 1, 0.95);
      m.scale.set(0.1, 0.32, 0.1);
      const ang = (i / 6) * Math.PI * 2 + 0.25;
      m.userData.dir = new THREE.Vector2(Math.cos(ang), Math.sin(ang));
      m.rotation.set(0.25, ang, 0);
      holder.add(m);
      bits.push(m);
    }
    this.scene.add(holder);
    this.addBurst(holder, 0.6, (k) => {
      for (const m of bits) {
        const d = m.userData.dir as THREE.Vector2;
        const r = reach * e3(Math.min(1, k * 1.5));
        m.position.set(d.x * r, 0.16 * Math.min(1, k * 4), d.y * r);
        (m.material as THREE.MeshBasicMaterial).opacity = 0.95 * (k < 0.6 ? 1 : (1 - k) / 0.4);
      }
    }, undefined, delay);
  }

  /** Cubes flying out where a blow lands. */
  private hitSpark(x: number, y: number, z: number, colour: number, big: boolean) {
    if (this.reduced) return;
    const holder = new THREE.Group();
    holder.position.set(x, y, z);
    const n = big ? 8 : 6;
    const bits: THREE.Mesh[] = [];
    for (let i = 0; i < n; i++) {
      const m = this.bit(i % 2 ? 0xffd27a : 0xffffff, 0.16);
      const ang = (i / n) * Math.PI * 2 + Math.random() * 0.4;
      m.userData.dir = new THREE.Vector3(Math.cos(ang), 0.6 + Math.random() * 0.6, Math.sin(ang));
      holder.add(m);
      bits.push(m);
    }
    this.scene.add(holder);
    this.addBurst(holder, 0.32, (k) => {
      for (const m of bits) {
        const d = m.userData.dir as THREE.Vector3;
        const r = (big ? 0.5 : 0.4) * e3(k);
        m.position.set(d.x * r, d.y * r - k * k * 0.25, d.z * r);
        m.scale.setScalar(0.16 * (1 - k * 0.7));
        (m.material as THREE.MeshBasicMaterial).opacity = 1 - k;
      }
    });
  }

  private updateBursts() {
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i]!;
      const owner = b.owner ? this.figures.get(b.owner) : undefined;
      if (b.owner && !owner) {
        this.dropBurst(i);
        continue;
      }
      // (The art gallery holds a move still: its effect holds still too.)
      const age = owner?.frozen !== undefined ? owner.frozen - b.delay : this.clock - b.born;
      if (age < 0) continue;
      b.obj.visible = true;
      const k = Math.min(1, age / b.life);
      b.step(k, b.obj);
      if (k >= 1 && owner?.frozen === undefined) this.dropBurst(i);
    }
  }

  private dropBurst(i: number) {
    const b = this.bursts[i]!;
    b.obj.parent?.remove(b.obj);
    b.obj.traverse((c) => {
      if (c instanceof THREE.Mesh) {
        if (c.geometry !== this.cubeGeo) c.geometry.dispose(); // (the cube shape is shared)
        (c.material as THREE.Material).dispose();
      }
    });
    this.bursts.splice(i, 1);
  }

  private float(text: string, colour: string, x: number, y: number, z: number, big: boolean) {
    // Damage numbers: a spark where the blow lands.
    if (/^-?\d+!?$/.test(text.trim())) this.hitSpark(x, y - 0.8, z, new THREE.Color(colour).getHex(), big);
    const s = this.textSprite(text, colour, big ? 44 : 34);
    s.position.set(x + (Math.random() - 0.5) * 0.4, y, z);
    s.scale.multiplyScalar(big ? 0.9 : 0.75);
    s.renderOrder = 20;
    this.fxGroup.add(s);
    this.floaters.push({ sprite: s, age: 0, life: 1.3, rise: 1.1 });
  }

  private updateFloaters(dt: number) {
    for (let i = this.floaters.length - 1; i >= 0; i--) {
      const f = this.floaters[i]!;
      f.age += dt;
      const k = f.age / f.life;
      f.sprite.position.y += (f.rise * dt) / f.life;
      f.sprite.material.opacity = k < 0.6 ? 1 : Math.max(0, 1 - (k - 0.6) / 0.4);
      if (k >= 1) {
        this.fxGroup.remove(f.sprite);
        this.disposeSprite(f.sprite);
        this.floaters.splice(i, 1);
      }
    }
  }

  private teleGeom(kind: string, half: number): THREE.BufferGeometry {
    const key = kind === "cone" ? `cone${half.toFixed(2)}` : kind === "line" || kind === "bolt" ? "line" : "circle";
    let g = this.teleGeoms.get(key);
    if (!g) {
      if (key === "line") {
        g = new THREE.PlaneGeometry(1, 1);
        g.rotateX(Math.PI / 2);
        g.translate(0.5, 0, 0);
      } else if (key === "circle") {
        g = new THREE.CircleGeometry(1, 40);
        g.rotateX(Math.PI / 2);
      } else {
        g = new THREE.CircleGeometry(1, 28, -half, half * 2);
        g.rotateX(Math.PI / 2);
      }
      this.teleGeoms.set(key, g);
    }
    return g;
  }

  /** Red warnings on the ground before a monster's big attack (filling up as it's about to land). */
  private drawTelegraphs(list: SnapTelegraph[]) {
    this.teleGroup.clear();
    const pulse = 0.5 + 0.5 * Math.sin(this.clock * 14);
    this.teleMats.edge.opacity = 0.18 + 0.12 * pulse;
    for (const t of list) {
      const x = t.x / TILE_PX;
      const z = t.y / TILE_PX;
      const reach = t.reach / TILE_PX;
      const g = this.teleGeom(t.kind, t.half);
      const place = (mat: THREE.Material, scale: number, y: number) => {
        const m = new THREE.Mesh(g, mat);
        m.position.set(x, y, z);
        m.renderOrder = 5;
        if (t.kind === "line" || t.kind === "bolt") {
          m.rotation.y = -t.angle;
          m.scale.set(reach * scale, 1, t.width / TILE_PX);
        } else {
          if (t.kind === "cone") m.rotation.y = -t.angle;
          m.scale.set(reach * scale, 1, reach * scale);
        }
        this.teleGroup.add(m);
      };
      if (t.kind === "heal") {
        place(this.teleMats.heal, 0.3 + 0.7 * t.t, 0.03);
        continue;
      }
      place(this.teleMats.edge, 1, 0.03);
      place(this.teleMats.fill, Math.max(0.01, t.t), 0.035);
    }
  }

  private drawShots(list: Snapshot["shots"]) {
    while (this.shotPool.length < list.length) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      this.shotPool.push(m);
      this.fxGroup.add(m);
    }
    this.shotPool.forEach((m, i) => {
      const s = list[i];
      m.visible = !!s;
      if (!s) return;
      m.position.set(s.x / TILE_PX, 0.9, s.y / TILE_PX);
      const colour = s.look === "fireball" ? 0xff7a2a : s.look === "wisp" ? 0xbfefff : s.look === "frost" ? 0x9fd8ff : 0xd8c090;
      (m.material as THREE.MeshBasicMaterial).color.setHex(colour);
      m.scale.setScalar(s.look === "fireball" ? 1.6 : 1);
    });
  }

  /** Rain, snow, storm flashes — around the camera only. */
  private updateWeather(kind: string, dt: number, centre: THREE.Vector3) {
    const want = this.indoors ? "" : kind === "rain" || kind === "storm" ? "rain" : kind === "snow" ? "snow" : "";
    if ((this.weather?.kind ?? "") !== want) {
      if (this.weather) {
        this.scene.remove(this.weather.points);
        this.weather.points.geometry.dispose();
        (this.weather.points.material as THREE.Material).dispose();
      }
      this.weather = null;
      if (want) {
        const n = Math.round((this.quality === "low" ? 220 : this.quality === "medium" ? 500 : 900) * (this.reduced ? 0.5 : 1));
        const pos = new Float32Array(n * (want === "rain" ? 6 : 3));
        const speed = new Float32Array(n);
        for (let i = 0; i < n; i++) speed[i] = want === "rain" ? 18 + Math.random() * 8 : 1.2 + Math.random() * 1.2;
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
        const points =
          want === "rain"
            ? new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xaac4dd, transparent: true, opacity: 0.55 }))
            : new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xffffff, size: 0.12, transparent: true, opacity: 0.9 }));
        points.frustumCulled = false;
        this.scene.add(points);
        this.weather = { kind: want, points, speed };
        // Scatter them through the air to start.
        for (let i = 0; i < n; i++) this.respawnDrop(i, centre, Math.random() * 14);
      }
    }
    if (!this.weather) return;
    const w = this.weather;
    const attr = w.points.geometry.getAttribute("position") as THREE.BufferAttribute;
    const a = attr.array as Float32Array;
    const rain = w.kind === "rain";
    const stride = rain ? 6 : 3;
    for (let i = 0; i < w.speed.length; i++) {
      const o = i * stride;
      const fall = w.speed[i]! * dt;
      a[o + 1] = a[o + 1]! - fall;
      if (rain) {
        a[o + 4] = a[o + 4]! - fall;
        a[o] = a[o]! - fall * 0.08;
        a[o + 3] = a[o + 3]! - fall * 0.08;
      } else {
        a[o] = a[o]! + Math.sin(this.clock * 1.3 + i) * dt * 0.4;
      }
      const dx = a[o]! - centre.x;
      const dz = a[o + 2]! - centre.z;
      if (a[o + 1]! < 0 || Math.abs(dx) > 16 || Math.abs(dz) > 16) this.respawnDrop(i, centre, 14);
    }
    attr.needsUpdate = true;
    if (kind === "storm" && !this.reduced && Math.random() < dt * 0.08) this.flash = 1;
  }

  private respawnDrop(i: number, c: THREE.Vector3, top: number) {
    const w = this.weather;
    if (!w) return;
    const a = w.points.geometry.getAttribute("position").array as Float32Array;
    const x = c.x + (Math.random() - 0.5) * 30;
    const y = 4 + Math.random() * top;
    const z = c.z + (Math.random() - 0.5) * 30;
    if (w.kind === "rain") {
      a.set([x, y, z, x + 0.05, y + 0.55, z], i * 6);
    } else a.set([x, y, z], i * 3);
  }

  /** Sky, sun and lamps for the time of day and weather (indoors: warm and steady). */
  private updateLight(light: Snapshot["light"], me: THREE.Vector3 | null) {
    const bg = this.scene.background as THREE.Color;
    const fog = this.scene.fog as THREE.Fog;
    let lampBoost: number;
    if (this.indoors) {
      bg.setHex(INDOOR_BG);
      this.hemi.intensity = 1.35;
      this.hemi.color.setHex(0xf4e8d8);
      this.sun.intensity = 0.7;
      this.sun.color.setHex(0xffe0b8);
      fog.near = 24;
      fog.far = 52;
      this.lantern.intensity = 2.5;
      lampBoost = 1;
    } else {
      const d = Math.min(1, light.darkness);
      const g = Math.min(1, light.gloom);
      // Day → dusk orange → night blue.
      const sky = d < 0.5 ? DAY_SKY.clone().lerp(DUSK_SKY, d * 1.2) : DUSK_SKY.clone().lerp(NIGHT_SKY, Math.min(1, (d - 0.5) * 2.2));
      sky.lerp(GLOOM_SKY, g * (1 - d) * 0.8);
      bg.copy(sky);
      // Sky light: cool blue from above (so shade is blue), warm bounce from the ground; moonlit blue at night.
      this.hemi.color.copy(new THREE.Color(0xd2e0ff).lerp(new THREE.Color(0x4a62b0), d));
      this.hemi.groundColor.copy(new THREE.Color(0x7a6440).lerp(new THREE.Color(0x14182a), d));
      // Play-test: deep night was too dark to find plants. Moonlight keeps a little more.
      this.hemi.intensity = (1.6 - 0.95 * d) * (1 - 0.25 * g);
      // The sun: warm gold by day, orange at dusk, then pale blue moonlight that still casts shadows.
      this.sun.intensity = (d < 0.6 ? 2.25 - 2.5 * d : 0.75 - 0.1 * (d - 0.6)) * (1 - 0.5 * g);
      this.sun.color.copy(d < 0.5 ? new THREE.Color(0xffd89a).lerp(new THREE.Color(0xff9a5a), d * 2) : new THREE.Color(0xff9a5a).lerp(new THREE.Color(0x9ab4ff), Math.min(1, (d - 0.5) * 3)));
      // Fog is measured from the camera, which sits ~19 units from you (further zoomed out).
      // Play-test: fog that was total by 22 units hid you, your name and everything near you.
      const camDist = this.camera.position.distanceTo(this.camTarget) || 19;
      fog.near = light.weather === "fog" ? camDist * 0.8 : Math.max(26, camDist + 6);
      fog.far = light.weather === "fog" ? camDist + 16 : Math.max(64, camDist + 44);
      this.lantern.intensity = 5.5 * Math.max(0, d - 0.25);
      lampBoost = Math.max(0, d - 0.15) * 1.3;
    }
    nightUniform.value = this.indoors ? 0 : Math.min(0.85, Math.max(0, (light.darkness - 0.3) * 1.6));
    // Windows light up as it gets dark.
    const night = this.indoors ? 1 : Math.min(1, Math.max(0, (light.darkness - 0.3) * 2.2));
    // Glowing pools (lava, bog-light) dim at night instead of shining like daylight.
    if (this.mats) this.mats.lava.color.setRGB(1, 0.82, 0.63).multiplyScalar(this.indoors ? 1 : 1 - 0.6 * Math.min(1, light.darkness));
    this.glowMat.color.setRGB(0.09 + 1.05 * night, 0.15 + 0.95 * night, 0.42 + 0.5 * night);
    if (this.flash > 0) {
      this.hemi.intensity += this.flash * 3;
      this.flash = Math.max(0, this.flash - 0.08);
    }
    fog.color.copy(bg);
    this.renderer.setClearColor(bg);
    // The closest few torches and candles get a real light.
    if (!me) return;
    const near = [...this.lightSources, ...this.thingLights.values()]
      .map((l) => ({ l, d: (l.x - me.x) ** 2 + (l.z - me.z) ** 2 }))
      .filter((e) => e.d < 18 * 18)
      .sort((a, b) => a.d - b.d);
    this.lamps.forEach((lamp, i) => {
      const e = near[i];
      if (!e || lampBoost <= 0) {
        lamp.intensity = 0;
        return;
      }
      const l = e.l;
      lamp.position.set(l.x, 1.5, l.z + 0.4);
      lamp.distance = l.radius * 1.4 + 2;
      lamp.intensity = 4 * l.strength * lampBoost * (1 - l.flicker + l.flicker * Math.sin(this.clock * 11 + l.x * 3.1 + l.z));
    });
  }

  // ------------------------------------------------------------------ every frame
  /**
   * Draw one frame now. The game calls this right after it has moved everyone (instead of the 3D
   * view running its own separate timer): two loops out of step made walking judder and drag.
   */
  tick(t = performance.now()) {
    if (this.running && this.external) this.frame(t);
  }

  private readonly frame = (t: number) => {
    if (!this.running) return;
    if (!this.external) requestAnimationFrame(this.frame);
    // Frame-rate cap: skip drawing until it's time (a little early is fine).
    if (this.fpsCap > 0 && t - this.lastDraw < 1000 / this.fpsCap - 2) return;
    this.lastDraw = t;
    const dt = Math.min(0.1, (t - this.lastT) / 1000);
    // Measure the real frame rate in 5-second windows (after a warm-up while chunks build).
    const m = this.measured;
    m.shownFor += dt;
    if (m.shownFor > 6) {
      if (!m.since) m.since = t;
      m.frames++;
      if (t - m.since >= 5000) {
        m.fps = (m.frames * 1000) / (t - m.since);
        m.frames = 0;
        m.since = t;
      }
    }
    this.lastT = t;
    this.clock += dt;
    timeUniform.value = this.clock;
    const snap = this.snapshot();
    if (!snap || snap.map !== this.mapName || !this.terrain) {
      this.renderer.render(this.scene, this.camera);
      return;
    }
    const seen = new Set<string>();
    let me: SnapEntity | null = null;
    for (const e of snap.entities) {
      seen.add(e.id);
      if (e.me) me = e;
      const f = this.figure(e);
      const x = e.x / TILE_PX;
      const z = e.y / TILE_PX;
      // Walking: face where you're going.
      const dx = e.x - f.last.x;
      const dy = e.y - f.last.y;
      const moved = Math.hypot(dx, dy);
      f.speed += ((dt > 0 ? moved / dt : 0) - f.speed) * Math.min(1, dt * 12);
      // On a chair or in bed: the way the seat faces, whatever way you walked up to it.
      if (e.heading !== undefined) f.heading = e.heading;
      else if (moved > 0.05) f.heading = Math.atan2(dx, dy);
      // Turned on purpose (chopping a tree, casting a line): face that way while standing.
      else if (e.face) f.heading = e.face > 0 ? Math.PI / 2 : -Math.PI / 2;
      f.last.set(e.x, e.y);
      this.updateBubble(f, e.say);
      let turn = f.heading - f.root.rotation.y;
      turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      f.root.rotation.y += turn * Math.min(1, dt * 14);
      this.animate(f, e, dt);
      f.root.position.set(x, 0, z);
      if (f.root.scale.x < 1) f.root.scale.setScalar(Math.min(1, f.root.scale.x + dt * 5));
      if (f.bar) {
        const show = Math.max(0, Math.min(1, e.bar ?? 0));
        f.bar.bg.visible = f.bar.fill.visible = show > 0.01;
        f.bar.bg.material.opacity = 0.6 * show;
        f.bar.fill.material.opacity = show;
        const hp = Math.max(0, Math.min(1, e.hp ?? 1));
        f.bar.fill.scale.x = Math.max(0.001, 0.86 * hp);
        f.bar.fill.material.color.setHex(hp > 0.5 ? 0x7fc85a : hp > 0.25 ? 0xe0b440 : 0xd2503c);
      }
    }
    for (const id of [...this.figures.keys()]) if (!seen.has(id)) this.removeFigure(id);

    this.syncThings(snap.things ?? []);
    this.syncKin(snap.kin ?? [], dt);
    this.drawLines(snap.lines ?? []);
    this.drawLockRing(snap.entities);
    for (const fx of snap.fx) this.float(fx.text, fx.colour, fx.x / TILE_PX, 1.9, fx.y / TILE_PX, fx.big);
    this.updateFloaters(dt);
    this.updateBursts();
    this.drawCritters(snap.critters ?? []);
    this.drawTelegraphs(snap.telegraphs);
    this.drawShots(snap.shots);

    let mePos: THREE.Vector3 | null = null;
    if (me) {
      const x = me.x / TILE_PX;
      const z = me.y / TILE_PX;
      mePos = new THREE.Vector3(x, 0, z);
      this.streamChunks(x, z);
      // Indoors the whole front wall opens like a dolls' house; outdoors just what's right in front of you.
      cutUniform.value.set(x, z, this.indoors ? 80 : 1, this.indoors ? 1 : 0);
      cutWide.value = this.indoors ? 200 : 2.6;
      // Follow closely (a long, soft follow made walking feel draggy); still smooth over small jitters.
      if (this.panTo) {
        // A cutscene is steering the camera: an eased glide, then hold.
        const k = Math.min(1, (performance.now() - this.panT0) / this.panMs);
        this.camTarget.lerpVectors(this.panFrom, this.panTo, 0.5 - 0.5 * Math.cos(Math.PI * k));
      } else this.camTarget.lerp(mePos, this.camTarget.lengthSq() === 0 ? 1 : 1 - Math.exp(-dt * 18));
      const far = (this.indoors ? 1 : 1.22) * this.zoom;
      this.camera.position.set(this.camTarget.x, this.camTarget.y + 15 * far, this.camTarget.z + 11.5 * far);
      this.camera.lookAt(this.camTarget.x, this.camTarget.y + 0.6, this.camTarget.z);
      cutCam.value.copy(this.camera.position);
      this.lantern.position.set(x, 2.2, z + 0.5);
      this.sun.position.set(this.camTarget.x - 8, 18, this.camTarget.z + 6);
      this.sun.target.position.copy(this.camTarget);
    }
    this.updateLight(snap.light, mePos);
    this.updateWeather(snap.light.weather, dt, this.camTarget);
    // Labels are sorted out against this frame's camera, so names never sit on top of each other.
    this.camera.updateMatrixWorld();
    this.declutterLabels(me);
    this.renderer.render(this.scene, this.camera);
  };

  /** Frames per second over the last few seconds (0 until measured). Lower when the cap is on, by choice. */
  fps(): number {
    return this.fpsCap > 0 && this.measured.fps >= this.fpsCap * 0.8 ? 60 : this.measured.fps;
  }

  /** For checks in the browser: how much is built right now. */
  stats(): { chunks: number; figures: number; lights: number } {
    return { chunks: [...this.chunks.values()].filter((c) => c !== "loading").length, figures: this.figures.size, lights: this.lightSources.length };
  }

  destroy() {
    this.running = false;
    window.removeEventListener("resize", this.resize);
    for (const id of [...this.figures.keys()]) this.removeFigure(id);
    this.clearWorld();
    for (const f of this.floaters) this.disposeSprite(f.sprite);
    for (const g of this.teleGeoms.values()) g.dispose();
    this.renderer.dispose();
    // Give the WebGL context back now: browsers allow only a few at once, so switching
    // 2D ↔ 3D several times used to make 3D fail to start.
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }
}
