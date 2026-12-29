import * as THREE from 'three';
import { addPatch, clonePatched, inject } from './patch';
import { cutAcross, flowDirection } from './flow';
import { FlatBuilder, MeshBuilder, Pt, hash2, offsetRing, openRing, signedArea } from './geometry';
import type { Landmarks } from './landmarks';
import { sceneLight } from './light';
import { mirrorUniforms } from './mirror';
import { smooth, type Materials } from './materials';
import { cliffMesh } from './sdf';
import type { SceneFeature } from './types';
import { windTime } from './foliage';

// the same ripples for the surface, the light on the bottom and the bending of what's below
const RIPPLES = `
  float wv(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    vec4 h = fract(sin(vec4(dot(i, vec2(127.1, 311.7)), dot(i + vec2(1, 0), vec2(127.1, 311.7)), dot(i + vec2(0, 1), vec2(127.1, 311.7)), dot(i + 1.0, vec2(127.1, 311.7)))) * 43758.5453);
    return mix(mix(h.x, h.y, f.x), mix(h.z, h.w, f.x), f.y); }
  float ripple(vec2 p, float t) { return wv(p * 1.7 + vec2(t * 0.55, t * 0.35)) * 0.55 + wv(p * 3.9 - vec2(t * 0.6, -t * 0.45)) * 0.3 + wv(p * 8.3 + vec2(-t * 0.7, t * 0.8)) * 0.15; }
  // a flow map read twice, half a beat apart, and cross-faded, so the pattern travels without stretching
  float flowing(vec2 p, vec2 flow, float t) {
    float a = fract(t * 0.35), b = fract(t * 0.35 + 0.5);
    return mix(ripple(p - flow * a * 2.8, t * 0.5), ripple(p + 5.3 - flow * b * 2.8, t * 0.5), abs(a - 0.5) * 2.0);
  }
  vec2 slope(vec2 p, vec2 flow, float t) { float e = 0.06, c = flowing(p, flow, t); return vec2(flowing(p + vec2(e, 0), flow, t) - c, flowing(p + vec2(0, e), flow, t) - c) / e; }`;

export interface Body { ring: Pt[]; level: number; depth: number; flow: Pt; steps: boolean; /** x of the weir this half of a river ends at */ cut?: number }

const onCut = (b: Body, x: number, slack: number) => b.cut !== undefined && Math.abs(x - b.cut) < slack;

/** The outline drawn in by d, except along a weir, where the water goes right up to it. */
export function inset(b: Body, d: number): Pt[] {
  const cut = b.cut;
  return offsetRing(b.ring, -d).map(([x, y]): Pt => (cut !== undefined && onCut(b, x, d * 1.5) ? [cut, y] : [x, y]));
}

/** The scene's water as bodies with a level, a depth and a current (a weir splits the river in two). */
export function waterBodies(features: SceneFeature[], marks: Landmarks): Body[] {
  const out: Body[] = [];
  features.forEach((f, i) => {
    if (f.k !== 'water') return;
    const ring = openRing(f.p);
    if (ring.length < 3) return;
    const flow = flowDirection(ring), river = flow[0] !== 0 || flow[1] !== 0;
    if (marks.tank === i) { out.push({ ring, level: -0.42, depth: 1.25, flow, steps: true }); return; }
    if (marks.weir && river) {
      const [up, down] = cutAcross(ring, marks.weir.x1);
      if (up.length) out.push({ ring: up, level: -0.12, depth: 1.1, flow, steps: false, cut: marks.weir.x1 });
      if (down.length) out.push({ ring: down, level: -0.62, depth: 0.7, flow: [flow[0] * 1.5, flow[1] * 1.5], steps: false, cut: marks.weir.x1 });
      return;
    }
    out.push({ ring, level: -0.14, depth: 0.8, flow, steps: false });
  });
  return out;
}

const RIM = 0.32; // the bank stands this far inside the outline, under the edge of the shore

