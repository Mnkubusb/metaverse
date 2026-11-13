import type { SceneData } from './types';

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

/** The 3D scene for a space built from one of the generated maps, or null (the 2D view is used). */
export async function loadSceneFor(mapId: string | null | undefined, width: number, height: number, generated: boolean): Promise<SceneData | null> {
  const known = SCENES.find((s) => s.id === mapId) ?? (generated ? SCENES.find((s) => s.w === width && s.h === height) : undefined);
  if (!known) return null;
  try {
    const res = await fetch(`/campus/scenes/${known.id}.json`);
    if (!res.ok) return null;
    const data = (await res.json()) as SceneData;
    return data.width === width && data.height === height ? data : null;
  } catch {
    return null;
  }
}

export function webglAvailable() {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}
