import { MapSchema, Schema, type, view } from "@colyseus/schema";

/** A player as every client sees it. Positions are decided by the server only. */
export class PlayerState extends Schema {
  @type("string") name = "";
  /** Public player id (for mute/block/report/invite). Not the account id. */
  @type("string") pid = "";
  @type("uint8") colour = 0;
  /** Appearance choices (see shared/appearance.ts); everyone sees your look. */
  @type("uint8") body = 0;
  @type("uint8") legs = 0;
  @type("uint8") outfit = 0;
  @type("uint8") hairStyle = 0;
  @type("uint8") hairColour = 0;
  @type("uint8") beard = 0;
  @type("uint8") hat = 0;
  /** Which map the player is on ("inn", "crossroads"...). Changed only by the server (doors). */
  @type("string") map = "";
  @type("float32") x = 0;
  @type("float32") y = 0;
  /** Last input sequence number the server applied (lets the owner's client reconcile). */
  @type("uint32") ack = 0;
  // ---- combat (task 2.3); all decided by the server ----
  @type("uint8") hp = 100;
  @type("uint8") maxHp = 100;
  @type("uint8") stamina = 100;
  /** What they're doing: "", attack1..3, dodge, guard, stunned, downed, reviving. */
  @type("string") action = "";
  /** Counts up with every new action so every client replays its animation. */
  @type("uint16") actionSeq = 0;
  /** Facing / aim, in hundredths (-100..100). */
  @type("int8") faceX = 0;
  @type("int8") faceY = 100;
  /** Active status effects, e.g. "stun,weakened". */
  @type("string") statuses = "";
  /** When a downed player wakes at their bed (epoch ms), 0 when up. */
  @type("float64") downedUntil = 0;
  /** The weapon in hand (everyone sees it): unarmed, sword, bow, staff. */
  @type("string") weapon = "unarmed";
  /** Title earned from a skill milestone, shown above the name (e.g. "Journeyman Archer"). */
  /** Character level: every skill level earned past the first (shown by the name, owner request). */
  @type("uint16") level = 1;
  @type("string") title = "";
  /** Public Fame and Infamy (task 3.3): everyone can see how known you are. */
  @type("uint16") fame = 0;
  @type("uint16") infamy = 0;
  /** Wanted stars (task 3.4): public, so guards and bounty hunters can see a criminal. */
  @type("uint8") wanted = 0;
  /** Arrested or in jail. */
  @type("boolean") jailed = false;
  /** Guild tag shown by the name, e.g. "OAK" (task 3.5). */
  @type("string") guildTag = "";
  /** Married to a villager (their name; task 3.7a): a 💍 by the name. */
  @type("string") spouse = "";
  /** Task 3.7c: family name (shown after the name) and crest code ("heater.1.3.oak"). */
  @type("string") family = "";
  @type("string") crest = "";
  /** Task 4.1: rank before the name ("Queen", "Lord", "Commander", "Sir") and which office (or "knight"). */
  @type("string") noble = "";
  @type("string") office = "";
  // ---- survival (task 2.8) ----
  /** How they feel, e.g. "cold,hungry" (others see them shiver or clutch their belly). */
  @type("string") needs = "";
  /** Walking speed in percent (hunger, thirst and cold slow you; a mount speeds you up); the owner's client predicts with it. */
  @type("uint8") speed = 100;
  /** The mount they're riding ("" on foot; shared/mounts.ts kinds). Everyone sees it. */
  @type("string") mount = "";
  /** The Wildkin following them ("" = none; shared/kin.ts species), its level and name. */
  @type("string") companion = "";
  @type("uint8") companionLevel = 0;
  @type("string") companionName = "";
}

/** A gathering spot (herbs, berries, mushrooms, logs, ore): how much is left to pick (task 2.9). */
export class NodeState extends Schema {
  @type("string") kind = "";
  @type("string") map = "";
  @type("float32") x = 0;
  @type("float32") y = 0;
  @type("uint8") left = 0;
  @type("uint8") max = 0;
}

/** A camp a player pitched in the wild: a tent and a fire (warmth, cooking, a place to wake). */
export class CampState extends Schema {
  /** Who pitched it (their name, for "Ada's camp"). */
  @type("string") owner = "";
  @type("string") map = "";
  @type("float32") x = 0;
  @type("float32") y = 0;
  /** When the fire burns out and the camp is packed away (epoch ms). */
  @type("float64") until = 0;
}

/** A dish served on an inn table (owner request): everyone nearby sees it. def "" = empty plate. */
export class DishState extends Schema {
  @type("string") map = "";
  @type("float32") x = 0;
  @type("float32") y = 0;
  @type("string") def = "";
  /** Public id of who it's for. */
  @type("string") owner = "";
}

