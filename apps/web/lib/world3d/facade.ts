import * as THREE from 'three';
import { MeshBuilder, Pt, hash2, offsetRing, signedArea } from './geometry';
import { LOOKS, type Look } from './looks';
import { LIT_CELLS, WINDOW_CELLS } from './materials';

export const STOREY = 1.25;   // tiles per floor
export const PLINTH = 0.16;
export const DOOR_H = 1.5;
const RECESS = 0.09;          // how far window glass sits back in the wall
const WIDE = 0.52, TALL = 0.62, SILL = 0.42;
const DARK_CELLS = Array.from({ length: WINDOW_CELLS }, (_, i) => i).filter((i) => !LIT_CELLS.includes(i));

export interface DoorGap { x0: number; x1: number; z0: number; z1: number }
/** A window: middle of its sill line on the wall's face, which way it looks, its size, and the room behind it. */
export interface Window { x: number; y: number; z: number; nx: number; nz: number; w: number; h: number; depth: number; cell: number }
export interface Facade {
  walls: MeshBuilder; reveals: MeshBuilder; trim: MeshBuilder; frames: MeshBuilder; glass: MeshBuilder; dark: MeshBuilder; pipes: MeshBuilder; /** the second colour of a look */ accent: MeshBuilder;
  openings: Window[];
}

/** Parameter range of segment a->b that lies inside the rectangle, or null. */
function clipToRect(a: Pt, b: Pt, r: DoorGap): [number, number] | null {
  let t0 = 0, t1 = 1;
  const dx = b[0] - a[0], dz = b[1] - a[1];
  for (const [p, q] of [[-dx, a[0] - r.x0], [dx, r.x1 - a[0]], [-dz, a[1] - r.z0], [dz, r.z1 - a[1]]] as const) {
    if (Math.abs(p) < 1e-9) { if (q < 0) return null; continue; }
    const t = q / p;
    if (p < 0) { if (t > t1) return null; if (t > t0) t0 = t; } else { if (t < t0) return null; if (t < t1) t1 = t; }
  }
  return t1 - t0 > 1e-4 ? [t0, t1] : null;
}

/** One stretch of wall, addressed by distance along it, height, and how far out from its face. */
class Side {
  readonly ux: number; readonly uz: number; readonly nx: number; readonly nz: number;
  constructor(private a: Pt, b: Pt, readonly len: number, private run: number) {
    this.ux = (b[0] - a[0]) / len; this.uz = (b[1] - a[1]) / len;
    this.nx = -this.uz; this.nz = this.ux; // outward
  }
  at(s: number, y: number, out = 0) { return new THREE.Vector3(this.a[0] + this.ux * s + this.nx * out, y, this.a[1] + this.uz * s + this.nz * out); }
  /** a flat piece facing out */
  panel(to: MeshBuilder, s0: number, s1: number, y0: number, y1: number, out = 0, scale = 3, uv?: [number, number, number, number]) {
    to.quad(this.at(s0, y0, out), this.at(s1, y0, out), this.at(s1, y1, out), this.at(s0, y1, out), uv ?? [(this.run + s0) / scale, y0 / scale, (this.run + s1) / scale, y1 / scale]);
  }
  /** a bar standing out from the wall (or, with `from` below 0, out of a recess) */
  bar(to: MeshBuilder, s0: number, s1: number, y0: number, y1: number, out: number, from = 0) {
    const d = (out - from) / 2, k = (s1 - s0) / 2;
    this.panel(to, s0, s1, y0, y1, out, 2);
    to.quad(this.at(s0, y1, out), this.at(s1, y1, out), this.at(s1, y1, from), this.at(s0, y1, from), [0, 0, k, d]);
    to.quad(this.at(s0, y0, from), this.at(s1, y0, from), this.at(s1, y0, out), this.at(s0, y0, out), [0, 0, k, d]);
    to.quad(this.at(s0, y0, from), this.at(s0, y0, out), this.at(s0, y1, out), this.at(s0, y1, from), [0, 0, d, (y1 - y0) / 2]);
    to.quad(this.at(s1, y0, out), this.at(s1, y0, from), this.at(s1, y1, from), this.at(s1, y1, out), [0, 0, d, (y1 - y0) / 2]);
  }
}

