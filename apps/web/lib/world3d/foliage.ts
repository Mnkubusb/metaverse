import * as THREE from 'three';
import { growTree } from './branches';
import { Pt, hash2, openRing, signedArea } from './geometry';
import { sceneLight } from './light';
import { EDGE_EASE, type GroundMask } from './mask';
import { stream } from './noise';

/** Seconds, shared by everything that moves in the wind. */
export const windTime = { value: 0 };
/** Where the player is as the camera sees it; leaves in the way of that line fade. */
export const viewOfSelf = { value: new THREE.Vector3(0, 0, -8) };

// ------------------------------------------------------------------ textures

let leafTex: THREE.CanvasTexture | null = null, petalTex: THREE.CanvasTexture | null = null;
const sheet = (size: number, draw: (g: CanvasRenderingContext2D, rnd: () => number) => void, seed: number) => {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d')!, stream(seed));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
};

type Load = (url: string, ok: (image: unknown) => void, bad: (err: unknown) => void) => void;
const download: Load = (url, ok, bad) => { new THREE.ImageLoader().load(url, ok, undefined, bad); };
let leafAge = 0; // goes up when the cards are forgotten: a picture asked for before then is no longer wanted

/** Leaf clusters on a transparent sheet; the bottom-left corner is solid, for the canopy's core.
 *  Photographed fronds (tex/leaf.png) once they arrive; painted leaves until then, or if they never do. */
export function leafTexture(load: Load = download) {
  if (leafTex) return leafTex;
  const made = leafTex = paintedLeaves(), age = leafAge;
  load('/world3d/tex/leaf.png', (image) => {
    if (age !== leafAge) return;
    made.dispose(); // (the painted card's copy on the GPU is another size)
    made.image = image as HTMLImageElement;
    made.needsUpdate = true;
  }, (err) => console.warn('texture failed to load', 'leaf', err));
  return made;
}

