// Scenery added on top of a map in the 3D view only. Collision comes from the map, so anything
// solid here goes where the map is already closed to walking (water, buildings, forest).
import type { Pt } from './geometry';
import { flowDirection, spanAt } from './flow';
import type { CliffPlot } from './sdf';
import type { Plot } from './temple';
import type { SceneData } from './types';

export interface Weir { x0: number; z0: number; x1: number; z1: number }
export interface Landmarks {
  cliff?: CliffPlot;
  weir?: Weir;
  temple?: Plot;
  /** index in scene.features of the water that gets steps down into it, fish and lamps */
  tank?: number;
  /** x, height, z of each paper lantern's middle */
  lanterns: [number, number, number][];
}

const bounds = (p: Pt[]) => {
  const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
  return { x0: Math.min(...xs), z0: Math.min(...ys), x1: Math.max(...xs), z1: Math.max(...ys) };
};

export function landmarksFor(scene: SceneData): Landmarks {
  const out: Landmarks = { lanterns: [] };
  const waters = scene.features.map((f, i) => ({ f, i, b: f.k === 'water' && f.p.length ? bounds(f.p) : null })).filter((w) => w.b);

  // a mandir is built as a temple, not as a plastered block
  const temple = scene.features.find((f) => f.k === 'building' && !!f.n?.includes('Mandir'));
  const door = scene.doors.find((d) => d.n === temple?.n);
  if (temple && door) out.temple = { ...bounds(temple.p), door: door.x + 1, name: door.n };

  if (scene.id === 'kanan-pendari-zoo') {
    // rocks along the north side of the hippos' pool
    const pool = waters.find(({ b }) => scene.props.some((p) => p.k === 'hippo' && p.x > b!.x0 && p.x < b!.x1 && p.y > b!.z0 && p.y < b!.z1));
    if (pool) {
      const b = pool.b!;
      out.cliff = { x0: Math.max(b.x0, b.x1 - 15), z0: b.z0, x1: b.x1, z1: b.z0 + 4.4, height: 3.5, notch: b.x1 - 6 };
    }
  }

  if (scene.id === 'arpa-riverfront') {
    const river = waters.find(({ f }) => { const [x, y] = flowDirection(f.p); return x !== 0 || y !== 0; });
    if (river) {
      const x0 = 83, x1 = 84, a = spanAt(river.f.p, x0), b = spanAt(river.f.p, x1);
      if (a && b) out.weir = { x0, x1, z0: Math.ceil(Math.max(a[0], b[0])) + 1, z1: Math.floor(Math.min(a[1], b[1])) - 1 };
    }
  }

  if (scene.id === 'ratanpur-mahamaya') {
    // the kund: the pond that is as long as it is wide
    const tank = waters.find(({ b }) => b!.x1 - b!.x0 > 12 && Math.abs(b!.x1 - b!.x0 - (b!.z1 - b!.z0)) < 2);
    if (tank) out.tank = tank.i;
    // strung along both edges of the covered walk to the temple
    for (const p of scene.props) if (p.k === 'canopy-red') {
      for (let i = 0; i < 2; i++) for (const z of [p.y + 0.12, p.y + p.h - 0.12]) out.lanterns.push([p.x + 1 + i * 2, 1.3, z]);
    }
  }
  return out;
}
