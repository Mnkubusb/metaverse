import type { SceneData } from './types';

export { isCutout } from './cutouts';
export { World3D } from './World3D';
export type { ActorView, PlacedElement, SceneData } from './types';

// Maps that have a 3D scene (written by tools/campus-map/generate.py), by their tile size.
const SCENES: { id: string; w: number; h: number }[] = [
  { id: 'gec-bilaspur-campus', w: 176, h: 171 },
  { id: 'arpa-riverfront', w: 120, h: 84 },
  { id: 'bilaspur-junction', w: 130, h: 80 },
  { id: 'kanan-pendari-zoo', w: 120, h: 96 },
  { id: 'ratanpur-mahamaya', w: 112, h: 84 },
  { id: 'magneto-mall', w: 100, h: 76 },
];

/**
 * The 3D scene for a space built from one of the generated maps, or null (the 2D view is used).
 * `outdoorElements` is how many elements the space has outdoors: if it differs from the map's,
 * the space was edited and the scene would show things that aren't there (or hide ones that are).
 * A download that takes longer than `timeoutMs` counts as no scene.
 */
export async function loadSceneFor(mapId: string | null | undefined, width: number, height: number, generated: boolean, outdoorElements?: number, timeoutMs = 20_000): Promise<SceneData | null> {
  const known = SCENES.find((s) => s.id === mapId) ?? (generated ? SCENES.find((s) => s.w === width && s.h === height) : undefined);
  if (!known) return null;
  try {
    const res = await fetch(`/campus/scenes/${known.id}.json`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const data = (await res.json()) as SceneData;
    if (data.width !== width || data.height !== height) return null;
    if (outdoorElements !== undefined && data.placements !== undefined && data.placements !== outdoorElements) {
      console.info(`3D view off: this space's layout differs from ${known.id} (${outdoorElements} outdoor elements, the map has ${data.placements})`);
      return null;
    }
    return data;
  } catch {
    return null;
  }
}

export function webglAvailable() {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') ?? c.getContext('webgl');
    // give the test context back now rather than when it's collected (browsers cap live contexts)
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return !!gl;
  } catch {
    return false;
  }
}
