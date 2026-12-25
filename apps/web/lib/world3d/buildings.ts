import * as THREE from 'three';
import { DOOR_H, DoorGap, PLINTH, STOREY, buildFacade, hipRoof, parapet, sheetRoof } from './facade';
import { MeshBuilder, Pt, hash2, offsetRing, openRing, signedArea } from './geometry';
import { Materials } from './materials';
import type { ParkedBike } from './vehicles';
import type { SceneDoor, SceneFeature } from './types';

export { STOREY };

// Wall and roof colours per roof style (no roof texture: sheet metal) from the generator (a sandstone, b red tile, c dark, d white, e blue sheet).
const CAMPUS_STYLE: Record<string, { wall: number; band: number; roof: number; roofTex: string | null }> = {
  a: { wall: 0xe2cfa6, band: 0x9a5a3c, roof: 0xcbb78d, roofTex: 'concrete' },
  b: { wall: 0xefe2c6, band: 0x8f4634, roof: 0xff8f6b, roofTex: 'rooftiles' },
  c: { wall: 0xddd6c4, band: 0x7d4a3a, roof: 0x8a8d8f, roofTex: 'concrete' },
  d: { wall: 0xf4efe2, band: 0x93503a, roof: 0xe4e0d6, roofTex: 'concrete' },
  e: { wall: 0xf0ebde, band: 0x7f8b99, roof: 0x526ea6, roofTex: null },
};
// Painted house fronts of an Indian town.
const HOUSE_WALLS = [0xf1e3c8, 0xe9c7b0, 0xcfe0d8, 0xf3d9a4, 0xd7dbe8, 0xf0efe9, 0xe6b8a8, 0xc9dcc0, 0xf5e6b8, 0xd9c7e0];

export interface BuiltBuilding {
  group: THREE.Group;
  /** footprint bounds, for quick rejection when testing what hides the player */
  box: THREE.Box3;
}

/**
 * One building: its facade (facade.ts), an overhanging roof slab with a parapet and water tanks or
 * a tiled roof, and (for named buildings) a cut doorway where the map's door tiles are.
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

  const roof = new MeshBuilder();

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
  const opening: DoorGap | null = door && wallZ !== null ? { x0: door.x + 0.08, x1: door.x + 1.92, z0: wallZ - 0.45, z1: wallZ + 0.45 } : null;

  const front = f.house && !door ? houseDoorAt(ring, seed) : null;
  const { walls, reveals, trim, frames, glass, dark, pipes } = buildFacade(ring, holes, { floors, house: !!f.house, seed, opening, clear: front ?? undefined });
  walls.join(reveals);

  // roof: tiled and sloping where the outline allows, else an overhanging slab with a low wall round it
  const top = height + 0.13;
  const sloping = style.roofTex === 'rooftiles' && !holes.length && hipRoof(roof, trim, ring, height + 0.07, 0.3)
    || style.roofTex === null && !holes.length && sheetRoof(roof, trim, ring, height + 0.05, 0.25);
  if (!sloping) {
    const over = f.house ? 0.1 : 0.18;
    const slabRing = offsetRing(ring, over);
    const slabHoles = holes.map((h) => offsetRing(h, -over)); // the slab overhangs into courtyards too
    roof.cap(slabRing, slabHoles, top, 2.5);
    for (const r of [slabRing, ...slabHoles]) r.forEach((a, i) => { const b = r[(i + 1) % r.length]!; trim.wall(a[0], a[1], b[0], b[1], height - 0.02, top, 3); });
    parapet(walls, trim, ring, holes, top, f.house ? 0.24 : 0.3);
  }

  // rooftop clutter on the larger roofs: black water tanks on stands and a stair-head room
  const area = Math.abs(signedArea(ring));
  if (area > 14 && !sloping) {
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
  add(roof, style.roofTex === null ? sheetMetal(mats, style.roof) : mats.surface(style.roofTex, { tint: style.roof, roughness: 0.9 }));
  add(dark, mats.plain(0x16181a, { roughness: 0.55 }));
  add(pipes, mats.plain(f.house ? 0x8d8f90 : 0xd9d2c2, { roughness: 0.5 }));

  if (door) group.add(entrance(door, wallZ ?? door.y + 2, f.n ?? '', mats, style.wall, style.band));
  else if (front) houseDoor(group, front, mats, seed);

  const box = new THREE.Box3().setFromObject(group);
  return { group, box };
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

const sheetMetal = (mats: Materials, colour: number) => mats.plain(colour, { roughness: 0.42, metalness: 0.25 });

/** A shed for two-wheelers: a low sheet roof on posts, open all round, and what is parked in it. */
export function buildShelter(f: SceneFeature, mats: Materials): (BuiltBuilding & { bikes: ParkedBike[] }) | null {
  let ring = openRing(f.p);
  if (ring.length < 3) return null;
  if (signedArea(ring) > 0) ring = ring.slice().reverse();
  const EAVE = 1.3, roof = new MeshBuilder(), under = new MeshBuilder(), posts = new MeshBuilder();
  if (!sheetRoof(roof, under, ring, EAVE, 0.12)) {
    const r = offsetRing(ring, 0.12);
    roof.cap(r, [], EAVE + 0.05, 2.5);
    r.forEach((a, i) => { const b = r[(i + 1) % r.length]!; under.wall(a[0], a[1], b[0], b[1], EAVE - 0.05, EAVE + 0.05, 3); });
  }
  const side = (i: number) => { const a = ring[i]!, b = ring[(i + 1) % ring.length]!; return { a, b, long: Math.hypot(b[0] - a[0], b[1] - a[1]) }; };
  const inner = offsetRing(ring, -0.08);
  inner.forEach((a, i) => { // a post at each corner and every couple of tiles between
    const b = inner[(i + 1) % inner.length]!, n = Math.max(1, Math.round(side(i).long / 2.2));
    for (let k = 0; k < n; k++) { const x = a[0] + (b[0] - a[0]) * k / n, z = a[1] + (b[1] - a[1]) * k / n; posts.box(x - 0.03, 0, z - 0.03, x + 0.03, EAVE, z + 0.03); }
  });
  const group = new THREE.Group();
  for (const [b, m] of [[roof, sheetMetal(mats, f.style === 'e' ? CAMPUS_STYLE.e!.roof : 0x6d6a66)], [under, mats.plain(0x7f8b99, { roughness: 0.8 })], [posts, mats.plain(0x6a7078, { roughness: 0.5, metalness: 0.6 })]] as const) {
    const mesh = new THREE.Mesh(b.build(), m);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  // one row down the middle, side by side across the shed
  const bikes: ParkedBike[] = [];
  if (ring.length === 4) {
    const i = side(0).long >= side(1).long ? 0 : 1, one = side(i), two = side(i + 2), seed = Math.round(ring[0]![0] * 31 + ring[0]![1] * 17);
    const from: Pt = [(one.a[0] + two.b[0]) / 2, (one.a[1] + two.b[1]) / 2], to: Pt = [(one.b[0] + two.a[0]) / 2, (one.b[1] + two.a[1]) / 2];
    const n = Math.floor((one.long - 0.5) / 0.55), turn = -Math.atan2(to[1] - from[1], to[0] - from[0]);
    for (let k = 0; k < n; k++) {
      if (hash2(seed, 60 + k) < 0.12) continue; // a gap here and there
      const t = (k + 0.5) / n;
      bikes.push({ x: from[0] + (to[0] - from[0]) * t, z: from[1] + (to[1] - from[1]) * t, turn: turn + (hash2(seed, 90 + k) - 0.5) * 0.16, colour: [0x1d1f22, 0x7b1e1e, 0x23405e][Math.floor(hash2(seed, 120 + k) * 3)]! });
    }
  }
  return { group, box: new THREE.Box3().setFromObject(group), bikes };
}

/** Where a house has its door: near the middle of its south-most wall. */
function houseDoorAt(ring: Pt[], seed: number) {
  let best: [Pt, Pt] | null = null;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    if (Math.abs(a[1] - b[1]) > 0.01 || Math.abs(a[0] - b[0]) < 1) continue;
    if (!best || a[1] > best[0][1]) best = [a, b];
  }
  return best && { x: (best[0][0] + best[1][0]) / 2 + (hash2(seed, 41) - 0.5) * 0.3, z: best[0][1] };
}

