import type { Pt } from './geometry';

export interface SceneFeature {
  k: string;            // building | road | lawn | court | paver | asphalt | water | sand | dirt | field | platform | rail | fob | fence | trail
  p: Pt[];
  n?: string;
  w?: number;           // roads / trails: width in tiles
  sub?: string;         // asphalt: parking | motorcycle_parking; buildings: shelter (a roof on posts)
  style?: string;       // buildings: roof style a-e
  floors?: number;
  holes?: Pt[][];
  house?: boolean;
  look?: string;        // buildings: a front of their own (looks.ts)
  front?: Pt;           // buildings: a way in through the west wall; the upper of the two tiles outside it
  t?: string;           // lawns: the board over their gate
  gate?: Pt;            // lawns: fenced and hedged, with a gate here
  hedge?: Pt[];         // lawns: the outline of the hedge that blocks the way (the lawn itself may run under a pavement)
}
export interface SceneProp { k: string; x: number; y: number; w: number; h: number; img: string; t?: string; /** the college gate: middles of its pillars, and tiles of wall either side */ gate?: GateSite; /** part of a hedge drawn along a lawn's outline */ row?: boolean }
export interface GateSite { x0: number; x1: number; z: number; left: number; right: number }
export interface SceneDoor { n: string; x: number; y: number }
export interface SceneData {
  id: string;
  width: number;
  height: number;
  spawn: [number, number];
  features: SceneFeature[];
  props: SceneProp[];
  doors: SceneDoor[];
  /** how green the ground is, read off a satellite picture: a grid of w x h cells (two tiles each), row by row, in base64 */
  cover?: { w: number; h: number; d: string };
  /** outdoor placements in the map the scene was made from (a space with a different count was edited) */
  placements?: number;
}

/** What the renderer needs to know about a player each frame. */
export interface ActorView {
  id: string;
  /** rendered position in tiles (tile centre = integer) */
  x: number;
  y: number;
  /** facing, radians: 0 = towards the camera (south), PI/2 = east */
  heading: number;
  /** tiles per second */
  speed: number;
  avatar: string;
  seated: boolean;
  /** which way a seated player faces (classroom benches face the board, park benches the path) */
  seatFacing?: number;
  self: boolean;
}

/** One placed map element, as the room builder needs it. */
export interface PlacedElement {
  id: string;        // the placement's id (screens are keyed by it)
  kind: string;      // element id without the "campus-" prefix
  img: string;
  x: number;
  y: number;
  w: number;
  h: number;
  layer: string;
  label?: string;    // doors: the name of the place they lead to
}