interface Dressing {
  floors: number; mids: number[]; here: (mid: number, floor: number) => boolean;
  beside: (s0: number, s1: number, y: number, fn: (a: number, b: number) => void) => void;
  door: readonly [number, number] | null; bare: readonly [number, number] | null; crate: boolean; chequer: boolean;
}

/** What a look adds to one stretch of wall. */
function dress(f: Facade, side: Side, len: number, look: Look, o: Dressing) {
  const height = PLINTH + o.floors * STOREY, floorAt = (fl: number) => PLINTH + fl * STOREY;
  const between = [0.09, ...o.mids.slice(1).map((m, i) => (m + o.mids[i]!) / 2), len - 0.09]; // the wall between windows
  const clear = (s: number) => (!o.door || s < o.door[0] - 0.12 || s > o.door[1] + 0.12) && !(o.bare && s > o.bare[0] - 0.12 && s < o.bare[1] + 0.12);
  if ((look.arches || look.fins) && o.mids.length) for (const s of between) {
    const w = look.fins ? 0.045 : 0.085;
    const foot = clear(s) ? PLINTH : DOOR_H + 0.2;
    if (foot < height - 0.2) side.bar(f.walls, s - w, s + w, foot, height - 0.08, 0.1);
    if (look.fins && foot < height - 0.2) side.bar(f.walls, s - w, s + w, Math.max(foot, 1.25), height - 0.08, 0.26, 0.1);
  }
  if (look.arches || look.fins) for (let fl = 1; fl < o.floors; fl++) for (const mid of o.mids) {
    if (!o.here(mid, fl)) continue;
    const y = floorAt(fl);
    if (look.fins) { side.bar(f.accent, mid - WIDE / 2, mid + WIDE / 2, Math.max(y - 0.1, DOOR_H + 0.02), y + 0.3, 0.05); continue; }
    side.bar(f.accent, mid - WIDE / 2, mid + WIDE / 2, y + 0.08, y + 0.28, 0.04);
    const top = y + SILL + TALL, fan = (to: MeshBuilder, cy: number, rx: number, ry: number, out: number, from: number, till: number, n: number) => {
      for (let k = 0; k < n; k++) to.tri(side.at(mid, cy, out), ...[k, k + 1].map((q) => { const t = from + (till - from) * q / n; return side.at(mid + Math.cos(t) * rx, cy + Math.sin(t) * ry, out); }) as [THREE.Vector3, THREE.Vector3]);
    };
    fan(f.walls, y + 0.18, 0.065, 0.065, 0.045, 0, Math.PI * 2, 12);  // a disc on the panel
    fan(f.dark, top, WIDE / 2, 0.13, 0.006, 0, Math.PI, 8);           // the arch over the window
  }
  if (look.balconies && len > 5) for (let fl = 1; fl < o.floors; fl++) {
    const y = floorAt(fl);
    o.beside(0.05, len - 0.05, y - 0.05, (s0, s1) => {
      side.bar(f.trim, s0, s1, y - 0.05, y + 0.03, 0.5);
      for (const h of [0.2, 0.4]) side.bar(f.frames, s0, s1, y + h, y + h + 0.03, 0.49, 0.46);
      const n = Math.max(1, Math.round((s1 - s0) / 0.4));
      for (let k = 0; k <= n; k++) { const s = s0 + 0.015 + (s1 - s0 - 0.03) * k / n; side.bar(f.frames, s - 0.012, s + 0.012, y + 0.03, y + 0.4, 0.49, 0.46); }
    });
  }
  if (o.crate) {
    // pierced panels at the ground, then deep cells up to the roof, their front edges painted
    for (let s = 0.3; s < len - 0.3; s += 0.27) if (!o.door || s + 0.16 < o.door[0] - 0.4 || s > o.door[1] + 0.4) for (let r = 0; r < 3; r++) side.panel(f.dark, s, s + 0.15, 0.62 + r * 0.24, 0.76 + r * 0.24, 0.006, 1);
    const y0 = 1.72, y1 = height - 0.12, rows = Math.round((y1 - y0) / 0.52), cols = Math.max(1, Math.round((len - 0.2) / 0.56));
    if (rows < 1) return;
    const edge = (s0: number, s1: number, h0: number, h1: number) => { side.bar(f.walls, s0, s1, h0, h1, 0.34); side.panel(f.accent, s0, s1, h0, h1, 0.343, 1); };
    for (let c = 0; c <= cols; c++) { const s = 0.1 + (len - 0.2) * c / cols; edge(s - 0.025, s + 0.025, y0, y1); }
    for (let r = 0; r <= rows; r++) { const h = y0 + (y1 - y0) * r / rows; edge(0.075, len - 0.075, h - 0.025, h + 0.025); }
    for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) {
      const s = 0.1 + (len - 0.2) * (c + 0.5) / cols, h = y0 + (y1 - y0) * r / rows;
      if ((c * 7 + r * 3) % 5) side.panel(f.dark, s - 0.17, s + 0.17, h + 0.1, h + 0.4, 0.006, 1);
    }
  }
  if (o.chequer) {
    const cols = Math.max(2, Math.round(len / 0.8)), rows = Math.max(2, Math.round((height - PLINTH) / 0.42)), dy = (height - 0.08 - PLINTH) / rows;
    for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) if ((c + r) % 2) side.panel(f.accent, len * c / cols, len * (c + 1) / cols, PLINTH + dy * r, PLINTH + dy * (r + 1), 0.012, 1);
    if (height > 1.4) for (const s of [0.06, len - 0.06]) side.bar(f.accent, s - 0.06, s + 0.06, 1.25, height, 0.2);
  }
}

