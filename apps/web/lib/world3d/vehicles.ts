import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Materials } from './materials';

// Shared shape: a commuter motorcycle, parked all over an Indian campus (cars are downloaded models, models.ts).
let bikeParts: { paint: THREE.BufferGeometry; dark: THREE.BufferGeometry; chrome: THREE.BufferGeometry } | null = null;
/** Frees the GPU copies of the shared bike shapes (they upload again when next drawn). */
export const releaseBikeGeometry = () => { if (bikeParts) Object.values(bikeParts).forEach((g) => g.dispose()); };

function box(w: number, h: number, d: number, x: number, y: number, z: number) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return g;
}

function bikeGeometry() {
  if (bikeParts) return bikeParts;
  const tyre = (x: number) => {
    const g = new THREE.TorusGeometry(0.125, 0.035, 8, 18);
    g.translate(x, 0.16, 0);
    return g;
  };
  const dark = mergeGeometries([
    tyre(0.36), tyre(-0.36),
    box(0.3, 0.16, 0.12, 0.0, 0.24, 0),        // engine
    box(0.44, 0.05, 0.13, -0.16, 0.47, 0),     // seat
    box(0.05, 0.3, 0.03, 0.33, 0.33, 0.045), box(0.05, 0.3, 0.03, 0.33, 0.33, -0.045), // forks
    box(0.03, 0.03, 0.34, 0.27, 0.6, 0),       // handlebar
    box(0.05, 0.05, 0.05, 0.27, 0.6, 0.17), box(0.05, 0.05, 0.05, 0.27, 0.6, -0.17),   // grips
  ])!;
  const paint = mergeGeometries([
    box(0.3, 0.13, 0.15, 0.1, 0.44, 0),        // tank
    box(0.3, 0.07, 0.12, -0.3, 0.4, 0),        // tail
    box(0.22, 0.03, 0.09, 0.36, 0.31, 0),      // front mudguard
    box(0.08, 0.1, 0.12, 0.31, 0.52, 0),       // headlamp cowl
  ])!;
  const chrome = mergeGeometries([
    box(0.5, 0.035, 0.035, -0.2, 0.2, 0.08),   // exhaust
    box(0.02, 0.07, 0.09, 0.355, 0.52, 0),     // headlamp
    box(0.03, 0.22, 0.03, 0.29, 0.5, 0),       // steering column
  ])!;
  bikeParts = { paint, dark, chrome };
  return bikeParts;
}

/** A parked motorcycle on its stand, front wheel towards -z (north), leaning a little. */
export function makeBike(mats: Materials, colour: number, x: number, z: number, turn: number) {
  const p = bikeGeometry();
  const g = new THREE.Group();
  const add = (geo: THREE.BufferGeometry, m: THREE.Material) => {
    const mesh = new THREE.Mesh(geo, m);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    g.add(mesh);
  };
  add(p.dark, mats.plain(0x151617, { roughness: 0.75 }));
  add(p.paint, mats.plain(colour, { roughness: 0.3, metalness: 0.55, envMapIntensity: 1.2 }));
  add(p.chrome, mats.plain(0xc8ccd0, { roughness: 0.2, metalness: 0.95, envMapIntensity: 1.5 }));
  g.position.set(x, 0, z);
  g.rotation.set(0, Math.PI / 2 + turn, 0);
  g.rotateX(0.14); // side stand
  return g;
}
