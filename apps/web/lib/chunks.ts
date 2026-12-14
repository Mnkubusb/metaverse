// Bookkeeping for the 2D background, which is drawn in square chunks as they come into view
// (a whole campus at 32 px a tile is too big for one canvas). Pure, so it can be tested
// without a DOM: the caller renders and releases the chunks.

/** Chunks (inclusive column/row ranges) covering world pixels [sx, sx+sw) x [sy, sy+sh). */
export function chunkRange(sx: number, sy: number, sw: number, sh: number, span: number, cols: number, rows: number) {
  return {
    c0: Math.max(0, Math.floor(sx / span)),
    c1: Math.min(cols - 1, Math.floor((sx + sw - 1) / span)),
    r0: Math.max(0, Math.floor(sy / span)),
    r1: Math.min(rows - 1, Math.floor((sy + sh - 1) / span)),
  };
}

/**
 * Least-recently-used store of rendered chunks. evict() never drops a chunk that is in view,
 * so the cache holds at least what's on screen however small `max` is.
 */
export class ChunkCache<T> {
  private map = new Map<number, T>();
  private max: number;
  private release: (value: T) => void;
  // (no parameter properties: the tests run this file with Node's type stripping)
  constructor(max: number, release: (value: T) => void) {
    this.max = max;
    this.release = release;
  }

  get size() { return this.map.size; }

  /** The chunk, marked most recently used, or undefined. */
  get(key: number): T | undefined {
    const v = this.map.get(key);
    if (v !== undefined) { this.map.delete(key); this.map.set(key, v); }
    return v;
  }

  has(key: number) { return this.map.has(key); }

  set(key: number, value: T) {
    const old = this.map.get(key);
    if (old !== undefined && old !== value) this.release(old);
    this.map.delete(key);
    this.map.set(key, value);
  }

  /** Drop least recently used chunks not in `inView` until at most `max` remain. */
  evict(inView: Set<number>) {
    for (const [key, value] of this.map) {
      if (this.map.size <= this.max) break;
      if (inView.has(key)) continue;
      this.map.delete(key);
      this.release(value);
    }
  }

  /** Release everything. */
  clear() {
    for (const value of this.map.values()) this.release(value);
    this.map.clear();
  }
}
