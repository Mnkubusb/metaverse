import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MeshBuilder, type Pt, nearOutline, offsetRing, openRing, signedArea } from './geometry';
import type { GateSite } from './types';

// Street furniture made from round and bevelled shapes. Each adds to builders the scene draws in one go.

const m4 = new THREE.Matrix4();
const turned = (to: MeshBuilder, rTop: number, rFoot: number, x: number, y0: number, y1: number, z: number, sides = 10, open = false) => {
  const g = new THREE.CylinderGeometry(rTop, rFoot, y1 - y0, sides, 1, open);
  to.add(g, m4.makeTranslation(x, (y0 + y1) / 2, z));
  g.dispose();
};
const tube = (to: MeshBuilder, points: [number, number, number][], r: number, steps: number, sides = 6) => {
  const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), steps, r, sides);
  to.add(g);
  g.dispose();
};

/** A street lamp: turned foot, tapering pole, arm curving out over the path to a hooded head. */
export function lampPost(metal: MeshBuilder, heads: MeshBuilder, x: number, z: number) {
  turned(metal, 0.06, 0.085, x, 0, 0.1, z);
  turned(metal, 0.042, 0.055, x, 0.1, 0.32, z);
  turned(metal, 0.052, 0.052, x, 0.32, 0.35, z);
  turned(metal, 0.022, 0.034, x, 0.35, 1.78, z, 8, true);
  tube(metal, [[x, 1.77, z], [x, 1.95, z + 0.04], [x, 2.02, z + 0.18], [x, 2.0, z + 0.33]], 0.02, 10);
  metal.bevelBox(x - 0.075, 1.955, z + 0.27, x + 0.075, 2.01, z + 0.53, 0.02);
  heads.bevelBox(x - 0.06, 1.93, z + 0.29, x + 0.06, 1.96, z + 0.51, 0.008);
}

/** A round litter bin with a rim and a domed lid on posts. */
export function litterBin(body: MeshBuilder, metal: MeshBuilder, x: number, z: number) {
  turned(body, 0.17, 0.14, x, 0.03, 0.36, z, 16);
  turned(metal, 0.12, 0.12, x, 0, 0.03, z, 12);
  turned(metal, 0.18, 0.18, x, 0.35, 0.375, z, 16);
  for (const s of [-1, 1]) turned(metal, 0.01, 0.01, x + s * 0.13, 0.37, 0.48, z, 5, true);
  const dome = new THREE.SphereGeometry(0.18, 16, 5, 0, Math.PI * 2, 0, Math.PI / 2);
  body.add(dome, m4.makeScale(1, 0.4, 1).setPosition(x, 0.475, z));
  dome.dispose();
  turned(metal, 0.18, 0.18, x, 0.465, 0.478, z, 16);
}

/** A slatted park bench from x0 to x1, facing +z, on curled iron legs. */
export function bench(wood: MeshBuilder, metal: MeshBuilder, x0: number, x1: number, z: number) {
  for (let s = 0; s < 4; s++) wood.bevelBox(x0, 0.255 - (s === 3 ? 0.008 : 0), z - 0.2 + s * 0.095, x1, 0.28 - (s === 3 ? 0.008 : 0), z - 0.12 + s * 0.095, 0.008, 1.5);
  for (let s = 0; s < 3; s++) wood.bevelBox(x0, 0.335 + s * 0.095, z - 0.262 - s * 0.018, x1, 0.41 + s * 0.095, z - 0.238 - s * 0.018, 0.008, 1.5);
  for (const x of [x0 + 0.12, x1 - 0.12]) {
    tube(metal, [[x, 0.0, z - 0.29], [x, 0.14, z - 0.22], [x, 0.26, z - 0.225], [x, 0.44, z - 0.27], [x, 0.61, z - 0.315]], 0.014, 10, 5);
    tube(metal, [[x, 0.0, z + 0.2], [x, 0.12, z + 0.13], [x, 0.24, z + 0.17]], 0.014, 7, 5);
    tube(metal, [[x, 0.24, z - 0.22], [x, 0.235, z], [x, 0.24, z + 0.17]], 0.012, 5, 5);
    tube(metal, [[x, 0.42, z - 0.265], [x, 0.44, z - 0.1], [x, 0.43, z + 0.1], [x, 0.36, z + 0.17], [x, 0.24, z + 0.165]], 0.013, 12, 5); // arm rest
  }
}

