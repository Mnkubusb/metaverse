import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { Materials } from './materials';

// Ready-made models for props (CC0: Quaternius and Isa Lousberg, see public/world3d/CREDITS.md).
// Each is scaled so its long side fills `length` tiles and turned so that side lies along the
// prop's footprint; `turn` adds a quarter-turn or so where a model's front needs to face the path.
interface Spec {
  file: string;
  /** tiles the model's longest horizontal side should span, as a fraction of the footprint's long side */
  fill: number;
  turn?: number;
  /** clip to loop (animals graze and shift about) */
  clip?: string;
  /** material that carries the body colour, for props that come in colours */
  paint?: string;
  /** the camera should not sit behind it */
  solid?: boolean;
}
const M = '/world3d/models/';
const CAR_PAINT: Record<string, number> = { green: 0x2f7d59, gray: 0x9aa1a8, orange: 0xd4622a };
const SPECS: Record<string, Spec> = {
  cow: { file: 'cow.glb', fill: 0.8, clip: 'Idle' },
  deer: { file: 'deer.glb', fill: 0.75, clip: 'Eating' },
  boat: { file: 'boat.glb', fill: 0.95 },
  'train-engine': { file: 'loco.glb', fill: 0.98, solid: true },
  'train-coach': { file: 'coach.glb', fill: 0.98, solid: true },
  'train-coach-red': { file: 'coach.glb', fill: 0.98, solid: true },
  'stall-chaat': { file: 'stall1.glb', fill: 0.9, solid: true },
  'stall-toys': { file: 'stall2.glb', fill: 0.9, solid: true },
  'stall-prasad': { file: 'stall1.glb', fill: 0.9, solid: true },
  'tea-stall': { file: 'stall2.glb', fill: 0.9, solid: true },
  fountain: { file: 'fountain.glb', fill: 0.95 },
  rock: { file: 'rock.glb', fill: 0.9 },
  'car-h-green': { file: 'car1.glb', fill: 0.92, paint: 'Blue', solid: true },
  'car-h-gray': { file: 'suv.glb', fill: 0.95, paint: 'White', solid: true },
  'car-h-orange': { file: 'car2.glb', fill: 0.92, paint: 'LightBlue', solid: true },
  'car-v-green': { file: 'car1.glb', fill: 0.92, paint: 'Blue', solid: true },
  'car-v-gray': { file: 'suv.glb', fill: 0.95, paint: 'White', solid: true },
  'car-v-orange': { file: 'car2.glb', fill: 0.92, paint: 'LightBlue', solid: true },
};

const ROUNDED = new Set(['car1.glb', 'car2.glb', 'suv.glb']);

export const hasModel = (key: string) => key in SPECS;

interface Template { scene: THREE.Object3D; clips: THREE.AnimationClip[]; size: THREE.Vector3; min: THREE.Vector3; centre: THREE.Vector3 }
const templates = new Map<string, Promise<Template>>();
function template(file: string) {
  let t = templates.get(file);
  if (!t) {
    t = new GLTFLoader().loadAsync(M + file).then((gltf) => {
      gltf.scene.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(gltf.scene);
      gltf.scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        // vehicles come faceted: round their panels off, keep their real edges
        if (ROUNDED.has(file)) { const flat = mesh.geometry; mesh.geometry = toCreasedNormals(flat, 0.62); flat.dispose(); }
        for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          const sm = m as THREE.MeshStandardMaterial;
          sm.metalness = Math.min(sm.metalness, 0.3);
          sm.roughness = Math.max(sm.roughness, 0.55);
          if (sm.name === 'Windows') { sm.roughness = 0.06; sm.metalness = 0.6; sm.envMapIntensity = 1.4; }
          if (ROUNDED.has(file) && sm.name === 'Grey') { sm.roughness = 0.28; sm.metalness = 0.9; sm.color.setHex(0xb4b8bc); } // wheels and trim
        }
      });
      return { scene: gltf.scene, clips: gltf.animations, size: box.getSize(new THREE.Vector3()), min: box.min.clone(), centre: box.getCenter(new THREE.Vector3()) };
    }, (err) => {
      templates.delete(file); // a dropped download is tried again next time the model is wanted
      throw err;
    });
    templates.set(file, t);
  }
  return t;
}

export interface ModelProp { key: string; x: number; y: number; w: number; h: number; seed: number; /** height it stands at (boats float on lowered water) */ level?: number }

