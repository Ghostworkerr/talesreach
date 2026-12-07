/**
 * Little words and icons that pop up over the world (a herb picked, a fish caught, a sneeze,
 * zzz over a sleeper). The 2D views draw their own; they also drop a copy here, and the
 * 3D view shows these when it's on. Kept short: older ones fall off.
 */
export interface Float3d {
  text: string;
  colour: string;
  x: number;
  y: number;
  big: boolean;
}

const queue: Float3d[] = [];

export function float3d(text: string, x: number, y: number, colour = "#ffffff", big = false) {
  queue.push({ text, colour, x, y, big });
  if (queue.length > 30) queue.shift();
}

/** Everything waiting, emptied (the 3D view takes them once a frame). */
export function takeFloats3d(): Float3d[] {
  return queue.splice(0);
}
