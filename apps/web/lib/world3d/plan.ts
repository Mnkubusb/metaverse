// What the 3D view spends its time on. Pure, so it can be tested without a GPU.

export interface EffectPlan {
  /** draw through the film pipeline (post.ts) instead of straight to the canvas */
  post: boolean;
  ao: boolean;
  bloom: boolean;
  rays: boolean;
  /** steps marched through the clouds; 0 = the plain sky */
  clouds: number;
  /** blades of grass along one side of the patch that follows the player; 0 = none */
  grass: number;
  petals: boolean;
  /** shadow edges widen with distance from what casts them */
  softShadows: boolean;
  /** passers-by strolling the paths (drawn only here: nobody else sees them) */
  walkers: number;
  /** water reflects the world, drawn a second time, not just the sky */
  mirror: boolean;
  /** street lamps round the player give real light after dark */
  lamps: boolean;
  /** the two nearest street lamps cast shadows after dark */
  lampShadows: boolean;
  /** pixels along one side of the sun's shadow map */
  shadowMap: number;
  /** antialiasing samples of the film pipeline's picture */
  samples: number;
  /** surfaces work out their fine detail (weather stains on walls, the ground's patchy grass and its relief) */
  detail: boolean;
}

const PLAIN: EffectPlan = { post: false, ao: false, bloom: false, rays: false, clouds: 0, grass: 0, petals: false, softShadows: false, walkers: 0, mirror: false, lamps: false, lampShadows: false, shadowMap: 2048, samples: 0, detail: true };

/**
 * `quality` is World3D's step (2 best, 0 lowest). Rooms always use the plain renderer: a shared
 * screen has to show its own colours, not graded ones.
 */
export function effectPlan(o: { quality: number; indoors: boolean; night: boolean; backdrop?: boolean; /** can this machine draw into high-dynamic-range pictures? */ hdr?: boolean }): EffectPlan {
  const detail = o.quality > 0;
  if (o.indoors) return { ...PLAIN, detail, shadowMap: o.quality <= 0 ? 1024 : 2048 };
  const walkers = o.backdrop ? 0 : [2, 4, 8][o.quality] ?? 0;
  if (o.quality <= 0 || o.hdr === false) return { ...PLAIN, detail, walkers, shadowMap: o.quality <= 0 ? 1024 : 2048 };
  const best = o.quality >= 2;
  return {
    post: true, ao: best, bloom: true, rays: !o.night, clouds: best ? 22 : 12,
    grass: best ? 150 : 84, petals: true, softShadows: best, walkers, mirror: best, lamps: true, lampShadows: best && o.night, shadowMap: 2048, samples: 2, detail,
  };
}

const smooth = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/** How strongly sunbeams show, from where the sun is on screen (-1..1 each way) and whether it's ahead. */
export function sunRays(sun: { x: number; y: number; front: boolean }) {
  const off = Math.max(Math.abs(sun.x), Math.abs(sun.y));
  if (!sun.front || !isFinite(off)) return { strength: 0 };
  return { strength: 1 - smooth(1, 2, off) };
}

/** Pitch below which the camera stops sinking and starts to look up. */
const LEVEL = 0.12;

/** Where the camera sits for a pitch and distance: height, distance along the ground, height looked at. */
export function cameraPose(pitch: number, dist: number) {
  const p = Math.max(pitch, LEVEL);
  const flat = Math.cos(p) * dist, y = Math.max(0.35, Math.sin(p) * dist + 0.7);
  if (pitch >= LEVEL) return { flat, y, lookY: 0.85 };
  // below that it eases down to knee height and tilts up, so the sky, clouds and treetops come into view
  const k = Math.min(1, (LEVEL - pitch) / 0.3);
  const low = y + (Math.min(y, 0.7) - y) * k;
  const tilt = Math.atan2(0.85 - y, flat) + (LEVEL - pitch) * 1.25;
  return { flat, y: low, lookY: low + Math.tan(tilt) * flat };
}

/** Trees whose nearest edge is within this many tiles are drawn branch by branch. */
export const DETAIL_NEAR = 16;

/** Whether a clump of trees `gap` tiles away is drawn in detail, given whether it was a moment ago. */
export function nearDetail(gap: number, was: boolean) {
  return gap < DETAIL_NEAR + (was ? 5 : 0);
}

/**
 * The sun's shadows and the water's reflection are each drawn every other frame, on different ones
 * (both keep the view they were drawn for, so they stay in place in between); at once if missing.
 */
export function turns(frame: number, o: { shadowReady: boolean; mirrorReady: boolean }) {
  return { shadow: frame % 2 === 0 || !o.shadowReady, mirror: frame % 2 === 1 || !o.mirrorReady };
}
