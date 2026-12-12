import { z } from "zod";
import { containsBlockedWord } from "./filter.js";

/**
 * Chat and player-safety rules (CLAUDE.md "Player safety rules"):
 * - profanity is masked for everyone;
 * - links are removed for everyone (scams);
 * - phone numbers, emails and social handles are removed in anything sent by
 *   a minor or shown to a minor;
 * - players can mute (on their device), block (server-side, saved) and report.
 */

export const CHAT_MAX = 200;
/** Local chat reaches players within this distance (world pixels): about a screen. */
export const LOCAL_CHAT_RANGE = 220;
export const PARTY_MAX = 5;

/** Public player id: who you mute, block, report or invite (never your account id). */
export const PlayerId = z.string().regex(/^[a-f0-9]{12}$/);

export const ChatMessage = z
  .object({
    channel: z.enum(["local", "party", "guild"]),
    text: z.string().min(1).max(CHAT_MAX),
  })
  .strict();

export const BlockMessage = z.object({ pid: PlayerId }).strict();

export const REPORT_REASONS = ["language", "bullying", "personal_info", "inappropriate", "cheating", "voice", "other"] as const;
export const ReportMessage = z
  .object({
    pid: PlayerId,
    reason: z.enum(REPORT_REASONS),
    note: z.string().max(300).default(""),
  })
  .strict();

export const PartyInviteMessage = z.object({ pid: PlayerId }).strict();
export const PartyRespondMessage = z.object({ accept: z.boolean() }).strict();
export const EmptyMessage = z.object({}).strict();

// ---------------------------------------------------------------------------
// Text cleaning
// ---------------------------------------------------------------------------

/** Replace blocked words with asterisks, keeping the rest of the message. */
export function maskProfanity(text: string): string {
  // Whole message check first: catches spaced-out words ("f u c k") that span tokens.
  const tokens = text.split(/(\s+)/);
  const masked = tokens.map((t) => {
    if (!/\S/.test(t) || !containsBlockedWord(t)) return t;
    // Keep punctuation around the word ("fuck," -> "****,").
    const [, lead = "", word = "", tail = ""] = /^([^\p{L}\p{N}@$|]*)(.*?)([.,;:?!]*)$/u.exec(t) ?? [];
    return lead + "*".repeat(Math.min(word.length, 8)) + tail;
  });
  let out = masked.join("");
  if (containsBlockedWord(out)) {
    // Something spread across several tokens: hide the runs of single letters too.
    out = out.replace(/(?:\b\p{L}\b[\s.\-_*]*){3,}/gu, (m) => "*".repeat(Math.min(m.replace(/\s/g, "").length, 8)) + (m.endsWith(" ") ? " " : ""));
    if (containsBlockedWord(out)) out = "***";
  }
  return out;
}

