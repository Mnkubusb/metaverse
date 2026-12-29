import * as THREE from 'three';

export { hash2, noise2 } from './noise';

export type Pt = [number, number];

/** Tile coordinates (x right, y down the map) to world: X = x, Z = y, Y up. */

export function signedArea(pts: Pt[]) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i]!, [x1, y1] = pts[(i + 1) % pts.length]!;
    a += x0 * y1 - x1 * y0;
  }
  return a / 2;
}

/** Drops a repeated closing point and consecutive duplicates. */
export function openRing(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 1e-4) out.push(p);
  }
  if (out.length > 1) {
    const a = out[0]!, b = out[out.length - 1]!;
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-4) out.pop();
  }
  return out;
}

/** Polygon grown outwards by d (negative shrinks), mitred corners. Ring without the closing point. */
export function offsetRing(ring: Pt[], d: number): Pt[] {
  const n = ring.length;
  const sign = signedArea(ring) > 0 ? 1 : -1;
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = ring[(i + n - 1) % n]!, b = ring[i]!, c = ring[(i + 1) % n]!;
    const e1x = b[0] - a[0], e1y = b[1] - a[1], e2x = c[0] - b[0], e2y = c[1] - b[1];
    const l1 = Math.hypot(e1x, e1y) || 1, l2 = Math.hypot(e2x, e2y) || 1;
    // outward normals
    const n1x = (e1y / l1) * sign, n1y = (-e1x / l1) * sign;
    const n2x = (e2y / l2) * sign, n2y = (-e2x / l2) * sign;
    const mx = n1x + n2x, my = n1y + n2y;
    const k = d / Math.max(0.4, mx * n1x + my * n1y);
    out.push([b[0] + mx * k, b[1] + my * k]);
  }
  return out;
}

/** Collects flat (horizontal) triangles with world-space UVs; one mesh per ground material. */
export class FlatBuilder {
  private pos: number[] = [];
  private uv: number[] = [];
  /** ribbons: how far across each point is, -1 and 1 at the two edges and 0 down the middle (0 for other shapes) */
  private side: number[] = [];
  constructor(private y: number, private uvScale: number) {}

  private tri(a: Pt, b: Pt, c: Pt, sa = 0, sb = 0, sc = 0) {
    // wind so the normal points up (+Y)
    const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const order: [Pt, number][] = cross > 0 ? [[a, sa], [c, sc], [b, sb]] : [[a, sa], [b, sb], [c, sc]];
    for (const [p, s] of order) {
      this.pos.push(p[0], this.y, p[1]);
      this.uv.push(p[0] / this.uvScale, p[1] / this.uvScale);
      this.side.push(s);
    }
  }

  polygon(points: Pt[], holes: Pt[][] = []) {
    const ring = openRing(points);
    if (ring.length < 3) return;
    const contour = ring.map(([x, y]) => new THREE.Vector2(x, y));
    const holeVs = holes.map((h) => openRing(h).map(([x, y]) => new THREE.Vector2(x, y)));
    const all = [...ring, ...holes.flatMap((h) => openRing(h))];
    for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(contour, holeVs)) {
      this.tri(all[i!]!, all[j!]!, all[k!]!);
    }
  }

  /** `rim`: what its edge counts as across a ribbon (1 for a ribbon's round joint or end). */
  disc(cx: number, cy: number, r: number, segs = 14, rim = 0) {
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
      this.tri([cx, cy], [cx + Math.cos(a0) * r, cy + Math.sin(a0) * r], [cx + Math.cos(a1) * r, cy + Math.sin(a1) * r], 0, rim, rim);
    }
  }

  /** A stroked polyline with round joints and caps. */
  ribbon(points: Pt[], width: number, caps = true) {
    const r = width / 2;
    for (let i = 0; i + 1 < points.length; i++) {
      const a = points[i]!, b = points[i + 1]!;
      const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
      if (l < 1e-4) continue;
      const nx = (-dy / l) * r, ny = (dx / l) * r;
      const p0: Pt = [a[0] + nx, a[1] + ny], p1: Pt = [a[0] - nx, a[1] - ny];
      const p2: Pt = [b[0] - nx, b[1] - ny], p3: Pt = [b[0] + nx, b[1] + ny];
      this.tri(p0, p1, p2, 1, -1, -1);
      this.tri(p0, p2, p3, 1, -1, 1);
    }
    points.forEach((p, i) => {
      if (caps || (i > 0 && i < points.length - 1)) this.disc(p[0], p[1], r, 14, 1);
    });
  }

  rect(x0: number, y0: number, x1: number, y1: number) {
    this.tri([x0, y0], [x1, y0], [x1, y1]);
    this.tri([x0, y0], [x1, y1], [x0, y1]);
  }

  get empty() { return this.pos.length === 0; }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('side', new THREE.Float32BufferAttribute(this.side, 1));
    const normals = new Float32Array(this.pos.length);
    for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
    g.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    return g;
  }
}

