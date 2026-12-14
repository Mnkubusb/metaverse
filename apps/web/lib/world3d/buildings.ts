import * as THREE from 'three';
import { MeshBuilder, Pt, hash2, offsetRing, openRing, signedArea } from './geometry';
import { Materials } from './materials';
import type { SceneDoor, SceneFeature } from './types';

export const STOREY = 1.25;   // tiles per floor
const PLINTH = 0.16;
const DOOR_H = 1.5;

// Wall and roof colours per roof style from the generator (a sandstone, b red tile, c dark, d white).
const CAMPUS_STYLE: Record<string, { wall: number; band: number; roof: number; roofTex: string }> = {
  a: { wall: 0xe2cfa6, band: 0x9a5a3c, roof: 0xcbb78d, roofTex: 'concrete' },
  b: { wall: 0xefe2c6, band: 0x8f4634, roof: 0xff8f6b, roofTex: 'rooftiles' },
  c: { wall: 0xddd6c4, band: 0x7d4a3a, roof: 0x8a8d8f, roofTex: 'concrete' },
  d: { wall: 0xf4efe2, band: 0x93503a, roof: 0xe4e0d6, roofTex: 'concrete' },
};
// Painted house fronts of an Indian town.
const HOUSE_WALLS = [0xf1e3c8, 0xe9c7b0, 0xcfe0d8, 0xf3d9a4, 0xd7dbe8, 0xf0efe9, 0xe6b8a8, 0xc9dcc0, 0xf5e6b8, 0xd9c7e0];

interface Opening { x0: number; x1: number; z0: number; z1: number }

/** Parameter range of segment a->b that lies inside the rectangle, or null. */
function clipToRect(a: Pt, b: Pt, r: Opening): [number, number] | null {
  let t0 = 0, t1 = 1;
  const d = [b[0] - a[0], b[1] - a[1]];
  const checks: [number, number][] = [
    [-d[0]!, a[0] - r.x0], [d[0]!, r.x1 - a[0]], [-d[1]!, a[1] - r.z0], [d[1]!, r.z1 - a[1]],
  ];
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-9) { if (q < 0) return null; continue; }
    const t = q / p;
    if (p < 0) { if (t > t1) return null; if (t > t0) t0 = t; } else { if (t < t0) return null; if (t < t1) t1 = t; }
  }
  return t1 - t0 > 1e-4 ? [t0, t1] : null;
}

export interface BuiltBuilding {
  group: THREE.Group;
  /** footprint bounds, for quick rejection when testing what hides the player */
  box: THREE.Box3;
}

/**
 * One building: plastered walls with a painted plinth and floor bands, rows of framed windows
 * with sunshades, an overhanging roof slab with water tanks, and (for named buildings) a cut
 * doorway where the map's door tiles are.
 */
