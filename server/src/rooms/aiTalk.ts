import type { Client } from "@colyseus/core";
import {
  AI_ASK_GAP_MS, AI_DAILY_LIMIT, AI_PRESETS, ageGroup, containsBlockedWord, groomingRisk, maskProfanity, stripContactInfo, stripLinks, tidyChat,
  type ClientMessage,
} from "@talesreach/shared";
import type { Account } from "../db/store.js";

/**
 * Villagers who answer in their own words (docs: owner request 2026-12-12). The server asks a
 * language model through any OpenAI-compatible chat API — an open-source model on Groq,
 * OpenRouter, Together, a local Ollama… — set with three environment variables on the host:
 *   AI_API_URL   e.g. https://api.groq.com/openai/v1
 *   AI_API_KEY   the provider's key (set on the host only; never in code or chat)
 *   AI_MODEL     e.g. llama-3.1-8b-instant
 * Without them the feature is off and villagers keep their written lines.
 *
 * The model only writes words. Everything going in and out is filtered; under-18 players can only
 * pick preset questions; replies are short, in character and wholesome.
 */

export interface AiPersona {
  name: string;
  title: string;
  /** Where they live and whose land it is. */
  place: string;
  /** Who they are, how they feel today, what's happened lately (from the society simulation). */
  about?: string;
  /** How old they are: a child speaks as a child (population.ts families). */
  age?: "child" | "adult" | "elder";
  years?: number;
  /** How this villager feels about the traveller they're talking to, and why (society opinions). */
  towards?: string;
}

export interface AiTalkHooks {
  account(sid: string): Account | undefined;
  reject(client: Client, reason: string): void;
  /** Standing next to this villager? */
  nearNpc(client: Client, npc: string): boolean;
  /** Who the villager is (null if no such villager). */
  persona(npc: string, sid: string): AiPersona | null;
  /** Their ordinary written line, used when the model is off or fails. */
  fallback(npc: string): string;
  /** Hold the villager still while they talk. */
  hold?(npc: string): void;
  /** For tests: replace the network call. */
  complete?(messages: { role: string; content: string }[]): Promise<string>;
  env?: Record<string, string | undefined>;
}

const MAX_REPLY = 320;

/**
 * Keep a reply to whole sentences within `max` letters: a reply cut off mid-sentence (the model ran
 * out of room) ends at its last full stop instead of in the middle of a word.
 */
