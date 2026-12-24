import * as THREE from 'three';
import { hash2 } from './noise';

const N = 32;

/** Puffs that tile in all three directions: 1 at the middle of a puff, 0 between them, at three sizes. */
let made: Uint8Array | null = null;
export function puffs() {
  if (made) return made;
  const cell = (n: number, seed: number) => {
    const at = (x: number, y: number, z: number, k: number) => hash2(((x % n) + n) % n + (((y % n) + n) % n) * 57, ((z % n) + n) % n, seed + k);
    return (x: number, y: number, z: number) => {
      const px = (x / N) * n, py = (y / N) * n, pz = (z / N) * n, ix = Math.floor(px), iy = Math.floor(py), iz = Math.floor(pz);
      let near = 9;
      for (let k = -1; k <= 1; k++) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const cx = ix + i, cy = iy + j, cz = iz + k;
        const d = (cx + at(cx, cy, cz, 1) - px) ** 2 + (cy + at(cx, cy, cz, 2) - py) ** 2 + (cz + at(cx, cy, cz, 3) - pz) ** 2;
        if (d < near) near = d;
      }
      return Math.max(0, 1 - Math.sqrt(near));
    };
  };
  const big = cell(3, 11), mid = cell(6, 23), small = cell(12, 37);
  const data = new Uint8Array(N * N * N);
  for (let z = 0, i = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    data[i++] = Math.min(255, (big(x, y, z) * 0.6 + mid(x, y, z) * 0.28 + small(x, y, z) * 0.16) * 255);
  }
  return made = data;
}

function noiseTexture() {
  const t = new THREE.Data3DTexture(puffs(), N, N, N);
  t.format = THREE.RedFormat;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

/** A layer of real, lit clouds: each pixel of sky marches through a slab of 3D noise. */
export class Clouds {
  readonly mesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private noise: THREE.Data3DTexture | null = null;

  constructor() {
    const material = new THREE.ShaderMaterial({
      uniforms: {
        tNoise: { value: null as THREE.Data3DTexture | null }, uTime: { value: 0 }, uSun: { value: new THREE.Vector3(0, 1, 0) },
        uLight: { value: new THREE.Color(1, 1, 1) }, uShade: { value: new THREE.Color(0.5, 0.6, 0.75) }, uHaze: { value: new THREE.Color() }, uCover: { value: 0.5 },
      },
      defines: { STEPS: 22 },
      vertexShader: 'varying vec3 vDir; void main() { vDir = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); gl_Position = p.xyww; }',
      fragmentShader: `
        precision highp sampler3D;
        varying vec3 vDir; uniform sampler3D tNoise; uniform float uTime, uCover; uniform vec3 uSun, uLight, uShade, uHaze;
        const float BASE = 70.0, TOP = 118.0;
        float density(vec3 p) {
          float h = (p.y - BASE) / (TOP - BASE);
          vec3 q = p + vec3(uTime * 1.1, 0.0, uTime * 0.35);
          float field = texture(tNoise, vec3(q.xz / 620.0, 0.37)).r;               // where there are clouds at all
          float cover = smoothstep(uCover, uCover + 0.22, field + 0.18 * texture(tNoise, vec3(q.xz / 210.0, 0.7)).r);
          float shape = texture(tNoise, q / vec3(125.0, 105.0, 125.0)).r * 0.75 + texture(tNoise, q / 41.0 + 0.3).r * 0.32;
          // flat underneath, piled up and thinning out on top
          float profile = smoothstep(0.0, 0.10, h) * (1.0 - smoothstep(0.25, 1.0, h));
          return clamp((shape * profile + cover * 0.62 - 0.72) * 3.0, 0.0, 1.0) * cover;
        }
        void main() {
          vec3 d = normalize(vDir);
          if (d.y < 0.02) discard;
          float t0 = BASE / d.y, t1 = min(TOP / d.y, t0 + 260.0), dt = (t1 - t0) / float(STEPS);
          float t = t0 + dt * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          float through = 1.0; vec3 sum = vec3(0.0);
          float mu = dot(d, uSun);
          // light scatters mostly onwards: edges in front of the sun shine
          float phase = 0.75 + 0.9 * pow(max(mu, 0.0), 6.0) + 1.6 * pow(max(mu, 0.0), 40.0);
          for (int i = 0; i < STEPS; i++) {
            vec3 p = d * t;
            float a = density(p);
            if (a > 0.01) {
              float shade = density(p + uSun * 6.0) + density(p + uSun * 15.0) * 0.8;
              float h = (p.y - BASE) / (TOP - BASE);
              vec3 c = uLight * (exp(-shade * 1.1) + 0.28 * exp(-shade * 0.3)) * phase + uShade * (0.7 + 0.5 * h);
              float k = 1.0 - exp(-a * dt * 0.085);
              sum += c * k * through; through *= 1.0 - k;
              if (through < 0.03) break;
            }
            t += dt;
          }
          float alpha = 1.0 - through;
          if (alpha < 0.004) discard;
          // far ones sink into the haze on the horizon
          float far = smoothstep(0.02, 0.22, d.y);
          gl_FragColor = vec4(mix(uHaze, sum / alpha, 0.25 + 0.75 * far), alpha * smoothstep(0.02, 0.10, d.y));
        }`,
      side: THREE.BackSide, transparent: true, depthWrite: false, toneMapped: false,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1; // behind everything else that is see-through
  }

  set steps(n: number) {
    const m = this.mesh.material;
    this.mesh.visible = n > 0;
    if (n > 0 && !this.noise) this.noise = m.uniforms.tNoise!.value = noiseTexture(); // rooms never need it
    if (n > 0 && m.defines.STEPS !== n) { m.defines.STEPS = n; m.needsUpdate = true; }
  }

  dispose() {
    this.noise?.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
