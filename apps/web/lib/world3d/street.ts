import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MeshBuilder } from './geometry';

// Street furniture made from round and bevelled shapes. Each adds to builders the scene draws in one go.

const m4 = new THREE.Matrix4();
const turned = (to: MeshBuilder, rTop: number, rFoot: number, x: number, y0: number, y1: number, z: number, sides = 10, open = false) => {
  const g = new THREE.CylinderGeometry(rTop, rFoot, y1 - y0, sides, 1, open);
  to.add(g, m4.makeTranslation(x, (y0 + y1) / 2, z));
  g.dispose();
};
const tube = (to: MeshBuilder, points: [number, number, number][], r: number, steps: number, sides = 6) => {
  const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), steps, r, sides);
  to.add(g);
  g.dispose();
};

/** A street lamp: turned foot, tapering pole, arm curving out over the path to a hooded head. */
export function lampPost(metal: MeshBuilder, heads: MeshBuilder, x: number, z: number) {
  turned(metal, 0.06, 0.085, x, 0, 0.1, z);
  turned(metal, 0.042, 0.055, x, 0.1, 0.32, z);
  turned(metal, 0.052, 0.052, x, 0.32, 0.35, z);
  turned(metal, 0.022, 0.034, x, 0.35, 1.78, z, 8, true);
  tube(metal, [[x, 1.77, z], [x, 1.95, z + 0.04], [x, 2.02, z + 0.18], [x, 2.0, z + 0.33]], 0.02, 10);
  metal.bevelBox(x - 0.075, 1.955, z + 0.27, x + 0.075, 2.01, z + 0.53, 0.02);
  heads.bevelBox(x - 0.06, 1.93, z + 0.29, x + 0.06, 1.96, z + 0.51, 0.008);
}

/** A round litter bin with a rim and a domed lid on posts. */
export function litterBin(body: MeshBuilder, metal: MeshBuilder, x: number, z: number) {
  turned(body, 0.17, 0.14, x, 0.03, 0.36, z, 16);
  turned(metal, 0.12, 0.12, x, 0, 0.03, z, 12);
  turned(metal, 0.18, 0.18, x, 0.35, 0.375, z, 16);
  for (const s of [-1, 1]) turned(metal, 0.01, 0.01, x + s * 0.13, 0.37, 0.48, z, 5, true);
  const dome = new THREE.SphereGeometry(0.18, 16, 5, 0, Math.PI * 2, 0, Math.PI / 2);
  body.add(dome, m4.makeScale(1, 0.4, 1).setPosition(x, 0.475, z));
  dome.dispose();
  turned(metal, 0.18, 0.18, x, 0.465, 0.478, z, 16);
}

/** A slatted park bench from x0 to x1, facing +z, on curled iron legs. */
export function bench(wood: MeshBuilder, metal: MeshBuilder, x0: number, x1: number, z: number) {
  for (let s = 0; s < 4; s++) wood.bevelBox(x0, 0.255 - (s === 3 ? 0.008 : 0), z - 0.2 + s * 0.095, x1, 0.28 - (s === 3 ? 0.008 : 0), z - 0.12 + s * 0.095, 0.008, 1.5);
  for (let s = 0; s < 3; s++) wood.bevelBox(x0, 0.335 + s * 0.095, z - 0.262 - s * 0.018, x1, 0.41 + s * 0.095, z - 0.238 - s * 0.018, 0.008, 1.5);
  for (const x of [x0 + 0.12, x1 - 0.12]) {
    tube(metal, [[x, 0.0, z - 0.29], [x, 0.14, z - 0.22], [x, 0.26, z - 0.225], [x, 0.44, z - 0.27], [x, 0.61, z - 0.315]], 0.014, 10, 5);
    tube(metal, [[x, 0.0, z + 0.2], [x, 0.12, z + 0.13], [x, 0.24, z + 0.17]], 0.014, 7, 5);
    tube(metal, [[x, 0.24, z - 0.22], [x, 0.235, z], [x, 0.24, z + 0.17]], 0.012, 5, 5);
    tube(metal, [[x, 0.42, z - 0.265], [x, 0.44, z - 0.1], [x, 0.43, z + 0.1], [x, 0.36, z + 0.17], [x, 0.24, z + 0.165]], 0.013, 12, 5); // arm rest
  }
}

/** The campus gate from x0 to x1: two panelled pillars on plinths carrying a corniced beam. */
export function gateway(body: MeshBuilder, trim: MeshBuilder, x0: number, x1: number, z: number) {
  for (const px of [x0, x1 - 0.45]) {
    const c = px + 0.225;
    trim.bevelBox(c - 0.27, 0, z - 0.27, c + 0.27, 0.2, z + 0.27, 0.025, 2);
    body.bevelBox(px, 0.2, z - 0.22, px + 0.45, 2.0, z + 0.22, 0.03, 2);
    for (const s of [1, -1]) body.bevelBox(c - 0.14, 0.42, z + s * 0.2, c + 0.14, 1.72, z + s * 0.245, 0.015, 2); // raised panels
    trim.bevelBox(c - 0.26, 1.84, z - 0.26, c + 0.26, 1.92, z + 0.26, 0.02, 2);
  }
  body.bevelBox(x0 - 0.1, 2.0, z - 0.26, x1 + 0.1, 2.6, z + 0.26, 0.03, 2);
  trim.bevelBox(x0 - 0.16, 1.94, z - 0.3, x1 + 0.16, 2.02, z + 0.3, 0.02, 2);
  trim.bevelBox(x0 - 0.18, 2.58, z - 0.33, x1 + 0.18, 2.66, z + 0.33, 0.02, 2);
  trim.bevelBox(x0 - 0.1, 2.66, z - 0.25, x1 + 0.1, 2.71, z + 0.25, 0.015, 2);
}

/** A painted board, lettered on both faces. */
export function signBoard(w: number, h: number) {
  const front = new THREE.PlaneGeometry(w, h), back = new THREE.PlaneGeometry(w, h).rotateY(Math.PI), both = mergeGeometries([front, back]);
  front.dispose(); back.dispose();
  return both;
}
