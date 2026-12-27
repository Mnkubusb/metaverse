import * as THREE from 'three';
import { MeshBuilder, hash2, noise2 } from './geometry';
import type { Materials } from './materials';
import { FieldMesh, meshField } from './sdf';
import type { Part, Plot } from './temple';
import { deriveTemple } from './temple';
import type { SceneDoor } from './types';
import { BuiltBuilding, signTexture } from './buildings';

// ------------------------------------------------------------------ materials made from maths

type Kind = 'carved' | 'marble';
const made = new Map<Kind, { map: THREE.Texture; normalMap: THREE.Texture; roughnessMap: THREE.Texture }>();

/** Colour, relief and polish of a stone, computed from one height field. */
function stonePictures(kind: Kind) {
  const hit = made.get(kind);
  if (hit) return hit;
  const N = 256, h = new Float32Array(N * N), rgb = new Uint8Array(N * N * 4), nrm = new Uint8Array(N * N * 4), rough = new Uint8Array(N * N * 4);
  const wrap = (x: number, y: number, k: number, seed: number) => { // noise that repeats at the picture's edge
    const u = x / N, v = y / N, a = noise2(u * k, v * k, seed), b = noise2((u - 1) * k, v * k, seed), c = noise2(u * k, (v - 1) * k, seed), d = noise2((u - 1) * k, (v - 1) * k, seed);
    return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
  };
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x, grain = wrap(x, y, 24, 3), broad = wrap(x, y, 5, 9);
    let r: number, g: number, b: number, height: number, polish: number;
    if (kind === 'marble') {
      const vein = Math.pow(1 - Math.abs(Math.sin(((x + y) / N) * Math.PI * 2 + (broad - 0.5) * 9 + (grain - 0.5) * 1.5)), 7);
      const tone = 0.93 + broad * 0.07 - vein * 0.24;
      r = tone; g = tone * 0.985; b = tone * 0.96; height = 0.5 - vein * 0.03; polish = 0.28 + vein * 0.2;
    } else {
      // courses of carving: lozenges, a row of petals, a plain band, a row of dentils
      const v = (y / N) * 4, row = Math.floor(v), t = v - row, u = (x / N) * 8, k = u - Math.floor(u);
      const mould = t < 0.08 || t > 0.92 ? 0 : 1;
      let c = 0.55;
      if (row === 0) c = Math.max(0, 1 - (Math.abs(k - 0.5) + Math.abs(t - 0.5)) * 2) > 0.35 ? 0.95 : 0.45;
      else if (row === 1) c = Math.sin(k * Math.PI) > t * 0.95 ? 0.6 + 0.4 * Math.sin(k * Math.PI) : 0.3;
      else if (row === 3) c = Math.abs(k * 2 - Math.floor(k * 2) - 0.5) < 0.3 && t > 0.3 ? 0.95 : 0.4;
      height = mould ? 0.25 + c * 0.6 : 0.95;
      height += (grain - 0.5) * 0.14;
      const dirt = 0.72 + 0.28 * Math.min(1, height + 0.15), tone = dirt * (0.86 + broad * 0.22 + (hash2(x >> 1, y >> 1, 4) - 0.5) * 0.05);
      r = tone; g = tone * 0.93; b = tone * 0.82; polish = 0.86;
    }
    h[i] = height;
    rgb.set([Math.min(255, r * 255), Math.min(255, g * 255), Math.min(255, b * 255), 255], i * 4);
    rough.set([255, polish * 255, 0, 255], i * 4);
  }
  const deep = kind === 'marble' ? 1 : 3.2;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const dx = (h[y * N + ((x + N - 1) % N)]! - h[y * N + ((x + 1) % N)]!) * deep, dy = (h[((y + N - 1) % N) * N + x]! - h[((y + 1) % N) * N + x]!) * deep, l = Math.hypot(dx, dy, 1);
    nrm.set([(dx / l * 0.5 + 0.5) * 255, (dy / l * 0.5 + 0.5) * 255, (1 / l * 0.5 + 0.5) * 255, 255], (y * N + x) * 4);
  }
  const tex = (data: Uint8Array, srgb: boolean) => {
    const t = new THREE.DataTexture(data, N, N);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  };
  const out = { map: tex(rgb, true), normalMap: tex(nrm, false), roughnessMap: tex(rough, false) };
  made.set(kind, out);
  return out;
}