const rising = (values: number[]) => [...values].sort((a, b) => a - b).filter((v, i, all) => !i || v - all[i - 1]! > 1e-6);

/**
 * The outside of a building, grown from its outline by rule: walls with real window openings
 * (recessed frames and glass, sills, sunshades), a plinth, floor bands, rainwater pipes and a few
 * air conditioners. `ring` runs so that its walls face out, `holes` (courtyards) the other way.
 */
export function buildFacade(ring: Pt[], holes: Pt[][], o: { floors: number; house: boolean; seed: number; opening: DoorGap | null; /** foot of a painted door that wants no window behind it */ clear?: { x: number; z: number }; /** name in LOOKS */ look?: string; /** walls in here have no ledges, and no windows downstairs */ plain?: DoorGap }): Facade {
  const look = (o.look && LOOKS[o.look]) || null;
  const f: Facade = { walls: new MeshBuilder(), reveals: new MeshBuilder(), trim: new MeshBuilder(), frames: new MeshBuilder(), glass: new MeshBuilder(), dark: new MeshBuilder(), pipes: new MeshBuilder(), accent: new MeshBuilder(), openings: [] };
  const height = PLINTH + o.floors * STOREY;
  let n = 0; // windows so far: each gets its own luck
  const wallsOf = (r: Pt[], outer: boolean) => {
    let run = 0;
    for (let i = 0; i < r.length; i++) {
      const a = r[i]!, b = r[(i + 1) % r.length]!, len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 1e-3) continue;
      const side = new Side(a, b, len, run), gap = outer && o.opening ? clipToRect(a, b, o.opening) : null;
      const door = gap && ([gap[0] * len, gap[1] * len] as const);
      run += len;
      const blank = outer && o.plain ? clipToRect(a, b, o.plain) : null, bare = blank && ([blank[0] * len, blank[1] * len] as const);
      const crate = !!look?.grid && outer && len > 2 && side.nz > 0.9, chequer = !!look?.grid && outer && len > 2 && side.nx < -0.9;
      /** calls back for the stretches of s0..s1 that aren't the doorway, for things at height y */
      const beside = (s0: number, s1: number, y: number, fn: (a: number, b: number) => void) => {
        if (!door || y >= DOOR_H || door[1] <= s0 || door[0] >= s1) { fn(s0, s1); return; }
        if (door[0] - s0 > 0.02) fn(s0, door[0]);
        if (s1 - door[1] > 0.02) fn(door[1], s1);
      };

      /** the same, leaving out a plain stretch too */
      const along = (y: number, fn: (a: number, b: number) => void) => beside(0, len, y, (s0, s1) => {
        if (!bare || bare[1] <= s0 || bare[0] >= s1) { fn(s0, s1); return; }
        if (bare[0] - s0 > 0.02) fn(s0, bare[0]);
        if (s1 - bare[1] > 0.02) fn(bare[1], s1);
      });

      const count = crate || chequer ? 0 : Math.max(0, Math.floor((len - 0.5) / (o.house ? 1.3 : 1.15)));
      const mids = Array.from({ length: count }, (_, k) => ((k + 0.5) / count) * len);
      const sills = Array.from({ length: o.floors }, (_, fl) => PLINTH + fl * STOREY + SILL);
      const here = (mid: number, floor: number) => !(door && floor === 0 && mid + WIDE / 2 > door[0] - 0.1 && mid - WIDE / 2 < door[1] + 0.1)
        && !(o.clear && floor === 0 && Math.hypot(side.at(mid, 0).x - o.clear.x, side.at(mid, 0).z - o.clear.z) < WIDE / 2 + 0.32)
        && !(bare && floor === 0 && mid > bare[0] && mid < bare[1]);

      // the wall itself, cut into a grid along the edges of its openings
      const xs = rising([0, len, ...mids.flatMap((m) => [m - WIDE / 2, m + WIDE / 2]), ...(door ?? [])]);
      const ys = rising([PLINTH, height, ...(count ? sills.flatMap((s) => [s, s + TALL]) : []), ...(door ? [DOOR_H] : [])]);
      for (let p = 0; p + 1 < xs.length; p++) for (let q = 0; q + 1 < ys.length; q++) {
        const x = (xs[p]! + xs[p + 1]!) / 2, y = (ys[q]! + ys[q + 1]!) / 2;
        if (door && y < DOOR_H && x > door[0] && x < door[1]) continue;
        const fl = sills.findIndex((s) => y > s && y < s + TALL);
        if (fl >= 0 && mids.some((m) => Math.abs(x - m) < WIDE / 2 && here(m, fl))) continue;
        side.panel(f.walls, xs[p]!, xs[p + 1]!, ys[q]!, ys[q + 1]!);
      }

      // plinth, floor bands, the band under the roof
      beside(0, len, 0, (s0, s1) => side.bar(f.trim, s0, s1, 0, PLINTH + 0.02, 0.03));
      for (let fl = 1; fl <= o.floors; fl++) {
        const y = PLINTH + fl * STOREY;
        if ((look?.ledges || crate || chequer) && fl < o.floors) continue;
        beside(0, len, y - 0.07, (s0, s1) => side.bar(f.trim, s0, s1, y - 0.07, y + (fl === o.floors ? 0 : 0.05), 0.03));
      }

      sills.forEach((y, fl) => {
        let any = false;
        const top = y + TALL;
        for (const mid of mids) {
          const luck = n++;
          if (!here(mid, fl)) continue;
          any = true;
          const s0 = mid - WIDE / 2, s1 = mid + WIDE / 2, back = -RECESS;
          const lit = hash2(luck, 5, o.seed) < 0.58, from = lit ? LIT_CELLS : DARK_CELLS, cell = from[Math.floor(hash2(luck, 6, o.seed) * from.length)]!;
          const c = side.at(mid, y);
          f.openings.push({ x: c.x, y, z: c.z, nx: side.nx, nz: side.nz, w: WIDE, h: TALL, depth: RECESS, cell });
          // the thickness of the wall round the opening
          f.reveals.quad(side.at(s0, y, 0), side.at(s0, y, back), side.at(s0, top, back), side.at(s0, top, 0), [0, y / 3, 0.03, top / 3]);
          f.reveals.quad(side.at(s1, y, back), side.at(s1, y, 0), side.at(s1, top, 0), side.at(s1, top, back), [0, y / 3, 0.03, top / 3]);
          f.reveals.quad(side.at(s0, y, 0), side.at(s1, y, 0), side.at(s1, y, back), side.at(s0, y, back), [0, 0, WIDE / 3, 0.03]);
          f.reveals.quad(side.at(s0, top, back), side.at(s1, top, back), side.at(s1, top, 0), side.at(s0, top, 0), [0, 0, WIDE / 3, 0.03]);
          side.panel(f.glass, s0, s1, y, top, back, 1, [(cell + 0.03) / WINDOW_CELLS, 0.03, (cell + 0.97) / WINDOW_CELLS, 0.97]);
          // frame, mullion and transom, standing out of the glass
          const e = 0.035, face = back + 0.035;
          for (const [p0, p1, q0, q1] of [[s0, s0 + e, y, top], [s1 - e, s1, y, top], [s0 + e, s1 - e, y, y + e], [s0 + e, s1 - e, top - e, top], [mid - 0.013, mid + 0.013, y + e, top - e], [s0 + e, s1 - e, y + TALL * 0.64, y + TALL * 0.64 + 0.024]] as const) side.panel(f.frames, p0, p1, q0, q1, face, 1);
          side.bar(f.trim, s0 - 0.06, s1 + 0.06, y - 0.05, y, 0.07); // sill
          if (o.house) side.bar(f.trim, s0 - 0.09, s1 + 0.09, top + 0.05, top + 0.1, 0.17); // its own little hood
          // an air conditioner under some of the upper windows
          if (fl > 0 && hash2(luck, 8, o.seed) < (o.house ? 0.14 : 0.09)) {
            side.bar(f.frames, mid - 0.2, mid + 0.2, y - 0.36, y - 0.08, 0.24, 0.05);
            side.panel(f.dark, mid - 0.17, mid + 0.06, y - 0.33, y - 0.11, 0.243, 1);
            for (const s of [mid - 0.15, mid + 0.13]) side.bar(f.dark, s, s + 0.02, y - 0.39, y - 0.36, 0.24);
          }
        }
        // one long sunshade (chajja) over the row, on brackets
        if (any && look?.ledges) for (const h of [y - 0.13, top + 0.08]) along(h, (s0, s1) => side.bar(f.trim, s0, s1, h, h + 0.055, h < 1.2 ? 0.125 : 0.2));
        if (any && !o.house && !(look?.ledges || look?.arches || look?.fins)) {
          beside(0.02, len - 0.02, top + 0.09, (s0, s1) => {
            side.bar(f.trim, s0, s1, top + 0.09, top + 0.135, 0.22);
            for (let k = 0; k + 1 < mids.length; k++) { const s = (mids[k]! + mids[k + 1]!) / 2; if (k % 2 === 0 && s > s0 && s < s1) side.bar(f.trim, s - 0.02, s + 0.02, top + 0.02, top + 0.09, 0.14); }
          });
        }
      });

      if (look) dress(f, side, len, look, { floors: o.floors, mids, here, beside, door, bare, crate, chequer });

      // rainwater pipe by a corner
      if (len > 3 && hash2(i, 31, o.seed) < 0.6) {
        const s = hash2(i, 32, o.seed) < 0.5 ? 0.16 : len - 0.16;
        if (!door || s < door[0] - 0.1 || s > door[1] + 0.1) {
          const pipe = (r: number, y0: number, y1: number) => { const g = new THREE.CylinderGeometry(r, r, y1 - y0, 7, 1, true); f.pipes.add(g, new THREE.Matrix4().setPosition(side.at(s, (y0 + y1) / 2, 0.048))); g.dispose(); };
          pipe(0.032, 0.05, height - 0.02);
          for (let y = 0.5; y < height; y += 0.9) pipe(0.042, y, y + 0.05);
        }
      }
    }
  };
  wallsOf(ring, true);
  holes.forEach((h) => wallsOf(h, false));
  return f;
}

