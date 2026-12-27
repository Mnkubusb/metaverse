// Light that shaders outside three.js's own lighting need to know about: water, mist, petals.
import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';

/** Shared uniforms; World3D keeps them current with the time of day. */
export const sceneLight = {
  uSun: { value: new THREE.Vector3(0, 1, 0) }, uSunColour: { value: new THREE.Color(1, 1, 1) },
  uSky: { value: new THREE.Color(0.3, 0.5, 0.8) }, uHorizon: { value: new THREE.Color(0.7, 0.8, 0.9) }, uDay: { value: 1 },
};

/** What the light that surfaces reflect depends on. */
export interface SkyState { sun: THREE.Vector3; night: boolean; indoors: boolean }
/** Whether it has to be worked out again. */
export function skyChanged(was: SkyState | null, now: SkyState) {
  if (!was || was.indoors !== now.indoors) return true;
  if (now.indoors) return false;
  return was.night !== now.night || (!now.night && was.sun.angleTo(now.sun) > 0.03);
}

/** How far the surroundings are captured to; everything in them has to be nearer. */
export const SURROUNDINGS_FAR = 1000;

/**
 * The surroundings as polished things show them: the hour's sky over sunlit ground, a moonlit
 * night, or a room's lamps. Its scenes and shaders are kept, so a new hour is quick to draw.
 */
export class Surroundings {
  private made: { dispose(): void }[] = [];
  private scenes: Partial<Record<'day' | 'night' | 'room', THREE.Scene>> = {};
  private sky: Sky | null = null;
  private ground: THREE.MeshBasicMaterial | null = null;
  private moon: THREE.Mesh | null = null;
  private pmrem: THREE.PMREMGenerator | null = null;

  private shape<T extends THREE.BufferGeometry>(g: T) { this.made.push(g); return g; }
  private flat(colour: number, bright: number, over: THREE.MeshBasicMaterialParameters = {}) {
    const m = new THREE.MeshBasicMaterial({ color: colour, side: THREE.BackSide, ...over });
    m.color.multiplyScalar(bright);
    this.made.push(m);
    return m;
  }
  /** what the underside of things reflects */
  private floor(m: THREE.Material) { return new THREE.Mesh(this.shape(new THREE.SphereGeometry(390, 24, 6, 0, Math.PI * 2, Math.PI * 0.505, Math.PI * 0.495)), m); }

  private room() {
    const scene = new THREE.Scene(), tube = this.shape(new THREE.BoxGeometry(3, 0.1, 0.35)), glow = this.flat(0xfff4e0, 14, { side: THREE.FrontSide });
    scene.add(new THREE.Mesh(this.shape(new THREE.BoxGeometry(12, 5, 12)), this.flat(0xd2d4d6, 1.5)));
    for (const x of [-3, 3]) for (const z of [-3, 0, 3]) { const t = new THREE.Mesh(tube, glow); t.position.set(x, 2.4, z); scene.add(t); }
    return scene;
  }

  private dark() {
    const scene = new THREE.Scene(), dome = this.shape(new THREE.SphereGeometry(500, 24, 16)), p = dome.attributes.position!, c = new Float32Array(p.count * 3);
    const low = new THREE.Color(0x2a3550), high = new THREE.Color(0x0a1226), v = new THREE.Color();
    for (let i = 0; i < p.count; i++) v.copy(low).lerp(high, Math.min(1, Math.max(0, p.getY(i) / 250))).toArray(c, i * 3);
    dome.setAttribute('color', new THREE.BufferAttribute(c, 3));
    this.moon = new THREE.Mesh(this.shape(new THREE.SphereGeometry(14, 12, 8)), this.flat(0xcfdcff, 9, { side: THREE.FrontSide }));
    scene.add(new THREE.Mesh(dome, this.flat(0xffffff, 1, { vertexColors: true })), this.moon, this.floor(this.flat(0x10141a, 1)));
    return scene;
  }

  private bright() {
    const scene = new THREE.Scene(), sky = this.sky = new Sky(), u = sky.material.uniforms;
    sky.scale.setScalar(800);
    u.turbidity!.value = 5.5;
    u.rayleigh!.value = 1.7;
    this.made.push(sky.geometry, sky.material);
    this.ground = this.flat(0xffffff, 1);
    scene.add(sky, this.floor(this.ground));
    return scene;
  }

  sceneFor(s: SkyState): THREE.Scene {
    if (s.indoors) return this.scenes.room ??= this.room();
    if (s.night) {
      const scene = this.scenes.night ??= this.dark();
      this.moon!.position.copy(s.sun).multiplyScalar(420);
      return scene;
    }
    const scene = this.scenes.day ??= this.bright();
    this.sky!.material.uniforms.sunPosition!.value.copy(s.sun);
    this.ground!.color.setHex(0x6f7355).multiplyScalar(0.6 + 0.6 * s.sun.y);
    return scene;
  }

  light(renderer: THREE.WebGLRenderer, s: SkyState): THREE.WebGLRenderTarget {
    this.pmrem ??= new THREE.PMREMGenerator(renderer);
    return this.pmrem.fromScene(this.sceneFor(s), s.indoors ? 0.04 : 0.02, 0.1, SURROUNDINGS_FAR);
  }

  dispose() {
    this.pmrem?.dispose();
    this.pmrem = null;
    this.made.forEach((m) => m.dispose());
    this.made = [];
    this.scenes = {};
  }
}