export function buildBuilding(f: SceneFeature, mats: Materials, door: SceneDoor | undefined): BuiltBuilding | null {
  let ring = openRing(f.p);
  if (ring.length < 3) return null;
  // walls face the right-hand side of travel: outer ring must run with negative signed area
  if (signedArea(ring) > 0) ring = ring.slice().reverse();
  const holes = (f.holes ?? []).map((h) => {
    const r = openRing(h);
    return signedArea(r) < 0 ? r.slice().reverse() : r;
  }).filter((h) => h.length >= 3);

  const floors = Math.max(1, f.floors ?? 1);
  const height = PLINTH + floors * STOREY;
  const seed = Math.round(ring[0]![0] * 31 + ring[0]![1] * 17);
  const style = f.house
    ? { wall: HOUSE_WALLS[Math.floor(hash2(seed, 7) * HOUSE_WALLS.length)]!, band: hash2(seed, 9) < 0.5 ? 0x8a5a44 : 0x6d7f8a,
        roof: hash2(seed, 3) < 0.25 ? 0xff9a78 : 0xd8d4c8, roofTex: hash2(seed, 3) < 0.25 ? 'rooftiles' : 'concrete' }
    : CAMPUS_STYLE[f.style ?? 'd'] ?? CAMPUS_STYLE.d!;

  const walls = new MeshBuilder(), trim = new MeshBuilder(), frames = new MeshBuilder(), glass = new MeshBuilder();
  const roof = new MeshBuilder(), dark = new MeshBuilder();

  // where the south wall actually runs at the door (outlines don't follow the tile grid exactly)
  let wallZ: number | null = null;
  if (door) {
    const mx = door.x + 1;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
      if ((a[0] - mx) * (b[0] - mx) > 0 || Math.abs(a[0] - b[0]) < 1e-6) continue;
      const z = a[1] + ((mx - a[0]) / (b[0] - a[0])) * (b[1] - a[1]);
      if (z > door.y - 1.5 && z < door.y + 3.5 && (wallZ === null || z > wallZ)) wallZ = z;
    }
  }
  const opening: Opening | null = door && wallZ !== null ? { x0: door.x + 0.08, x1: door.x + 1.92, z0: wallZ - 0.45, z1: wallZ + 0.45 } : null;

  const edgeWalls = (r: Pt[], outer: boolean) => {
    let run = 0;
    for (let i = 0; i < r.length; i++) {
      const a = r[i]!, b = r[(i + 1) % r.length]!;
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 1e-3) continue;
      const ux = (b[0] - a[0]) / len, uz = (b[1] - a[1]) / len;
      const nx = -uz, nz = ux; // outward
      const at = (t: number, off = 0): Pt => [a[0] + ux * len * t + nx * off, a[1] + uz * len * t + nz * off];
      const span = (t0: number, t1: number, y0: number, y1: number, target: MeshBuilder, off = 0, scale = 3) => {
        const p = at(t0, off), q = at(t1, off);
        target.wall(p[0], p[1], q[0], q[1], y0, y1, scale, run + len * t0);
      };

      const cut = outer && opening ? clipToRect(a, b, opening) : null;
      const parts: [number, number, number][] = cut
        ? [[0, cut[0], 0], [cut[0], cut[1], DOOR_H], [cut[1], 1, 0]]
        : [[0, 1, 0]];
      for (const [t0, t1, base] of parts) {
        if (t1 - t0 < 1e-4) continue;
        span(t0, t1, Math.max(base, PLINTH), height, walls);
        if (base < PLINTH) span(t0, t1, 0, PLINTH + 0.02, trim, 0.025);
      }
      // floor bands and the roof-line band
      for (let fl = 1; fl <= floors; fl++) {
        const y = PLINTH + fl * STOREY;
        span(0, 1, y - 0.07, y + (fl === floors ? 0 : 0.05), trim, 0.02);
      }

      // windows: evenly spaced along the edge, one row per floor
      const count = Math.floor((len - 0.5) / (f.house ? 1.3 : 1.15));
      if (count >= 1) {
        const ww = 0.52, wh = 0.62;
        for (let fl = 0; fl < floors; fl++) {
          const sill = PLINTH + fl * STOREY + 0.42;
          let any = false;
          for (let k = 0; k < count; k++) {
            const tc = (k + 0.5) / count;
            const t0 = tc - ww / 2 / len, t1 = tc + ww / 2 / len;
            if (cut && fl === 0 && t1 > cut[0] - 0.02 && t0 < cut[1] + 0.02) continue;
            any = true;
            span(t0 - 0.05 / len, t1 + 0.05 / len, sill - 0.05, sill + wh + 0.05, frames, 0.012, 1);
            span(t0, t1, sill, sill + wh, glass, 0.024, 1);
            // mullion and transom
            span(tc - 0.012 / len, tc + 0.012 / len, sill, sill + wh, frames, 0.03, 1);
            span(t0, t1, sill + wh * 0.62, sill + wh * 0.62 + 0.025, frames, 0.03, 1);
            // sill
            const s0 = at(t0 - 0.07 / len, 0), s1 = at(t1 + 0.07 / len, 0);
            slab(trim, s0, s1, nx, nz, 0.07, sill - 0.09, sill - 0.05);
          }
          // one long sunshade (chajja) over the row
          if (any && !f.house) slab(trim, at(0.02), at(0.98), nx, nz, 0.2, sill + wh + 0.09, sill + wh + 0.14);
        }
      }
      run += len;
    }
  };
  edgeWalls(ring, true);
  holes.forEach((h) => edgeWalls(h, false));

  // roof: an overhanging slab, with a parapet-height rim
  const over = f.house ? 0.1 : 0.18;
  const slabRing = offsetRing(ring, over);
  const slabHoles = holes.map((h) => offsetRing(h, -over)); // the slab overhangs into courtyards too
  const top = height + 0.13;
  roof.cap(slabRing, slabHoles, top, 2.5);
  const rim = (r: Pt[]) => {
    for (let i = 0; i < r.length; i++) {
      const a = r[i]!, b = r[(i + 1) % r.length]!;
      trim.wall(a[0], a[1], b[0], b[1], height - 0.02, top, 3);
    }
  };
  rim(slabRing);
  slabHoles.forEach(rim);

  // rooftop clutter on the larger roofs: black water tanks on stands and a stair-head room
  const area = Math.abs(signedArea(ring));
  if (area > 14) {
    const contour = ring.map(([x, z]) => new THREE.Vector2(x, z));
    const hs = holes.map((h) => h.map(([x, z]) => new THREE.Vector2(x, z)));
    const all = [...ring, ...holes.flat()];
    const tris = THREE.ShapeUtils.triangulateShape(contour, hs)
      .map((t) => [all[t[0]!]!, all[t[1]!]!, all[t[2]!]!] as [Pt, Pt, Pt])
      .filter(([a, b, c]) => Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) > 6);
    const n = f.house ? (hash2(seed, 11) < 0.6 ? 1 : 0) : Math.min(4, Math.floor(area / 90) + 1);
    for (let k = 0; k < n && tris.length; k++) {
      const [a, b, c] = tris[Math.floor(hash2(seed, 20 + k) * tris.length)]!;
      const cx = (a[0] + b[0] + c[0]) / 3, cz = (a[1] + b[1] + c[1]) / 3;
      if (k === 0 && !f.house) {
        walls.box(cx - 0.7, top, cz - 0.6, cx + 0.7, top + 0.95, cz + 0.6, 3);
        roof.box(cx - 0.8, top + 0.95, cz - 0.7, cx + 0.8, top + 1.02, cz + 0.7, 2.5);
      } else {
        dark.box(cx - 0.3, top, cz - 0.3, cx + 0.3, top + 0.14, cz + 0.3);
        tank(dark, cx, top + 0.14, cz, 0.27, 0.42);
      }
    }
  }

  const group = new THREE.Group();
  const add = (b: MeshBuilder, m: THREE.Material, cast = true) => {
    if (b.empty) return;
    const mesh = new THREE.Mesh(b.build(), m);
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    group.add(mesh);
  };
  add(walls, mats.surface('plaster', { tint: style.wall, roughness: 0.92, normalScale: 0.6 }));
  add(trim, mats.plain(style.band, { roughness: 0.85 }));
  add(frames, mats.plain(f.house ? 0x5b4636 : 0xf3f1ea, { roughness: 0.7 }), false);
  add(glass, mats.glass(), false);
  add(roof, mats.surface(style.roofTex, { tint: style.roof, roughness: 0.9 }));
  add(dark, mats.plain(0x16181a, { roughness: 0.55 }));

  if (door) group.add(entrance(door, wallZ ?? door.y + 2, f.n ?? '', mats, style.wall, style.band));
  else if (f.house) houseDoor(group, ring, mats, seed);

  const box = new THREE.Box3().setFromObject(group);
  return { group, box };
}