/** The low wall round a flat roof, with its coping. Left out where an outline is too fine for it. */
export function parapet(walls: MeshBuilder, trim: MeshBuilder, ring: Pt[], holes: Pt[][], y: number, high: number) {
  const around = (r: Pt[], inward: number) => {
    if (Math.abs(signedArea(r)) < 5 || r.some((p, i) => { const q = r[(i + 1) % r.length]!; return Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.3; })) return;
    const sides = (loop: Pt[], y0: number, y1: number, to: MeshBuilder, back = false) => loop.forEach((p, i) => { const q = loop[(i + 1) % loop.length]!; if (back) to.wall(q[0], q[1], p[0], p[1], y0, y1, 3); else to.wall(p[0], p[1], q[0], q[1], y0, y1, 3); });
    sides(r, y, y + high, walls);
    sides(offsetRing(r, inward * 0.1), y, y + high, walls, true);
    const out = offsetRing(r, -inward * 0.03), within = offsetRing(r, inward * 0.13), top = y + high + 0.045;
    sides(out, y + high, top, trim);
    sides(within, y + high, top, trim, true);
    trim.cap(inward < 0 ? out : within, [inward < 0 ? within : out], top, 2);
  };
  around(ring, -1);
  holes.forEach((h) => around(h, 1));
}

