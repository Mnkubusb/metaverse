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

/** The surroundings as polished things show them: the hour's sky over sunlit ground, a moonlit night, or a room's lamps. */
export function skyEnvironment(renderer: THREE.WebGLRenderer, s: SkyState): THREE.WebGLRenderTarget {
  const scene = new THREE.Scene(), made: { dispose(): void }[] = [];
  const shape = <T extends THREE.BufferGeometry>(g: T) => { made.push(g); return g; };
  const flat = (o: THREE.MeshBasicMaterialParameters & { bright?: number }) => { const { bright = 1, ...rest } = o, m = new THREE.MeshBasicMaterial({ side: THREE.BackSide, ...rest }); m.color.multiplyScalar(bright); made.push(m); return m; };
  if (s.indoors) {
    scene.add(new THREE.Mesh(shape(new THREE.BoxGeometry(12, 5, 12)), flat({ color: 0xd2d4d6, bright: 1.5 })));
    const tube = shape(new THREE.BoxGeometry(3, 0.1, 0.35)), glow = flat({ color: 0xfff4e0, bright: 14, side: THREE.FrontSide });
    for (const x of [-3, 3]) for (const z of [-3, 0, 3]) { const t = new THREE.Mesh(tube, glow); t.position.set(x, 2.4, z); scene.add(t); }
  } else {
    if (s.night) {
      const dome = shape(new THREE.SphereGeometry(500, 24, 16)), p = dome.attributes.position!, c = new Float32Array(p.count * 3);
      const low = new THREE.Color(0x2a3550), high = new THREE.Color(0x0a1226), v = new THREE.Color();
      for (let i = 0; i < p.count; i++) v.copy(low).lerp(high, Math.min(1, Math.max(0, p.getY(i) / 250))).toArray(c, i * 3);
      dome.setAttribute('color', new THREE.BufferAttribute(c, 3));
      scene.add(new THREE.Mesh(dome, flat({ vertexColors: true })));
      const moon = new THREE.Mesh(shape(new THREE.SphereGeometry(14, 12, 8)), flat({ color: 0xcfdcff, bright: 9, side: THREE.FrontSide }));
      moon.position.copy(s.sun).multiplyScalar(420);
      scene.add(moon);
    } else {
      const sky = new Sky(), u = sky.material.uniforms;
      sky.scale.setScalar(800);
      u.sunPosition!.value.copy(s.sun);
      u.turbidity!.value = 5.5;
      u.rayleigh!.value = 1.7;
      scene.add(sky);
      made.push(sky.geometry, sky.material);
    }
    // the ground: what the underside of things reflects
    scene.add(new THREE.Mesh(shape(new THREE.SphereGeometry(390, 24, 6, 0, Math.PI * 2, Math.PI * 0.505, Math.PI * 0.495)), flat({ color: s.night ? 0x10141a : 0x6f7355, bright: s.night ? 1 : 0.6 + 0.6 * s.sun.y })));
  }
  const pmrem = new THREE.PMREMGenerator(renderer), out = pmrem.fromScene(scene, s.indoors ? 0.04 : 0.02);
  pmrem.dispose();
  made.forEach((m) => m.dispose());
  return out;
}