/** A thin slab along a->b projecting `depth` outwards between heights y0..y1 (front and top faces). */
function slab(b: MeshBuilder, p: Pt, q: Pt, nx: number, nz: number, depth: number, y0: number, y1: number) {
  const fx0 = p[0] + nx * depth, fz0 = p[1] + nz * depth, fx1 = q[0] + nx * depth, fz1 = q[1] + nz * depth;
  b.wall(fx0, fz0, fx1, fz1, y0, y1);
  b.quad(new THREE.Vector3(fx0, y1, fz0), new THREE.Vector3(fx1, y1, fz1), new THREE.Vector3(q[0], y1, q[1]), new THREE.Vector3(p[0], y1, p[1]), [0, 0, 1, 1]);
}

function tank(b: MeshBuilder, cx: number, y: number, cz: number, r: number, h: number, segs = 10) {
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
    // travel clockwise seen from above so the faces point outwards
    const x0 = cx + Math.cos(a1) * r, z0 = cz + Math.sin(a1) * r, x1 = cx + Math.cos(a0) * r, z1 = cz + Math.sin(a0) * r;
    b.wall(x0, z0, x1, z1, y, y + h);
    b.tri(new THREE.Vector3(cx, y + h + 0.06, cz), new THREE.Vector3(x0, y + h, z0), new THREE.Vector3(x1, y + h, z1));
  }
}

/** A small painted door on the south-most wall of a house. */
function houseDoor(group: THREE.Group, ring: Pt[], mats: Materials, seed: number) {
  let best: [Pt, Pt] | null = null;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    if (Math.abs(a[1] - b[1]) > 0.01 || Math.abs(a[0] - b[0]) < 1) continue;
    if (!best || a[1] > best[0][1]) best = [a, b];
  }
  if (!best) return;
  const [a, b] = best;
  const cx = (a[0] + b[0]) / 2 + (hash2(seed, 41) - 0.5) * 0.3, z = a[1] + 0.02;
  const m = new MeshBuilder();
  m.quad(new THREE.Vector3(cx - 0.24, 0, z), new THREE.Vector3(cx + 0.24, 0, z), new THREE.Vector3(cx + 0.24, 0.98, z), new THREE.Vector3(cx - 0.24, 0.98, z), [0, 0, 1, 1]);
  const colours = [0x6b3f2a, 0x2f5d50, 0x34506b, 0x7a2f2f];
  const mesh = new THREE.Mesh(m.build(), mats.plain(colours[Math.floor(hash2(seed, 43) * colours.length)]!, { roughness: 0.6 }));
  mesh.receiveShadow = true;
  group.add(mesh);
}

