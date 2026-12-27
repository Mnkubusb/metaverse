import type { spaceElement } from '@/components/space/SpaceElement';
import type { PlacedElement } from '@/lib/world3d/types';

// Human names for landmark elements of the seeded GEC Bilaspur campus map (element ids from the seed).
const PLACE_NAMES: Record<string, string> = {
  'campus-admin-block': 'Administrative Block',
  'campus-central-library': 'Central Library',
  'campus-auditorium': 'Auditorium',
  'campus-dept-civil': 'Civil Engineering',
  'campus-dept-mechanical': 'Mechanical Engineering',
  'campus-dept-mining': 'Mining Engineering',
  'campus-dept-electrical': 'Electrical Engineering',
  'campus-dept-cse': 'Computer Science & Engineering',
  'campus-dept-it': 'Information Technology',
  'campus-dept-etc': 'Electronics & Telecom',
  'campus-workshop': 'Central Workshop',
  'campus-canteen': 'Canteen',
  'campus-dispensary': 'Dispensary',
  'campus-boys-hostel-1': 'Boys Hostel 1',
  'campus-boys-hostel-2': 'Boys Hostel 2',
  'campus-first-year-hostel': 'First Year Hostel',
  'campus-girls-hostel-1': 'Girls Hostel 1',
  'campus-girls-hostel-2': 'Girls Hostel 2',
  'campus-sports-ground': 'Sports Ground',
  'campus-basketball-court': 'Basketball Court',
  'campus-pond': 'Pond Garden',
  'campus-fountain': 'Main Plaza',
  'campus-parking': 'Parking',
  'campus-gate-arch': 'Main Gate',
  'campus-tea-stall': 'Chai Stall',
  'campus-water-tower': 'Water Tower',
};

export interface Place {
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export function findPlaces(elements: spaceElement[]): Place[] {
  return elements
    .filter((e) => PLACE_NAMES[e.element.id])
    .map((e) => ({ name: PLACE_NAMES[e.element.id]!, x: e.x, y: e.y, w: e.element.width, h: e.element.height }));
}

// What is placed in a room, as the 3D view takes it. Doors carry the name of the place they lead to.
export function placedIn(placed: spaceElement[], areas: { id: string; name: string }[] | undefined): PlacedElement[] {
  const nameOf = new Map((areas ?? []).map((a) => [a.id, a.name]));
  return placed.map((e) => ({
    id: e.id, kind: e.element.id.replace(/^campus-/, ''), img: e.element.imageUrl,
    x: e.x, y: e.y, w: e.element.width, h: e.element.height, layer: e.element.layer ?? 'objects',
    label: e.to ? nameOf.get(e.to.area) : undefined,
  }));
}

// How to leave the room you are in and what else its floor marks mean. `placed`: what is in it.
export function roomHint(areaId: string, placed: Pick<spaceElement, 'element' | 'to'>[], touch: boolean): string {
  if (/-\d+f$/.test(areaId)) return 'Take the stairs (orange arrows) down to the ground floor.';
  const leads = (kind: string) => placed.find((e) => e.element.id === `campus-${kind}` && e.to)?.to?.area;
  const out = leads('door-out'), hints: string[] = [];
  if (out) hints.push(`${touch ? 'Step on the green mat' : 'Walk onto the green mat at the bottom'} to go back ${out === 'main' ? 'outside' : 'to the corridor'}.`);
  if (leads('door-in')) hints.push('Each door along the corridor leads to the department on its board.');
  if (leads('stairs-up')) hints.push('Green arrows lead upstairs.');
  return hints.join(' ');
}

// Closest landmark within `range` tiles of (x, y), measured to the edge of its footprint.
export function nearestPlace(places: Place[], x: number, y: number, range = 3): string | null {
  let best: { name: string; d: number } | null = null;
  for (const p of places) {
    const dx = Math.max(p.x - x, 0, x - (p.x + p.w - 1));
    const dy = Math.max(p.y - y, 0, y - (p.y + p.h - 1));
    const d = Math.max(dx, dy);
    if (d <= range && (!best || d < best.d)) best = { name: p.name, d };
  }
  return best?.name ?? null;
}
