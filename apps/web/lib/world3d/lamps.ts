import * as THREE from 'three';
import type { Pt } from './geometry';

const LIGHTS = 4, SHADOWED = 2; // a fixed number: three.js builds its shaders for it
const HEAD = 1.9, BRIGHT = 15, FADE = 4; // (fades per second)

/**
 * Which `n` lamps should be lit for someone at x, z. Lamps in `now` keep their place in the list,
 * and are only given up for one that is clearly nearer.
 */
export function nearestLamps(spots: readonly Pt[], x: number, z: number, n: number, now: readonly number[]): number[] {
  const far = (i: number) => Math.hypot(spots[i]![0] - x, spots[i]![1] - z) * (now.includes(i) ? 0.8 : 1);
  const best = spots.map((_, i) => i).sort((a, b) => far(a) - far(b)).slice(0, n);
  const fresh = best.filter((i) => !now.includes(i));
  const out = now.slice(0, n).map((i) => (best.includes(i) ? i : fresh.shift())).filter((i): i is number => i !== undefined);
  return [...out, ...fresh];
}

/**
 * Real light from the street lamps round the player after dark; lamps further off only glow. The
 * lights stay in the scene, dark, by day: their number is built into every shader, and changing
 * it at dusk would stall the game while they are all made again.
 */
export class LampLights {
  readonly group = new THREE.Group();
  private spots: readonly Pt[] = [];
  private on = false;
  private slots = Array.from({ length: LIGHTS }, (_, i) => {
    const light = new THREE.SpotLight(0xffc98a, 0, 9, 1.12, 0.85, 1.7);
    if (i < SHADOWED) {
      light.castShadow = true;
      light.shadow.intensity = 0;
      light.shadow.autoUpdate = false;
      light.shadow.mapSize.set(512, 512);
      light.shadow.camera.near = 0.15;
      light.shadow.bias = -0.002;
      light.shadow.normalBias = 0.02;
    }
    this.group.add(light, light.target);
    return { light, lamp: -1, level: 0 };
  });

  constructor() { this.group.visible = false; }

  /** Lamps of the world (where their heads are; none in rooms and on slow machines), whether they are on, and whether two of them cast shadows. */
  set(spots: readonly Pt[], on: boolean, shadows: boolean) {
    if (spots !== this.spots) for (const s of this.slots) { s.lamp = -1; s.level = 0; }
    this.spots = spots;
    this.on = on;
    this.group.visible = spots.length > 0;
    for (const { light } of this.slots) {
      if (!on) light.intensity = 0;
      if (!light.castShadow) continue;
      light.shadow.autoUpdate = on && shadows;
      light.shadow.intensity = on && shadows ? 1 : 0;
    }
  }

  update(x: number, z: number, seconds: number) {
    if (!this.on || !this.group.visible) return;
    const lit = this.slots.map((s) => s.lamp), want = nearestLamps(this.spots, x, z, LIGHTS, lit.filter((i) => i >= 0));
    // those still wanted stay where they are; the rest take the new ones
    const fresh = want.filter((i) => !lit.includes(i));
    for (const s of this.slots) {
      if (s.lamp >= 0 && want.includes(s.lamp)) s.level = Math.min(1, s.level + seconds * FADE);
      else if (s.level > 0) s.level = Math.max(0, s.level - seconds * FADE);
      else {
        s.lamp = fresh.shift() ?? -1;
        const at = this.spots[s.lamp];
        if (at) { s.light.position.set(at[0], HEAD, at[1]); s.light.target.position.set(at[0], 0, at[1] + 0.15); }
      }
      s.light.intensity = BRIGHT * s.level;
    }
  }

  dispose() { for (const s of this.slots) s.light.dispose(); }
}
