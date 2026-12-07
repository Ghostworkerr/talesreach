import { z } from "zod";
import { PlayerId } from "./chat.js";

/**
 * Task 5.4: opt-in party voice chat, adults only (CLAUDE.md player safety).
 *
 * - Only adult accounts, only inside a party, only after pressing "Join voice" (and agreeing to
 *   the short safety note). Push-to-talk by default: the mic is live only while the button is held.
 * - Voice goes directly between party members' devices (WebRTC). The server only passes the
 *   connection set-up notes between two party members who have both joined voice; it never
 *   carries or records audio.
 * - Moderation: mute anyone on your device, block (ends the party), report ("voice" reason; the
 *   report carries who was in voice and when), and the admin can bar an account from voice.
 */
export const VOICE_SIGNAL_MAX = 8000;
export const VOICE_SIGNAL_KINDS = ["offer", "answer", "ice"] as const;
export type VoiceSignalKind = (typeof VOICE_SIGNAL_KINDS)[number];

/** Public STUN servers used to find a direct route between devices (no audio passes through them). */
export const VOICE_ICE_SERVERS = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }];

export interface VoiceView {
  /** False for minor accounts and accounts barred from voice: the voice bar never shows. */
  allowed: boolean;
  /** Am I in party voice? */
  on: boolean;
  /** Party members and whether each has joined voice. */
  members: { pid: string; name: string; on: boolean }[];
}

export const VoiceJoinMessage = z.object({}).strict();
export const VoiceLeaveMessage = z.object({}).strict();
export const VoiceSignalMessage = z
  .object({
    to: PlayerId,
    kind: z.enum(VOICE_SIGNAL_KINDS),
    data: z.string().min(1).max(VOICE_SIGNAL_MAX),
  })
  .strict();
