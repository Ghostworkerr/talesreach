/** Game-wide constants shared by server and client. */

export const GAME_NAME = "Talesreach";

/** Name of the first Colyseus room (one room per region later). */
export const WORLD_ROOM = "world";

/** Server simulation ticks per second. */
export const TICK_RATE = 20;

/** Tile size in pixels. Final value is set by the art pack chosen in task 0.4. */
export const TILE_SIZE = 16;

/** Hard cap on any single client→server message, in bytes (before parsing). */
export const MAX_MESSAGE_BYTES = 1024;

/** Per-connection rate limit: at most this many messages per second. */
export const MAX_MESSAGES_PER_SECOND = 30;

/** Default port the game server listens on. */
export const DEFAULT_SERVER_PORT = 2567;

/** Interest management: a client receives players/NPCs within this many pixels (and on its map). */
export const VIEW_RANGE = 420;
/** ...and keeps them until they are this far away (no flicker at the edge). */
export const VIEW_RANGE_LEAVE = 500;

/** The open world is streamed to clients in square chunks of this many tiles. */
export const CHUNK_TILES = 32;

/** The map new characters start in (the Crossroads Inn, inside). */
export const START_MAP = "inn";
/** Maps the world room serves. */
export const WORLD_MAPS = ["inn", "crossroads", "smithy", "store", "chapel", "watchhouse", "millbrook", "millbrook_inn", "ward", "house", "guildhall", "highpass", "saltcove", "ruins",
  // Homes and workshops behind more doors (owner request: more places to enter).
  "bakery", "rook_house", "scribe_house", "nell_house", "tam_house", "mill", "lise_house", "agnes_house", "gull_tavern", "gilly_house",
] as const;
export type WorldMapName = (typeof WORLD_MAPS)[number];
/** What each place is called (mini-map labels, door arrows, waypoints). */
export const MAP_TITLES: Record<WorldMapName, string> = {
  inn: "Crossroads Inn", crossroads: "The Crossroads", smithy: "Smithy", store: "General Store", chapel: "Chapel of the Dawn",
  watchhouse: "Watch House", millbrook: "Millbrook", millbrook_inn: "Mill Wheel Inn", ward: "Hearthside Ward", house: "Cottage", guildhall: "Guild Hall",
  highpass: "Greyspire Pass", saltcove: "Saltcove", ruins: "The Ashen Ruins",
  bakery: "Hilde's Bakery", rook_house: "Mother Rook's Cottage", scribe_house: "Quill's Study", nell_house: "Nell's Cottage",
  tam_house: "Tam & Bess's Farmhouse", mill: "The Water Mill", lise_house: "The Shepherd's Hut", agnes_house: "Agnes's Cottage",
  gull_tavern: "The Salty Gull", gilly_house: "The Net-Mender's Shack",
};
/** Task 5.1: maps up in the mountains, where it can snow (they have their own, colder weather). */
export const SNOWY_MAPS: readonly string[] = ["highpass"];

/** Interior maps: weather stays outside (you still hear it), and lighting is softer. */
export const INDOOR_MAPS: readonly string[] = ["inn", "smithy", "store", "chapel", "watchhouse", "millbrook_inn", "house", "guildhall", "bakery", "rook_house", "scribe_house", "nell_house", "tam_house", "mill", "lise_house", "agnes_house", "gull_tavern", "gilly_house"];
