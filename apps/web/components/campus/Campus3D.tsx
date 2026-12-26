"use client";
import { useEffect, useRef, useState } from 'react';
import CampusMap, { WALKERS, pointAt, routeLength } from './CampusMap';
import { webglAvailable, World3D, type ActorView, type SceneData } from '@/lib/world3d';

// Tour, focus and walker routes are in tiles of the academic core (the flat overview's map,
// CampusMap); the 3D scene is the whole campus, where the core's tile (0, 0) is CORE_OFFSET.
// Keep equal to core_offset() in tools/campus-map/generate.py.
export const CORE_OFFSET: [number, number] = [117, 48];

/** The college gate on the public road, which the sign-in pages look at. */
export const COLLEGE_GATE: [number, number] = [84, 114];

// The landing hero's tour: the Main Building's entrance, up past the academic quadrangles, across to the hostels and back.
const TOUR: [number, number][] = [[76, 98], [71, 84], [58, 70], [70, 58], [88, 62], [98, 82], [88, 100]];
const TOUR_SPEED = 1.1; // tiles per second

/** Smooth closed loop through the tour's points (Catmull-Rom), at distance d along it. */
function tourPoint(d: number): { x: number; y: number } {
  const n = TOUR.length;
  const leg = d / 14; // roughly one leg every 14 tiles
  const i = Math.floor(leg) % n, t = leg - Math.floor(leg);
  const p = (k: number) => TOUR[(i + k + n) % n]!;
  const [p0, p1, p2, p3] = [p(-1), p(0), p(1), p(2)];
  const cr = (a: number, b: number, c: number, e: number) =>
    0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - e) * t * t + (3 * b - a - 3 * c + e) * t * t * t);
  return { x: cr(p0[0], p1[0], p2[0], p3[0]), y: cr(p0[1], p1[1], p2[1], p3[1]) };
}

/**
 * The campus in 3D with students walking it, as a backdrop.
 * - `drift`: a slow tour of the campus (the landing hero).
 * - `gate`: a fixed view of the tile `focus`.
 * Falls back to the flat map where WebGL is missing, on phones (several megabytes of models for a
 * backdrop), and for people who ask for reduced motion.
 */
export default function Campus3D({ mode, focus = COLLEGE_GATE }: { mode: 'drift' | 'gate'; focus?: [number, number] }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [flat, setFlat] = useState(false);
  const [ready, setReady] = useState(false);
  const [fx, fy] = focus;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const phone = window.matchMedia('(pointer: coarse)').matches;
    if (reduced || phone || !webglAvailable()) { setFlat(true); return; }
    let world: World3D | null = null;
    let raf = 0;
    let cancelled = false;
    // only drawn while on screen (the landing hero scrolls away)
    let onScreen = true;
    const seen = new IntersectionObserver(([e]) => {
      const was = onScreen;
      onScreen = !!e?.isIntersecting;
      if (onScreen && !was && world && !cancelled) { cancelAnimationFrame(raf); raf = requestAnimationFrame(tickRef); }
    });
    seen.observe(canvas);
    let tickRef: FrameRequestCallback = () => undefined;
    // the flat map instead, letting go of the 3D view's GPU memory and context
    const fallBack = () => {
      if (cancelled) return;
      cancelled = true;
      cancelAnimationFrame(raf);
      seen.disconnect();
      world?.dispose();
      world = null;
      setFlat(true);
    };

    fetch('/campus/scenes/gec-bilaspur-campus.json')
      .then((r) => (r.ok ? (r.json() as Promise<SceneData>) : Promise.reject(new Error(String(r.status)))))
      .then((scene) => {
        if (cancelled) return;
        world = new World3D(canvas, fallBack);
        world.load(scene);
        world.cinematic(mode === 'drift' ? 30 : 24, mode === 'drift' ? 21 : 24);
        const t0 = performance.now();
        let last = t0, shown = 0;
        const tick = (now: number) => {
          if (!onScreen) return; // the observer starts it again
          const dt = Math.min(now - last, 100);
          last = now;
          const t = (now - t0) / 1000;
          const parent = canvas.parentElement!;
          world!.resize(parent.clientWidth, parent.clientHeight, window.devicePixelRatio || 1);
          const actors: ActorView[] = WALKERS.map((w) => {
            const pace = w.speed * 0.55; // strolling, not hurrying
            const len = routeLength(w.route);
            const d = ((t + w.start) * pace) % (len * 2);
            const back = d > len;
            const p = pointAt(w.route, back ? len * 2 - d : d);
            const heading = { down: 0, right: Math.PI / 2, up: Math.PI, left: -Math.PI / 2 }[p.dir] + (back ? Math.PI : 0);
            return { id: w.avatar, x: p.x - 0.5 + CORE_OFFSET[0], y: p.y - 0.5 + CORE_OFFSET[1], heading, speed: pace, avatar: w.avatar, seated: false, self: false };
          });
          const core = mode === 'drift' ? tourPoint(t * TOUR_SPEED) : { x: fx, y: fy };
          const at = { x: core.x + CORE_OFFSET[0], y: core.y + CORE_OFFSET[1] };
          try {
            world!.frame(now, dt, at, actors);
          } catch (err) {
            console.warn('3D backdrop failed', err);
            fallBack();
            return;
          }
          if (++shown === 3) setReady(true);
          raf = requestAnimationFrame(tick);
        };
        tickRef = tick;
        raf = requestAnimationFrame(tick);
      })
      .catch((err) => {
        console.warn('3D backdrop unavailable', err);
        fallBack();
      });
    return () => {
      cancelled = true;
      seen.disconnect();
      cancelAnimationFrame(raf);
      world?.dispose();
    };
  }, [mode, fx, fy]);

  if (flat) return <CampusMap mode={mode} focus={focus} />;
  return (
    <div aria-hidden className="absolute inset-0 overflow-hidden bg-[#9fc3dc]">
      <canvas ref={canvasRef} className="absolute inset-0 size-full transition-opacity duration-700" style={{ opacity: ready ? 1 : 0 }} />
    </div>
  );
}