/** Copies of a model that doesn't move, one draw for each of its parts however many there are. */
export function instanceModel(model: THREE.Object3D, places: THREE.Matrix4[], material: (m: THREE.Material) => THREE.Material = (m) => m): THREE.Group {
  const out = new THREE.Group(), at = new THREE.Matrix4();
  model.updateMatrixWorld(true);
  model.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const many = new THREE.InstancedMesh(mesh.geometry, Array.isArray(mesh.material) ? mesh.material.map(material) : material(mesh.material), places.length);
    places.forEach((p, i) => many.setMatrixAt(i, at.multiplyMatrices(p, mesh.matrixWorld)));
    many.castShadow = mesh.castShadow;
    many.receiveShadow = mesh.receiveShadow;
    many.computeBoundingSphere();
    out.add(many);
  });
  return out;
}

/** Where a model has to go to fill a prop's footprint. */
function standing(p: ModelProp, spec: Spec, t: Template) {
  // the footprint's long side, and the model's
  const vertical = p.key.startsWith('car-v'), wantX = p.w >= p.h && !vertical;
  const scale = ((vertical ? 2 : Math.max(p.w, 1)) * spec.fill) / Math.max(t.size.x, t.size.z);
  const turn = (t.size.x >= t.size.z === wantX ? 0 : Math.PI / 2) + (spec.turn ?? 0) + (p.seed % 2 && (spec.paint || spec.clip) ? Math.PI : 0);
  return new THREE.Matrix4().compose(new THREE.Vector3(p.x + p.w / 2, p.level ?? 0, p.y + p.h / 2), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), turn), new THREE.Vector3(scale, scale, scale))
    .multiply(new THREE.Matrix4().makeTranslation(-t.centre.x, -t.min.y, -t.centre.z));
}

/**
 * Stands a model on each prop's footprint. Returns straight away; models appear as they load.
 * `solid` receives the ones the camera should treat as obstacles.
 */
export function placeModels(props: ModelProp[], parent: THREE.Group, solid: THREE.Object3D[], mats: Materials) {
  const mixers: THREE.AnimationMixer[] = [], animals: THREE.Object3D[] = [];
  let gone = false;
  const kinds = new Map<string, ModelProp[]>();
  for (const p of props) kinds.set(p.key, [...(kinds.get(p.key) ?? []), p]);
  for (const [key, list] of kinds) {
    const spec = SPECS[key]!;
    template(spec.file).then((t) => {
      if (gone) return;
      const places = list.map((p) => standing(p, spec, t));
      if (!spec.clip || !t.clips.length) {
        const colour = CAR_PAINT[key.split('-').pop()!];
        const group = instanceModel(t.scene, places, (m) => (spec.paint && m.name === spec.paint && colour !== undefined ? mats.paint(colour) : m));
        if (spec.solid) solid.push(group);
        parent.add(group);
        return;
      }
      // animals move, each in its own time
      places.forEach((place, i) => {
        const model = cloneSkinned(t.scene), holder = new THREE.Group();
        holder.add(model);
        holder.applyMatrix4(place);
        mesh0(model);
        animals.push(model);
        const clip = t.clips.find((c) => c.name.split('|').pop() === spec.clip) ?? t.clips[0]!;
        const mixer = new THREE.AnimationMixer(model);
        mixer.clipAction(clip).play();
        mixer.setTime((list[i]!.seed % 97) / 10);
        mixers.push(mixer);
        parent.add(holder);
      });
    }).catch((err) => console.warn('model failed to load', spec.file, err));
  }
  return {
    update(dt: number) { for (const m of mixers) m.update(dt); },
    dispose() { gone = true; mixers.forEach((m) => m.stopAllAction()); animals.forEach(freeSkeletons); },
  };
}

/** Each copy of an animal has skeletons of its own, kept in textures. */
export function freeSkeletons(model: THREE.Object3D) {
  model.traverse((o) => (o as THREE.SkinnedMesh).skeleton?.dispose());
}

/** Frees the GPU copies of the loaded models (kept loaded; they upload again when next drawn). */
export function releaseModelTemplates() {
  for (const t of templates.values()) {
    t.then((tpl) => tpl.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.dispose();
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) disposeMaterial(m);
    }), () => undefined);
  }
}

function disposeMaterial(m: THREE.Material) {
  for (const v of Object.values(m)) if ((v as THREE.Texture)?.isTexture) (v as THREE.Texture).dispose();
  m.dispose();
}

/** Skinned meshes' bounds don't follow their bones; never cull them. */
function mesh0(model: THREE.Object3D) {
  model.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) o.frustumCulled = false; });
}