/** A piece of furniture placed in a home (task 3.6c). Only people in that house see it. */
export class FurnitureState extends Schema {
  @type("string") map = "";
  /** Which house (plot number). */
  @type("uint8") inst = 0;
  /** Top-left, world pixels. */
  @type("float32") x = 0;
  @type("float32") y = 0;
  @type("string") def = "";
}

/** A farm plot (task 2.11): who rents it and what's growing in its six squares. */
export class PlotState extends Schema {
  @type("string") map = "";
  /** The top-left square's middle (pixels). */
  @type("float32") x = 0;
  @type("float32") y = 0;
  /** The renter's name ("" = for rent). */
  @type("string") owner = "";
  @type("float64") until = 0;
  /** "carrot:2:1|...": crop, stage (0–3), watered — see `parseTiles`. */
  @type("string") crops = "";
  /** Out of season or the owner's away: nothing grows. */
  @type("boolean") resting = false;
}

/** Something to fight (training dummies, the sparring scarecrow; monsters in task 2.6). */
export class MobState extends Schema {
  @type("string") kind = "";
  @type("string") name = "";
  @type("string") map = "";
  @type("float32") x = 0;
  @type("float32") y = 0;
  @type("uint16") hp = 0;
  @type("uint16") maxHp = 0;
  @type("string") action = "";
  @type("uint16") actionSeq = 0;
  @type("int8") faceX = 0;
  @type("int8") faceY = 100;
  @type("string") statuses = "";
  /** A strong attack winding up: "" or "circle"/"cone", its size, and when it lands (epoch ms). */
  @type("string") telegraph = "";
  @type("uint8") teleReach = 0;
  @type("uint8") teleArc = 0;
  @type("float64") teleStart = 0;
  @type("float64") teleAt = 0;
}

/** A wild Wildkin roaming (docs/MOUNTS_AND_KIN.md). How calm it is stays on the server. */
export class WildKinState extends Schema {
  @type("string") species = "";
  @type("string") map = "";
  @type("float32") x = 0;
  @type("float32") y = 0;
  /** "" idle, "walk", "flee", "eat" (sniffing a treat), "joined" (just befriended), "startled". */
  @type("string") action = "";
  @type("int8") faceX = 100;
}

/** An NPC as every client sees it (behaviour and schedules stay on the server). */
export class NpcState extends Schema {
  @type("string") name = "";
  @type("string") title = "";
  @type("uint16") frame = 0;
  @type("string") map = "";
  @type("float32") x = 0;
  @type("float32") y = 0;
  /** What they're doing: working, serving, resting, performing, wandering, sleeping. */
  @type("string") activity = "";
  /** Their look, from the same creator parts as players (drawn the same in 2D and 3D). */
  @type("uint8") body = 0;
  @type("uint8") legs = 0;
  @type("uint8") outfit = 0;
  @type("uint8") hairStyle = 0;
  @type("uint8") hairColour = 0;
  @type("uint8") beard = 0;
  @type("uint8") hat = 0;
  /** Age band (shared AGE_*): 0 grown-up, 1 child (drawn smaller), 2 elder. */
  @type("uint8") age = 0;
}

/** State the server shares with every client in the world room. */
export class WorldState extends Schema {
  @type("uint16") playerCount = 0;
  /** Server clock (epoch ms), refreshed every second: everyone shares one world time. */
  @type("float64") serverMs = Date.now();
  /**
   * Interest management: each client only receives the players and NPCs on its own map
   * and within view range (the server adds/removes them per client, see WorldRoom.updateViews).
   */
  @view() @type({ map: PlayerState }) players = new MapSchema<PlayerState>();
  @view() @type({ map: NpcState }) npcs = new MapSchema<NpcState>();
  @view() @type({ map: MobState }) mobs = new MapSchema<MobState>();
  @view() @type({ map: WildKinState }) wildkin = new MapSchema<WildKinState>();
  @view() @type({ map: CampState }) camps = new MapSchema<CampState>();
  @view() @type({ map: NodeState }) nodes = new MapSchema<NodeState>();
  @view() @type({ map: PlotState }) plots = new MapSchema<PlotState>();
  @view() @type({ map: DishState }) dishes = new MapSchema<DishState>();
  @view() @type({ map: FurnitureState }) furniture = new MapSchema<FurnitureState>();
  /** The bard's current song (index into BARD_SONGS) and a counter that changes on each request. */
  /** The region's weather (rolled by the server): now, before, and when it changed (epoch ms). */
  @type("string") weather = "clear";
  @type("string") weatherPrev = "clear";
  @type("float64") weatherSince = 0;
  /** Task 5.1: the mountains' own weather (snow can fall there). */
  @type("string") peakWeather = "clear";
  @type("string") peakWeatherPrev = "clear";
  @type("float64") peakWeatherSince = 0;
  @type("uint8") bardSong = 0;
  @type("uint16") bardSongSeq = 0;
}
