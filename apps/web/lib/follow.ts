// While a player glides (a direction held), the drawn body moves freely and the tile the server
// knows about follows it one step at a time. These are the rules for that step, kept apart from
// the render loop so they can be tested on their own (apps/web/test/follow.test.mjs).

/**
 * Least time between two steps sent to the server. The server allows one move per 60 ms on
 * average with a burst of 3 (apps/ws/src/rateLimit.ts moveRateLimiter), measured when moves
 * *arrive*; keeping well above that leaves room for moves the network bunches together.
 */
export const FOLLOW_STEP_MS = 100;

export interface Point { x: number; y: number }

/**
 * The next tile for the player's tile to step to so it catches up with the body, or:
 * - null: the tile is already under the body (nothing to do);
 * - 'stuck': no single legal step leads towards it (the body cut a corner past something solid,
 *   or past a door it never walked into), so the body should be brought back to its tile.
 *
 * A step is one tile along x or y. When the body is ahead on both axes, the axis the body
 * crossed into first is stepped first, so the tile walks the way the body went. A door tile is
 * only stepped on when the body is actually on it: stepping on a door takes you through it.
 */
export function followStep(
  tile: Point,
  body: Point,
  velocity: Point,
  walkable: (x: number, y: number) => boolean,
  isDoor: (x: number, y: number) => boolean,
): Point | 'stuck' | null {
  const tx = Math.round(body.x), ty = Math.round(body.y);
  if (tx === tile.x && ty === tile.y) return null;
  const dx = Math.sign(tx - tile.x), dy = Math.sign(ty - tile.y);
  const allowed = (x: number, y: number) => walkable(x, y) && (!isDoor(x, y) || (x === tx && y === ty));
  const stepX = dx ? { x: tile.x + dx, y: tile.y } : null;
  const stepY = dy ? { x: tile.x, y: tile.y + dy } : null;
  // how long ago the body crossed into its tile on each axis: how far past the edge, over its speed
  const since = (offset: number, speed: number) => (Math.abs(offset) - 0.5) / Math.max(Math.abs(speed), 1e-3);
  const xFirst = !stepY || (!!stepX && since(body.x - tile.x, velocity.x) >= since(body.y - tile.y, velocity.y));
  for (const s of xFirst ? [stepX, stepY] : [stepY, stepX]) if (s && allowed(s.x, s.y)) return s;
  return 'stuck';
}

/**
 * One frame of the gliding body: moved by its velocity one axis at a time, stopping `reach` tiles
 * past its tile's centre towards anything solid (0.5 would touch it). Returns the new position
 * and velocity (an axis that hit something stops).
 */
export function moveBody(
  body: Point,
  velocity: Point,
  seconds: number,
  walkable: (x: number, y: number) => boolean,
  reach: number,
): { rx: number; ry: number; vx: number; vy: number } {
  let { x: vx, y: vy } = velocity;
  let cx = Math.round(body.x);
  const cy = Math.round(body.y);
  let rx = body.x + vx * seconds;
  const mx = Math.sign(vx);
  if (mx && !walkable(cx + mx, cy) && (rx - cx) * mx > reach) { rx = cx + mx * Math.max(reach, (body.x - cx) * mx); vx = 0; }
  cx = Math.round(rx);
  let ry = body.y + vy * seconds;
  const my = Math.sign(vy);
  if (my && !walkable(cx, cy + my) && (ry - cy) * my > reach) { ry = cy + my * Math.max(reach, (body.y - cy) * my); vy = 0; }
  return { rx, ry, vx, vy };
}
