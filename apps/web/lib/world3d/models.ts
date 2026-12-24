import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';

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
        for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          const sm = m as THREE.MeshStandardMaterial;
          sm.metalness = Math.min(sm.metalness, 0.3);
          sm.roughness = Math.max(sm.roughness, 0.55);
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

/**
 * Stands a model on each prop's footprint. Returns straight away; models appear as they load.
 * `solid` receives the ones the camera should treat as obstacles.
 */
export function placeModels(props: ModelProp[], parent: THREE.Group, solid: THREE.Object3D[]) {
  const mixers: THREE.AnimationMixer[] = [];
  const painted: THREE.Material[] = [];
  let gone = false;
  for (const p of props) {
    const spec = SPECS[p.key]!;
    template(spec.file).then((t) => {
      if (gone) return;
      const animated = !!spec.clip && t.clips.length > 0;
      const model = animated ? cloneSkinned(t.scene) : t.scene.clone(true);
      // the footprint's long side, and the model's
      const alongX = p.w >= p.h || !p.key.startsWith('car-v');
      const vertical = p.key.startsWith('car-v');
      const target = (vertical ? 2 : Math.max(p.w, 1)) * spec.fill;
      const modelAlongX = t.size.x >= t.size.z;
      const scale = target / Math.max(t.size.x, t.size.z);
      const holder = new THREE.Group();
      model.position.set(-t.centre.x * scale, -t.min.y * scale, -t.centre.z * scale);
      model.scale.setScalar(scale);
      holder.add(model);
      const wantX = alongX && !vertical;
      holder.rotation.y = (modelAlongX === wantX ? 0 : Math.PI / 2) + (spec.turn ?? 0) + (p.seed % 2 && (spec.paint || spec.clip) ? Math.PI : 0);
      holder.position.set(p.x + p.w / 2, p.level ?? 0, p.y + p.h / 2);
      if (spec.paint) {
        const colour = CAR_PAINT[p.key.split('-').pop()!];
        model.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          const paint = (m: THREE.Material) => {
            if (m.name !== spec.paint || colour === undefined) return m;
            const c = (m as THREE.MeshStandardMaterial).clone();
            c.color.setHex(colour);
            c.roughness = 0.35;
            c.metalness = 0.5;
            painted.push(c);
            return c;
          };
          mesh.material = Array.isArray(mesh.material) ? mesh.material.map(paint) : paint(mesh.material);
        });
      }
      if (animated) {
        mesh0(model);
        const clip = t.clips.find((c) => c.name.split('|').pop() === spec.clip) ?? t.clips[0]!;
        const mixer = new THREE.AnimationMixer(model);
        mixer.clipAction(clip).play();
        mixer.setTime((p.seed % 97) / 10);
        mixers.push(mixer);
      }
      if (spec.solid) solid.push(holder);
      parent.add(holder);
    }).catch((err) => console.warn('model failed to load', spec.file, err));
  }
  return {
    update(dt: number) { for (const m of mixers) m.update(dt); },
    dispose() { gone = true; mixers.forEach((m) => m.stopAllAction()); painted.forEach((m) => m.dispose()); },
  };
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
