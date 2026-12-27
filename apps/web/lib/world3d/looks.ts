// How the college's own buildings look, from pictures of them. The generator names one per building
// (tools/campus-map/campusmap/corrections.py, LOOK); facade.ts and fronts.ts build what they ask for.

export interface Look {
  wall: number; band: number;
  /** panels and edges in a second colour */
  accent: number;
  /** pairs of long ledges above and below every row of windows */
  ledges?: boolean;
  /** pilasters between the windows, arched heads upstairs, a panel under each upper window */
  arches?: boolean;
  /** a concrete grid over the south side, a chequered west one */
  grid?: boolean;
  /** railed balconies along the upper floors */
  balconies?: boolean;
  /** deep upright fins with panels between the floors */
  fins?: boolean;
  /** a wide porch before the door and a domed tower over it */
  porch?: boolean;
}

export const LOOKS: Record<string, Look | undefined> = {
  ledges: { wall: 0xf1eee6, band: 0x8a2f2a, accent: 0xa3352d, ledges: true },
  porch: { wall: 0xffe7b4, band: 0xa5382f, accent: 0xb03a30, arches: true, porch: true },
  grid: { wall: 0xece8e0, band: 0x9c3a31, accent: 0xb5382f, grid: true },
  worn: { wall: 0xd9d1bd, band: 0x8b8474, accent: 0x8b8474 },
  balconies: { wall: 0xfcebc2, band: 0xb0605a, accent: 0xc4736b, balconies: true },
  fins: { wall: 0xe9e6dd, band: 0x8f8d86, accent: 0x3f8d84, fins: true },
};