/** A small painted door standing just proud of the wall. */
function houseDoor(group: THREE.Group, at: { x: number; z: number }, mats: Materials, seed: number) {
  const cx = at.x, z = at.z + 0.045;
  const m = new MeshBuilder();
  m.bevelBox(cx - 0.24, 0, at.z - 0.02, cx + 0.24, 0.98, z, 0.01);
  for (const [y0, y1] of [[0.12, 0.44], [0.54, 0.88]] as const) for (const s of [-1, 1]) m.bevelBox(cx + s * 0.11 - 0.075, y0, z - 0.02, cx + s * 0.11 + 0.075, y1, z + 0.012, 0.012);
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
    for (const [y0, y1] of [[0.1, 0.5], [0.76, 1.14]] as const) wood.bevelBox(a + 0.08, y0, dz - 0.02, b - 0.08, y1, dz + 0.025, 0.02); // raised panels
  }
  brass.box(mid - 0.09, 0.56, dz, mid - 0.05, 0.7, dz + 0.03);
  brass.box(mid + 0.05, 0.56, dz, mid + 0.09, 0.7, dz + 0.03);
  // canopy on two columns, over a paved landing
  const cz0 = wallZ - 0.04, cz1 = wallZ + 1.2;
  conc.cap([[x0, zBack], [x1, zBack], [x1, zFront], [x0, zFront]], [], 0.03, 2);
  conc.bevelBox(x0 - 0.35, DOOR_H + 0.02, cz0, x1 + 0.35, DOOR_H + 0.15, cz1, 0.02, 3);
  for (const cx of [x0 - 0.22, x1 + 0.22]) { // columns, with a foot and a head
    conc.bevelBox(cx - 0.08, 0, cz1 - 0.29, cx + 0.08, DOOR_H + 0.02, cz1 - 0.13, 0.025, 3);
    conc.bevelBox(cx - 0.105, 0, cz1 - 0.315, cx + 0.105, 0.14, cz1 - 0.105, 0.015, 3);
    conc.bevelBox(cx - 0.105, DOOR_H - 0.07, cz1 - 0.315, cx + 0.105, DOOR_H + 0.02, cz1 - 0.105, 0.015, 3);
  }
  const add = (b: MeshBuilder, m: THREE.Material, cast = true) => {
    const mesh = new THREE.Mesh(b.build(), m);
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    g.add(mesh);
  };
  add(inner, mats.plain(new THREE.Color(wallTint).multiplyScalar(0.55).getHex(), { roughness: 0.95 }), false);
  add(wood, mats.surface('wood', { tint: 0xd9a070, roughness: 0.6 }), false);
  add(brass, mats.plain(0xc9a24a, { roughness: 0.3, metalness: 1 }), false);
  add(conc, mats.surface('concrete', { tint: 0xf0ece2, roughness: 0.9 }));
  // name board standing on the canopy's front edge
  if (name) {
    const w = Math.min(3.4, Math.max(1.9, name.length * 0.17 + 0.5)), h = 0.42;
    const board = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mats.sign(signTexture(name.toUpperCase(), w / h)));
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