/**
 * A tiled roof sloping up from all four sides to a ridge; `under` gets its eaves. False, and
 * nothing built, for an outline that isn't a plain four-cornered one.
 */
export function hipRoof(tiles: MeshBuilder, under: MeshBuilder, ring: Pt[], eave: number, over: number): boolean {
  if (ring.length !== 4) return false;
  const side = (i: number) => { const a = ring[i % 4]!, b = ring[(i + 1) % 4]!; return [b[0] - a[0], b[1] - a[1], Math.hypot(b[0] - a[0], b[1] - a[1])] as const; };
  for (let i = 0; i < 4; i++) {
    const [ax, az, al] = side(i), [bx, bz, bl] = side(i + 1);
    if (al < 1.6 || Math.abs(ax * bx + az * bz) > 0.3 * al * bl) return false; // too narrow, or a corner far from square
  }
  let r = offsetRing(ring, over);
  if (side(0)[2] < side(1)[2]) r = [r[1]!, r[2]!, r[3]!, r[0]!]; // long sides first and third
  const v = (p: readonly number[], y: number) => new THREE.Vector3(p[0], y, p[1]);
  const mid = (a: Pt, b: Pt): Pt => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const m0 = mid(r[3]!, r[0]!), m1 = mid(r[1]!, r[2]!), long = Math.hypot(m1[0] - m0[0], m1[1] - m0[1]);
  const half = Math.hypot(r[3]![0] - r[0]![0], r[3]![1] - r[0]![1]) / 2, inset = Math.min(half, long / 2 - 0.05) / long, top = eave + Math.min(1.5, half * 0.5);
  const r0 = v([m0[0] + (m1[0] - m0[0]) * inset, m0[1] + (m1[1] - m0[1]) * inset], top), r1 = v([m1[0] + (m0[0] - m1[0]) * inset, m1[1] + (m0[1] - m1[1]) * inset], top);
  const c = r.map((p) => v(p, eave));
  const slope = (points: THREE.Vector3[]) => { // tiles run in rows along the eave, up towards the ridge
    const along = points[1]!.clone().sub(points[0]!).normalize(), n = points[1]!.clone().sub(points[0]!).cross(points[points.length - 1]!.clone().sub(points[0]!)).normalize(), upward = n.clone().cross(along);
    for (let i = 1; i + 1 < points.length; i++) for (const p of [points[0]!, points[i]!, points[i + 1]!]) {
      const d = p.clone().sub(points[0]!);
      tiles.pos.push(p.x, p.y, p.z); tiles.nor.push(n.x, n.y, n.z); tiles.uv.push(d.dot(along) / 2.5, d.dot(upward) / 2.5);
    }
  };
  slope([c[0]!, c[1]!, r1, r0]); slope([c[1]!, c[2]!, r1]); slope([c[2]!, c[3]!, r0, r1]); slope([c[3]!, c[0]!, r0]);
  r.forEach((p, i) => { const q = r[(i + 1) % 4]!; under.wall(p[0], p[1], q[0], q[1], eave - 0.07, eave, 2); });
  under.quad(...(c.map((p) => p.clone().setY(eave - 0.07)).reverse() as [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3]), [0, 0, 1, 1]);
  return true;
}

