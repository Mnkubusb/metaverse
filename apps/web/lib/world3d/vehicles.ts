import * as THREE from 'three';
import { MeshBuilder } from './geometry';
import type { Materials } from './materials';

// Shared shape: a commuter motorcycle, parked all over an Indian campus (cars are downloaded models, models.ts).
let bikeParts: { paint: THREE.BufferGeometry; dark: THREE.BufferGeometry; chrome: THREE.BufferGeometry } | null = null;
/** Frees the GPU copies of the shared bike shapes (they upload again when next drawn). */
export const releaseBikeGeometry = () => { if (bikeParts) Object.values(bikeParts).forEach((g) => g.dispose()); };

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Front wheel towards +x, standing on the ground. */
export function bikeGeometry() {
  if (bikeParts) return bikeParts;
  const paint = new MeshBuilder(), dark = new MeshBuilder(), chrome = new MeshBuilder();
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion();
  const put = (to: MeshBuilder, g: THREE.BufferGeometry, at: THREE.Vector3, turn = new THREE.Euler(), size = V(1, 1, 1)) => { to.add(g, m4.compose(at, q.setFromEuler(turn), size)); g.dispose(); };
  /** a round bar between two points */
  const rod = (to: MeshBuilder, a: THREE.Vector3, b: THREE.Vector3, r: number, sides = 6) => {
    const g = new THREE.CylinderGeometry(r, r, a.distanceTo(b), sides, 1, r < 0.008);
    to.add(g, m4.compose(a.clone().lerp(b, 0.5), q.setFromUnitVectors(V(0, 1, 0), b.clone().sub(a).normalize()), V(1, 1, 1)));
    g.dispose();
  };
  const bent = (to: MeshBuilder, points: THREE.Vector3[], r: number, steps = 12) => put(to, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), steps, r, 6), V(0, 0, 0));
  const R = 0.162;
  for (const x of [0.36, -0.36]) {
    put(dark, new THREE.TorusGeometry(0.13, 0.032, 8, 22), V(x, R, 0));
    put(chrome, new THREE.TorusGeometry(0.103, 0.010, 5, 20), V(x, R, 0));
    rod(chrome, V(x, R, -0.04), V(x, R, 0.04), 0.022, 8);
    for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2; rod(chrome, V(x, R, i % 2 ? 0.02 : -0.02), V(x + Math.cos(a) * 0.1, R + Math.sin(a) * 0.1, 0), 0.0035, 3); }
    put(chrome, new THREE.CylinderGeometry(0.055, 0.055, 0.008, 14), V(x, R, x > 0 ? 0.035 : -0.035), new THREE.Euler(Math.PI / 2, 0, 0)); // brake disc, sprocket
    // mudguard: an arc of a flattened ring over the wheel
    put(paint, new THREE.TorusGeometry(0.178, 0.026, 6, 12, x > 0 ? 1.9 : 1.7), V(x, R, 0), new THREE.Euler(0, 0, x > 0 ? 0.75 : 0.95), V(1, 1, 1.6));
  }
  // frame, forks, swinging arm
  for (const z of [0.05, -0.05]) { rod(chrome, V(0.36, R, z), V(0.27, 0.56, z), 0.012); rod(dark, V(-0.36, R, z), V(-0.06, 0.2, z), 0.014); rod(chrome, V(-0.32, 0.2, z * 1.3), V(-0.25, 0.42, z * 1.3), 0.014); }
  rod(dark, V(0.27, 0.52, 0), V(0.1, 0.17, 0), 0.018); rod(dark, V(0.25, 0.5, 0), V(-0.3, 0.42, 0), 0.018);
  // engine: crankcase, and a finned cylinder leaning forward
  put(dark, new THREE.CapsuleGeometry(0.06, 0.1, 3, 8), V(-0.01, 0.2, 0), new THREE.Euler(0, 0, Math.PI / 2), V(1, 1, 1.05));
  for (let i = 0; i < 5; i++) put(i % 2 ? chrome : dark, new THREE.CylinderGeometry(0.056 - i * 0.002, 0.056 - i * 0.002, 0.014, 10), V(0.05 + i * 0.007, 0.26 + i * 0.021, 0), new THREE.Euler(0, 0, -0.32));
  put(chrome, new THREE.CylinderGeometry(0.045, 0.045, 0.02, 12), V(-0.02, 0.2, 0.075), new THREE.Euler(Math.PI / 2, 0, 0));
  // tank, side panels, tail
  put(paint, new THREE.SphereGeometry(1, 14, 10), V(0.1, 0.475, 0), new THREE.Euler(0, 0, 0.12), V(0.175, 0.078, 0.082));
  put(paint, new THREE.SphereGeometry(1, 10, 8), V(-0.13, 0.37, 0), new THREE.Euler(0, 0, 0.2), V(0.1, 0.07, 0.066));
  put(paint, new THREE.SphereGeometry(1, 10, 8), V(-0.36, 0.45, 0), new THREE.Euler(0, 0, -0.25), V(0.13, 0.038, 0.055));
  put(chrome, new THREE.CylinderGeometry(0.02, 0.02, 0.012, 10), V(0.13, 0.553, 0));
  // seat, a little higher for the passenger
  put(dark, new THREE.CapsuleGeometry(0.06, 0.12, 3, 8), V(-0.1, 0.485, 0), new THREE.Euler(0, 0, Math.PI / 2), V(0.55, 1, 1.05));
  put(dark, new THREE.CapsuleGeometry(0.055, 0.12, 3, 8), V(-0.27, 0.51, 0), new THREE.Euler(0, 0, Math.PI / 2 - 0.06), V(0.55, 1, 1));
  // headlamp in its cowl, instruments, bars, mirrors, tail lamp
  put(paint, new THREE.SphereGeometry(0.068, 12, 9), V(0.33, 0.53, 0), new THREE.Euler(), V(0.85, 1, 1));
  put(chrome, new THREE.CylinderGeometry(0.052, 0.052, 0.012, 14), V(0.385, 0.53, 0), new THREE.Euler(0, 0, Math.PI / 2));
  put(dark, new THREE.CylinderGeometry(0.03, 0.03, 0.02, 10), V(0.29, 0.6, 0), new THREE.Euler(0, 0, 0.5));
  bent(chrome, [V(0.2, 0.62, 0.2), V(0.25, 0.63, 0.12), V(0.28, 0.585, 0.04), V(0.28, 0.585, -0.04), V(0.25, 0.63, -0.12), V(0.2, 0.62, -0.2)], 0.009, 16);
  for (const s of [1, -1]) {
    rod(dark, V(0.2, 0.62, 0.2 * s), V(0.225, 0.627, 0.145 * s), 0.016, 7);
    rod(chrome, V(0.245, 0.63, 0.12 * s), V(0.255, 0.72, 0.16 * s), 0.005, 4);
    put(dark, new THREE.SphereGeometry(0.036, 9, 7), V(0.257, 0.735, 0.165 * s), new THREE.Euler(), V(0.35, 0.8, 1.15));
    rod(dark, V(-0.02, 0.16, 0.05 * s), V(-0.02, 0.15, 0.13 * s), 0.01, 5); // foot rests
  }
  // exhaust: down from the engine, under it, out behind
  bent(chrome, [V(0.09, 0.27, 0.05), V(0.13, 0.19, 0.075), V(0.04, 0.12, 0.085), V(-0.14, 0.135, 0.09)], 0.014);
  rod(chrome, V(-0.12, 0.135, 0.09), V(-0.47, 0.215, 0.095), 0.028, 10);
  rod(dark, V(-0.02, 0.14, -0.05), V(0.03, 0.012, -0.14), 0.01, 5); // side stand
  bikeParts = { paint: paint.build(), dark: dark.build(), chrome: chrome.build() };
  return bikeParts;
}

export interface ParkedBike { x: number; z: number; turn: number; colour: number }

/** Every parked motorcycle, front wheels towards -z (north), leaning on their stands: one draw per part. */
export function buildBikes(list: ParkedBike[], mats: Materials): THREE.Group | null {
  if (!list.length) return null;
  const g = new THREE.Group(), at = new THREE.Object3D(), colour = new THREE.Color(), parts = bikeGeometry();
  for (const [geo, m, painted] of [[parts.dark, mats.plain(0x151617, { roughness: 0.62 }), false], [parts.chrome, mats.plain(0xc8ccd0, { roughness: 0.2, metalness: 1, envMapIntensity: 1.3 }), false], [parts.paint, mats.paint(0xffffff), true]] as const) {
    const mesh = new THREE.InstancedMesh(geo, m, list.length);
    list.forEach((b, i) => {
      at.position.set(b.x, 0, b.z);
      at.rotation.set(0, Math.PI / 2 + b.turn, 0);
      at.rotateX(0.14);
      at.updateMatrix();
      mesh.setMatrixAt(i, at.matrix);
      if (painted) mesh.setColorAt(i, colour.setHex(b.colour));
    });
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    g.add(mesh);
  }
  return g;
}