export function releaseStonework() { for (const s of made.values()) { s.map.dispose(); s.normalMap.dispose(); s.roughnessMap.dispose(); } }

const stone = (kind: Kind, tint: number, relief = true) => {
  const { normalMap, ...flat } = stonePictures(kind);
  return new THREE.MeshStandardMaterial({ ...flat, ...(relief ? { normalMap } : {}), color: tint, roughness: 1, metalness: 0 });
};

// ------------------------------------------------------------------ parts

/** Adds a turned shape: `profile` is [radius, height] from the foot up. */
function lathe(b: MeshBuilder, x: number, y: number, z: number, profile: [number, number][], sides: number, square = 0) {
  const at = (r: number, h: number, k: number) => {
    const a = (k / sides) * Math.PI * 2 + Math.PI / sides, c = Math.cos(a), s = Math.sin(a), q = square ? r / Math.max(Math.abs(c), Math.abs(s)) : r;
    const m = r + (q - r) * square;
    return new THREE.Vector3(x + c * m, y + h, z + s * m);
  };
  for (let i = 0; i + 1 < profile.length; i++) {
    const [r0, h0] = profile[i]!, [r1, h1] = profile[i + 1]!;
    for (let k = 0; k < sides; k++) {
      const a = at(r0, h0, k + 1), c = at(r0, h0, k), d = at(r1, h1, k), e = at(r1, h1, k + 1);
      const u0 = (k / sides) * r0 * 6, u1 = ((k + 1) / sides) * r0 * 6;
      if (r1 < 1e-4) { b.tri(a, c, d); continue; }
      if (r0 < 1e-4) { b.tri(c, d, e); continue; }
      b.quad(a, c, d, e, [u1, h0, u0, h1]);
    }
  }
}

const COLUMN: [number, number][] = [[1, 0], [1, 0.07], [0.78, 0.09], [0.82, 0.13], [0.62, 0.16], [0.6, 0.48], [0.7, 0.5], [0.7, 0.55], [0.58, 0.57], [0.55, 0.8], [0.72, 0.83], [0.6, 0.86], [1.02, 0.93], [1.1, 0.95], [1.1, 1]];

function spire(b: MeshBuilder, p: Part) {
  // a curving tower whose faces step forward towards the middle, ringed with courses
  const half = p.w / 2, plan: [number, number][] = [];
  const offs: [number, number][] = [[-1, 0.8], [-0.6, 0.8], [-0.6, 0.92], [-0.27, 0.92], [-0.27, 1.02], [0.27, 1.02], [0.27, 0.92], [0.6, 0.92], [0.6, 0.8]];
  for (let s = 0; s < 4; s++) for (const [u, v] of offs) {
    const c = [1, 0, -1, 0][s]!, d = [0, 1, 0, -1][s]!;
    const uu = u === -1 ? -0.8 : u;
    plan.push([uu * c - v * d, uu * d + v * c]);
  }
  const levels = Math.max(10, Math.round(p.h / 0.2));
  const size = (t: number) => half * (1 - 0.72 * Math.pow(t, 2.1));
  for (let i = 0; i < levels; i++) {
    const t0 = i / levels, t1 = (i + 1) / levels, y0 = p.y + p.h * 0.9 * t0, y1 = p.y + p.h * 0.9 * t1, groove = y1 - (y1 - y0) * 0.24;
    const s0 = size(t0), s1 = size(t0 + (t1 - t0) * 0.76), sIn = s1 * 0.94;
    plan.forEach((a, k) => {
      const c = plan[(k + 1) % plan.length]!;
      const V = (q: [number, number], s: number, y: number) => new THREE.Vector3(p.x + q[0] * s, y, p.z + q[1] * s);
      const len = Math.hypot(c[0] - a[0], c[1] - a[1]) * half;
      b.quad(V(c, s0, y0), V(a, s0, y0), V(a, s1, groove), V(c, s1, groove), [len, y0, 0, groove]);
      b.quad(V(c, sIn, groove), V(a, sIn, groove), V(a, size(t1) * 0.97, y1), V(c, size(t1) * 0.97, y1), [len, groove, 0, y1]);
    });
  }
  // the ribbed cushion stone on top
  const top = p.y + p.h * 0.9, r = size(1);
  lathe(b, p.x, top, p.z, [[r * 0.8, 0], [r * 0.7, p.h * 0.02], [r * 1.25, p.h * 0.04], [r * 1.35, p.h * 0.06], [r * 1.2, p.h * 0.085], [r * 0.4, p.h * 0.1], [0, p.h * 0.1]], 20);
}