/** The campus gate from x0 to x1: two panelled pillars on plinths carrying a corniced beam. */
export function gateway(body: MeshBuilder, trim: MeshBuilder, x0: number, x1: number, z: number) {
  for (const px of [x0, x1 - 0.45]) {
    const c = px + 0.225;
    trim.bevelBox(c - 0.27, 0, z - 0.27, c + 0.27, 0.2, z + 0.27, 0.025, 2);
    body.bevelBox(px, 0.2, z - 0.22, px + 0.45, 2.0, z + 0.22, 0.03, 2);
    for (const s of [1, -1]) body.bevelBox(c - 0.14, 0.42, z + s * 0.2, c + 0.14, 1.72, z + s * 0.245, 0.015, 2); // raised panels
    trim.bevelBox(c - 0.26, 1.84, z - 0.26, c + 0.26, 1.92, z + 0.26, 0.02, 2);
  }
  body.bevelBox(x0 - 0.1, 2.0, z - 0.26, x1 + 0.1, 2.6, z + 0.26, 0.03, 2);
  trim.bevelBox(x0 - 0.16, 1.94, z - 0.3, x1 + 0.16, 2.02, z + 0.3, 0.02, 2);
  trim.bevelBox(x0 - 0.18, 2.58, z - 0.33, x1 + 0.18, 2.66, z + 0.33, 0.02, 2);
  trim.bevelBox(x0 - 0.1, 2.66, z - 0.25, x1 + 0.1, 2.71, z + 0.25, 0.015, 2);
}

/** A painted board, lettered on both faces. */
export function signBoard(w: number, h: number) {
  const front = new THREE.PlaneGeometry(w, h), back = new THREE.PlaneGeometry(w, h).rotateY(Math.PI), both = mergeGeometries([front, back]);
  front.dispose(); back.dispose();
  return both;
}

/** The college gate: two white pillars with stepped caps, an iron gate standing open between them, boundary wall either side and a board on poles over it. */
export function ironGate(at: GateSite) {
  const pillars = new MeshBuilder(), iron = new MeshBuilder(), { x0, x1, z } = at;
  for (const [x, wall, out] of [[x0, at.left, -1], [x1, at.right, 1]] as const) {
    pillars.bevelBox(x - 0.24, 0, z - 0.24, x + 0.24, 1.75, z + 0.24, 0.02, 2);
    pillars.bevelBox(x - 0.33, 1.75, z - 0.33, x + 0.33, 1.86, z + 0.33, 0.02, 2);
    pillars.bevelBox(x - 0.22, 1.86, z - 0.22, x + 0.22, 2.12, z + 0.22, 0.02, 2);
    if (wall) {
      const a = x + out * 0.2, b = x + out * (0.5 + wall);
      pillars.box(Math.min(a, b), 0, z - 0.09, Math.max(a, b), 0.98, z + 0.09, 2);
      pillars.box(Math.min(a, b), 0.98, z - 0.13, Math.max(a, b), 1.05, z + 0.13, 2);
    }
    // its leaf, swung in along the road
    const leaf = x - out * 0.3, far = z - Math.min(1.9, (x1 - x0) / 2 - 0.3);
    for (const y of [0.12, 0.7, 1.4]) iron.box(leaf - 0.02, y, far, leaf + 0.02, y + 0.045, z - 0.2);
    for (let q = z - 0.22; q > far; q -= 0.13) iron.box(leaf - 0.012, 0.08, q - 0.012, leaf + 0.012, 1.55, q + 0.012);
    iron.box(x - 0.025, 2.1, z - 0.025, x + 0.025, 2.98, z + 0.025);
  }
  return { pillars, iron, board: { x: (x0 + x1) / 2, y: 2.7, z, w: x1 - x0 + 0.1, h: 0.52 } };
}

/**
 * A hedge behind an iron railing round a garden, open at the gate nearest to `gate`, with the board
 * over that; `back` tiles in from the outline. Null where there is no room for one.
 */
