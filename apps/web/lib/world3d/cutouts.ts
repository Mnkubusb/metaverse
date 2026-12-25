import { hasModel } from './models';
import type { SceneProp } from './types';

/** Props scene.ts builds itself (it skips doors: the building's entrance draws them). */
const BUILT = new Set(['tree-a', 'tree-b', 'lamp', 'lamp-post', 'bench', 'platform-bench', 'bench-long', 'bike', 'bin', 'hedge',
  'gate-pillar', 'flag', 'canopy', 'canopy-red', 'statue', 'marigold', 'bell-arch', 'door', 'sign-hostels', 'sign-welcome', 'notice-board', 'board']);

/** Whether an outdoor prop is drawn as its flat 2D picture. scene.ts goes by this, and so does the
 *  waiting screen, which stays up until these pictures are in. */
export const isCutout = ({ k, t }: SceneProp) =>
  !(t || BUILT.has(k) || hasModel(k) || k.startsWith('forest-') || k.startsWith('scooter') || k.startsWith('gate-arch'));