/**
 * A sheet-metal roof with a ridge along the longer side and closed gables; its ribs run from ridge
 * to eave. Only over four-sided outlines (returns false otherwise, leaving the builders alone).
 */
export function sheetRoof(sheets: MeshBuilder, under: MeshBuilder, ring: Pt[], eave: number, over: number): boolean {
  if (ring.length !== 4) return false;
  let r = offsetRing(signedArea(ring) > 0 ? ring.slice().reverse() : ring, over);
  const len = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (len(ring[0]!, ring[1]!) < 0.6 || len(ring[1]!, ring[2]!) < 0.6 || len(ring[2]!, ring[3]!) < 0.6 || len(ring[3]!, ring[0]!) < 0.6) return false;
  if (len(r[0]!, r[1]!) < len(r[1]!, r[2]!)) r = [r[1]!, r[2]!, r[3]!, r[0]!]; // long sides first and third
  const v = (p: Pt, y: number) => new THREE.Vector3(p[0], y, p[1]), mix = (a: THREE.Vector3, b: THREE.Vector3, t: number) => a.clone().lerp(b, t);
  const mid = (a: Pt, b: Pt): Pt => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const rise = Math.min(1, Math.max(0.12, len(r[1]!, r[2]!) * 0.14));
  const c = r.map((p) => v(p, eave)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
  const m0 = v(mid(r[3]!, r[0]!), eave + rise), m1 = v(mid(r[1]!, r[2]!), eave + rise);
  for (const [a, b, t0, t1] of [[c[0], c[1], m0, m1], [c[2], c[3], m1, m0]] as const) {
    sheets.tri(a, b, t1); sheets.tri(a, t1, t0);
    const up = b.clone().sub(a).cross(t1.clone().sub(a)).normalize().multiplyScalar(0.018), n = Math.max(2, Math.round(a.distanceTo(b) / 0.32)), w = 0.035 / a.distanceTo(b);
    for (let i = 1; i < n; i++) { // ribs: a low fold each
      const t = i / n, e = mix(a, b, t).add(up), f = mix(t0, t1, t).add(up), e0 = mix(a, b, t - w), f0 = mix(t0, t1, t - w), e1 = mix(a, b, t + w), f1 = mix(t0, t1, t + w);
      sheets.tri(e0, e, f); sheets.tri(e0, f, f0); sheets.tri(e, e1, f1); sheets.tri(e, f1, f);
    }
  }
  sheets.tri(c[1], c[2], m1); sheets.tri(c[3], c[0], m0);
  r.forEach((p, i) => { const q = r[(i + 1) % 4]!; under.wall(p[0], p[1], q[0], q[1], eave - 0.05, eave, 2); });
  const low = c.map((p) => p.clone().setY(eave - 0.05)).reverse() as [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
  under.quad(...low, [0, 0, 1, 1]);
  return true;
}
