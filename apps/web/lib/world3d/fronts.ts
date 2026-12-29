import * as THREE from 'three';
import { MeshBuilder, Pt } from './geometry';
import { Materials } from './materials';
import { signTexture } from './signs';

// The parts that make the college's own buildings recognisable: the glass entrance of the Main
// Building, the red porch and domed tower of the CS/IT Block, the grey tower of its annexe.

export const COLLEGE_HINDI = 'शासकीय इंजीनियरिंग महाविद्यालय बिलासपुर (छ.ग.)';
const RED = 0xa03a30;

/** Heights along the line x = `x` (or z = `x` with `across`) where it meets a ring, in rising order. */
export function crossings(ring: Pt[], x: number, across = false): number[] {
  const [u, v] = across ? [1, 0] : [0, 1], out: number[] = [];
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    if ((a[u]! > x) !== (b[u]! > x)) out.push(a[v]! + ((x - a[u]!) / (b[u]! - a[u]!)) * (b[v]! - a[v]!));
  });
  return out.sort((p, q) => p - q);
}

const mesh = (g: THREE.Group, b: MeshBuilder, m: THREE.Material, cast = true) => {
  if (b.empty) return;
  const it = new THREE.Mesh(b.build(), m);
  it.castShadow = cast; it.receiveShadow = true;
  g.add(it);
};

/** A lettered board; `turn` as a rotation about the vertical (0 faces south). */
export function lettering(text: string, w: number, h: number, at: [number, number, number], turn: number, mats: Materials, bg: string, fg: string) {
  const it = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mats.sign(signTexture(text, w / h, bg, fg, false)));
  it.position.set(...at);
  it.rotation.y = turn;
  it.userData.text = text;
  return it;
}

let emblem: THREE.CanvasTexture | null = null;
export const releaseEmblem = () => emblem?.dispose();
/** The college's emblem in red line on white: a gear, and in it a pen over a set square. */
export function emblemTexture() {
  if (emblem) return emblem;
  const c = document.createElement('canvas'), n = 256;
  c.width = c.height = n;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f3eee4'; g.fillRect(0, 0, n, n);
  g.strokeStyle = g.fillStyle = '#b3362c'; g.lineWidth = 4; g.lineJoin = 'round';
  g.beginPath();
  for (let i = 0; i < 64; i++) { const t = (i / 64) * Math.PI * 2, r = i % 4 < 2 ? 112 : 98; g[i ? 'lineTo' : 'moveTo'](128 + Math.cos(t) * r, 122 + Math.sin(t) * r); }
  g.closePath(); g.stroke();
  g.beginPath(); g.moveTo(74, 150); g.lineTo(182, 150); g.lineTo(96, 116); g.closePath(); g.stroke();
  g.beginPath(); g.moveTo(121, 142); g.lineTo(121, 76); g.lineTo(128, 56); g.lineTo(135, 76); g.lineTo(135, 142); g.stroke();
  g.textAlign = 'center'; g.textBaseline = 'middle';
  const word = 'GOVERNMENT ENGINEERING COLLEGE';
  g.font = '700 17px system-ui, sans-serif';
  [...word].forEach((ch, i) => { g.save(); g.translate(128, 122); g.rotate((i - (word.length - 1) / 2) * 0.142); g.fillText(ch, 0, -82); g.restore(); });
  g.fillText('BILASPUR (C.G.)', 128, 178);
  emblem = new THREE.CanvasTexture(c);
  emblem.colorSpace = THREE.SRGBColorSpace;
  return emblem;
}

