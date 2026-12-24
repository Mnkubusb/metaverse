// Which way water runs, worked out from its outline.
import type { Pt } from './geometry';

/**
 * Unit vector along a long, narrow water body (a river), pointing east (or south when it runs
 * north-south); [0, 0] for ponds and lakes, which stand still.
 */
export function flowDirection(p: Pt[]): Pt {
  // spread of points taken evenly along the outline
  let n = 0, sx = 0, sy = 0, xx = 0, yy = 0, xy = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i]!, b = p[(i + 1) % p.length]!, len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const k = Math.ceil(len / 0.5);
    for (let s = 0; s < k; s++) {
      const x = a[0] + ((b[0] - a[0]) * (s + 0.5)) / k, y = a[1] + ((b[1] - a[1]) * (s + 0.5)) / k, m = len / k;
      n += m; sx += x * m; sy += y * m; xx += x * x * m; yy += y * y * m; xy += x * y * m;
    }
  }
  if (!n) return [0, 0];
  const cxx = xx / n - (sx / n) ** 2, cyy = yy / n - (sy / n) ** 2, cxy = xy / n - (sx * sy) / (n * n);
  const mid = (cxx + cyy) / 2, off = Math.hypot((cxx - cyy) / 2, cxy);
  if (mid + off < (mid - off) * 5) return [0, 0]; // less than about twice as long as wide
  const angle = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
  let x = Math.cos(angle), y = Math.sin(angle);
  if (x < -1e-6 || (Math.abs(x) <= 1e-6 && y < 0)) { x = -x; y = -y; }
  return [x, y];
}

/** The polygon cut along the line x = at: the part west of it and the part east of it. */
export function cutAcross(p: Pt[], at: number): [Pt[], Pt[]] {
  const side = (keep: (x: number) => boolean) => {
    const out: Pt[] = [];
    for (let i = 0; i < p.length; i++) {
      const a = p[i]!, b = p[(i + 1) % p.length]!;
      if (keep(a[0])) out.push(a);
      if (keep(a[0]) !== keep(b[0])) out.push([at, a[1] + ((at - a[0]) / (b[0] - a[0])) * (b[1] - a[1])]);
    }
    return out.length >= 3 ? out : [];
  };
  return [side((x) => x <= at), side((x) => x > at)];
}

/** The stretch of the line x = at that lies inside the polygon (its longest run), or null. */
export function spanAt(p: Pt[], at: number): Pt | null {
  const ys: number[] = [];
  for (let i = 0; i < p.length; i++) {
    const a = p[i]!, b = p[(i + 1) % p.length]!;
    if ((a[0] > at) !== (b[0] > at)) ys.push(a[1] + ((at - a[0]) / (b[0] - a[0])) * (b[1] - a[1]));
  }
  ys.sort((a, b) => a - b);
  let best: Pt | null = null;
  for (let i = 0; i + 1 < ys.length; i += 2) if (!best || ys[i + 1]! - ys[i]! > best[1] - best[0]) best = [ys[i]!, ys[i + 1]!];
  return best;
}

const within = (p: Pt[], x: number, y: number) => {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [ax, ay] = p[i]!, [bx, by] = p[j]!;
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
};

/** The parts of a line that lie over a polygon: where a road needs a bridge. */
export function spansOver(line: Pt[], ring: Pt[]): Pt[][] {
  const out: Pt[][] = [];
  let run: Pt[] = [];
  const add = (p: Pt) => { const l = run[run.length - 1]; if (!l || Math.hypot(l[0] - p[0], l[1] - p[1]) > 1e-6) run.push(p); };
  const end = () => { if (run.length > 1) out.push(run); run = []; };
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i]!, b = line[i + 1]!, dx = b[0] - a[0], dy = b[1] - a[1], cuts = [0, 1];
    ring.forEach((p, k) => {
      const q = ring[(k + 1) % ring.length]!, ex = q[0] - p[0], ey = q[1] - p[1], d = dx * ey - dy * ex;
      if (Math.abs(d) < 1e-9) return;
      const t = ((p[0] - a[0]) * ey - (p[1] - a[1]) * ex) / d, u = ((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / d;
      if (t > 0 && t < 1 && u >= 0 && u <= 1) cuts.push(t);
    });
    cuts.sort((x, y) => x - y);
    for (let c = 0; c + 1 < cuts.length; c++) {
      const t0 = cuts[c]!, t1 = cuts[c + 1]!, m = (t0 + t1) / 2;
      if (t1 - t0 < 1e-9) continue;
      if (!within(ring, a[0] + dx * m, a[1] + dy * m)) { end(); continue; }
      add([a[0] + dx * t0, a[1] + dy * t0]);
      add([a[0] + dx * t1, a[1] + dy * t1]);
    }
  }
  end();
  return out;
}