const URL_RE = /\b(?:https?:\/\/|www\.)\S+|\b[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.(?:com|net|org|io|gg|co|uk|me|tv|xyz|app|dev|ly|link|site|online|info|biz|us|ng|in|de|fr|ru|tk)\b(?:\/\S*)?/giu;
const EMAIL_RE = /\b[\w.+-]+\s*(?:@|\(at\)|\[at\]|\sat\s)\s*[\w-]+\s*(?:\.|\(dot\)|\[dot\]|\sdot\s)\s*[a-z]{2,}\b/giu;
/** 7+ digits, allowing spaces/dashes/dots/brackets between them. */
const PHONE_RE = /(?:\+?\d[\s\-.()]*){7,}/g;
const HANDLE_RE = /(?:^|\s)@[\w.]{2,}/g;
/** A social platform name plus the next few words (where the handle usually is). */
const SOCIAL_RE = /\b(?:insta(?:gram)?|snap(?:chat)?|discord|whats\s*app|telegram|tiktok|kik|facebook|fb|twitter|youtube|twitch|signal|wechat|line\s*id)\b(?:[\s:=-]+[@\w.#-]+){0,3}/giu;

/** A web address spelled out to get past the link filter: "pipkid dot com", "site (dot) gg". */
const SPELLED_URL_RE = /\b[\p{L}\p{N}-]{2,}\s*(?:\(dot\)|\[dot\]|\bdot\b|\s\.\s)\s*(?:com|net|org|io|gg|co|uk|me|tv|xyz|app|ng)\b/giu;
/** A chat-app tag: name#1234. */
const TAG_RE = /\b[\p{L}\p{N}_.]{2,32}\s?#\s?\d{4}\b/gu;
const NUMBER_WORDS: Record<string, number> = { zero: 1, oh: 1, one: 1, two: 1, three: 1, four: 1, five: 1, six: 1, seven: 1, eight: 1, nine: 1, niner: 1 };
/** Runs of digits and number words ("five five five one two…"), counted as phone digits. */
const NUMBER_RUN_RE = /(?:\b(?:\d+|zero|oh|one|two|three|four|five|six|seven|eight|nine|niner)\b[\s\-.,/]*){4,}/giu;

/** Remove web links and email addresses (everyone), including spelled-out ones. */
export function stripLinks(text: string): string {
  return text.replace(EMAIL_RE, "[removed]").replace(URL_RE, "[link removed]").replace(SPELLED_URL_RE, "[link removed]");
}

/** How many phone digits a run of words and numbers spells out. */
function digitsIn(run: string): number {
  let n = 0;
  for (const tok of run.toLowerCase().split(/[\s\-.,/]+/)) {
    if (/^\d+$/.test(tok)) n += tok.length;
    else if (NUMBER_WORDS[tok]) n += 1;
  }
  return n;
}

/** Remove contact details: emails, phone numbers, social handles (minor safety). */
export function stripContactInfo(text: string): string {
  return stripLinks(text)
    .replace(PHONE_RE, (m) => (m.replace(/\D/g, "").length >= 7 ? " [removed] " : m))
    .replace(NUMBER_RUN_RE, (m) => (digitsIn(m) >= 7 ? " [removed] " : m))
    .replace(TAG_RE, "[removed]")
    .replace(SOCIAL_RE, "[removed]")
    .replace(HANDLE_RE, " [removed]")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * Questions adults use to groom children (age, address, school, being alone, secrets, photos,
 * meeting up, moving to another app). Not blocked for adults talking to adults; anything like
 * this sent to or by a minor is withheld from minors and sent to the moderators' queue.
 */
const GROOMING_RE = new RegExp(
  [
    "how\\s+old\\s+(?:are|r)\\s+(?:you|u|ya)",
    "\\b(?:wh?at|wat)(?:'?s|\\s+is)\\s+(?:your|ur|yr)\\s+(?:address|age|school|number|phone|real\\s+name|snap|insta|discord)",
    "where\\s+(?:do|d)\\s+(?:you|u)\\s+(?:live|go\\s+to\\s+school|stay)",
    "(?:are|r)\\s+(?:you|u)\\s+(?:home\\s+)?alone",
    "(?:don'?t|do\\s+not|dont)\\s+tell\\s+(?:your|ur|anyone|any1)",
    "(?:our|a)\\s+(?:little\\s+)?secret",
    "send\\s+(?:me\\s+)?(?:a\\s+)?(?:pic|pics|photo|picture|selfie|nudes?)",
    "(?:meet|see)\\s+(?:me\\s+)?(?:up\\s+)?(?:irl|in\\s+real\\s+life|in\\s+person)",
    "(?:add|text|dm|message)\\s+me\\s+(?:on|at)\\b",
  ].join("|"),
  "i",
);

/** Does this look like a grooming question (see GROOMING_RE)? */
export function groomingRisk(text: string): boolean {
  return GROOMING_RE.test(text.replace(/\s+/g, " "));
}

/** Tidy whitespace and strip control characters; empty result means "don't send". */
export function tidyChat(text: string): string {
  return text
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, CHAT_MAX);
}

/**
 * Names others will see (pets, later signs): no social apps or "call me"-style contact bait, for
 * anyone. Play-test 2026-12-12: a minor named their Wildkin "Snapchat" and it showed over the pet.
 */
const CONTACT_WORDS_RE = /(insta|snapchat|snapme|discord|whats\s*app|telegram|tiktok|tik\s*tok|kik|facebook|twitter|youtube|twitch|signal|wechat|skype|roblox|call\s*me|text\s*me|dm\s*me|add\s*me|email|gmail|phone|number)/i;
export function hasContactBait(name: string): boolean {
  return CONTACT_WORDS_RE.test(name.replace(/[^\p{L}]/gu, ""));
}
