// The film look for each time of day: what colour the shadows and highlights lean to, and how rich
// and contrasty the picture is. Pure numbers; post.ts applies them after tone mapping.

type RGB = [number, number, number];
export interface Grade { /** added to dark tones */ shadows: RGB; /** added to bright ones */ highlights: RGB; saturation: number; contrast: number; vignette: number }

const look = (shadows: RGB, highlights: RGB, saturation: number, contrast: number, vignette: number): Grade => ({ shadows, highlights, saturation, contrast, vignette });
const NIGHT = look([-0.004, 0.002, 0.014], [0.004, 0.003, 0.004], 1.08, 0.3, 0.5);
const DAY = look([-0.006, 0.001, 0.010], [0.020, 0.010, -0.006], 1.14, 0.32, 0.36);
const GOLD = look([-0.004, 0.003, 0.016], [0.048, 0.014, -0.030], 1.2, 0.36, 0.46);
const DUSK = look([0.000, -0.002, 0.018], [0.026, 0.002, 0.004], 1.14, 0.32, 0.5);
const REEL: [number, Grade][] = [[0, NIGHT], [5, NIGHT], [6.4, GOLD], [9, DAY], [15, DAY], [17.4, GOLD], [18.6, DUSK], [20.4, NIGHT], [24, NIGHT]];

export function gradeFor(hour: number): Grade {
  const h = ((hour % 24) + 24) % 24;
  const i = REEL.findIndex(([at], k) => k > 0 && h <= at), [t0, a] = REEL[i - 1]!, [t1, b] = REEL[i]!;
  const t = (h - t0) / (t1 - t0), k = t * t * (3 - 2 * t), mix = (x: number, y: number) => x + (y - x) * k;
  const both = (x: RGB, y: RGB) => x.map((v, c) => mix(v, y[c]!)) as RGB;
  return { shadows: both(a.shadows, b.shadows), highlights: both(a.highlights, b.highlights), saturation: mix(a.saturation, b.saturation), contrast: mix(a.contrast, b.contrast), vignette: mix(a.vignette, b.vignette) };
}