export const FRONT_HALF = 1.35;
/** The Main Building's entrance in its west wall (its face at `x`, its middle at `zc`): glass the height of the building in a red frame over a lettered porch slab. */
export function glassFront(x: number, zc: number, height: number, mats: Materials): THREE.Group {
  const g = new THREE.Group(), red = new MeshBuilder(), glass = new MeshBuilder(), white = new MeshBuilder(), dark = new MeshBuilder(), bars = new MeshBuilder();
  const z0 = zc - FRONT_HALF, z1 = zc + FRONT_HALF, face = x - 0.28, back = x + 0.05, top = height + 0.5, slab = 1.36, sill = 1.64;
  for (const [a, b] of [[z0, z0 + 0.22], [z1 - 0.22, z1]] as const) red.bevelBox(face, 0, a, back, top, b, 0.015, 2);
  red.bevelBox(face, top - 0.2, z0, back, top, z1, 0.015, 2);
  red.bevelBox(face + 0.03, 0, zc - 0.07, back, slab, zc + 0.07, 0.01, 2);
  const pane = face + 0.09, west = (to: MeshBuilder, a: number, b: number, y0: number, y1: number, at: number) => to.wall(at, a, at, b, y0, y1, 1);
  west(glass, z0 + 0.2, z1 - 0.2, sill, top - 0.18, pane);
  dark.box(pane + 0.01, sill, z0 + 0.1, back, top - 0.1, z1 - 0.1);
  for (let i = 1; i < 8; i++) { const z = z0 + 0.22 + (z1 - z0 - 0.44) * i / 8; bars.box(pane - 0.02, sill, z - 0.011, pane, top - 0.2, z + 0.011); }
  const rows = Math.max(3, Math.round((top - sill) / 0.36));
  for (let i = 1; i < rows; i++) { const y = sill + (top - 0.2 - sill) * i / rows; bars.box(pane - 0.022, y - 0.011, z0 + 0.22, pane, y + 0.011, z1 - 0.22); }
  // the porch slab with the college's name along its front
  red.bevelBox(x - 1.45, slab, z0 - 0.4, back, sill, z1 + 0.15, 0.015, 2);
  g.add(lettering(COLLEGE_HINDI, FRONT_HALF * 2 + 0.45, 0.25, [x - 1.456, slab + 0.14, zc - 0.125], -Math.PI / 2, mats, '#a03a30', '#f6ead8'));
  // under it the emblem on a white wall, and the doorway with one leaf of its lattice gate standing open
  white.box(face + 0.06, 0, z0 + 0.2, back, slab, zc - 0.05, 2);
  const badge = new THREE.Mesh(new THREE.PlaneGeometry(0.98, 0.98), mats.sign(emblemTexture()));
  badge.position.set(face + 0.054, 0.7, (z0 + 0.2 + zc - 0.05) / 2); badge.rotation.y = -Math.PI / 2;
  g.add(badge);
  west(dark, zc + 0.05, z1 - 0.2, 0.02, slab, x - 0.03);
  const gz0 = zc + 0.6, gz1 = z1 - 0.23, gx = face + 0.05;
  for (const z of [gz0, (gz0 + gz1) / 2, gz1]) bars.box(gx, 0.04, z - 0.012, gx + 0.02, 1.28, z + 0.012);
  for (let y = 0.05; y < 1.3; y += 0.205) bars.box(gx, y, gz0, gx + 0.02, y + 0.02, gz1);
  mesh(g, red, mats.plain(RED, { roughness: 0.75 }));
  mesh(g, glass, mats.plain(0x27303a, { roughness: 0.08, metalness: 0.55 }), false);
  mesh(g, dark, mats.plain(0x1b1c1e, { roughness: 0.8 }), false);
  mesh(g, white, mats.surface('plaster', { tint: 0xf3eee4, roughness: 0.9 }));
  mesh(g, bars, mats.plain(0xd9d6cf, { roughness: 0.5, metalness: 0.3 }), false);
  return g;
}

export const PORCH_HALF = 3.2;
const PORCH_DEEP = 2.3;
/** Where a wall within `half` of xc stands furthest south, near a door's own wall at wallZ (which may be set back). */
export function outermost(ring: Pt[], xc: number, wallZ: number, half: number): number {
  const near = (z: number) => z >= wallZ && z < wallZ + 2.5;
  return Math.max(wallZ, ...ring.filter((p) => Math.abs(p[0] - xc) < half && near(p[1])).map((p) => p[1]), ...[-half, half].flatMap((d) => crossings(ring, xc + d).filter(near)));
}

/**
 * The wide red porch over a south door in the wall at `backZ`, standing before the walls beside it
 * (`wallZ`, further out where the door is set back); `gap` is the doorway. Its name board is on the front.
 */
export function redPorch(xc: number, wallZ: number, backZ: number, ring: Pt[], gap: [number, number], name: string, mats: Materials): THREE.Group {
  const g = new THREE.Group(), red = new MeshBuilder(), blue = new MeshBuilder();
  const x0 = xc - PORCH_HALF, x1 = xc + PORCH_HALF, z1 = Math.max(backZ + PORCH_DEEP, wallZ + 1.1);
  red.bevelBox(x0, 1.56, backZ - 0.05, x1, 1.92, z1, 0.02, 2);
  for (const x of [x0 + 0.2, x1 - 0.2]) for (const z of [wallZ + 0.2, z1 - 0.25]) red.bevelBox(x - 0.13, 0, z - 0.13, x + 0.13, 1.57, z + 0.13, 0.015, 2);
  // the wall under it is painted, back into the recess and round its corners
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!, len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 0.05 || Math.min(a[1], b[1]) < backZ - 0.6 || Math.max(a[1], b[1]) > wallZ + 0.1) return;
    const nx = -(b[1] - a[1]) / len * 0.04, nz = (b[0] - a[0]) / len * 0.04, along = (x: number) => (Math.abs(b[0] - a[0]) < 0.05 ? 0 : (x - a[0]) / (b[0] - a[0]));
    const paint = (lo: number, hi: number) => {
      const t = [along(lo), along(hi)].sort((p, q) => p - q).map((v) => Math.min(1, Math.max(0, v))) as [number, number];
      if (t[1] - t[0] > 0.01) blue.wall(a[0] + (b[0] - a[0]) * t[0] + nx, a[1] + (b[1] - a[1]) * t[0] + nz, a[0] + (b[0] - a[0]) * t[1] + nx, a[1] + (b[1] - a[1]) * t[1] + nz, 0.02, 1.57, 2);
    };
    if (Math.abs(b[0] - a[0]) < 0.3) { if (a[0] > x0 && a[0] < x1) blue.wall(a[0] + nx, a[1] + nz, b[0] + nx, b[1] + nz, 0.02, 1.57, 2); return; }
    paint(x0 + 0.05, gap[0]); paint(gap[1], x1 - 0.05);
  });
  const v = (x: number, z: number) => new THREE.Vector3(x, 1.553, z);
  blue.quad(v(x0 + 0.05, backZ), v(x1 - 0.05, backZ), v(x1 - 0.05, z1 - 0.05), v(x0 + 0.05, z1 - 0.05), [0, 0, 1, 1]); // its ceiling
  mesh(g, red, mats.plain(RED, { roughness: 0.75 }));
  mesh(g, blue, mats.plain(0x2f8d9c, { roughness: 0.85 }), false);
  if (name) g.add(lettering(name.toUpperCase(), Math.min(3.4, name.length * 0.2 + 0.6), 0.27, [xc, 1.74, z1 + 0.006], 0, mats, '#a03a30', '#fbf3e4'));
  return g;
}

