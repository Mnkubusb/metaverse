import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { ActorView } from './types';

// Rigged, animated people (CC0, Quaternius). Material names per model, by what they colour.
const MODELS = {
  casual: { file: '/world3d/chars/casual.glb', top: ['LightBrown'], bottom: ['LightBlue'], hair: ['Hair', 'Eyebrows'], skin: ['Skin'], skinDark: ['Skin_Darker'], shoes: ['White'], height: 0.98 },
  hoodie: { file: '/world3d/chars/hoodie.glb', top: ['Purple'], bottom: ['LightBlue'], hair: ['Hair', 'Eyebrows'], skin: ['Skin'], skinDark: [], shoes: ['White'], height: 0.97 },
  formal: { file: '/world3d/chars/formal.glb', top: ['LimeGreen'], bottom: [], hair: ['Red', 'Brown'], skin: ['Skin'], skinDark: [], shoes: [], height: 0.93 },
} as const;
type ModelId = keyof typeof MODELS;

interface Look { model: ModelId; top: number; bottom: number; hair: number; skin: number }
const SKIN = { light: 0xe0ac7e, medium: 0xc68a5c, tan: 0xa9703f, deep: 0x7d4f30 };
// One look per avatar in the picker (matched on the sprite sheet's file name).
const LOOKS: Record<string, Look> = {
  classic: { model: 'casual', top: 0xd9a12b, bottom: 0x2d3a4f, hair: 0x3a2c1f, skin: SKIN.medium },
  'cse-blue': { model: 'hoodie', top: 0x2f5fb3, bottom: 0x23262e, hair: 0x15130f, skin: SKIN.tan },
  crimson: { model: 'casual', top: 0xa62a36, bottom: 0x2b2b30, hair: 0x100e0c, skin: SKIN.deep },
  forest: { model: 'hoodie', top: 0x2f7a4d, bottom: 0x3a3f4a, hair: 0x2a1c12, skin: SKIN.tan },
  violet: { model: 'formal', top: 0x6c3fa6, bottom: 0x6c3fa6, hair: 0x1c130d, skin: SKIN.medium },
  rose: { model: 'formal', top: 0xc24a78, bottom: 0xc24a78, hair: 0x241408, skin: SKIN.deep },
  charcoal: { model: 'casual', top: 0x3a3d42, bottom: 0x1e2024, hair: 0x0f0f11, skin: SKIN.tan },
  teal: { model: 'formal', top: 0x1f8a86, bottom: 0x1f8a86, hair: 0x2d1f14, skin: SKIN.light },
  'avatar-1': { model: 'casual', top: 0x3b6fd4, bottom: 0x232a3a, hair: 0x2b1d14, skin: SKIN.medium },
  'avatar-2': { model: 'formal', top: 0xd98a2b, bottom: 0xd98a2b, hair: 0x120e0b, skin: SKIN.tan },
  'avatar-3': { model: 'hoodie', top: 0x8a8f98, bottom: 0x2a2d33, hair: 0x1a120c, skin: SKIN.deep },
  'avatar-4': { model: 'casual', top: 0xe8e4da, bottom: 0x3b4a66, hair: 0x0f0d0b, skin: SKIN.tan },
  'avatar-5': { model: 'formal', top: 0x2f6fa8, bottom: 0x2f6fa8, hair: 0x1f140c, skin: SKIN.medium },
  'avatar-6': { model: 'hoodie', top: 0xb8443a, bottom: 0x30343c, hair: 0x241810, skin: SKIN.medium },
  'avatar-7': { model: 'casual', top: 0x4f8f5a, bottom: 0x4a4034, hair: 0x15100c, skin: SKIN.deep },
  'avatar-8': { model: 'formal', top: 0xe3c35a, bottom: 0xe3c35a, hair: 0x0e0c0a, skin: SKIN.tan },
};
const DEFAULT_LOOK = LOOKS.classic!;
export const LOOK_IDS = Object.keys(LOOKS);

export function lookFor(avatar: string): Look {
  const id = avatar.split('/').pop()?.replace(/\.[a-z]+$/i, '') ?? '';
  if (LOOKS[id]) return LOOKS[id]!;
  // unknown sheets (admin-uploaded avatars): a stable pick from the known looks
  let h = 0;
  for (const c of avatar) h = (h * 31 + c.charCodeAt(0)) | 0;
  const all = Object.values(LOOKS);
  return avatar.includes('WalkAnimations') ? DEFAULT_LOOK : all[Math.abs(h) % all.length]!;
}

