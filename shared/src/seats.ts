import { z } from "zod";

/**
 * Sitting and lying down (owner request after 3.6b): every chair, stool, pew and bed on the maps is
 * a seat (points "seat_s", "seat_n", "bed" added by tools/maps/add-seats.mjs), and you can sit by
 * any campfire. The client asks to sit on a named seat; the server checks it's real, close and free,
 * then moves you onto it. Any step stands you up again. Resting mends you a little faster.
 */
export const SIT_RANGE = 40;
/** How close to a campfire you sit (you stay where you are, facing it). */
export const FIRE_SIT_RANGE = 36;
export const SEAT_TYPES = ["seat_s", "seat_n", "bed"] as const;
export type Pose = "sitting" | "lying" | "sittingFire";
export const POSES: readonly string[] = ["sitting", "lying", "sittingFire"];
export const isPose = (action: string): action is Pose => POSES.includes(action);
/** Health and stamina back per second while resting like this. */
export const POSE_REST: Record<Pose, { hp: number; stamina: number }> = {
  sitting: { hp: 0.5, stamina: 4 },
  sittingFire: { hp: 0.8, stamina: 5 },
  lying: { hp: 1.5, stamina: 6 },
};
/** Where you end up on a seat point (beds: lying across head and foot). */
export function seatSpot(type: string, x: number, y: number): { x: number; y: number; faceY: number } {
  if (type === "bed") return { x, y: y + 8, faceY: 100 };
  return { x, y: y + 1, faceY: type === "seat_n" ? -100 : 100 };
}

export const SitMessage = z.object({ target: z.string().regex(/^[a-z0-9_]{1,40}$/) }).strict();
