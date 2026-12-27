import * as THREE from 'three';
import { viewOfSelf } from './foliage';
import type { Body } from './water';
import type { Pt } from './geometry';

/** What the water's shader needs to find its reflection; `uMirrorAt` is the level it was made for. */
export const mirrorUniforms = {
  uMirror: { value: null as THREE.Texture | null }, uMirrorMat: { value: new THREE.Matrix4() }, uMirrorAt: { value: 1e6 }, uMirrorShare: { value: 1 },
};

const frustum = new THREE.Frustum(), m4 = new THREE.Matrix4();

/** Water further off than this (tiles) just reflects sky: a second picture of the world isn't worth its cost. */
export const MIRROR_REACH = 24;

/** How fully (0-1) the water at one level shows the world. */
export interface Reflection { level: number; share: number }

const cutUp = new WeakMap<Body, Pt[][]>();
/** A water's outline as triangles, worked out once. */
function triangles(b: Body): Pt[][] {
  let out = cutUp.get(b);
  if (!out) {
    out = b.ring.length < 3 ? [] : THREE.ShapeUtils.triangulateShape(b.ring.map(([x, z]) => new THREE.Vector2(x, z)), []).map((t) => t.map((i) => b.ring[i]!));
    cutUp.set(b, out);
  }
  return out;
}

/** The part of a flat piece of water that the camera's view takes in (empty when none). */
function inView(piece: Pt[], level: number): Pt[] {
  let poly = piece;
  for (const { normal: n, constant } of frustum.planes) {
    const side = poly.map(([x, z]) => n.x * x + n.y * level + n.z * z + constant), kept: Pt[] = [];
    poly.forEach((p, i) => {
      const j = (i + 1) % poly.length, q = poly[j]!, a = side[i]!, b = side[j]!;
      if (a >= 0) kept.push(p);
      if (a >= 0 !== b >= 0) { const t = a / (a - b); kept.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
    });
    poly = kept;
    if (poly.length < 3) return [];
  }
  return poly;
}

/** From a point to a convex outline (0 inside). */
function gap(poly: Pt[], x: number, z: number) {
  let near = Infinity, left = false, right = false;
  poly.forEach(([ax, az], i) => {
    const [bx, bz] = poly[(i + 1) % poly.length]!, dx = bx - ax, dz = bz - az, turn = dx * (z - az) - dz * (x - ax);
    if (turn > 0) left = true; else if (turn < 0) right = true;
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    near = Math.min(near, Math.hypot(ax + dx * t - x, az + dz * t - z));
  });
  return left && right ? near : 0;
}

/** The nearest water the camera really sees from above, fading out towards `reach`; null when there is none. */
export function mirrorFor(bodies: readonly Body[], camera: THREE.PerspectiveCamera, reach: number): Reflection | null {
  frustum.setFromProjectionMatrix(m4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const { x, y, z } = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
  let best: number | null = null, near = reach;
  for (const b of bodies) {
    if (y <= b.level + 0.05) continue;
    for (const piece of triangles(b)) {
      const seen = inView(piece, b.level);
      if (!seen.length) continue;
      const d = Math.hypot(gap(seen, x, z), y - b.level);
      if (d < near) { near = d; best = b.level; }
    }
  }
  return best === null ? null : { level: best, share: Math.min(1, (reach - near) / 7) };
}

/** Buildings a reflection can do without: beyond the width of a river from the eye. */
export const unmirrored = (buildings: readonly { group: THREE.Object3D; box: THREE.Box3 }[], eye: THREE.Vector3) => buildings.filter((b) => b.box.distanceToPoint(eye) > 42).map((b) => b.group);

/** The camera as the water shows it: below the surface, looking up, seeing nothing under the surface itself. */
export function reflectedCamera(camera: THREE.PerspectiveCamera, level: number, out: THREE.PerspectiveCamera) {
  const eye = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld), ahead = new THREE.Vector3(0, 0, -1).transformDirection(camera.matrixWorld);
  out.near = camera.near; out.far = camera.far; out.fov = camera.fov; out.aspect = camera.aspect;
  out.position.set(eye.x, 2 * level - eye.y, eye.z);
  out.up.set(0, 1, 0);
  out.lookAt(out.position.x + ahead.x, out.position.y - ahead.y, out.position.z + ahead.z);
  out.updateMatrixWorld(true);
  out.projectionMatrix.copy(camera.projectionMatrix);
  // tilt the near plane onto the water, so beds and banks below it are cut away (Lengyel's method)
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -level - 0.01).applyMatrix4(out.matrixWorldInverse);
  const clip = new THREE.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant), e = out.projectionMatrix.elements;
  const q = new THREE.Vector4((Math.sign(clip.x) + e[8]!) / e[0]!, (Math.sign(clip.y) + e[9]!) / e[5]!, -1, (1 + e[10]!) / e[14]!);
  clip.multiplyScalar(2 / clip.dot(q));
  e[2] = clip.x; e[6] = clip.y; e[10] = clip.z + 1; e[14] = clip.w;
  out.projectionMatrixInverse.copy(out.projectionMatrix).invert();
  return out;
}