/** The temple standing on its plot, as a building (so it fades when it hides the player). */
export function buildTemple(plot: Plot, door: SceneDoor, mats: Materials, disposables: { dispose(): void }[]): (BuiltBuilding & { peaks: THREE.Vector3[] }) | null {
  const parts = deriveTemple(plot);
  if (!parts.length) return null;
  const b: Record<string, MeshBuilder> = {}, to = (k: string) => b[k] ??= new MeshBuilder(), peaks: THREE.Vector3[] = [];
  for (const p of parts) {
    const [x0, x1, z0, z1] = [p.x - p.w / 2, p.x + p.w / 2, p.z - p.d / 2, p.z + p.d / 2], m = to(p.mat);
    if (p.shape === 'box') m.box(x0, p.y, z0, x1, p.y + p.h, z1, 2);
    else if (p.shape === 'column') lathe(m, p.x, p.y, p.z, COLUMN.map(([r, h]) => [r * p.w * 0.5, h * p.h]), 12);
    else if (p.shape === 'eave') {
      m.box(x0, p.y + p.h * 0.45, z0, x1, p.y + p.h, z1, 2);
      m.box(x0 + 0.14, p.y, z0 + 0.14, x1 - 0.14, p.y + p.h * 0.45, z1 - 0.14, 2);
    } else if (p.shape === 'tier') {
      // a course: a sloping face under a lip, with small turrets at the corners
      m.box(x0 + 0.1, p.y, z0 + 0.1, x1 - 0.1, p.y + p.h * 0.7, z1 - 0.1, 2);
      m.box(x0, p.y + p.h * 0.7, z0, x1, p.y + p.h, z1, 2);
      if (p.n! < 4) for (const [x, z] of [[x0 + 0.3, z1 - 0.3], [x1 - 0.3, z1 - 0.3]] as const) lathe(m, x, p.y + p.h, z, [[0.2, 0], [0.22, 0.1], [0.16, 0.2], [0.05, 0.3], [0, 0.34]], 8);
    } else if (p.shape === 'spire') spire(m, p);
    else {
      lathe(m, p.x, p.y, p.z, [[0.28, 0], [0.34, 0.08], [0.2, 0.16], [0.42, 0.3], [0.46, 0.42], [0.3, 0.56], [0.12, 0.62], [0.2, 0.7], [0.05, 0.86], [0, 1]].map(([r, h]) => [r! * p.w * 1.1, h! * p.h]), 12);
      peaks.push(new THREE.Vector3(p.x, p.y + p.h * 0.7, p.z));
    }
  }
  const group = new THREE.Group();
  const materials: Record<string, THREE.MeshStandardMaterial> = {
    plinth: stone('carved', 0xb98d68), stone: stone('carved', 0xf0c79a), wall: stone('carved', 0xe8cfae), marble: stone('marble', 0xfffbf2),
    gold: new THREE.MeshStandardMaterial({ color: 0xffc34d, metalness: 1, roughness: 0.24 }),
  };
  disposables.push(...Object.values(materials));
  for (const [k, mb] of Object.entries(b)) {
    const mesh = new THREE.Mesh(mb.build(), materials[k]!);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  // the doorway: a dark opening in a brass-bound frame, lit from within
  const front = parts.find((p) => p.shape === 'box' && p.mat === 'wall')!, z = front.z + front.d / 2 + 0.02, dark = new MeshBuilder(), frame = new MeshBuilder(), glow = new MeshBuilder();
  const V = (x: number, y: number, dz = 0) => new THREE.Vector3(x, y, z + dz);
  dark.quad(V(plot.door - 0.7, 0.24), V(plot.door + 0.7, 0.24), V(plot.door + 0.7, 1.6), V(plot.door - 0.7, 1.6), [0, 0, 1, 1]);
  glow.quad(V(plot.door - 0.26, 0.36, 0.01), V(plot.door + 0.26, 0.36, 0.01), V(plot.door + 0.2, 1.0, 0.01), V(plot.door - 0.2, 1.0, 0.01), [0, 0, 1, 1]);
  for (const s of [-1, 1]) frame.box(plot.door + s * 0.78 - 0.09, 0.24, z - 0.04, plot.door + s * 0.78 + 0.09, 1.66, z + 0.09);
  frame.box(plot.door - 0.92, 1.58, z - 0.04, plot.door + 0.92, 1.74, z + 0.12);
  group.add(new THREE.Mesh(dark.build(), mats.plain(0x1c0f0a, { roughness: 1 })), new THREE.Mesh(glow.build(), mats.plain(0xffa030, { emissive: 0xff8a20, emissiveIntensity: 1.6 })), new THREE.Mesh(frame.build(), mats.plain(0xc9993a, { roughness: 0.35, metalness: 0.85 })));
  const w = 3, h = 0.4, face = new THREE.MeshStandardMaterial({ map: signTexture(door.n.toUpperCase(), w / h, '#7a1f16', '#ffe6a8'), roughness: 0.6 });
  disposables.push(face);
  const board = new THREE.Mesh(new THREE.PlaneGeometry(w, h), face);
  board.position.set(plot.door, 2.0, plot.z1 + 0.29);
  group.add(board);
  return { group, box: new THREE.Box3().setFromObject(group), peaks };
}

let sculpted: FieldMesh | null = null;

/** A robed saint, sculpted as a signed distance field (once: it takes a moment). */
function saint() {
  if (sculpted) return sculpted;
  const ball = (px: number, py: number, pz: number, cx: number, cy: number, cz: number, rx: number, ry: number, rz: number) => {
    const k = Math.hypot((px - cx) / rx, (py - cy) / ry, (pz - cz) / rz); return (k - 1) * Math.min(rx, ry, rz);
  };
  const limb = (px: number, py: number, pz: number, a: number[], c: number[], r: number) => {
    const d = c.map((v, i) => v - a[i]!), q = [px - a[0]!, py - a[1]!, pz - a[2]!];
    const t = Math.min(1, Math.max(0, (q[0]! * d[0]! + q[1]! * d[1]! + q[2]! * d[2]!) / (d[0]! ** 2 + d[1]! ** 2 + d[2]! ** 2)));
    return Math.hypot(q[0]! - d[0]! * t, q[1]! - d[1]! * t, q[2]! - d[2]! * t) - r;
  };
  const melt = (a: number, c: number, k: number) => { const h = Math.max(k - Math.abs(a - c), 0) / k; return Math.min(a, c) - h * h * k * 0.25; };
  return sculpted = meshField((px, y, pz) => {
    const folds = Math.sin(Math.atan2(pz, px) * 13 + y * 2) * 0.014 * Math.min(1, Math.max(0, 1.05 - y));
    const robe = Math.max(Math.hypot(px, pz * 1.25) - (0.31 - y * 0.115) + folds, y - 1.05, -y);
    let d = melt(robe, ball(px, y, pz, 0, 1.02, 0, 0.27, 0.24, 0.17), 0.12);
    // arms folded across the chest
    for (const s of [-1, 1]) { d = melt(d, limb(px, y, pz, [s * 0.25, 1.12, 0], [s * 0.29, 0.86, 0.1], 0.07), 0.06); d = melt(d, limb(px, y, pz, [s * 0.29, 0.86, 0.1], [-s * 0.1, 0.95, 0.2], 0.055), 0.04); }
    d = melt(d, limb(px, y, pz, [0, 1.18, 0], [0, 1.32, 0], 0.065), 0.05);
    d = melt(d, ball(px, y, pz, 0, 1.43, 0.01, 0.115, 0.145, 0.125), 0.03);
    // turban with its wraps
    return Math.min(d, ball(px, y, pz, 0, 1.53, -0.01, 0.17, 0.1, 0.17) + Math.sin(y * 70 + px * 12) * 0.006);
  }, [-0.5, -0.05, -0.45], [0.5, 1.75, 0.45], 0.034);
}

/** The saint in white marble on a carved pedestal. */
export function buildStatue(x: number, z: number, disposables: { dispose(): void }[]) {
  const mesh = saint();
  const g = new THREE.BufferGeometry(), n = mesh.position.length / 3, uv = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { uv[i * 2] = mesh.position[i * 3]! + mesh.position[i * 3 + 2]!; uv[i * 2 + 1] = mesh.position[i * 3 + 1]!; }
  g.setAttribute('position', new THREE.BufferAttribute(mesh.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(mesh.normal, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(mesh.index, 1));
  const marble = stone('marble', 0xffffff, false), base = stone('carved', 0xe2c4a0);
  disposables.push(marble, base);
  const group = new THREE.Group(), figure = new THREE.Mesh(g, marble), ped = new MeshBuilder();
  ped.box(-0.75, 0, -0.45, 0.75, 0.16, 0.45, 2); ped.box(-0.62, 0.16, -0.38, 0.62, 0.9, 0.38, 2); ped.box(-0.7, 0.9, -0.43, 0.7, 1.02, 0.43, 2);
  figure.scale.setScalar(1.1);
  figure.position.y = 1.02;
  group.add(figure, new THREE.Mesh(ped.build(), base));
  group.position.set(x, 0, z);
  group.traverse((o) => { o.castShadow = o.receiveShadow = true; });
  return group;
}

/** A planter heaped with marigolds, for offerings. */
export function buildMarigolds(x: number, z: number, seed: number, mats: Materials) {
  const pot = new MeshBuilder(), blooms = new MeshBuilder(), leaves = new MeshBuilder(), g = new THREE.Group();
  lathe(pot, x, 0, z, [[0.22, 0], [0.3, 0.06], [0.38, 0.3], [0.42, 0.33], [0.42, 0.38], [0.34, 0.38], [0, 0.35]], 14);
  lathe(leaves, x, 0.33, z, [[0.36, 0], [0.34, 0.1], [0.2, 0.2], [0, 0.24]], 10);
  for (let i = 0; i < 26; i++) {
    const a = i * 2.39996, t = Math.sqrt((i + 0.5) / 26), r = 0.36 * t, s = 0.075 + hash2(seed, i) * 0.03;
    lathe(blooms, x + Math.cos(a) * r, 0.40 + 0.2 * (1 - t * t) + hash2(i, seed) * 0.04, z + Math.sin(a) * r, [[s * 0.5, 0], [s, s * 0.35], [s * 0.85, s * 0.8], [s * 0.35, s * 1.05], [0, s]], 7);
  }
  for (const [b, m] of [[pot, mats.surface('concrete', { tint: 0xb5623c, roughness: 0.9 })], [leaves, mats.plain(0x3d5f22, { roughness: 1 })], [blooms, mats.plain(0xff9a12, { roughness: 0.8 })]] as const) {
    const mesh = new THREE.Mesh(b.build(), m);
    mesh.castShadow = mesh.receiveShadow = true;
    g.add(mesh);
  }
  return g;
}

/** A wooden arch hung with brass bells. */
export function buildBellArch(x: number, z: number, w: number, mats: Materials) {
  const wood = new MeshBuilder(), brass = new MeshBuilder(), g = new THREE.Group();
  for (const s of [-1, 1]) { const px = x + s * (w / 2 - 0.12); wood.box(px - 0.07, 0, z - 0.07, px + 0.07, 1.66, z + 0.07, 1); wood.box(px - 0.12, 0, z - 0.12, px + 0.12, 0.14, z + 0.12, 1); }
  wood.box(x - w / 2 - 0.1, 1.6, z - 0.09, x + w / 2 + 0.1, 1.76, z + 0.09, 1);
  wood.box(x - w / 2 + 0.05, 1.82, z - 0.05, x + w / 2 - 0.05, 1.9, z + 0.05, 1);
  for (let i = 0; i < 3; i++) {
    const bx = x + (i - 1) * w * 0.24, big = i === 1 ? 1.25 : 1;
    brass.box(bx - 0.008, 1.5, z - 0.008, bx + 0.008, 1.62, z + 0.008);
    lathe(brass, bx, 1.52 - 0.26 * big, z, [[0.145, 0], [0.135, 0.03], [0.1, 0.09], [0.085, 0.17], [0.05, 0.23], [0, 0.26]].map(([r, h]) => [r! * big, h! * big]), 14);
  }
  for (const [b, m] of [[wood, mats.surface('wood', { tint: 0xa8693f, roughness: 0.7 })], [brass, mats.plain(0xd9a441, { roughness: 0.25, metalness: 0.95 })]] as const) {
    const mesh = new THREE.Mesh(b.build(), m);
    mesh.castShadow = mesh.receiveShadow = true;
    g.add(mesh);
  }
  return g;
}
