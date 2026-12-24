/** Deterministic 0..1 hash of two integers. */
export function hash2(ix: number, iy: number, seed = 0) {
  let n = (Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263) + Math.imul(seed, 1442695041)) >>> 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

/** Smooth value noise, 0..1. */
export function noise2(x: number, y: number, seed = 0) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed), b = hash2(ix + 1, iy, seed), c = hash2(ix, iy + 1, seed), d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/** Smooth value noise in space, 0..1. */
export function noise3(x: number, y: number, z: number, seed = 0) {
  const iz = Math.floor(z), f = z - iz, s = f * f * (3 - 2 * f);
  // two slices of 2D noise with their own seeds, blended
  const a = noise2(x, y, seed + iz * 57), b = noise2(x, y, seed + (iz + 1) * 57);
  return a + (b - a) * s;
}

/** A repeatable stream of 0..1 numbers. */
export function stream(seed: number) {
  let s = (Math.abs(Math.floor(seed)) * 48271 + 11) % 2147483647 || 1;
  return () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
}
