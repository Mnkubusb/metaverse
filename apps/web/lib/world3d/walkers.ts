// Passers-by for the scenery: where they stroll. They exist only on this screen: they aren't
// players, have no names, and nothing about them is sent anywhere.
import type { Pt } from './geometry';
import { groundMask } from './mask';
import type { SceneData } from './types';

export interface Walker { id: string; avatar: string; path: Pt[]; length: number; start: number; speed: number }

const LOOKS = ['classic', 'forest', 'rose', 'charcoal', 'violet', 'crimson', 'teal', 'cse-blue'];
const STEP = 0.5, SHORTEST = 7;

/** Tiles something stands on, from what the scene shows (the server's own list isn't at hand here). */
function occupied(scene: SceneData) {
  const { width: W, height: H } = scene, busy = new Uint8Array(W * H);
  const set = (x: number, y: number) => { if (x >= 0 && y >= 0 && x < W && y < H) busy[y * W + x] = 1; };
  for (const p of scene.props) for (let x = p.x; x < p.x + p.w; x++) for (let y = p.y; y < p.y + p.h; y++) set(x, y);
  for (const { gate: g } of scene.props) if (g) { // the college gate: its boundary walls and open leaves
    const z = Math.floor(g.z), a = Math.floor(g.x0), b = Math.floor(g.x1);
    for (let k = 0; k <= g.left; k++) set(a - k, z);
    for (let k = 0; k <= g.right; k++) set(b + k, z);
    for (const x of [a, b]) { set(x, z - 1); set(x, z - 2); }
  }
  // (without the traced cover: bare earth has no grass on it either, and it is open ground)
  const solid = groundMask({ ...scene, cover: undefined, doors: [], features: scene.features.filter((f) => f.k === 'building') });
  const { water } = groundMask({ ...scene, cover: undefined });
  for (let y = 0; y < solid.h; y++) for (let x = 0; x < solid.w; x++) {
    const i = y * solid.w + x;
    if (!solid.grass[i] || water[i]) set(Math.floor(x / solid.res), Math.floor(y / solid.res));
  }
  // fences, and anyone's elbow room beside a wall, are left alone too
  for (const f of scene.features) if (f.k === 'fence' || f.k === 'rail') {
    for (let i = 0; i + 1 < f.p.length; i++) {
      const a = f.p[i]!, b = f.p[i + 1]!, n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 3);
      for (let k = 0; k <= n; k++) set(Math.floor(a[0] + ((b[0] - a[0]) * k) / n), Math.floor(a[1] + ((b[1] - a[1]) * k) / n));
    }
  }
  return (x: number, y: number) => x < 1 || y < 1 || x >= W - 1 || y >= H - 1 || busy[y * W + x] === 1;
}

const MOST = 8;
const planned = new WeakMap<SceneData, Walker[]>();

/** Up to `n` strollers (8 at most) on the paths and pavements nearest the place people arrive. */
export function planWalkers(scene: SceneData, n: number): Walker[] {
  if (n <= 0) return [];
  let all = planned.get(scene);
  if (!all) planned.set(scene, all = findWalks(scene));
  return all.slice(0, n);
}

function findWalks(scene: SceneData): Walker[] {
  const busy = occupied(scene), runs: { path: Pt[]; far: number }[] = [];
  for (const f of scene.features) {
    if (f.k !== 'road' && f.k !== 'trail') continue;
    for (const side of f.k === 'road' ? [-1, 1] : [0]) {
      const off = side * ((f.w ?? 2) / 2 + 0.5);
      let run: Pt[] = [];
      const end = () => {
        if ((run.length - 1) * STEP >= SHORTEST) {
          const mid = run[run.length >> 1]!;
          runs.push({ path: run, far: Math.hypot(mid[0] - scene.spawn[0], mid[1] - scene.spawn[1]) });
        }
        run = [];
      };
      for (let i = 0; i + 1 < f.p.length; i++) {
        const a = f.p[i]!, b = f.p[i + 1]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (l < STEP) continue;
        const ux = (b[0] - a[0]) / l, uy = (b[1] - a[1]) / l;
        end(); // a bend: the pavement's corner isn't followed, each straight is its own walk
        for (let d = 0; d <= l; d += STEP) {
          const x = a[0] + ux * d - uy * off, y = a[1] + uy * d + ux * off;
          // clear all round, so half a tile's drift never lands on something solid
          let clear = true;
          for (const [ox, oy] of [[0, 0], [0.45, 0], [-0.45, 0], [0, 0.45], [0, -0.45]] as const) if (busy(Math.floor(x + ox), Math.floor(y + oy))) clear = false;
          if (clear) run.push([x - 0.5, y - 0.5]); else end();
        }
      }
      end();
    }
  }
  runs.sort((a, b) => a.far - b.far);
  return runs.slice(0, MOST).map((r, i) => ({
    id: `passer-by:${i}`, avatar: `/avatars/${LOOKS[i % LOOKS.length]}.png`,
    path: r.path, length: (r.path.length - 1) * STEP, start: ((i * 7.3) % 1) * r.path.length, speed: 0.85 + ((i * 0.37) % 1) * 0.4,
  }));
}

/** Where a stroller is after t seconds: up the path and back again. */
export function walkerAt(w: Walker, t: number) {
  const round = (w.start + t * w.speed) % (w.length * 2), back = round > w.length;
  const d = Math.min(w.length, Math.max(0, back ? w.length * 2 - round : round)) / STEP;
  const i = Math.min(w.path.length - 2, Math.floor(d)), k = d - i, a = w.path[i]!, b = w.path[i + 1]!;
  const s = back ? -1 : 1;
  return { x: a[0] + (b[0] - a[0]) * k, y: a[1] + (b[1] - a[1]) * k, heading: Math.atan2((b[0] - a[0]) * s, (b[1] - a[1]) * s), speed: w.speed };
}
