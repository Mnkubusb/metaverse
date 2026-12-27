// A temple by shape grammar: start from one plot of ground, and keep replacing each shape with the
// shapes its rule gives, until only shapes that can be built are left.

export interface Plot { x0: number; z0: number; x1: number; z1: number; /** middle of the doorway, on the south side */ door: number; name?: string }
/** (x, z) is the middle of the part and y its foot. */
export interface Part { shape: string; mat: string; x: number; y: number; z: number; w: number; h: number; d: number; n?: number; door?: number }

const FLOOR = 0.24, COLUMN_H = 1.5, DOORWAY = 1.05;

/** How far the approach to the door is cut into the floor: visitors walk up to it at ground level. */
const APPROACH = 1.05;
/** A layer of floor, `margin` inside the plot, open in front of the door. */
const slab = (p: Part, margin: number): Part[] => {
  const cut = APPROACH - margin, front = p.z + p.d / 2, x0 = p.x - p.w / 2, x1 = p.x + p.w / 2, a = p.door! - DOORWAY, b = p.door! + DOORWAY;
  const side = (l: number, r: number): Part => ({ ...p, x: (l + r) / 2, w: r - l, z: front - cut / 2, d: cut });
  return [{ ...p, z: p.z - cut / 2, d: p.d - cut }, side(x0, a), side(b, x1)].filter((q) => q.w > 0);
};

type Rule = (p: Part) => Part[];
const RULES: Record<string, Rule> = {
  plot: (p) => {
    const hallD = p.d * 0.62, back = p.z - p.d / 2;
    return [
      ...slab({ ...p, shape: 'box', mat: 'plinth', h: FLOOR * 0.55 }, 0),
      ...slab({ ...p, shape: 'box', mat: 'marble', y: FLOOR * 0.55, h: FLOOR * 0.45, w: p.w - 0.3, d: p.d - 0.3 }, 0.15),
      { ...p, shape: 'hall', z: p.z + p.d / 2 - hallD / 2, d: hallD, y: FLOOR, h: COLUMN_H },
      { ...p, shape: 'shrine', z: back + (p.d - hallD) / 2 + 0.5, d: p.d - hallD, y: FLOOR, h: COLUMN_H },
    ];
  },
  // a pillared porch round a closed room, under a stepped roof
  hall: (p) => [
    { ...p, shape: 'colonnade', w: p.w - 0.7, d: p.d - 0.7 },
    { ...p, shape: 'box', mat: 'wall', w: p.w - 2.6, d: p.d - 1.4, z: p.z - 0.7 },
    { ...p, shape: 'eave', mat: 'stone', y: p.y + p.h, h: 0.2, w: p.w + 0.5, d: p.d + 0.5 },
    { ...p, shape: 'roof', mat: 'stone', y: p.y + p.h + 0.2, w: p.w - 0.5, d: p.d - 0.4, h: 0.3, n: 0 },
  ],
  colonnade: (p) => {
    const out: Part[] = [];
    const nx = Math.max(2, Math.round(p.w / 1.45)), nz = Math.max(1, Math.round(p.d / 1.5));
    const post = (x: number, z: number) => out.push({ shape: 'column', mat: 'marble', x, y: p.y, z, w: 0.34, h: p.h, d: 0.34 });
    for (let i = 0; i <= nx; i++) {
      const x = p.x - p.w / 2 + (p.w * i) / nx;
      if (Math.abs(x - p.door!) > DOORWAY + 0.17) post(x, p.z + p.d / 2);
    }
    for (const side of [-1, 1]) for (let k = 0; k < nz; k++) post(p.x + (side * p.w) / 2, p.z - p.d / 2 + (p.d * k) / nz);
    // a pair framing the doorway
    for (const side of [-1, 1]) post(p.door! + side * (DOORWAY + 0.2), p.z + p.d / 2);
    return out;
  },
  // each course is smaller than the one under it, down to a crowning finial
  roof: (p) => (p.w < 1.6 || p.d < 0.8 || p.n! > 7
    ? [{ ...p, shape: 'finial', mat: 'gold', w: 0.5, d: 0.5, h: 0.95 }]
    : [{ ...p, shape: 'tier' }, { ...p, shape: 'roof', y: p.y + p.h, w: p.w - 1.3, d: p.d - 0.72, n: p.n! + 1 }]),
  // the sanctum: a tall spire between two small ones
  shrine: (p) => {
    const small = Math.min(2.5, p.w * 0.21), top = p.y + p.h;
    const spire = (x: number, w: number, h: number): Part[] => [
      { shape: 'spire', mat: 'stone', x, y: top, z: p.z, w, h, d: w },
      { shape: 'finial', mat: 'gold', x, y: top + h, z: p.z, w: w * 0.2, h: w * 0.36, d: w * 0.2 },
    ];
    return [
      { ...p, shape: 'box', mat: 'wall', w: p.w - 1.2, d: p.d - 0.4 },
      { ...p, shape: 'eave', mat: 'stone', y: top - 0.02, h: 0.2, w: p.w - 0.6, d: p.d + 0.2, z: p.z },
      ...spire(p.x, Math.min(4, p.d + 0.2, p.w * 0.36), 5.6),
      ...spire(p.x - p.w * 0.33, small, 2.7), ...spire(p.x + p.w * 0.33, small, 2.7),
    ];
  },
};

export function deriveTemple(plot: Plot): Part[] {
  const w = plot.x1 - plot.x0, d = plot.z1 - plot.z0;
  if (w < 7 || d < 6) return []; // no room for a hall and a shrine
  let parts: Part[] = [{ shape: 'plot', mat: '', x: (plot.x0 + plot.x1) / 2, y: 0, z: (plot.z0 + plot.z1) / 2, w, h: 1, d, door: plot.door }];
  for (let i = 0; i < 16 && parts.some((p) => RULES[p.shape]); i++) parts = parts.flatMap((p) => RULES[p.shape]?.(p) ?? [p]);
  return parts;
}
