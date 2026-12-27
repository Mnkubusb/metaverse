// Rock built from signed distance fields: a function says how far any point is from the rock's
// surface (negative inside), shapes are blended and roughened by changing that number, and the
// surface is turned into a mesh once, when the world is built.
import { noise3, hash2 } from './noise';

export type Field = (x: number, y: number, z: number) => number;
type V3 = [number, number, number];

export interface FieldMesh { position: Float32Array; normal: Float32Array; index: Uint32Array }

/** The zero surface of a field as triangles (surface nets: one vertex per cell the surface crosses). */
export function meshField(f: Field, min: V3, max: V3, cell: number): FieldMesh {
  const n = min.map((lo, i) => Math.max(1, Math.ceil((max[i]! - lo) / cell - 1e-9))) as V3;
  const [nx, ny, nz] = n, sx = nx + 1, sy = ny + 1;
  const at = (i: number, j: number, k: number) => i + sx * (j + sy * k);
  const v = new Float32Array(sx * sy * (nz + 1));
  for (let k = 0; k <= nz; k++) for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    v[at(i, j, k)] = f(min[0] + i * cell, min[1] + j * cell, min[2] + k * cell);
  }
  const vertex = new Int32Array(v.length).fill(-1);
  const position: number[] = [], normal: number[] = [], index: number[] = [];
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let inside = 0, count = 0, x = 0, y = 0, z = 0;
    for (let c = 0; c < 8; c++) if (v[at(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2))]! < 0) inside++;
    if (inside === 0 || inside === 8) continue;
    for (let c = 0; c < 8; c++) for (const bit of [1, 2, 4]) {
      if (c & bit) continue; // each of the cell's 12 edges once
      const d = c | bit;
      const a = v[at(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2))]!, b = v[at(i + (d & 1), j + ((d >> 1) & 1), k + (d >> 2))]!;
      if (a < 0 === b < 0) continue;
      const t = a / (a - b);
      x += (c & 1) + (bit === 1 ? t : 0); y += ((c >> 1) & 1) + (bit === 2 ? t : 0); z += (c >> 2) + (bit === 4 ? t : 0);
      count++;
    }
    const px = min[0] + (i + x / count) * cell, py = min[1] + (j + y / count) * cell, pz = min[2] + (k + z / count) * cell;
    vertex[at(i, j, k)] = position.length / 3;
    position.push(px, py, pz);
    const e = cell * 0.5;
    const gx = f(px + e, py, pz) - f(px - e, py, pz), gy = f(px, py + e, pz) - f(px, py - e, pz), gz = f(px, py, pz + e) - f(px, py, pz - e);
    const l = Math.hypot(gx, gy, gz) || 1;
    normal.push(gx / l, gy / l, gz / l);
  }
  // a quad across every grid edge the surface passes through
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    const [p, q, r, s] = [vertex[a]!, vertex[b]!, vertex[c]!, vertex[d]!];
    if (p < 0 || q < 0 || r < 0 || s < 0) return;
    if (flip) index.push(p, r, q, p, s, r); else index.push(p, q, r, p, r, s);
  };
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const a = v[at(i, j, k)]! < 0;
    if (j && k && a !== v[at(i + 1, j, k)]! < 0) quad(at(i, j - 1, k - 1), at(i, j, k - 1), at(i, j, k), at(i, j - 1, k), !a);
    if (i && k && a !== v[at(i, j + 1, k)]! < 0) quad(at(i - 1, j, k - 1), at(i - 1, j, k), at(i, j, k), at(i, j, k - 1), !a);
    if (i && j && a !== v[at(i, j, k + 1)]! < 0) quad(at(i - 1, j - 1, k), at(i, j - 1, k), at(i, j, k), at(i - 1, j, k), !a);
  }
  return { position: new Float32Array(position), normal: new Float32Array(normal), index: new Uint32Array(index) };
}

const roundBox = (x: number, y: number, z: number, hx: number, hy: number, hz: number, r: number) => {
  const dx = Math.abs(x) - hx + r, dy = Math.abs(y) - hy + r, dz = Math.abs(z) - hz + r;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0), Math.max(dz, 0)) + Math.min(Math.max(dx, dy, dz), 0) - r;
};
/** The nearer of two surfaces, melted together where they meet. */
const blend = (a: number, b: number, k: number) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
const ridge = (v: number) => 1 - Math.abs(v * 2 - 1);