/** Free-form triangle soup with normals and UVs, for walls and other built geometry. */
export class MeshBuilder {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];

  /** Quad a-b-c-d (counter-clockwise seen from the front), with UVs for its corners. */
  quad(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, uvs: [number, number, number, number]) {
    const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(d, a)).normalize();
    const [u0, v0, u1, v1] = uvs;
    const verts: [THREE.Vector3, number, number][] = [[a, u0, v0], [b, u1, v0], [c, u1, v1], [a, u0, v0], [c, u1, v1], [d, u0, v1]];
    for (const [p, u, v] of verts) {
      this.pos.push(p.x, p.y, p.z);
      this.nor.push(n.x, n.y, n.z);
      this.uv.push(u, v);
    }
  }

  /** One triangle, counter-clockwise seen from its front. */
  tri(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) {
    const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).normalize();
    for (const p of [a, b, c]) {
      this.pos.push(p.x, p.y, p.z);
      this.nor.push(n.x, n.y, n.z);
      this.uv.push(p.x, p.z);
    }
  }

  /** Vertical wall from (x0,z0) to (x1,z1) between heights y0..y1, facing the right-hand side of the direction of travel. */
  wall(x0: number, z0: number, x1: number, z1: number, y0: number, y1: number, uvScale = 1, uOffset = 0) {
    const len = Math.hypot(x1 - x0, z1 - z0);
    this.quad(
      new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y0, z1),
      new THREE.Vector3(x1, y1, z1), new THREE.Vector3(x0, y1, z0),
      [uOffset / uvScale, y0 / uvScale, (uOffset + len) / uvScale, y1 / uvScale],
    );
  }

  /** Axis-aligned box. */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, uvScale = 1) {
    const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    const s = uvScale;
    this.quad(v(x0, y0, z1), v(x1, y0, z1), v(x1, y1, z1), v(x0, y1, z1), [x0 / s, y0 / s, x1 / s, y1 / s]); // +Z
    this.quad(v(x1, y0, z0), v(x0, y0, z0), v(x0, y1, z0), v(x1, y1, z0), [x1 / s, y0 / s, x0 / s, y1 / s]); // -Z
    this.quad(v(x1, y0, z1), v(x1, y0, z0), v(x1, y1, z0), v(x1, y1, z1), [z1 / s, y0 / s, z0 / s, y1 / s]); // +X
    this.quad(v(x0, y0, z0), v(x0, y0, z1), v(x0, y1, z1), v(x0, y1, z0), [z0 / s, y0 / s, z1 / s, y1 / s]); // -X
    this.quad(v(x0, y1, z1), v(x1, y1, z1), v(x1, y1, z0), v(x0, y1, z0), [x0 / s, z1 / s, x1 / s, z0 / s]); // top
  }

  /** Horizontal polygon (with holes) at height y, facing up. */
  cap(points: Pt[], holes: Pt[][], y: number, uvScale = 1) {
    const ring = openRing(points);
    if (ring.length < 3) return;
    const hs = holes.map(openRing);
    const all = [...ring, ...hs.flat()];
    const tris = THREE.ShapeUtils.triangulateShape(
      ring.map(([x, z]) => new THREE.Vector2(x, z)), hs.map((h) => h.map(([x, z]) => new THREE.Vector2(x, z))));
    for (const t of tris) {
      const [a, b, c] = [all[t[0]!]!, all[t[1]!]!, all[t[2]!]!];
      const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      for (const p of cross > 0 ? [a, c, b] : [a, b, c]) {
        this.pos.push(p[0], y, p[1]);
        this.nor.push(0, 1, 0);
        this.uv.push(p[0] / uvScale, p[1] / uvScale);
      }
    }
  }

  /** A flat convex face turned to look away from `centre`; UVs lie along its two widest directions. */
  face(points: THREE.Vector3[], centre: THREE.Vector3, uvScale = 1) {
    const n = new THREE.Vector3().subVectors(points[1]!, points[0]!).cross(new THREE.Vector3().subVectors(points[2]!, points[0]!)).normalize();
    const flip = n.dot(new THREE.Vector3().subVectors(points[0]!, centre)) < 0;
    if (flip) n.negate();
    const [ax, ay, az] = [Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)];
    for (let i = 1; i + 1 < points.length; i++) {
      for (const p of flip ? [points[0]!, points[i + 1]!, points[i]!] : [points[0]!, points[i]!, points[i + 1]!]) {
        this.pos.push(p.x, p.y, p.z);
        this.nor.push(n.x, n.y, n.z);
        if (ay >= ax && ay >= az) this.uv.push(p.x / uvScale, p.z / uvScale);
        else this.uv.push((ax > az ? p.z : p.x) / uvScale, p.y / uvScale);
      }
    }
  }

  /** A box with its edges and corners cut off, so they catch the light. */
  bevelBox(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, bevel: number, uvScale = 1) {
    const c = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], h = [Math.abs(x1 - x0) / 2, Math.abs(y1 - y0) / 2, Math.abs(z1 - z0) / 2];
    const cut = Math.min(bevel, Math.min(...h) * 0.6), centre = new THREE.Vector3(...c);
    /** the corner with these signs, as it lies on the side across `axis` */
    const at = (axis: number, s: number[]) => new THREE.Vector3(...[0, 1, 2].map((k) => c[k]! + s[k]! * (h[k]! - (k === axis ? 0 : cut))));
    const signs = (a: number, sa: number, b: number, sb: number, k: number, sk: number) => { const s = [0, 0, 0]; s[a] = sa; s[b] = sb; s[k] = sk; return s; };
    for (let a = 0; a < 3; a++) {
      const b = (a + 1) % 3, k = (a + 2) % 3;
      for (const sa of [-1, 1]) {
        this.face([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([p, q]) => at(a, signs(a, sa, b, p!, k, q!))), centre, uvScale);
        for (const sb of [-1, 1]) this.face([at(a, signs(a, sa, b, sb, k, -1)), at(b, signs(a, sa, b, sb, k, -1)), at(b, signs(a, sa, b, sb, k, 1)), at(a, signs(a, sa, b, sb, k, 1))], centre, uvScale);
      }
    }
    for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) this.face([at(0, [x, y, z]), at(1, [x, y, z]), at(2, [x, y, z])], centre, uvScale);
  }

  /** Copies in a ready-made shape. */
  add(shape: THREE.BufferGeometry, place?: THREE.Matrix4) {
    const g = shape.index ? shape.toNonIndexed() : shape.clone();
    if (place) g.applyMatrix4(place);
    const p = g.attributes.position!.array, n = g.attributes.normal!.array, uv = g.attributes.uv?.array;
    for (const v of p) this.pos.push(v);
    for (const v of n) this.nor.push(v);
    for (let i = 0; i < (p.length / 3) * 2; i++) this.uv.push(uv?.[i] ?? 0);
  }

  /** Everything another builder holds. */
  join(other: MeshBuilder) {
    for (const k of ['pos', 'nor', 'uv'] as const) for (const v of other[k]) this[k].push(v);
  }

  get empty() { return this.pos.length === 0; }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    return g;
  }
}