const GESTURE_SECONDS: Record<string, number> = { 'thumbs-up': 2, think: 2.8, laugh: 2.2, party: 2.5, heart: 2.4 };
const TMP_AXIS = new THREE.Vector3(), TMP_Q1 = new THREE.Quaternion(), TMP_Q2 = new THREE.Quaternion(), TMP_Q3 = new THREE.Quaternion();
/** Turns a bone by `angle` about a world-space axis, whatever its own rest orientation. */
function bend(bone: THREE.Object3D, axis: THREE.Vector3, angle: number) {
  const parent = bone.parent!.getWorldQuaternion(TMP_Q2);
  const turn = TMP_Q3.setFromAxisAngle(axis, angle);
  // local' = parent^-1 * turn * parent * local
  bone.quaternion.premultiply(parent).premultiply(turn).premultiply(parent.invert());
  bone.updateMatrixWorld(true);
}

interface Loaded { scene: THREE.Object3D; clips: Map<string, THREE.AnimationClip>; scale: number }

// Ground speed (tiles/s) at which each clip's feet stop sliding, at playback rate 1.
const WALK_PACE = 1.15;
const RUN_PACE = 2.9;

export class Character {
  readonly group = new THREE.Group();
  private mixer: THREE.AnimationMixer;
  private idle: THREE.AnimationAction;
  private walk: THREE.AnimationAction;
  private run: THREE.AnimationAction;
  private wave: THREE.AnimationAction | null;
  private weights = { idle: 1, walk: 0, run: 0 };
  private heading = 0;
  private sit = 0;
  private waveUntil = 0;
  private ring: THREE.Mesh | null = null;
  private legs: { thigh: THREE.Object3D; shin: THREE.Object3D }[] = [];
  private bones: Record<string, THREE.Object3D | undefined> = {};
  private gesture: { kind: string; start: number } | null = null;

  constructor(readonly avatar: string, loaded: Loaded, look: Look) {
    const model = cloneSkinned(loaded.scene);
    const spec = MODELS[look.model];
    const tinted = new Map<THREE.Material, THREE.Material>();
    model.traverse((o) => {
      const mesh = o as THREE.SkinnedMesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false; // bounds don't follow the skeleton
      const paint = (m: THREE.Material) => {
        let t = tinted.get(m);
        if (!t) {
          const sm = (m as THREE.MeshStandardMaterial).clone();
          const name = m.name;
          const set = (hex: number) => sm.color.setHex(hex);
          if ((spec.top as readonly string[]).includes(name)) set(look.top);
          else if ((spec.bottom as readonly string[]).includes(name)) set(look.bottom);
          else if ((spec.hair as readonly string[]).includes(name)) set(look.hair);
          else if ((spec.skin as readonly string[]).includes(name)) set(look.skin);
          else if ((spec.skinDark as readonly string[]).includes(name)) sm.color.setHex(look.skin).multiplyScalar(0.8);
          sm.roughness = name === 'Eye' ? 0.3 : 0.78;
          sm.metalness = 0;
          t = sm;
          tinted.set(m, t);
        }
        return t;
      };
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(paint) : paint(mesh.material);
    });
    model.scale.setScalar(loaded.scale);
    for (const side of ['L', 'R']) {
      const thigh = model.getObjectByName(`UpperLeg${side}`), shin = model.getObjectByName(`LowerLeg${side}`);
      if (thigh && shin) this.legs.push({ thigh, shin });
    }
    for (const name of ['UpperArmL', 'UpperArmR', 'LowerArmL', 'LowerArmR', 'Head', 'Torso']) this.bones[name] = model.getObjectByName(name);
    this.group.add(model);

    this.mixer = new THREE.AnimationMixer(model);
    const action = (name: string) => {
      const a = this.mixer.clipAction(loaded.clips.get(name)!);
      a.play();
      return a;
    };
    this.idle = action('Idle');
    this.walk = action('Walk');
    this.run = action('Run');
    this.walk.setEffectiveWeight(0);
    this.run.setEffectiveWeight(0);
    const waveClip = loaded.clips.get('Wave');
    this.wave = waveClip ? this.mixer.clipAction(waveClip) : null;
    // people don't breathe in step
    this.mixer.setTime(Math.random() * 3);
  }

