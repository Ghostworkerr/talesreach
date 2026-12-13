import { ageGroup } from "@talesreach/shared";
import type { AccountStore } from "./db/store.js";

/**
 * Task 3.8: the Herald — the realm's newspaper, written by the server from fixed templates
 * (weddings, new guilds and halls, big bounties, outlaws brought to justice, "first in the realm").
 * Every line is saved (append-only) for the public Herald page and, if the owner set one up,
 * posted to a Discord channel through a webhook.
 *
 * Player safety: a minor account is never named publicly — the line says "a young adventurer"
 * instead. Text only ever contains character/guild names, which already passed the name filter.
 */

export type NewsKind = "wedding" | "guild" | "hall" | "bounty" | "justice" | "first" | "family" | "crown" | "decree" | "office" | "boss" | "festival" | "event" | "town";
/** Someone the news is about: their (filtered) character name and date of birth. */
export interface Subject {
  name: string;
  dob: string;
}

export interface NewsSink {
  send(line: string): void;
}

export class Herald {
  constructor(
    private readonly store: AccountStore,
    private readonly sink: NewsSink | null = null,
  ) {}

  /** The name to print for someone: their name if an adult, otherwise kept private. */
  static publicName(s: Subject): string {
    return ageGroup(s.dob) === "adult" ? s.name || "a traveller" : "a young adventurer";
  }

  /** Write a line of news. `text` gets each subject's public name, in order. */
  async post(kind: NewsKind, subjects: Subject[], text: (...names: string[]) => string) {
    const line = text(...subjects.map(Herald.publicName)).replace(/\s+/g, " ").trim().slice(0, 280);
    if (!line) return;
    await this.store.addNews(kind, line);
    this.sink?.send(line);
  }

  /** A "first in the realm": news only for the very first to do it. */
  async first(key: string, subjects: Subject[], text: (...names: string[]) => string) {
    if (await this.store.claimFirst(key)) await this.post("first", subjects, text);
  }
}

/**
 * Posts news to a Discord channel via a webhook URL (the owner makes one in their server's
 * channel settings and sets DISCORD_WEBHOOK_URL on the host). Lines are batched (at most one post
 * every few seconds, a few lines each) so a busy evening never trips Discord's limits, and
 * mentions are switched off so nothing can ping @everyone.
 */
export class DiscordSink implements NewsSink {
  private readonly queue: string[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly url: string,
    private readonly every = 5_000,
    private readonly post: (url: string, body: unknown) => Promise<unknown> = defaultPost,
  ) {}

  static fromEnv(env: NodeJS.ProcessEnv = process.env): DiscordSink | null {
    const url = env.DISCORD_WEBHOOK_URL?.trim();
    return url && isWebhookUrl(url) ? new DiscordSink(url) : null;
  }

  send(line: string) {
    if (this.queue.length >= 50) this.queue.shift();
    this.queue.push(line);
    this.timer ??= setTimeout(() => void this.flush(), this.every);
  }

  async flush() {
    this.timer = null;
    const lines = this.queue.splice(0, 5);
    if (lines.length) {
      await this.post(this.url, {
        username: "The Talesreach Herald",
        content: lines.map((l) => `📜 ${l}`).join("\n").slice(0, 1900),
        allowed_mentions: { parse: [] },
      }).catch(() => undefined);
    }
    if (this.queue.length) this.timer = setTimeout(() => void this.flush(), this.every);
  }
}

/** Only real Discord webhook addresses (never send news anywhere else). */
export function isWebhookUrl(url: string): boolean {
  return /^https:\/\/(?:canary\.|ptb\.)?(?:discord|discordapp)\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(url);
}

async function defaultPost(url: string, body: unknown) {
  await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(8_000) });
}
