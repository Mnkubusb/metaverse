import * as THREE from 'three';
import { viewOfSelf } from './foliage';
import type { Body } from './water';

/** What the water's shader needs to find its reflection; `uMirrorAt` is the level it was made for. */
export const mirrorUniforms = {
  uMirror: { value: null as THREE.Texture | null }, uMirrorMat: { value: new THREE.Matrix4() }, uMirrorAt: { value: 1e6 }, uMirrorShare: { value: 1 },
};

const frustum = new THREE.Frustum(), box = new THREE.Box3(), m4 = new THREE.Matrix4();

/** Water further off than this (tiles) just reflects sky: a second picture of the world isn't worth its cost. */
export const MIRROR_REACH = 24;

/** Level of the nearest water the camera sees from above, and how fully it shows the world (fading out towards `reach`); null when there is none. */
export function mirrorFor(bodies: readonly Body[], camera: THREE.PerspectiveCamera, reach: number): { level: number; share: number } | null {
  frustum.setFromProjectionMatrix(m4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const eye = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
  let best: number | null = null, near = reach;
  for (const b of bodies) {
    if (eye.y <= b.level + 0.05) continue;
    box.makeEmpty();
    for (const [x, z] of b.ring) { box.expandByPoint(new THREE.Vector3(x, b.level - 0.01, z)); box.expandByPoint(new THREE.Vector3(x, b.level + 0.01, z)); }
    const d = box.distanceToPoint(eye);
    if (d < near && frustum.intersectsBox(box)) { near = d; best = b.level; }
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

/** Draws the world as the water reflects it, at a fraction of the screen's size. */
export class WaterMirror {
  private target: THREE.WebGLRenderTarget | null = null;
  private camera = new THREE.PerspectiveCamera();
  private size = new THREE.Vector2();
  private self = new THREE.Vector3();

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

  /** Is there a picture to show for water at this level? */
  ready(level: number) { return mirrorUniforms.uMirrorAt.value === level; }

  /** Water goes back to reflecting plain sky. */
  off() { mirrorUniforms.uMirrorAt.value = 1e6; }

  dispose() {
    this.off();
    mirrorUniforms.uMirror.value = null;
    this.target?.dispose();
    this.target = null;
  }
}
