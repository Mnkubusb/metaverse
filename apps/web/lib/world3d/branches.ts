// Trees grown by space colonization: points of light are scattered through the crown, and every
// branch tip reaches towards the points nearest it, until each has been reached. Branches then
// thicken by what they carry.
import { stream } from './noise';

export interface Bough { x: number; y: number; z: number; parent: number; r: number }
export interface GrownTree { nodes: Bough[]; /** branch ends, where leaves and flowers go */ tips: number[] }

const MAX_NODES = 1200, STEP = 0.12, REACH = 0.75, TAKEN = 0.2;

export function growTree(seed: number, o: { height: number; spread: number; points?: number }): GrownTree {
  const rnd = stream(seed * 131 + 7);
  const { height, spread } = o;
  const cy = height * 0.66, ry = height * 0.34;
  const light: [number, number, number][] = [];
  for (let i = 0; i < (o.points ?? 120); i++) {
    // evenly through a dome, a little denser at its edge
    const a = rnd() * Math.PI * 2, v = rnd() * 1.6 - 0.6, r = Math.pow(rnd(), 0.42), s = Math.sqrt(Math.max(0, 1 - v * v));
    light.push([Math.cos(a) * s * r * spread, cy + v * r * ry, Math.sin(a) * s * r * spread]);
  }
  const nodes: Bough[] = [{ x: 0, y: 0, z: 0, parent: -1, r: 0 }];
  // a trunk with a slight lean, up to the lowest boughs
  const lean = rnd() * Math.PI * 2, bend = 0.06 + rnd() * 0.1;
  for (let y = STEP; y < height * 0.36; y += STEP) {
    const t = y / height;
    nodes.push({ x: Math.cos(lean) * bend * t * height, y, z: Math.sin(lean) * bend * t * height, parent: nodes.length - 1, r: 0 });
  }
  let left = light;
  for (let round = 0; round < 90 && left.length && nodes.length < MAX_NODES; round++) {
    const pull = new Map<number, [number, number, number]>();
    for (const p of left) {
      let best = -1, near = round < 3 ? Infinity : REACH * REACH;
      for (let i = 0; i < nodes.length; i++) {
        const b = nodes[i]!, d = (p[0] - b.x) ** 2 + (p[1] - b.y) ** 2 + (p[2] - b.z) ** 2;
        if (d < near) { near = d; best = i; }
      }
      if (best < 0) continue;
      const b = nodes[best]!, l = Math.sqrt(near) || 1, to = pull.get(best) ?? [0, 0, 0];
      to[0] += (p[0] - b.x) / l; to[1] += (p[1] - b.y) / l; to[2] += (p[2] - b.z) / l;
      pull.set(best, to);
    }
    if (!pull.size) break;
    for (const [i, d] of pull) {
      if (nodes.length >= MAX_NODES) break;
      const b = nodes[i]!;
      // the jitter breaks ties between points pulling opposite ways
      const x = d[0] + (rnd() - 0.5) * 0.3, y = d[1] + 0.12 + (rnd() - 0.5) * 0.3, z = d[2] + (rnd() - 0.5) * 0.3, l = Math.hypot(x, y, z) || 1;
      nodes.push({ x: b.x + (x / l) * STEP, y: b.y + (y / l) * STEP, z: b.z + (z / l) * STEP, parent: i, r: 0 });
    }
    left = left.filter((p) => !nodes.some((b) => (p[0] - b.x) ** 2 + (p[1] - b.y) ** 2 + (p[2] - b.z) ** 2 < TAKEN * TAKEN));
  }
  // thickness: a branch's cross-section is the sum of those it carries
  const load = new Float64Array(nodes.length), carries = new Uint8Array(nodes.length);
  for (let i = nodes.length - 1; i >= 0; i--) {
    if (!load[i]) load[i] = 1;
    const up = nodes[i]!.parent;
    if (up >= 0) { load[up]! += load[i]!; carries[up] = 1; }
  }
  const thick = 0.045 * height / Math.pow(load[0]!, 0.46);
  nodes.forEach((b, i) => { b.r = thick * Math.pow(load[i]!, 0.46); });
  return { nodes, tips: nodes.flatMap((_, i) => (carries[i] ? [] : [i])) };
}