/** Seconds a full reflection takes to come or go. */
const FADE = 0.35;

/** Draws the world as the water reflects it, at a fraction of the screen's size. */
export class WaterMirror {
  private target: THREE.WebGLRenderTarget | null = null;
  private camera = new THREE.PerspectiveCamera();
  private size = new THREE.Vector2();
  private self = new THREE.Vector3();

  private shown: Reflection | null = null;

  constructor() { this.camera.matrixAutoUpdate = true; }

  /** `hide`: what must not be in the picture (the water itself, and what isn't worth drawing twice). */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, level: number, hide: readonly (THREE.Object3D | null | undefined)[]) {
    renderer.getDrawingBufferSize(this.size);
    const w = Math.max(1, Math.ceil(this.size.x * 0.35)), h = Math.max(1, Math.ceil(this.size.y * 0.35));
    this.target ??= new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType });
    this.target.setSize(w, h);
    reflectedCamera(camera, level, this.camera);
    const { autoUpdate, needsUpdate } = renderer.shadowMap, off = hide.filter((o): o is THREE.Object3D => !!o?.visible);
    this.self.copy(viewOfSelf.value);
    try {
      viewOfSelf.value.set(0, 0, -0.01); // no leaves stand between this camera and the player
      off.forEach((o) => { o.visible = false; });
      renderer.shadowMap.autoUpdate = renderer.shadowMap.needsUpdate = false; // the last frame's will do
      renderer.setRenderTarget(this.target);
      renderer.render(scene, this.camera);
      mirrorUniforms.uMirror.value = this.target.texture;
      mirrorUniforms.uMirrorMat.value.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
      mirrorUniforms.uMirrorAt.value = level;
    } finally {
      viewOfSelf.value.copy(this.self);
      off.forEach((o) => { o.visible = true; });
      renderer.setRenderTarget(null);
      renderer.shadowMap.autoUpdate = autoUpdate;
      renderer.shadowMap.needsUpdate = needsUpdate;
    }
  }

  /**
   * What to show this frame, given what the camera sees. There is one picture, so where water lies
   * at two levels (a weir) the old one fades to plain sky before the new one fades in.
   */
  follow(want: Reflection | null, seconds: number): Reflection | null {
    if (!want || !this.shown) return this.shown = want && { ...want };
    const s = this.shown, step = seconds / FADE, to = want.level === s.level ? want.share : 0;
    s.share = s.share < to ? Math.min(to, s.share + step) : Math.max(to, s.share - step);
    if (want.level !== s.level && s.share === 0) s.level = want.level;
    return s;
  }

  /** Is there a picture to show for water at this level? */
  ready(level: number) { return mirrorUniforms.uMirrorAt.value === level; }

  /** Water goes back to reflecting plain sky. */
  off() { mirrorUniforms.uMirrorAt.value = 1e6; this.shown = null; }

  /** Frees the picture; it is made again if it is needed later. */
  dispose() {
    this.off();
    mirrorUniforms.uMirror.value = null;
    this.target?.dispose();
    this.target = null;
  }
}