export function wholeSentences(text: string, max: number): string {
  let t = text.trim();
  if (t.length > max) t = t.slice(0, max);
  if (/[.!?…]["”’)]*$/.test(t)) return t;
  const ends = [...t.matchAll(/[.!?…]["”’)]*(?=\s)/g)];
  const last = ends.at(-1);
  if (last && last.index! + last[0].length >= 12) return t.slice(0, last.index! + last[0].length);
  // No full sentence to keep: end at the last whole word.
  return `${t.replace(/\s+\S*$/, "").replace(/[,;:\s-]+$/, "")}…`;
}

export class AiTalk {
  private readonly lastAsk = new Map<string, number>();
  private readonly daily = new Map<string, { day: number; n: number }>();
  private readonly busy = new Set<string>();

  constructor(private readonly h: AiTalkHooks) {}

  private env() {
    return this.h.env ?? process.env;
  }

  /** Is a model configured (or a test stand-in)? */
  get enabled(): boolean {
    const e = this.env();
    return !!this.h.complete || !!(e.AI_API_URL?.trim() && e.AI_API_KEY?.trim() && e.AI_MODEL?.trim());
  }

  async ask(client: Client, msg: ClientMessage<"npcAsk">) {
    const sid = client.sessionId;
    const account = this.h.account(sid);
    if (!account) return;
    if (!this.h.nearNpc(client, msg.npc)) return this.h.reject(client, "too far");
    const persona = this.h.persona(msg.npc, sid);
    if (!persona) return this.h.reject(client, "too far");
    const minor = ageGroup(account.dob) !== "adult";
    const now = Date.now();
    if (now - (this.lastAsk.get(sid) ?? 0) < AI_ASK_GAP_MS) return this.h.reject(client, "slow down");
    if (this.busy.has(sid)) return this.h.reject(client, "busy");
    let question = tidyChat(msg.text);
    // Under-18 players pick from the questions on offer; nothing typed reaches the model.
    if (minor && !(AI_PRESETS as readonly string[]).includes(question)) return this.h.reject(client, "presets only");
    question = stripContactInfo(stripLinks(maskProfanity(question)));
    if (!question || containsBlockedWord(question) || groomingRisk(question)) return this.h.reject(client, "not that");
    const day = Math.floor(now / 86_400_000);
    const used = this.daily.get(account.id);
    const n = used && used.day === day ? used.n : 0;
    if (n >= AI_DAILY_LIMIT) return this.h.reject(client, "talked out");
    this.lastAsk.set(sid, now);
    this.daily.set(account.id, { day, n: n + 1 });
    this.h.hold?.(msg.npc);
    if (!this.enabled) {
      client.send("npcSay", { npc: msg.npc, speaker: persona.name, text: this.h.fallback(msg.npc), ai: false });
      return;
    }
    this.busy.add(sid);
    try {
      const reply = await this.complete(this.prompt(persona, account.name, minor, question));
      const clean = this.clean(reply);
      client.send("npcSay", { npc: msg.npc, speaker: persona.name, text: clean ?? this.h.fallback(msg.npc), ai: !!clean });
    } catch {
      client.send("npcSay", { npc: msg.npc, speaker: persona.name, text: this.h.fallback(msg.npc), ai: false });
    } finally {
      this.busy.delete(sid);
    }
  }

  /** What the model is told: who to be, the house rules, and the question. */
  prompt(p: AiPersona, playerName: string, minor: boolean, question: string): { role: string; content: string }[] {
    const rules = [
      `You are ${p.name}, ${p.title.toLowerCase()} in ${p.place}, in the medieval fantasy world of Talesreach. Stay in character always.`,
      p.about ? `About you: ${p.about}` : "",
      p.age === "child"
        ? `You are a child${p.years ? ` of ${p.years}` : ""}: speak simply and cheerfully, like a child that age — about games, family, lessons and small adventures. You don't know grown-up matters, you never flirt, trade, hire or bargain, and you'd ask a grown-up about anything serious.`
        : p.age === "elder"
          ? `You are an elder${p.years ? ` of ${p.years}` : ""}: unhurried, fond of the old days and your family.`
          : "",
      "Answer in 1 to 3 short sentences (at most 60 words), in plain words, warmly and with a little personality.",
      "Only talk about this world: its towns, kingdoms, people, work, weather, monsters and adventures. Never mention the real world, the internet, apps, AI or being a character.",
      "Keep everything wholesome: no romance, flirting, sexual content, cruelty, swearing or scary detail. Never ask the traveller personal questions (age, home, school, contact details) and never share any.",
      "You cannot give items, coins, quests or favours, change prices or move anyone; if asked, say kindly that you can't.",
      minor ? "The traveller is young: be especially kind, simple and encouraging." : "",
      `The traveller you're talking to is called ${playerName || "a traveller"}.`,
      p.towards ? `How you feel about ${playerName || "this traveller"}: ${p.towards}` : "",
    ].filter(Boolean);
    return [
      { role: "system", content: rules.join("\n") },
      { role: "user", content: question },
    ];
  }

  /** The reply as players will see it (null: unusable, use the written line). */
  clean(reply: string): string | null {
    let t = tidyChat(String(reply ?? "")).replace(/^["“]|["”]$/g, "");
    t = wholeSentences(t, MAX_REPLY);
    t = stripContactInfo(stripLinks(maskProfanity(t)));
    if (!t || t.length < 2 || containsBlockedWord(t) || groomingRisk(t) || /\b(as an ai|language model|chatgpt|openai)\b/i.test(t)) return null;
    return t;
  }

  private async complete(messages: { role: string; content: string }[]): Promise<string> {
    if (this.h.complete) return this.h.complete(messages);
    const e = this.env();
    const url = `${e.AI_API_URL!.trim().replace(/\/+$/, "")}/chat/completions`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${e.AI_API_KEY!.trim()}` },
      body: JSON.stringify({
        model: e.AI_MODEL!.trim(),
        messages,
        // "Thinking" models (gpt-oss, o-series) spend part of this on reasoning before they answer:
        // ask them to think briefly and leave room for the reply itself.
        max_tokens: 700,
        temperature: 0.8,
        ...(/gpt-oss|(^|\/)o\d/i.test(e.AI_MODEL!) ? { reasoning_effort: "low" } : {}),
      }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) throw new Error(`model ${res.status}`);
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    return data.choices?.[0]?.message?.content ?? "";
  }
}