export interface CliffPlot { x0: number; z0: number; x1: number; z1: number; height: number; /** x where the stream comes over */ notch: number }
export interface Cliff extends FieldMesh { fall: { x: number; half: number; top: number; z: number; back: number } }

const FOOT = -1.1; // the rock goes on below the water

const carved = new Map<string, Cliff>();

/** A craggy rock face along the plot, facing south, with a channel for a waterfall. Carved once, then kept. */
export function cliffMesh(plot: CliffPlot, seed: number): Cliff {
  const { x0, z0, x1, z1, height, notch } = plot, key = [x0, z0, x1, z1, height, notch, seed].join();
  let cliff = carved.get(key);
  if (!cliff) carved.set(key, cliff = carve(plot, seed));
  return cliff;
}

function carve(plot: CliffPlot, seed: number): Cliff {
  const { x0, x1, z0, z1, height, notch } = plot;
  const depth = z1 - z0, lip = height * 0.74, half = 0.8;
  const lumps: { x: number; z: number; hx: number; hy: number; hz: number }[] = [];
  const n = Math.max(3, Math.round((x1 - x0) / 2.1));
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n, x = x0 + 0.9 + t * (x1 - x0 - 1.8);
    // tallest by the fall, breaking down to boulders at the ends
    const near = Math.max(0.36, 1 - Math.abs(x - notch) / (x1 - x0) * 1.15);
    const top = height * near * (0.9 + hash2(i, 3, seed) * 0.16);
    const hz = depth * (0.24 + 0.14 * near + hash2(i, 5, seed) * 0.05);
    lumps.push({ x, z: z0 + hz + 0.2 + hash2(i, 9, seed) * 0.15, hx: 1.05 + hash2(i, 4, seed) * 0.35, hy: (top - FOOT) / 2, hz });
  }
  // fallen boulders at the foot
  for (let i = 0; i < 4; i++) {
    const x = x0 + 1 + hash2(i, 21, seed) * (x1 - x0 - 2), r = 0.35 + hash2(i, 22, seed) * 0.3;
    if (Math.abs(x - notch) > 1.5) lumps.push({ x, z: z1 - 0.75, hx: r, hy: (0.35 - FOOT) / 2, hz: r });
  }
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const field: Field = (x, y, z) => {
    let d = Infinity;
    for (const l of lumps) d = blend(d, roundBox(x - l.x, y - (FOOT + l.hy), z - l.z, l.hx, l.hy, l.hz, 0.35), 0.55);
    // layers of rock: each bed sticks out or is worn back by its own amount
    const bed = y * 1.9 + noise3(x * 0.4, y * 0.3, z * 0.4, seed) * 1.6, i = Math.floor(bed), t = bed - i;
    const step = hash2(i, 31, seed) + (hash2(i + 1, 31, seed) - hash2(i, 31, seed)) * Math.min(1, Math.max(0, (t - 0.75) * 4));
    d += 0.26 * step;
    // vertical cracks and rubble
    d += 0.3 * (1 - ridge(noise3(x * 0.85, y * 0.22, z * 0.85, seed + 3))) * 0.8 + 0.12 * noise3(x * 2.3, y * 1.7, z * 2.3, seed + 7) - 0.2;
    // the channel the stream has cut
    d = Math.max(d, -roundBox(x - notch, y - (lip + 2), z - cz, half + 0.12 * noise3(y, z, 1, seed), 2, depth, 0.2));
    return Math.max(d, roundBox(x - cx, y - (height + FOOT) / 2 - 0.2, z - cz, (x1 - x0) / 2 - 0.05, (height - FOOT) / 2 + 0.4, depth / 2 - 0.05, 0.1));
  };
  const mesh = meshField(field, [x0, FOOT - 0.4, z0], [x1, height + 0.7, z1], 0.17);
  // where the rock face is under the lip, and how far back the channel starts
  let front = z1;
  while (front > z0 && field(notch, lip - 0.35, front) > 0) front -= 0.03;
  return { ...mesh, fall: { x: notch, half: half - 0.08, top: lip + 0.03, z: front, back: z0 + 0.3 } };
}
