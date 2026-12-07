import { Server } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { GAME_NAME, MAX_MESSAGE_BYTES, WORLD_ROOM } from "@talesreach/shared";
import { WorldRoom } from "./rooms/WorldRoom.js";
import { SqlAccountStore, type AccountStore } from "./db/store.js";
import { setAccountStore, setHerald } from "./services.js";
import { DiscordSink, Herald, type NewsSink } from "./herald.js";
import { publicRoutes } from "./http/public.js";
import { accountRoutes, type RateLimits } from "./http/accounts.js";
import { adminRoutes } from "./http/admin.js";

export interface GameServerOptions {
  /** Where player accounts live (real Postgres in production, in-memory in dev/tests). */
  store: AccountStore;
  /** Print the Colyseus banner on start. */
  greet?: boolean;
  /** Per-IP request limits for the account API (tests raise them). */
  rateLimits?: RateLimits;
  /** Where Herald news is also posted (task 3.8): Discord via DISCORD_WEBHOOK_URL by default. */
  newsSink?: NewsSink | null;
}

/** Build the game server (not yet listening). Used by index.ts and by tests. */
export function createGameServer(opts: GameServerOptions): Server {
  setAccountStore(opts.store);
  setHerald(new Herald(opts.store, opts.newsSink === undefined ? DiscordSink.fromEnv() : opts.newsSink));
  const server = new Server({
    greet: opts.greet ?? false,
    transport: new WebSocketTransport({
      // Oversized websocket frames are refused by the socket layer itself.
      maxPayload: MAX_MESSAGE_BYTES,
    }),
    express: (app) => {
      // Behind Render's proxy: use the real client address for rate limits.
      app.set("trust proxy", 1);
      app.get("/health", (_req, res) => {
        // "saves": is the world kept in a real database (so restarts keep every character)?
        res.json({ ok: true, game: GAME_NAME, region: process.env.REGION ?? "main", saves: opts.store instanceof SqlAccountStore ? "database" : "memory", upSeconds: Math.round(process.uptime()) });
      });
      // Admin routes first, so the general account API never handles /api/admin.
      adminRoutes(app);
      publicRoutes(app);
      accountRoutes(app, opts.rateLimits);
    },
  });

  server.define(WORLD_ROOM, WorldRoom);
  return server;
}