/** Water height at a tile, or 0 (the ground) where there is none. */
export function levelAt(bodies: Body[], x: number, z: number) {
  for (const b of bodies) {
    let inside = false;
    for (let i = 0, j = b.ring.length - 1; i < b.ring.length; j = i++) {
      const [ax, ay] = b.ring[i]!, [cx, cy] = b.ring[j]!;
      if (ay > z !== cy > z && x < ((cx - ax) * (z - ay)) / (cy - ay) + ax) inside = !inside;
    }
    if (inside) return b.level;
  }
  return 0;
}

/** Where the ground is cut away over water so that the bed can be seen; null if there is no water. */
export function groundOpening(bodies: Body[], width: number, height: number) {
  if (!bodies.length) return null;
  const k = Math.min(8, Math.floor(2048 / Math.max(width, height)));
  const c = document.createElement('canvas');
  c.width = width * k; c.height = height * k;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  for (const b of bodies) {
    const ring = inset(b, RIM + 0.06);
    g.beginPath();
    ring.forEach(([x, y], i) => (i ? g.lineTo(x * k, y * k) : g.moveTo(x * k, y * k)));
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.flipY = false;
  t.generateMipmaps = false;
  t.minFilter = THREE.LinearFilter;
  return t;
}

/** A copy of a ground material with that opening in it. */
export function withOpening(base: THREE.MeshStandardMaterial, t: THREE.Texture, width: number, height: number) {
  // (a copy that keeps what the ground's own shader does: ground.ts)
  return addPatch(clonePatched(base), {
    key: 'openGround',
    apply(shader) {
      shader.uniforms.tOpen = { value: t };
      shader.uniforms.uMapSize = { value: new THREE.Vector2(width, height) };
      shader.vertexShader = inject(shader.vertexShader, 'void main() {', () => 'varying vec2 vTile;\nvoid main() {\nvTile = position.xz;');
      shader.fragmentShader = inject(shader.fragmentShader, 'void main() {', () => `uniform sampler2D tOpen; uniform vec2 uMapSize; varying vec2 vTile;
        void main() {
          vec2 q = vTile / uMapSize;
          if (q.x > 0.0 && q.y > 0.0 && q.x < 1.0 && q.y < 1.0 && texture2D(tOpen, q).r > 0.5) discard;`);
    },
  });
}

/** Bed, banks and steps: seen through moving water, with the sun's rays gathered into bright nets on them. */
function underwater(base: THREE.MeshStandardMaterial, body: Body) {
  const m = base.clone();
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, sceneLight, { uTime: windTime, uLevel: { value: body.level }, uFlow: { value: new THREE.Vector2(...body.flow) } });
    shader.vertexShader = shader.vertexShader.replace('void main() {', 'varying vec3 vAt;\nvoid main() {').replace('#include <project_vertex>', '#include <project_vertex>\nvAt = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader.replace('void main() {', `varying vec3 vAt; uniform float uTime, uLevel, uDay; uniform vec2 uFlow; uniform vec3 uSun, uSunColour; ${RIPPLES}
      float net(vec2 p) { // caustics: two drifting webs, bright where both have a thread
        float a = abs(wv(p * 2.1 + vec2(uTime * 0.30, uTime * 0.21)) - 0.5) + abs(wv(p * 2.7 - vec2(uTime * 0.24, -uTime * 0.27) + 9.0) - 0.5);
        return pow(max(0.0, 1.0 - a * 2.3), 5.0); }
      void main() {
        float below = uLevel - vAt.y;
        vec2 bent = vec2(0.0);
        if (below > 0.0) { // what the eye sees is shifted by the slope of the surface above it
          vec3 eye = normalize(cameraPosition - vAt);
          vec2 top = vAt.xz + eye.xz / max(eye.y, 0.12) * below;
          bent = slope(top, uFlow, uTime) * below * 0.16;
        }`)
      .replace('#include <map_fragment>', `
        #ifdef USE_MAP
          diffuseColor *= texture2D(map, vMapUv + bent * 0.7);
        #endif`)
      .replace('#include <opaque_fragment>', `
        if (below > 0.0) {
          vec2 lit = vAt.xz + bent + uSun.xz / max(uSun.y, 0.3) * below;
          float web = net(lit) + 0.6 * net(lit * 0.63 + 3.1);
          outgoingLight += diffuseColor.rgb * uSunColour * web * 1.6 * uDay * smoothstep(0.0, 0.18, below) * exp(-below * 0.7);
          outgoingLight *= exp(-vec3(1.15, 0.52, 0.56) * below);          // red is swallowed first
          outgoingLight += vec3(0.012, 0.040, 0.042) * (1.0 - exp(-below * 1.3)) * (0.25 + 0.75 * uDay);
        } else outgoingLight *= 1.0 - 0.45 * (1.0 - smoothstep(0.0, 0.12, -below)); // a wet line just above it
        #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'underwater';
  return m;
}

/** The surface: clear looking down, a mirror of the world (or, on slower machines, just the sky) at a slant, with foam along the banks. */
function surfaceMaterial(body: Body) {
  const m = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uFlow: { value: new THREE.Vector2(...body.flow) }, uMurk: { value: body.steps ? 0.10 : 0.45 } }]),
    fog: true, transparent: true, depthWrite: false,
    vertexShader: `attribute float aBank; varying vec3 vAt; varying float vBank;
      #include <fog_pars_vertex>
      void main() { vBank = aBank; vec4 w = modelMatrix * vec4(position, 1.0); vAt = w.xyz; vec4 mvPosition = viewMatrix * w; gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `varying vec3 vAt; varying float vBank; uniform vec2 uFlow; uniform float uTime, uMurk, uDay; uniform vec3 uSun, uSunColour, uSky, uHorizon; uniform sampler2D uMirror; uniform mat4 uMirrorMat; uniform float uMirrorAt, uMirrorShare; ${RIPPLES}
      #include <fog_pars_fragment>
      void main() {
        vec3 eye = cameraPosition - vAt; float far = length(eye); eye /= far;
        vec2 s = slope(vAt.xz, uFlow, uTime) * mix(0.10, 0.006, smoothstep(4.0, 34.0, far)) * (1.0 + length(uFlow) * 0.35);
        vec3 n = normalize(vec3(-s.x, 1.0, -s.y));
        float mirror = 0.025 + 0.975 * pow(1.0 - max(dot(n, eye), 0.0), 5.0);
        vec3 r = reflect(-eye, n);
        vec3 sky = mix(uHorizon, uSky, smoothstep(0.0, 0.55, abs(r.y)));
        if (abs(vAt.y - uMirrorAt) < 0.02) { // the world upside down, broken up by the ripples: long smears towards the viewer
          vec4 at = uMirrorMat * vec4(vAt, 1.0);
          vec2 uv = at.xy / at.w * 0.5 + 0.5, shake = s * vec2(0.35, 0.9) * mix(1.0, 1.6, smoothstep(4.0, 34.0, far));
          vec3 seen = vec3(0.0);
          for (int i = 0; i < 3; i++) seen += min(texture2D(uMirror, clamp(uv + shake * (0.6 + 0.4 * float(i)) + vec2(0.0, 0.004 * float(i - 1)), 0.002, 0.998)).rgb, vec3(6.0));
          sky = mix(sky * mix(1.0, min(1.0, uDay + 0.35), uMirrorShare), seen / 3.0, 0.78 * uMirrorShare);
        }
        vec3 glint = uSunColour * (pow(max(dot(r, uSun), 0.0), 420.0) * 9.0 + pow(max(dot(r, uSun), 0.0), 60.0) * 0.22);
        vec3 body = vec3(0.022, 0.070, 0.078) * (0.15 + 0.85 * uDay);
        float murk = mix(uMurk, 0.86, smoothstep(6.0, 40.0, far) * step(0.2, uMurk));
        float foam = (1.0 - smoothstep(0.0, 0.42, vBank)) * smoothstep(0.46, 0.66, flowing(vAt.xz * 1.6, uFlow, uTime));
        vec3 c = mix(body, sky, mirror) + glint;
        float a = clamp(mirror + (1.0 - mirror) * murk + max(glint.r, 0.0), 0.0, 1.0);
        c = mix(c, vec3(0.86, 0.90, 0.90) * (0.12 + 0.88 * uDay), foam * 0.55); a = max(a, foam * 0.6);
        gl_FragColor = vec4(c, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  Object.assign(m.uniforms, sceneLight, mirrorUniforms, { uTime: windTime });
  return m;
}

/** A sheet of water pouring over an edge: along `out` from the lip, then down to `foot`. */
function fallingSheet(o: { x: number; z: number; out: Pt; half: number; back: number; top: number; foot: number }) {
  const [ox, oz] = o.out, drop = o.top - o.foot, P: number[] = [], U: number[] = [], I: number[] = [];
  const across = Math.max(2, Math.ceil(o.half * 2 / 0.4)), profile: [number, number, number][] = [];
  for (let i = 0; i <= 5; i++) profile.push([-o.back * (1 - i / 5), o.top, i / 5]);
  for (let i = 1; i <= 14; i++) { const t = i / 14; profile.push([0.10 + 0.32 * Math.sqrt(drop) * Math.sqrt(t) * 0.7, o.top - drop * t, 1 + t]); }
  profile.forEach(([d, y, v], i) => {
    for (let k = 0; k <= across; k++) {
      const s = (k / across) * 2 - 1;
      P.push(o.x + ox * d - oz * s * o.half, y, o.z + oz * d + ox * s * o.half);
      U.push(s, v);
      if (i && k) { const a = i * (across + 1) + k, b = a - across - 1; I.push(a, b, b - 1, a, b - 1, a - 1); }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  g.setIndex(I);
  const m = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uHalf: { value: o.half }, uDrop: { value: drop } }]), fog: true, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: `varying vec2 vS;
      #include <fog_pars_vertex>
      void main() { vS = uv; vec4 mvPosition = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `varying vec2 vS; uniform float uTime, uHalf, uDrop, uDay; uniform vec3 uSky, uSunColour; ${RIPPLES}
      #include <fog_pars_fragment>
      void main() {
        float fall = max(0.0, vS.y - 1.0), x = vS.x * uHalf;
        // water speeds up as it drops, so its streaks stretch
        float run = vS.y < 1.0 ? vS.y * 1.5 - uTime * 0.9 : 1.5 + sqrt(fall) * 1.6 * sqrt(uDrop) - uTime * 1.35;
        float strands = wv(vec2(x * 7.0, run * 1.5)) * 0.55 + wv(vec2(x * 17.0 + 4.0, run * 2.6)) * 0.45;
        float torn = wv(vec2(x * 3.0, run * 0.8 + 7.0));
        float white = smoothstep(0.22, 0.62, strands + fall * 0.25) * smoothstep(0.6, 1.0, vS.y) ;
        float edge = 1.0 - smoothstep(0.86 - 0.16 * torn * fall, 1.0, abs(vS.x));
        vec3 c = mix(mix(vec3(0.03, 0.13, 0.13), uSky, 0.35), vec3(0.93, 0.97, 1.0), white) * (0.14 + 0.86 * uDay);
        float a = edge * mix(0.6, 0.97, white) * smoothstep(0.0, 0.15, vS.y) * (1.0 - 0.45 * fall * (1.0 - strands));
        gl_FragColor = vec4(c, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  Object.assign(m.uniforms, sceneLight, { uTime: windTime });
  const mesh = new THREE.Mesh(g, m);
  mesh.renderOrder = 3;
  return mesh;
}

/** Spray and drifting mist where water lands: soft puffs that rise, spread and fade. */
function mist(points: { x: number; y: number; z: number; size: number; rise: number; alpha: number }[]) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.setAttribute('aAt', new THREE.InstancedBufferAttribute(new Float32Array(points.flatMap((p) => [p.x, p.y, p.z])), 3));
  g.setAttribute('aHow', new THREE.InstancedBufferAttribute(new Float32Array(points.flatMap((p, i) => [p.size, p.rise, p.alpha, hash2(i, 61)])), 4));
  g.instanceCount = points.length;
  const m = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {}]), fog: true, transparent: true, depthWrite: false,
    vertexShader: `attribute vec3 aAt; attribute vec4 aHow; uniform float uTime; varying vec2 vQ; varying float vA;
      #include <fog_pars_vertex>
      void main() {
        float k = fract(uTime * (0.10 + 0.06 * aHow.w) + aHow.w * 7.0);
        vQ = position.xy; vA = aHow.z * smoothstep(0.0, 0.2, k) * (1.0 - smoothstep(0.4, 1.0, k));
        vec3 at = aAt + vec3(sin(aHow.w * 40.0 + k * 2.0) * 0.4 * k, aHow.y * k, 0.25 * k);
        vec4 mvPosition = viewMatrix * vec4(at, 1.0);
        mvPosition.xy += position.xy * aHow.x * (0.5 + k);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `varying vec2 vQ; varying float vA; uniform float uDay; uniform vec3 uHorizon, uSunColour;
      #include <fog_pars_fragment>
      void main() {
        float a = vA * pow(max(0.0, 1.0 - dot(vQ, vQ)), 1.6);
        if (a < 0.004) discard;
        gl_FragColor = vec4(mix(uHorizon, vec3(1.0), 0.55) * (0.1 + 0.9 * uDay), a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  Object.assign(m.uniforms, sceneLight, { uTime: windTime });
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  return mesh;
}

/** Carp circling the tank: one body, bent into a swimming curve in the shader. */
function fishes(body: Body, n: number) {
  const xs = body.ring.map((p) => p[0]), zs = body.ring.map((p) => p[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cz = (Math.min(...zs) + Math.max(...zs)) / 2;
  const reach = Math.min(Math.max(...xs) - cx, Math.max(...zs) - cz) - 3.6; // inside the steps
  const P: number[] = [], C: number[] = [], I: number[] = [], R = 9, S = 6;
  const wide = [0.02, 0.06, 0.085, 0.09, 0.08, 0.06, 0.038, 0.018, 0.012], tall = [0.02, 0.055, 0.08, 0.085, 0.075, 0.055, 0.035, 0.03, 0.06];
  for (let i = 0; i < R; i++) for (let k = 0; k < S; k++) {
    const a = (k / S) * Math.PI * 2;
    P.push(Math.cos(a) * wide[i]!, Math.sin(a) * tall[i]!, 0.26 - i * 0.065);
    C.push(i);
    if (i) { const o = (i - 1) * S + k, q = (i - 1) * S + ((k + 1) % S); I.push(o, o + S, q, q, o + S, q + S); }
  }
  // tail fin and side fins
  const fin = (...v: number[]) => { const b = P.length / 3; P.push(...v); C.push(8, 8, 8); I.push(b, b + 1, b + 2, b, b + 2, b + 1); };
  fin(0, 0, -0.24, 0, 0.09, -0.40, 0, -0.07, -0.38);
  fin(0.07, -0.02, 0.10, 0.18, -0.05, 0.0, 0.07, -0.03, 0.0);
  fin(-0.07, -0.02, 0.10, -0.18, -0.05, 0.0, -0.07, -0.03, 0.0);
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setIndex(I);
  g.computeVertexNormals();
  const how: number[] = [], tint: number[] = [];
  const colours = [0xf2652a, 0xf7f0e4, 0xf0a52c, 0xe8482a, 0x4a4338, 0xf7dcc0];
  for (let i = 0; i < n; i++) {
    how.push(reach * (0.3 + 0.65 * hash2(i, 1)), hash2(i, 2) * 6.283, (0.25 + hash2(i, 3) * 0.3) * (hash2(i, 4) < 0.5 ? -1 : 1), 0.16 + hash2(i, 5) * 0.42);
    new THREE.Color(colours[i % colours.length]!).toArray(tint, i * 3);
  }
  g.setAttribute('aHow', new THREE.InstancedBufferAttribute(new Float32Array(how), 4));
  g.setAttribute('aTint', new THREE.InstancedBufferAttribute(new Float32Array(tint), 3));
  g.instanceCount = n;
  const m = new THREE.ShaderMaterial({
    uniforms: { uMid: { value: new THREE.Vector3(cx, body.level, cz) } }, side: THREE.DoubleSide,
    vertexShader: `attribute vec4 aHow; attribute vec3 aTint; uniform float uTime; uniform vec3 uMid; varying vec3 vC, vN, vL; varying float vD;
      vec2 at(float a) { float r = aHow.x * (1.0 + 0.22 * sin(a * 3.0 + aHow.y * 5.0)); return vec2(cos(a), sin(a)) * r; }
      void main() {
        float a = aHow.y + uTime * aHow.z / max(aHow.x, 0.5), dir = sign(aHow.z);
        vec2 p = at(a), ahead = normalize(at(a + 0.02 * dir) - p);
        vec3 q = position * (1.5 + 0.7 * fract(aHow.y * 3.0));
        float back = 0.3 - q.z;
        q.x += sin(uTime * 7.0 * (0.7 + abs(aHow.z)) + aHow.y * 9.0 - back * 7.0) * 0.10 * back;   // the tail drives it
        vec2 side = vec2(-ahead.y, ahead.x);
        vec3 w = vec3(uMid.x + p.x + side.x * q.x + ahead.x * q.z, uMid.y - aHow.w + q.y, uMid.z + p.y + side.y * q.x + ahead.y * q.z);
        vN = normalize(vec3(side.x * normal.x + ahead.x * normal.z, normal.y, side.y * normal.x + ahead.y * normal.z));
        vL = position; vC = aTint; vD = aHow.w - q.y;
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`,
    fragmentShader: `varying vec3 vC, vN, vL; varying float vD; uniform vec3 uSun, uSunColour; uniform float uDay;
      void main() {
        float patches = smoothstep(0.1, 0.35, sin(vL.z * 21.0 + vC.g * 30.0) + sin(vL.x * 33.0 + vC.b * 20.0) * 0.6);
        vec3 c = mix(vC, vec3(0.95, 0.90, 0.82), patches * 0.7 * step(0.35, vC.r));
        c *= (0.10 + 0.45 * uDay) + max(dot(normalize(vN), uSun), 0.0) * uDay * 1.0;
        c *= exp(-vec3(1.2, 0.5, 0.55) * vD);
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  Object.assign(m.uniforms, sceneLight, { uTime: windTime });
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  return mesh;
}

/** Everything wet: beds, banks, surfaces, the zoo's cliff and waterfall, the river's weir, the temple tank's fish. */
export function buildWater(bodies: Body[], marks: Landmarks, mats: Materials, disposables: { dispose(): void }[]) {
  const out: THREE.Object3D[] = [];
  const keep = (mesh: THREE.Mesh) => { out.push(mesh); disposables.push(mesh.geometry, mesh.material as THREE.Material); return mesh; };
  for (const b of bodies) {
    let ring = inset(b, RIM);
    if (signedArea(ring) < 0) ring = ring.slice().reverse(); // banks face the water
    const bed = new MeshBuilder(), stone = new MeshBuilder(), floor = b.level - b.depth;
    const bank = (r: Pt[], y0: number, y1: number, to: MeshBuilder) => {
      let run = 0;
      r.forEach((p, i) => { const q = r[(i + 1) % r.length]!; if (onCut(b, p[0], 0.01) && onCut(b, q[0], 0.01)) return; to.wall(p[0], p[1], q[0], q[1], y0, y1, 2.4, run); run += Math.hypot(q[0] - p[0], q[1] - p[1]); });
    };
    let inner = ring;
    if (b.steps) {
      // a kund: flights of stone steps going down into the water on every side
      let y = 0.03;
      for (let s = 0; s < 6; s++) {
        const down = y - 0.24;
        bank(inner, down, y, stone);
        const next = offsetRing(inner, -0.5);
        stone.cap(inner, [next], down, 2.4);
        inner = next; y = down;
      }
      bank(inner, floor, y, stone);
    } else bank(ring, floor, 0.02, bed);
    bed.cap(inner, [], floor, 3);
    const sand = underwater(mats.surface(b.steps ? 'paving' : 'dirt', { tint: b.steps ? 0xc4beae : 0xb7a684, roughness: 1 }), b);
    const rock = underwater(mats.surface('concrete', { tint: 0xd8c6a4, roughness: 0.92 }), b);
    for (const [mb, mat] of [[bed, sand], [stone, rock]] as const) {
      if (mb.empty) { mat.dispose(); continue; }
      const mesh = keep(new THREE.Mesh(mb.build(), mat));
      mesh.receiveShadow = true;
      mesh.castShadow = false;
    }
    // the surface, with each vertex's distance to the bank for the foam: a rim strip and the middle
    const top = new FlatBuilder(b.level, 1), mid = new FlatBuilder(b.level, 1);
    const edge = b.steps ? offsetRing(ring, -0.95) : ring, middle = offsetRing(edge, -0.45);
    edge.forEach((p, i) => { const j = (i + 1) % edge.length; top.polygon([p, edge[j]!, middle[j]!, middle[i]!]); });
    mid.polygon(middle);
    for (const [fb, strip] of [[top, true], [mid, false]] as const) {
      if (fb.empty) continue;
      const g = fb.build(), pos = g.attributes.position!, d = new Float32Array(pos.count).fill(1);
      if (strip) for (let v = 0; v < pos.count; v++) d[v] = edge.some((p) => Math.abs(p[0] - pos.getX(v)) < 1e-4 && Math.abs(p[1] - pos.getZ(v)) < 1e-4) ? 0 : 1;
      g.setAttribute('aBank', new THREE.BufferAttribute(d, 1));
      const mesh = keep(new THREE.Mesh(g, surfaceMaterial(b)));
      mesh.renderOrder = 2;
      mesh.userData.unmirrored = true;
    }
    if (b.steps) keep(fishes(b, 18)).userData.unmirrored = true;
  }

  const spray: Parameters<typeof mist>[0] = [];
  if (marks.cliff) {
    const cliff = cliffMesh(marks.cliff, 7), g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(cliff.position, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(cliff.normal, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((cliff.position.length / 3) * 2), 2));
    g.setIndex(new THREE.BufferAttribute(cliff.index, 1));
    const rock = keep(new THREE.Mesh(g, rockMaterial(mats)));
    rock.castShadow = rock.receiveShadow = true;
    const pool = levelAt(bodies, cliff.fall.x, cliff.fall.z + 0.8), f = cliff.fall;
    keep(fallingSheet({ x: f.x, z: f.z, out: [0, 1], half: f.half, back: f.z - f.back, top: f.top, foot: pool }));
    for (let i = 0; i < 34; i++) spray.push({ x: f.x + (hash2(i, 1) - 0.5) * 2.4, y: pool + 0.1, z: f.z + 0.4 + hash2(i, 2) * 0.9, size: 0.35 + hash2(i, 3) * 0.5, rise: 0.4 + hash2(i, 4) * 1.1, alpha: 0.26 });
  }
  if (marks.weir) {
    const w = marks.weir, up = levelAt(bodies, w.x0 - 1, (w.z0 + w.z1) / 2), down = levelAt(bodies, w.x1 + 1, (w.z0 + w.z1) / 2);
    const wall = new MeshBuilder();
    wall.box(w.x0 + 0.35, down - 0.9, w.z0 - 2, w.x1 + 0.02, up - 0.03, w.z1 + 2, 2.4);
    const mesh = keep(new THREE.Mesh(wall.build(), underwater(mats.surface('concrete', { tint: 0x8d877c, roughness: 0.95 }), { ring: [], level: down, depth: 1, flow: [1, 0], steps: false })));
    mesh.receiveShadow = true;
    // bays between low piers, each pouring its own sheet
    const bays = Math.max(1, Math.round((w.z1 - w.z0) / 3.2)), each = (w.z1 - w.z0) / bays, piers = new MeshBuilder();
    for (let i = 0; i <= bays; i++) { const z = w.z0 + i * each; piers.box(w.x0 + 0.1, down - 0.9, z - 0.16, w.x1 + 0.42, up + 0.3, z + 0.16, 2); }
    for (let i = 0; i < bays; i++) {
      const z = w.z0 + (i + 0.5) * each;
      keep(fallingSheet({ x: w.x1 + 0.02, z, out: [1, 0], half: each / 2 - 0.14, back: 0.8, top: up + 0.015, foot: down }));
      for (let k = 0; k < 5; k++) spray.push({ x: w.x1 + 0.4 + hash2(i, k, 1) * 0.5, y: down + 0.05, z: z + (hash2(i, k, 2) - 0.5) * each, size: 0.22 + hash2(i, k, 3) * 0.25, rise: 0.25 + hash2(i, k, 4) * 0.3, alpha: 0.24 });
    }
    const p = keep(new THREE.Mesh(piers.build(), mats.surface('concrete', { tint: 0xcfc4ae, roughness: 0.95 }).clone()));
    p.castShadow = p.receiveShadow = true;
  }
  if (spray.length) keep(mist(spray));
  // early-morning breath over the still tank
  for (const b of bodies) if (b.steps) {
    const xs = b.ring.map((p) => p[0]), zs = b.ring.map((p) => p[1]), x0 = Math.min(...xs) + 3, x1 = Math.max(...xs) - 3, z0 = Math.min(...zs) + 3, z1 = Math.max(...zs) - 3;
    keep(mist(Array.from({ length: 22 }, (_, i) => ({ x: x0 + hash2(i, 8) * (x1 - x0), y: b.level + 0.1, z: z0 + hash2(i, 9) * (z1 - z0), size: 1.5 + hash2(i, 10), rise: 0.3, alpha: 0.06 }))));
  }
  return out;
}

/** Bare rock: the stone texture laid on from three sides, darker and mossy where water runs and moss holds. */
function rockMaterial(mats: Materials) {
  const m = smooth(mats.surface('concrete', { tint: 0xffffff, roughness: 0.96 }).clone());
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('void main() {', 'varying vec3 vP, vNw;\nvoid main() {\nvP = position; vNw = normal;');
    shader.fragmentShader = shader.fragmentShader.replace('void main() {', `varying vec3 vP, vNw; ${RIPPLES}
      // beds of stone split by joints: how far each point stands out
      float rockRelief(vec3 p) {
        float along = p.x + p.z, layer = p.y * 3.4 + wv(vec2(along * 0.5, p.y)) * 1.2;
        float seam = smoothstep(0.0, 0.16, abs(fract(layer) - 0.5));
        float joint = smoothstep(0.0, 0.10, abs(fract(along * 0.8 + wv(vec2(floor(layer), 3.0)) * 5.0 + wv(p.xy * 1.5) * 0.35) - 0.5));
        return seam * joint * 0.55 + wv(vec2(along, p.y) * 4.3) * 0.28 + wv(vec2(along, p.y + p.z) * 11.0) * 0.17;
      }
      void main() {`)
      .replace('#include <normal_fragment_maps>', `
        float relief = rockRelief(vP);
        vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition), r1 = cross(sy, normal), r2 = cross(normal, sx);
        float det = dot(sx, r1);
        normal = normalize(abs(det) * normal - 0.10 * sign(det) * (dFdx(relief) * r1 + dFdy(relief) * r2));`).replace('#include <map_fragment>', `
      vec3 w = pow(abs(normalize(vNw)), vec3(4.0)); w /= w.x + w.y + w.z;
      vec3 t = texture2D(map, vP.zy * 0.55).rgb * w.x + texture2D(map, vP.xz * 0.55).rgb * w.y + texture2D(map, vP.xy * 0.55).rgb * w.z;
      float bed = wv(vec2(vP.y * 3.1 + wv(vP.xz * 0.6) * 1.5, 1.0)), stain = wv((vP.xy + vP.zy) * vec2(1.9, 0.45));
      vec3 rock = mix(vec3(0.27, 0.19, 0.13), vec3(0.47, 0.37, 0.27), bed) * mix(0.55, 1.1, stain);
      rock *= mix(0.45, 1.05, smoothstep(0.15, 0.55, rockRelief(vP)));
      rock = mix(rock, vec3(0.14, 0.19, 0.06), smoothstep(0.45, 0.85, normalize(vNw).y + (wv(vP.xz * 2.4) - 0.5) * 0.7) * 0.85);
      rock *= mix(0.4, 1.0, smoothstep(-0.15, 0.35, vP.y));
      diffuseColor.rgb = rock * (0.55 + t * 0.95);`);
  };
  m.customProgramCacheKey = () => 'rock';
  return m;
}