  /** Marks this as the local player: a soft ring on the ground at their feet. */
  markSelf() {
    if (this.ring) return;
    const geo = new THREE.RingGeometry(0.3, 0.36, 40);
    geo.rotateX(-Math.PI / 2);
    this.ring = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x6ee7b7, transparent: true, opacity: 0.85, depthWrite: false }));
    this.ring.position.y = 0.075;
    this.ring.renderOrder = 2;
    this.group.add(this.ring);
  }

  /** Acts out an emote: a wave from the model's own clip, the others as gestures posed on the skeleton. */
  emote(kind: string, now: number) {
    if (kind === 'wave' && this.wave) {
      this.waveUntil = now + 1600;
      this.wave.reset().setLoop(THREE.LoopOnce, 1).fadeIn(0.15).play();
      this.wave.clampWhenFinished = false;
      return;
    }
    this.gesture = { kind, start: now };
  }

  /** Poses arms, head and torso for the running gesture; returns how high the feet are off the ground. */
  private applyGesture(now: number) {
    const g = this.gesture;
    if (!g) return 0;
    const t = (now - g.start) / 1000, length = GESTURE_SECONDS[g.kind] ?? 2.2;
    if (t >= length) { this.gesture = null; return 0; }
    // ease in over a quarter second, out over the last 0.35 s
    const e = Math.min(1, t / 0.25, (length - t) / 0.35);
    const k = e * e * (3 - 2 * e);
    this.group.updateMatrixWorld(true);
    const q = this.group.getWorldQuaternion(TMP_Q1);
    const X = new THREE.Vector3(1, 0, 0).applyQuaternion(q), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    const b = this.bones;
    const turn = (name: string, axis: THREE.Vector3, angle: number) => { const bone = b[name]; if (bone) bend(bone, axis, angle * k); };
    let hop = 0;
    switch (g.kind) {
      case 'thumbs-up':
        turn('UpperArmR', X, -1.15); turn('UpperArmR', Z, -0.25); turn('LowerArmR', X, -0.85);
        turn('Head', X, 0.12 * Math.sin(t * 7));
        break;
      case 'think':
        turn('UpperArmR', X, -0.75); turn('LowerArmR', X, -2.05); turn('LowerArmR', Y, 0.5);
        turn('Head', X, 0.16); turn('Head', Z, 0.14 + 0.05 * Math.sin(t * 2.2));
        break;
      case 'laugh': {
        const shake = Math.sin(t * 19) * 0.07;
        turn('Torso', X, -0.2 + shake); turn('Head', X, -0.3 + shake);
        turn('UpperArmR', Z, -0.45); turn('UpperArmL', Z, 0.45);
        turn('LowerArmR', X, -1.2); turn('LowerArmL', X, -1.2);
        hop = Math.abs(Math.sin(t * 9.5)) * 0.025 * k;
        break;
      }
      case 'party': {
        const swing = Math.sin(t * 9) * 0.3;
        turn('UpperArmR', Z, -2.55 + swing); turn('UpperArmL', Z, 2.55 + swing);
        turn('LowerArmR', Z, -0.3); turn('LowerArmL', Z, 0.3);
        turn('Head', X, -0.2);
        hop = Math.abs(Math.sin(t * Math.PI * 2.4)) * 0.2 * k;
        break;
      }
      case 'heart':
        turn('UpperArmR', X, -1.0); turn('UpperArmL', X, -1.0);
        turn('UpperArmR', Y, 0.55); turn('UpperArmL', Y, -0.55);
        turn('LowerArmR', X, -1.25); turn('LowerArmL', X, -1.25);
        turn('LowerArmR', Y, 0.75); turn('LowerArmL', Y, -0.75);
        turn('Head', Z, 0.12 * Math.sin(t * 3));
        break;
    }
    return hop;
  }

  update(dt: number, now: number, v: ActorView) {
    // turn towards the direction of travel, shortest way round
    let turn = (v.seated ? v.seatFacing ?? 0 : v.heading) - this.heading;
    turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    this.heading += turn * (1 - Math.exp(-dt * 11));
    this.sit += ((v.seated ? 1 : 0) - this.sit) * (1 - Math.exp(-dt * 8));
    this.group.position.set(v.x + 0.5, -0.19 * this.sit, v.y + 0.5 - 0.04 * this.sit * Math.cos(v.seatFacing ?? 0));
    this.group.rotation.y = this.heading;
    if (this.ring) this.ring.visible = !v.seated;

    // blend idle -> walk -> run by ground speed, and pace each clip to it so feet don't slide
    const s = v.seated ? 0 : v.speed;
    const moving = Math.min(1, s / 0.5);
    const runMix = Math.min(1, Math.max(0, (s - 1.5) / 0.9));
    const target = { idle: 1 - moving, walk: moving * (1 - runMix), run: moving * runMix };
    const k = 1 - Math.exp(-dt * 10);
    this.weights.idle += (target.idle - this.weights.idle) * k;
    this.weights.walk += (target.walk - this.weights.walk) * k;
    this.weights.run += (target.run - this.weights.run) * k;
    const waving = now < this.waveUntil ? 0.25 : 1;
    this.idle.setEffectiveWeight(this.weights.idle * waving);
    this.walk.setEffectiveWeight(this.weights.walk);
    this.run.setEffectiveWeight(this.weights.run);
    this.walk.timeScale = Math.min(1.9, Math.max(0.6, s / WALK_PACE));
    this.run.timeScale = Math.min(1.7, Math.max(0.65, s / RUN_PACE));
    if (this.wave && now >= this.waveUntil && this.wave.isRunning()) this.wave.fadeOut(0.25);
    this.mixer.update(dt);

    // sitting: thighs swing forward to rest on the seat, shins hang back down
    if (this.sit > 0.01) {
      this.group.updateMatrixWorld(true);
      const axis = TMP_AXIS.set(1, 0, 0).applyQuaternion(this.group.getWorldQuaternion(TMP_Q1));
      for (const { thigh, shin } of this.legs) {
        bend(thigh, axis, -1.42 * this.sit);
        bend(shin, axis, 1.42 * this.sit);
      }
    }
    this.group.position.y += this.applyGesture(now);
  }

  dispose() {
    this.mixer.stopAllAction();
    this.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      (mesh as THREE.SkinnedMesh).skeleton?.dispose(); // the cloned skeleton's bone texture
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      mats.forEach((m) => m.dispose());
    });
    this.ring?.geometry.dispose();
  }
}

