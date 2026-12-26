import * as THREE from 'three';

// (the Devanagari faces of Windows, Apple, Android and Linux, for the boards in Hindi)
const FACES = '"Atkinson Hyperlegible", "Nirmala UI", "Kohinoor Devanagari", "Noto Sans Devanagari", system-ui, sans-serif';
const signCache = new Map<string, THREE.CanvasTexture>();
/** Frees the GPU copies of the name-board textures (they upload again when next drawn). */
export const releaseSignTextures = () => signCache.forEach((t) => t.dispose());
/** Painted name board: white capitals on the dark green of Indian institutional signage. */
export function signTexture(text: string, aspect: number, bg = '#1e6248', fg = '#fafaf6', framed = true) {
  const key = `${text}|${aspect.toFixed(2)}|${bg}|${fg}|${framed}`;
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
  if (framed) g.strokeRect(9, 9, w - 18, h - 18);
  g.fillStyle = fg;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  let size = framed ? 62 : 84;
  do { g.font = `700 ${size}px ${FACES}`; size -= 3; } while (g.measureText(text).width > w - 44 && size > 18);
  g.fillText(text, w / 2, h / 2 + 3);
  tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  signCache.set(key, tex);
  return tex;
}