export function gardenFence(outline: Pt[], gate: Pt, back = 0) {
  const plot = openRing(outline), ring = back ? offsetRing(plot, -back) : plot, HALF = 1, inward = signedArea(ring) > 0 ? 1 : -1;
  if (ring.length < 3 || Math.abs(signedArea(ring)) < 1 || signedArea(ring) * signedArea(plot) < 0) return null;
  if (back && ring.some((p) => nearOutline(plot, p[0], p[1], back * 0.7))) return null; // turned inside out
  const sides = ring.map((a, i) => { const b = ring[(i + 1) % ring.length]!, len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return { a, len, ux: (b[0] - a[0]) / len, uz: (b[1] - a[1]) / len }; });
  // the way in: the nearest place on the outline, clear of its corners
  let way = { i: 0, s: 0, d: Infinity };
  sides.forEach((q, i) => {
    const s = Math.max(Math.min(HALF + 0.1, q.len / 2), Math.min(q.len - Math.min(HALF + 0.1, q.len / 2), (gate[0] - q.a[0]) * q.ux + (gate[1] - q.a[1]) * q.uz));
    const d = Math.hypot(q.a[0] + q.ux * s - gate[0], q.a[1] + q.uz * s - gate[1]);
    if (d < way.d) way = { i, s, d };
  });
  const iron = new MeshBuilder(), hedge = new MeshBuilder();
  sides.forEach((q, i) => {
    const at = (s: number, off: number): Pt => [q.a[0] + q.ux * s - q.uz * off * inward, q.a[1] + q.uz * s + q.ux * off * inward];
    /** a straight block from s0 to s1 along the side, off0..off1 in from it */
    const block = (to: MeshBuilder, s0: number, s1: number, off0: number, off1: number, y0: number, y1: number, scale = 1) => {
      let c = [at(s0, off0), at(s1, off0), at(s1, off1), at(s0, off1)];
      if (signedArea(c) > 0) c = c.reverse();
      c.forEach((p, k) => { const n = c[(k + 1) % 4]!; to.wall(p[0], p[1], n[0], n[1], y0, y1, scale); });
      to.cap(c, [], y1, scale);
    };
    const runs = i === way.i ? [[0, way.s - HALF], [way.s + HALF, q.len]] : [[0, q.len]];
    for (const [s0, s1] of runs as [number, number][]) {
      if (s1 - s0 < 0.1) continue;
      for (const y of [0.1, 0.62]) block(iron, s0, s1, -0.012, 0.012, y, y + 0.03);
      const n = Math.max(1, Math.round((s1 - s0) / 0.24));
      for (let k = 0; k <= n; k++) { const s = s0 + (s1 - s0) * k / n, post = k % 8 === 0 || k === n, r = post ? 0.022 : 0.007; block(iron, s - r, s + r, -r, r, 0, post ? 0.78 : 0.7); }
      // (blocks of slightly different height, so that it looks grown)
      for (let s = s0 + 0.05; s < s1 - 0.05; s += 0.6) block(hedge, s, Math.min(s1 - 0.05, s + 0.6), 0.16, 0.82, 0, 0.62 + ((Math.round(s * 10) * 7 + i * 3) % 5) * 0.035, 1.2);
    }
    if (i !== way.i) return;
    for (const s of [way.s - HALF, way.s + HALF]) block(iron, s - 0.03, s + 0.03, -0.03, 0.03, 0, 1.75);
    for (let k = 0; k <= 6; k++) block(iron, way.s - HALF - 0.008, way.s - HALF + 0.008, 0.1 + k * 0.13, 0.116 + k * 0.13, 0.05, 0.95); // the leaf, open
    for (const y of [0.08, 0.9]) block(iron, way.s - HALF - 0.012, way.s - HALF + 0.012, 0.05, 0.9, y, y + 0.03);
  });
  const q = sides[way.i]!, x = q.a[0] + q.ux * way.s, z = q.a[1] + q.uz * way.s;
  return { iron, hedge, board: { x, y: 1.6, z, w: HALF * 2, h: 0.34, turn: Math.atan2(q.uz * inward, -q.ux * inward) } };
}