/** A low tower on the roof behind the porch: a row of small windows under a wide flat roof, and a dome. */
export function domeTower(xc: number, wallZ: number, rings: Pt[][], roof: number, wall: number, mats: Materials): THREE.Group | null {
  // it stands on the building: as deep as the wing is there
  let deep = 2.6;
  for (const x of [xc - 2.1, xc, xc + 2.1]) {
    const zs = rings.flatMap((r) => crossings(r, x)).filter((z) => z < wallZ - 0.3);
    if (!zs.length) return null;
    deep = Math.min(deep, wallZ - Math.max(...zs) - 0.2);
  }
  if (deep < 0.8) return null;
  const g = new THREE.Group(), walls = new MeshBuilder(), dark = new MeshBuilder(), edge = new MeshBuilder(), cap = new MeshBuilder();
  const x0 = xc - 2.1, x1 = xc + 2.1, z1 = wallZ - 0.12, z0 = z1 - deep, top = roof + 1.05;
  walls.box(x0, roof - 0.05, z0, x1, top, z1, 3);
  for (let i = 0; i < 7; i++) { const x = x0 + 0.42 + (i * (x1 - x0 - 0.84)) / 6; dark.box(x - 0.13, roof + 0.4, z1 - 0.02, x + 0.13, roof + 0.76, z1 + 0.012); }
  edge.bevelBox(x0 - 0.42, top, z0 - 0.2, x1 + 0.42, top + 0.13, z1 + 0.42, 0.015, 2);
  cap.box(x0 - 0.36, top + 0.12, z0 - 0.14, x1 + 0.36, top + 0.15, z1 + 0.36, 2);
  const dome = new THREE.SphereGeometry(1.05, 24, 8, 0, Math.PI * 2, 0, Math.PI / 2);
  cap.add(dome, new THREE.Matrix4().makeScale(1, 0.8, Math.min(1, deep / 2)).setPosition(xc, top + 0.14, (z0 + z1) / 2));
  dome.dispose();
  mesh(g, walls, mats.surface('paint', { tint: wall, bright: 1.45, roughness: 0.92, normalScale: 0.6, weather: 'wall' }));
  mesh(g, dark, mats.plain(0x23262a, { roughness: 0.3 }), false);
  mesh(g, edge, mats.plain(RED, { roughness: 0.8 }));
  mesh(g, cap, mats.surface('concrete', { tint: 0xe9e5da, roughness: 0.9 }));
  return g;
}

/** The weathered grey tower standing at the east end of the grid, higher than the roof. */
export function endTower(ring: Pt[], height: number, mats: Materials): THREE.Group | null {
  const east = Math.max(...ring.map((p) => p[0])), x1 = east - 0.6, x0 = x1 - 1.35, zs = crossings(ring, (x0 + x1) / 2);
  if (zs.length < 2 || zs[zs.length - 1]! - zs[0]! < 2 || x0 - Math.min(...ring.map((p) => p[0])) < 3) return null;
  const g = new THREE.Group(), b = new MeshBuilder(), south = zs[zs.length - 1]!;
  const face = south + 0.4; // proud of the grid beside it
  b.box(x0, 0, south - 1.6, x1, height + 1.2, face, 3);
  b.box(x0 - 0.06, height + 1.2, south - 1.66, x1 + 0.06, height + 1.28, face + 0.06, 3);
  mesh(g, b, mats.surface('concrete', { tint: 0xa9a49a, roughness: 0.95 }));
  return g;
}