const signCache = new Map<string, THREE.CanvasTexture>();
/** Frees the GPU copies of the name-board textures (they upload again when next drawn). */
export const releaseSignTextures = () => signCache.forEach((t) => t.dispose());
/** Painted name board: white capitals on the dark green of Indian institutional signage. */
export function signTexture(text: string, aspect: number, bg = '#1e6248', fg = '#fafaf6') {
  const key = `${text}|${aspect.toFixed(2)}|${bg}`;
  let tex = signCache.get(key);
  if (tex) return tex;
  const h = 128, w = Math.round(h * aspect);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d')!;
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(255,255,255,0.75)';
  g.lineWidth = 5;
  g.strokeRect(9, 9, w - 18, h - 18);
  g.fillStyle = fg;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  let size = 62;
  do { g.font = `700 ${size}px "Atkinson Hyperlegible", system-ui, sans-serif`; size -= 3; } while (g.measureText(text).width > w - 44 && size > 18);
  g.fillText(text, w / 2, h / 2 + 3);
  tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  signCache.set(key, tex);
  return tex;
}

/** The way in: a recessed vestibule behind the cut doorway, double doors, a canopy on columns and the name board. */
function entrance(door: SceneDoor, wallZ: number, name: string, mats: Materials, wallTint: number, band: number) {
  const g = new THREE.Group();
  const x0 = door.x + 0.08, x1 = door.x + 1.92, zBack = wallZ - 0.85, zFront = wallZ + 0.03;
  const inner = new MeshBuilder(), wood = new MeshBuilder(), conc = new MeshBuilder(), brass = new MeshBuilder();
  // vestibule: side walls facing in, lintel underside is never seen
  inner.wall(x0, zFront, x0, zBack, 0, DOOR_H);          // west wall, faces east
  inner.wall(x1, zBack, x1, zFront, 0, DOOR_H);          // east wall, faces west
  inner.wall(x0, zBack, x1, zBack, 0, DOOR_H);           // back wall, faces south
  // double doors with a transom
  const mid = (x0 + x1) / 2, dz = zBack + 0.02;
  for (const [a, b] of [[mid - 0.62, mid - 0.02], [mid + 0.02, mid + 0.62]] as const) {
    wood.quad(new THREE.Vector3(a, 0, dz), new THREE.Vector3(b, 0, dz), new THREE.Vector3(b, 1.22, dz), new THREE.Vector3(a, 1.22, dz), [0, 0, 0.6, 1.2]);
  }
  brass.box(mid - 0.09, 0.56, dz, mid - 0.05, 0.7, dz + 0.03);
  brass.box(mid + 0.05, 0.56, dz, mid + 0.09, 0.7, dz + 0.03);
  // canopy on two columns, over a paved landing
  const cz0 = wallZ - 0.04, cz1 = wallZ + 1.2;
  conc.cap([[x0, zBack], [x1, zBack], [x1, zFront], [x0, zFront]], [], 0.03, 2);
  conc.box(x0 - 0.35, DOOR_H + 0.02, cz0, x1 + 0.35, DOOR_H + 0.15, cz1, 3);
  for (const cx of [x0 - 0.22, x1 + 0.22]) conc.box(cx - 0.09, 0, cz1 - 0.3, cx + 0.09, DOOR_H + 0.02, cz1 - 0.12, 3);
  const add = (b: MeshBuilder, m: THREE.Material, cast = true) => {
    const mesh = new THREE.Mesh(b.build(), m);
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    g.add(mesh);
  };
  add(inner, mats.plain(new THREE.Color(wallTint).multiplyScalar(0.55).getHex(), { roughness: 0.95 }), false);
  add(wood, mats.surface('wood', { tint: 0xd9a070, roughness: 0.6 }), false);
  add(brass, mats.plain(0xc9a24a, { roughness: 0.3, metalness: 0.9 }), false);
  add(conc, mats.surface('concrete', { tint: 0xf0ece2, roughness: 0.9 }));
  // name board standing on the canopy's front edge
  if (name) {
    const w = Math.min(3.4, Math.max(1.9, name.length * 0.17 + 0.5)), h = 0.42;
    const board = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: signTexture(name.toUpperCase(), w / h), roughness: 0.6 }));
    board.position.set(mid, DOOR_H + 0.15 + h / 2 + 0.02, cz1 - 0.04);
    board.castShadow = true;
    g.add(board);
    const back = new THREE.Mesh(new THREE.BoxGeometry(w + 0.06, h + 0.06, 0.05), mats.plain(band, { roughness: 0.8 }));
    back.position.set(mid, DOOR_H + 0.15 + h / 2 + 0.02, cz1 - 0.075);
    back.castShadow = true;
    g.add(back);
  }
  return g;
}