export class CharacterFactory {
  private loaded = new Map<ModelId, Loaded>();
  private pending: Promise<void> | null = null;
  private gone = false;

  load() {
    if (!this.pending) {
      const loader = new GLTFLoader();
      this.pending = Promise.all((Object.keys(MODELS) as ModelId[]).map(async (id) => {
        const gltf = await loader.loadAsync(MODELS[id].file);
        const clips = new Map<string, THREE.AnimationClip>();
        for (const clip of gltf.animations) {
          const name = clip.name.split('|').pop()!;
          // the armature's own track would fight the position we set; root stays put
          clip.tracks = clip.tracks.filter((t) => !/^(CharacterArmature|Root)\.position$/.test(t.name));
          clips.set(name, clip);
        }
        const box = new THREE.Box3().setFromObject(gltf.scene);
        const scale = MODELS[id].height / Math.max(0.01, box.max.y - box.min.y);
        if (this.gone) return;
        this.loaded.set(id, { scene: gltf.scene, clips, scale });
      })).then(() => undefined, (err) => {
        this.pending = null; // so a later load() tries again
        throw err;
      });
    }
    return this.pending;
  }

  /** Frees the models' geometry, materials and textures (the factory can't be used after). */
  dispose() {
    this.gone = true;
    for (const { scene } of this.loaded.values()) {
      scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.geometry.dispose();
        for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          for (const v of Object.values(m)) if ((v as THREE.Texture)?.isTexture) (v as THREE.Texture).dispose();
          m.dispose();
        }
      });
    }
    this.loaded.clear();
  }

  get ready() { return this.loaded.size === Object.keys(MODELS).length; }

  create(avatar: string) {
    const look = lookFor(avatar);
    return new Character(avatar, this.loaded.get(look.model)!, look);
  }
}