function paintedLeaves() {
  return sheet(256, (g, rnd) => {
    for (let i = 0; i < 420; i++) {
      // leaves crowd the middle of the card and thin out towards its edge
      const a = rnd() * Math.PI * 2, r = Math.pow(rnd(), 0.62) * 256 * 0.46, len = 6 + rnd() * 6, l = 165 + Math.floor(rnd() * 90);
      g.save();
      g.translate(128 + Math.cos(a) * r, 128 + Math.sin(a) * r);
      g.rotate(rnd() * Math.PI * 2);
      g.fillStyle = `rgb(${l - 12},${l},${l - 22})`;
      g.beginPath();
      g.ellipse(0, 0, len, len * (0.4 + rnd() * 0.2), 0, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
    g.fillStyle = 'rgb(120,128,112)';
    g.fillRect(0, 238, 18, 18);
  }, 7);
}

/** Sprays of five-petalled flowers; white, so each tree tints its own. */
export function blossomTexture() {
  return petalTex ??= sheet(256, (g, rnd) => {
    for (let i = 0; i < 46; i++) {
      const a = rnd() * Math.PI * 2, r = Math.pow(rnd(), 0.6) * 104, size = 11 + rnd() * 9;
      g.save();
      g.translate(128 + Math.cos(a) * r, 128 + Math.sin(a) * r);
      g.rotate(rnd() * 6.28);
      const l = 200 + Math.floor(rnd() * 55);
      for (let k = 0; k < 5; k++) {
        g.rotate(Math.PI * 0.4);
        g.fillStyle = `rgb(${l},${l - 14},${l - 14})`;
        g.beginPath(); g.ellipse(0, -size * 0.55, size * 0.36, size * 0.55, 0, 0, 6.29); g.fill();
      }
      g.fillStyle = '#ffd76a';
      g.beginPath(); g.arc(0, 0, size * 0.2, 0, 6.29); g.fill();
      g.restore();
    }
  }, 21);
}

/** Frees the GPU copies (they upload again when next drawn). `forget` drops the cards themselves too,
 *  and with them any picture still on its way: only the tests need that, to start each case afresh. */
export function releaseFoliageTextures(forget = false) {
  leafTex?.dispose(); petalTex?.dispose();
  if (forget) { leafTex = petalTex = null; leafAge++; }
}

/** Cards that sway in the wind, lit as one soft crown: both faces keep the outward normal. */
export function leafyMaterial(map: THREE.Texture, opts: THREE.MeshStandardMaterialParameters = {}, glow = 0.35) {
  const m = new THREE.MeshStandardMaterial({ map, alphaTest: 0.42, side: THREE.DoubleSide, vertexColors: true, roughness: 0.88, ...opts });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uSelf = viewOfSelf;
    shader.fragmentShader = shader.fragmentShader
      // leaves right in front of the lens, or between it and the player, thin out so the view stays clear
      .replace('void main() {', `uniform vec3 uSelf;\nvoid main() {
        vec3 leafAt = -vViewPosition; float along = dot(leafAt, normalize(uSelf));
        float aside = length(leafAt - normalize(uSelf) * along);
        float hide = max(1.0 - smoothstep(0.7, 1.9, length(leafAt)), step(along, length(uSelf) - 0.4) * (1.0 - smoothstep(0.5, 1.2, aside)));
        if (hide > 0.05 && hide * 1.05 > fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))) discard;`)
      .replace('#include <normal_fragment_begin>', '#undef DOUBLE_SIDED\n#include <normal_fragment_begin>')
      // leaves let light through: against the sun the crown glows instead of going dark
      .replace('#include <lights_fragment_begin>', `#include <lights_fragment_begin>
        #if NUM_DIR_LIGHTS > 0
          float through = pow(max(0.0, dot(normalize(-vViewPosition), directionalLights[0].direction)), 3.0) * ${glow.toFixed(2)};
          reflectedLight.directDiffuse += through * directionalLights[0].color * diffuseColor.rgb * vec3(1.0, 1.05, 0.5) * RECIPROCAL_PI * 2.0;
        #endif`);
    shader.uniforms.uTime = windTime;
    shader.vertexShader = 'uniform float uTime;\n' + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
        float swayPhase = instanceMatrix[3].x * 0.9 + instanceMatrix[3].z * 0.7;
      #else
        float swayPhase = 0.0;
      #endif
      float sway = max(0.0, position.y - 0.9);
      transformed.x += sin(uTime * 1.1 + swayPhase + position.y * 1.7) * 0.035 * sway;
      transformed.z += cos(uTime * 0.9 + swayPhase * 1.3 + position.x * 2.1) * 0.025 * sway;`);
  };
  m.customProgramCacheKey = () => `leafy${glow}`;
  return m;
}

// ------------------------------------------------------------------ grown trees

/** Flowers a tree can carry: gulmohar, kachnar, amaltas and champa grow all over Chhattisgarh. */
export const BLOSSOMS = [0xff4a1c, 0xf08ab8, 0xffc21f, 0xfff0dc];

export interface GrownModel { wood: THREE.BufferGeometry; leaves: THREE.BufferGeometry; flowers: THREE.BufferGeometry }

/** Trunk, boughs, leaves and flower sprays of one tree grown by space colonization. */
export function treeModel(seed: number, height: number, spread: number): GrownModel {
  const { nodes, tips } = growTree(seed, { height, spread, points: 84 });
  const rnd = stream(seed * 977);
  const pos: number[] = [], nor: number[] = [], uv: number[] = [];
  const v = (p: { x: number; y: number; z: number }) => new THREE.Vector3(p.x, p.y, p.z);
  // every other node is enough for the eye; twigs thinner than a finger are hidden by leaves
  const keep = (i: number): number => { let p = nodes[i]!.parent; if (p > 0 && nodes[p]!.r < nodes[i]!.r * 1.12) p = nodes[p]!.parent; return p; };
  const drawn = new Set<number>(), queue = [...tips];
  while (queue.length) {
    const i = queue.pop()!;
    if (i <= 0 || drawn.has(i)) continue;
    drawn.add(i);
    const p = keep(i);
    queue.push(p);
    const a = nodes[p < 0 ? 0 : p]!, b = nodes[i]!;
    if (a.r < 0.0095) continue;
    const dir = v(b).sub(v(a));
    if (dir.lengthSq() < 1e-8) continue;
    dir.normalize();
    const s1 = new THREE.Vector3(dir.y, -dir.x, 0.13).cross(dir).normalize(), s2 = new THREE.Vector3().crossVectors(dir, s1);
    const sides = a.r > 0.035 ? 7 : a.r > 0.018 ? 4 : 3;
    const flare = (n: { y: number; r: number }) => n.r * (1 + 0.9 * Math.exp(-n.y * 9)); // roots spread at the foot
    for (let k = 0; k < sides; k++) {
      const corner = (t: number, end: typeof a, at: number) => {
        const n = s1.clone().multiplyScalar(Math.cos(t)).addScaledVector(s2, Math.sin(t));
        // (run on a little past the joint: pieces that meet at an angle would leave a gap)
        return { p: v(end).addScaledVector(n, flare(end)).addScaledVector(dir, end === nodes[0] ? 0 : (end === a ? -0.5 : 0.5) * end.r), n, u: (t / Math.PI) * 0.5, w: at };
      };
      const t0 = (k / sides) * Math.PI * 2, t1 = ((k + 1) / sides) * Math.PI * 2;
      const q = [corner(t0, a, a.y), corner(t1, a, a.y), corner(t1, b, b.y), corner(t0, b, b.y)];
      for (const c of [0, 1, 2, 0, 2, 3]) { const e = q[c]!; pos.push(e.p.x, e.p.y, e.p.z); nor.push(e.n.x, e.n.y, e.n.z); uv.push(e.u, e.w); }
    }
  }
  const wood = new THREE.BufferGeometry();
  wood.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  wood.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  wood.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));

  const mid = height * 0.62, low = Math.min(...tips.map((i) => nodes[i]!.y)), high = Math.max(...tips.map((i) => nodes[i]!.y));
  const cards = (each: number, half: number, out: number, only: number) => {
    const P: number[] = [], N: number[] = [], U: number[] = [], C: number[] = [];
    for (const i of tips) for (let c = 0; c < each; c++) {
      if (rnd() > only) continue;
      const tip = v(nodes[i]!), away = new THREE.Vector3(tip.x, (tip.y - mid) * 1.1 + 0.12, tip.z).normalize();
      const at = tip.clone().addScaledVector(away, out).add(new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(0.26));
      const face = away.clone().add(new THREE.Vector3(rnd() - 0.5, rnd() * 0.8, rnd() - 0.5)).normalize();
      const e1 = new THREE.Vector3().crossVectors(face, Math.abs(face.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)).normalize();
      const e2 = new THREE.Vector3().crossVectors(face, e1), size = half * (0.8 + rnd() * 0.5), roll = rnd() * 6.283;
      const a = e1.clone().multiplyScalar(Math.cos(roll) * size).addScaledVector(e2, Math.sin(roll) * size);
      const b = e1.clone().multiplyScalar(-Math.sin(roll) * size).addScaledVector(e2, Math.cos(roll) * size);
      const q = [at.clone().sub(a).sub(b), at.clone().add(a).sub(b), at.clone().add(a).add(b), at.clone().sub(a).add(b)];
      const tone = 0.8 + rnd() * 0.35;
      for (const k of [0, 1, 2, 0, 2, 3]) {
        const p = q[k]!, n = new THREE.Vector3(p.x, (p.y - mid) * 0.9 + 0.3, p.z).normalize();
        const shade = tone * (0.5 + 0.62 * Math.min(1, Math.max(0, (p.y - low) / (high - low || 1))));
        P.push(p.x, p.y, p.z); N.push(n.x, n.y, n.z); C.push(shade, shade, shade);
        U.push(k === 1 || k === 2 ? 1 : 0, k >= 2 ? 1 : 0);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
    return g;
  };
  return { wood, leaves: cards(3, 0.3, 0.02, 0.92), flowers: cards(3, 0.2, 0.12, 0.8) };
}

// ------------------------------------------------------------------ falling petals

export interface Shedding { x: number; z: number; height: number; colour: number }

/** Petals drifting down from flowering trees and lying under them for a moment. Moves on the GPU. */
export function fallingPetals(trees: Shedding[], each: number) {
  const n = Math.min(6000, trees.length * each);
  if (!n) return null;
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, -0.6, 1, 0, -0.6, 1, 0, 0.6, -1, 0, 0.6], 3));
  g.setIndex([0, 2, 1, 0, 3, 2]);
  const from = new Float32Array(n * 4), tint = new Float32Array(n * 3), c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const t = trees[i % trees.length]!, a = hash2(i, 1) * 6.283, r = Math.sqrt(hash2(i, 2)) * 1.3;
    from.set([t.x + Math.cos(a) * r, t.height * (0.6 + hash2(i, 3) * 0.35), t.z + Math.sin(a) * r, hash2(i, 4)], i * 4);
    c.setHex(t.colour).lerp(new THREE.Color(0xffffff), hash2(i, 5) * 0.3).toArray(tint, i * 3);
  }
  g.setAttribute('aFrom', new THREE.InstancedBufferAttribute(from, 4));
  g.setAttribute('aTint', new THREE.InstancedBufferAttribute(tint, 3));
  g.instanceCount = n;
  const m = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {}]), fog: true, side: THREE.DoubleSide,
    vertexShader: `
      attribute vec4 aFrom; attribute vec3 aTint; uniform float uTime; varying vec3 vTint;
      #include <fog_pars_vertex>
      void main() {
        float k = fract(uTime * (0.05 + 0.03 * fract(aFrom.w * 7.0)) + aFrom.w), fall = min(1.0, k * 1.35), s = 0.03 * smoothstep(0.0, 0.04, k) * (1.0 - smoothstep(0.96, 1.0, k));
        float w = aFrom.w * 40.0, moving = 1.0 - step(1.0, fall), spin = fall * 14.0 + w;
        vec3 p = position * s;
        p.yz = mat2(cos(spin), sin(spin), -sin(spin), cos(spin)) * p.yz * vec2(1.0) * moving + p.yz * (1.0 - moving);
        p.xz = mat2(cos(w), sin(w), -sin(w), cos(w)) * p.xz;
        p += vec3(aFrom.x + fall * 1.1 + sin(fall * 9.0 + w) * 0.22, mix(aFrom.y, 0.055, fall), aFrom.z + cos(fall * 7.0 + w) * 0.22 + fall * 0.4);
        vTint = aTint * (0.75 + 0.25 * cos(spin));
        vec4 mvPosition = viewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      varying vec3 vTint; uniform float uDay;
      #include <fog_pars_fragment>
      void main() { gl_FragColor = vec4(vTint * uDay, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  Object.assign(m.uniforms, { uTime: windTime, uDay: sceneLight.uDay });
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  return mesh;
}

// ------------------------------------------------------------------ grass

/**
 * A patch of standing grass that goes with the player. The blades never move in memory: each
 * belongs to a cell of the world, and the shader wraps the cells round so there is always grass
 * nearby, as tall as the ground mask says (none on paths, floors and water).
 */
export class Grass {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.MeshStandardMaterial>;
  private uniforms = { uTime: windTime, uAt: { value: new THREE.Vector2() }, uFeet: { value: new THREE.Vector3() }, uSide: { value: 2 }, tMask: { value: null as THREE.Texture | null }, uMap: { value: new THREE.Vector2(1, 1) }, uBeyond: { value: 1 } };
  private texture: THREE.DataTexture;
  static readonly GAP = 0.27;

  constructor(mask: GroundMask) {
    // red: how tall the grass grows; green: how green the ground is there (bare, dry, lush)
    const data = new Uint8Array(mask.w * mask.h * 2);
    for (let i = 0; i < mask.grass.length; i++) { data[i * 2] = mask.grass[i]!; data[i * 2 + 1] = mask.cover[i]!; }
    this.texture = new THREE.DataTexture(data, mask.w, mask.h, THREE.RGFormat);
    this.texture.magFilter = this.texture.minFilter = THREE.LinearFilter;
    this.texture.unpackAlignment = 1;
    this.texture.needsUpdate = true;
    this.uniforms.tMask.value = this.texture;
    this.uniforms.uMap.value.set(mask.w / mask.res, mask.h / mask.res);
    this.uniforms.uBeyond.value = mask.beyond;
    // a tuft: four bent blades, each three triangles, narrowing to a point
    const p: number[] = [], bend: number[] = [];
    for (let b = 0; b < 4; b++) {
      const a = b * 1.7 + 0.4, ox = Math.cos(a * 2.3) * 0.08, oz = Math.sin(a * 2.3) * 0.08, cx = Math.cos(a), cz = Math.sin(a), tall = 0.75 + (b % 3) * 0.2;
      const at = (side: number, h: number, w: number) => { p.push(ox + cx * side * w, h * tall, oz + cz * side * w); bend.push(-cz * h * h, cx * h * h); };
      at(-1, 0, 0.016); at(1, 0, 0.016); at(1, 0.55, 0.012);
      at(-1, 0, 0.016); at(1, 0.55, 0.012); at(-1, 0.55, 0.012);
      at(-1, 0.55, 0.012); at(1, 0.55, 0.012); at(0, 1, 0);
    }
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('aBend', new THREE.Float32BufferAttribute(bend, 2));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(p.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, side: THREE.DoubleSide });
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = `uniform float uTime, uSide, uBeyond; uniform vec2 uAt, uMap; uniform vec3 uFeet; uniform sampler2D tMask; attribute vec2 aBend; varying vec3 vGrass;
        float h1(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
        ${shader.vertexShader}`.replace('#include <begin_vertex>', `
        vec2 cell = vec2(mod(float(gl_InstanceID), uSide), floor(float(gl_InstanceID) / uSide));
        vec2 mid = floor(uAt / ${Grass.GAP});
        cell += floor((mid - cell) / uSide + 0.5) * uSide;                 // the copy of this cell nearest the player
        vec2 r = vec2(h1(cell), h1(cell + 91.7));
        vec2 root = (cell + r) * ${Grass.GAP};
        vec2 mk = texture2D(tMask, clamp(root / uMap, 0.0, 1.0)).rg;
        vec2 past = max(-root, root - uMap);                               // (as the ground does: ground.ts)
        mk = mix(mk, vec2(1.0, uBeyond), smoothstep(0.0, ${EDGE_EASE.toFixed(1)}, max(max(past.x, past.y), 0.0)));
        float tall = mk.r, lush = smoothstep(0.5, 0.8, mk.g);
        float away = length(root - uAt) / (uSide * ${Grass.GAP} * 0.5);
        float patchy = 0.55 + 0.45 * sin(root.x * 0.55 + sin(root.y * 0.4) * 1.7) * cos(root.y * 0.47);
        float size = step(0.12, tall) * tall * (1.0 - smoothstep(0.72, 1.0, away)) * (0.085 + 0.13 * patchy * r.x);
        float turn = r.y * 6.283;
        mat2 spin = mat2(cos(turn), sin(turn), -sin(turn), cos(turn));
        vec3 transformed = vec3(position.x, position.y * size, position.z) * vec3(step(0.001, size), 1.0, step(0.001, size));
        transformed.xz = spin * (transformed.xz + aBend * size * (0.3 + r.x * 0.5));
        float gust = sin(uTime * 1.6 + root.x * 0.5 + root.y * 0.32) + 0.5 * sin(uTime * 3.7 + root.x * 1.3);
        transformed.xz += vec2(0.8, 0.45) * gust * 0.22 * position.y * position.y * size;
        vec2 from = root - uFeet.xz; float near = length(from);           // parts round the player's feet
        transformed.xz += from / max(near, 0.05) * (1.0 - smoothstep(0.05, 0.5, near)) * 0.14 * position.y;
        transformed.y *= 1.0 - 0.6 * (1.0 - smoothstep(0.05, 0.42, near));
        transformed.xz += root;
        float dry = 0.5 + 0.5 * sin(root.x * 0.21 + 1.3 * sin(root.y * 0.17));
        vec3 green = mix(mix(vec3(0.055, 0.105, 0.018), vec3(0.10, 0.115, 0.03), dry), mix(vec3(0.19, 0.30, 0.055), vec3(0.36, 0.34, 0.11), dry), position.y);
        vec3 straw = mix(vec3(0.13, 0.105, 0.045), mix(vec3(0.50, 0.42, 0.20), vec3(0.40, 0.36, 0.15), dry), position.y); // dry-season grass
        vGrass = mix(straw, green, lush) * (0.8 + 0.4 * r.y);`);
      shader.fragmentShader = `varying vec3 vGrass;\n${shader.fragmentShader}`
        .replace('#include <color_fragment>', 'diffuseColor.rgb = vGrass;')
        .replace('#include <normal_fragment_begin>', '#undef DOUBLE_SIDED\n#include <normal_fragment_begin>');
    };
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.side = 0;
  }

  /** Tufts along one side of the patch; 0 hides it. */
  set side(n: number) {
    this.mesh.visible = n > 0;
    this.uniforms.uSide.value = Math.max(1, n);
    this.mesh.geometry.instanceCount = n * n;
  }

  /** `at` is where the patch is centred, `feet` where the player stands. */
  update(at: THREE.Vector3, feet: THREE.Vector3) {
    this.uniforms.uAt.value.set(at.x, at.z);
    this.uniforms.uFeet.value.copy(feet);
  }

  dispose() { this.texture.dispose(); this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}

// ------------------------------------------------------------------ ivy

/** Creepers hanging down a building's walls from its roof line, in a patch or two; null if it has none. */
export function ivyGeometry(outline: Pt[], height: number, seed: number, clear?: { x: number; z: number }) {
  let ring = openRing(outline);
  if (signedArea(ring) > 0) ring = ring.slice().reverse();
  const P: number[] = [], N: number[] = [], U: number[] = [], C: number[] = [];
  const rnd = stream(seed + 5);
  const edges = ring.map((a, i) => ({ a, b: ring[(i + 1) % ring.length]! })).map((e) => ({ ...e, len: Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]) })).filter((e) => e.len > 2.5);
  for (const [i, { a, b, len }] of edges.entries()) {
    if (hash2(i, 77, seed) > 0.34) continue;
    const ux = (b[0] - a[0]) / len, uz = (b[1] - a[1]) / len, nx = -uz, nz = ux;
    const wide = Math.min(len * 0.45, 1.2 + rnd() * 2.2), from = rnd() < 0.5 ? 0.1 : len - wide - 0.1; // from a corner
    for (let s = 0; s < wide; s += 0.13) {
      const drop = height * (0.25 + 0.65 * Math.pow(Math.sin(((s + 0.2) / (wide + 0.4)) * Math.PI), 0.7) * rnd());
      for (let y = height + 0.05; y > height - drop; y -= 0.12) {
        const d = from + s + (rnd() - 0.5) * 0.12, x = a[0] + ux * d, z = a[1] + uz * d;
        if (clear && Math.hypot(x - clear.x, z - clear.z) < 2.2) continue;
        const half = 0.1 + rnd() * 0.07, tilt = 0.05 + rnd() * 0.1, tone = 0.6 + rnd() * 0.5;
        const c = [[-1, -1, tilt], [1, -1, tilt], [1, 1, 0.02], [-1, 1, 0.02]].map(([k, v, o]) => [x + ux * k! * half + nx * o!, y + v! * half, z + uz * k! * half + nz * o!] as const);
        for (const k of [0, 1, 2, 0, 2, 3]) {
          P.push(...c[k]!); N.push(nx * 0.8, 0.5, nz * 0.8); C.push(tone, tone, tone);
          U.push(0.25 + (k === 1 || k === 2 ? 0.5 : 0), 0.25 + (k >= 2 ? 0.5 : 0));
        }
      }
    }
  }
  if (!P.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  return g;
}
