import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Materials } from './materials';

// Shared shapes: a hatchback and a commuter motorcycle, the two things parked all over an Indian campus.
let carParts: { body: THREE.BufferGeometry; glass: THREE.BufferGeometry; wheels: THREE.BufferGeometry; lamps: THREE.BufferGeometry; tails: THREE.BufferGeometry } | null = null;
let bikeParts: { paint: THREE.BufferGeometry; dark: THREE.BufferGeometry; chrome: THREE.BufferGeometry } | null = null;

/** A side profile (x along the car, y up) extruded across the car's width, centred on z = 0. */
function extrudeProfile(points: [number, number][], width: number, bevel: number) {
  const shape = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: width - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 4 });
  g.translate(0, 0, -(width - bevel * 2) / 2);
  return g;
}

function wheel(r: number, w: number, x: number, z: number) {
  const g = new THREE.CylinderGeometry(r, r, w, 14);
  g.rotateX(Math.PI / 2);
  g.translate(x, r, z);
  return g;
}

function box(w: number, h: number, d: number, x: number, y: number, z: number) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return g;
}

function carGeometry() {
  if (carParts) return carParts;
  const W = 0.74;
  const body = mergeGeometries([
    // lower body: bonnet, doors, boot
    extrudeProfile([[-0.86, 0.16], [0.86, 0.16], [0.88, 0.3], [0.84, 0.39], [0.4, 0.43], [-0.6, 0.44], [-0.86, 0.4], [-0.88, 0.28]], W, 0.03),
    // roof panel and the pillars under it
    extrudeProfile([[0.14, 0.615], [-0.44, 0.625], [-0.46, 0.64], [0.12, 0.635]], W - 0.1, 0.012),
  ])!;
  const glass = extrudeProfile([[0.4, 0.43], [0.16, 0.62], [-0.46, 0.63], [-0.64, 0.44]], W - 0.07, 0.012);
  const wheels = mergeGeometries([
    wheel(0.145, 0.1, 0.55, W / 2 - 0.04), wheel(0.145, 0.1, 0.55, -W / 2 + 0.04),
    wheel(0.145, 0.1, -0.55, W / 2 - 0.04), wheel(0.145, 0.1, -0.55, -W / 2 + 0.04),
    box(1.6, 0.06, W - 0.1, 0, 0.14, 0), // underbody shadow gap
  ])!;
  const lamps = mergeGeometries([box(0.02, 0.06, 0.16, 0.885, 0.33, 0.25), box(0.02, 0.06, 0.16, 0.885, 0.33, -0.25)])!;
  const tails = mergeGeometries([box(0.02, 0.06, 0.14, -0.885, 0.34, 0.26), box(0.02, 0.06, 0.14, -0.885, 0.34, -0.26)])!;
  carParts = { body, glass, wheels, lamps, tails };
  return carParts;
}

/** A parked car centred on (x, z); `alongX` parks it east-west, `flip` turns it round. */
export function makeCar(mats: Materials, colour: number, x: number, z: number, alongX: boolean, flip: boolean) {
  const p = carGeometry();
  const g = new THREE.Group();
  const add = (geo: THREE.BufferGeometry, m: THREE.Material, cast: boolean) => {
    const mesh = new THREE.Mesh(geo, m);
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    g.add(mesh);
  };
  add(p.body, mats.plain(colour, { roughness: 0.3, metalness: 0.6, envMapIntensity: 1.3 }), true);
  add(p.glass, mats.plain(0x18222c, { roughness: 0.06, metalness: 0.9, envMapIntensity: 1.8 }), false);
  add(p.wheels, mats.plain(0x121314, { roughness: 0.9 }), true);
  add(p.lamps, mats.plain(0xf4f1e6, { roughness: 0.2, metalness: 0.4, emissive: 0xfff2cc, emissiveIntensity: 0.15 }), false);
  add(p.tails, mats.plain(0x9c1c1c, { roughness: 0.3, emissive: 0x5c0b0b, emissiveIntensity: 0.4 }), false);
  g.position.set(x, 0, z);
  g.rotation.y = (alongX ? 0 : Math.PI / 2) + (flip ? Math.PI : 0);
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
