// What covers the ground, as small pictures the shaders look things up in: how tall grass grows,
// and where the water is.
import type { Pt } from './geometry';
import type { SceneData } from './types';

export interface GroundMask {
  /** cells per tile, and the size of the picture in cells */
  res: number;
  w: number;
  h: number;
  /** 0 = bare, 255 = wild grass at full height */
  grass: Uint8Array;
  water: Uint8Array;
}

/** Calls fn for each cell whose centre is inside the polygon (even-odd). */
function fill(p: Pt[], res: number, w: number, h: number, fn: (i: number) => void) {
  if (p.length < 3) return;
  let lo = Infinity, hi = -Infinity;
  for (const [, y] of p) { lo = Math.min(lo, y); hi = Math.max(hi, y); }
  for (let r = Math.max(0, Math.floor(lo * res)); r < Math.min(h, Math.ceil(hi * res)); r++) {
    const y = (r + 0.5) / res, xs: number[] = [];
    for (let i = 0; i < p.length; i++) {
      const a = p[i]!, b = p[(i + 1) % p.length]!;
      if ((a[1] > y) !== (b[1] > y)) xs.push(a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      for (let c = Math.max(0, Math.ceil(xs[k]! * res - 0.5)); c < Math.min(w, xs[k + 1]! * res - 0.5); c++) fn(r * w + c);
    }
  }
}

/** Calls fn for each cell within `half` tiles of the line. */
function stroke(p: Pt[], half: number, res: number, w: number, h: number, fn: (i: number) => void) {
  for (let i = 0; i + 1 < p.length; i++) {
    const a = p[i]!, b = p[i + 1]!, dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    const c0 = Math.max(0, Math.floor((Math.min(a[0], b[0]) - half) * res)), c1 = Math.min(w - 1, Math.ceil((Math.max(a[0], b[0]) + half) * res));
    const r0 = Math.max(0, Math.floor((Math.min(a[1], b[1]) - half) * res)), r1 = Math.min(h - 1, Math.ceil((Math.max(a[1], b[1]) + half) * res));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const x = (c + 0.5) / res - a[0], y = (r + 0.5) / res - a[1];
      const t = l2 ? Math.min(1, Math.max(0, (x * dx + y * dy) / l2)) : 0;
      if ((x - dx * t) ** 2 + (y - dy * t) ** 2 <= half * half) fn(r * w + c);
    }
  }
}

const LAWN = 80; // kept mown
const BARE = new Set(['paver', 'asphalt', 'court', 'sand', 'dirt', 'platform']);

export function groundMask(scene: SceneData, res = 2): GroundMask {
  const w = scene.width * res, h = scene.height * res;
  const grass = new Uint8Array(w * h).fill(255), water = new Uint8Array(w * h);
  const clear = (i: number) => { grass[i] = 0; };
  for (const f of scene.features) if (f.k === 'lawn') fill(f.p, res, w, h, (i) => { grass[i] = LAWN; });
  for (const f of scene.features) {
    if (BARE.has(f.k)) fill(f.p, res, w, h, clear);
    else if (f.k === 'road') stroke(f.p, (f.w ?? 2) / 2 + 1.1, res, w, h, clear); // with its pavements
    else if (f.k === 'trail') stroke(f.p, (f.w ?? 1) / 2 + 0.1, res, w, h, clear);
    else if (f.k === 'rail') stroke(f.p, 0.6, res, w, h, clear);
    else if (f.k === 'water') {
      fill(f.p, res, w, h, (i) => { grass[i] = 0; water[i] = 255; });
      stroke([...f.p, f.p[0]!], 0.6, res, w, h, clear); // the shore
    } else if (f.k === 'building') {
      if (!f.holes?.length) { fill(f.p, res, w, h, clear); continue; }
      const court = new Set<number>();
      for (const hole of f.holes) fill(hole, res, w, h, (i) => court.add(i));
      fill(f.p, res, w, h, (i) => { if (!court.has(i)) grass[i] = 0; });
    }
  }
  // the landing in front of every door
  for (const d of scene.doors) fill([[d.x - 0.4, d.y + 1], [d.x + 2.4, d.y + 1], [d.x + 2.4, d.y + 5], [d.x - 0.4, d.y + 5]], res, w, h, clear);
  return { res, w, h, grass, water };
}
