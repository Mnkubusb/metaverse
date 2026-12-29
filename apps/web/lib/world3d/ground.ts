// The ground of a place: bare earth, with dry and then green grass laid over it where the cover
// (mask.ts: read off a satellite picture, worn bare along roads) says something grows.
import * as THREE from 'three';
import { ORM_MEAN, type Materials } from './materials';
import { EDGE_EASE, type GroundMask } from './mask';
import { addPatch, inject } from './patch';

const NOISE = `
  float groundHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  float groundNoise(vec2 x) {
    vec2 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(groundHash(i), groundHash(i + vec2(1, 0)), f.x), mix(groundHash(i + vec2(0, 1)), groundHash(i + vec2(1, 1)), f.x), f.y);
  }`;

export function groundMaterial(mats: Materials, mask: GroundMask, width: number, height: number) {
  if (!mask.traced) {
    // nobody traced this place: plain grass all over (its own copy, so it can be freed with the place)
    const grass = mats.surface('meadow', { roughness: 1, vertexColors: true }).clone();
    grass.color.setRGB(0.84, 1.0, 0.7);
    return { material: grass, dispose() { grass.dispose(); } };
  }
  const cover = new THREE.DataTexture(mask.cover, mask.w, mask.h, THREE.RedFormat);
  cover.magFilter = cover.minFilter = THREE.LinearFilter;
  cover.needsUpdate = true;
  const material = new THREE.MeshStandardMaterial({
    map: mats.texture('earth', true), normalMap: mats.texture('earth-n', false), roughnessMap: mats.texture('earth-orm', false),
    roughness: 1 / ORM_MEAN, metalness: 0, vertexColors: true,
  });
  material.color.setRGB(1.22, 1.3, 1.44); // the photograph is of red earth: Bilaspur's is paler and greyer
  material.normalScale.set(0.8, 0.8);
  const uniforms = {
    tCover: { value: cover }, uGroundSize: { value: new THREE.Vector2(width, height) },
    tDry: { value: mats.texture('drygrass', true) }, tGreen: { value: mats.texture('meadow', true) },
    tGrassN: { value: mats.texture('drygrass-n', false) }, tGrassOrm: { value: mats.texture('drygrass-orm', false) },
    uGroundDetail: mats.detail, uGroundBeyond: { value: mask.beyond },
  };
  addPatch(material, {
    key: 'ground',
    apply(shader) {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = inject(shader.vertexShader, 'void main() {', (at) => `varying vec2 vGroundAt;\n${at}\nvGroundAt = position.xz;`);
      let f = inject(shader.fragmentShader, 'void main() {', (at) => `uniform sampler2D tCover, tDry, tGreen, tGrassN, tGrassOrm; uniform vec2 uGroundSize; uniform float uGroundDetail, uGroundBeyond; varying vec2 vGroundAt;${NOISE}\n${at}`);
      // (before the vertex colours, so the ground's broad sunlit and shaded tints fall on the grass too)
      f = inject(f, '#include <color_fragment>', (at) => `
        float gGrassy = 0.0;
        vec2 gUv = vGroundAt / 2.3;
        {
          vec2 q = vGroundAt / uGroundSize;
          // past the map's edge its own cover carries on, easing into what lies beyond
          vec2 past = max(-vGroundAt, vGroundAt - uGroundSize);
          float cov = mix(texture2D( tCover, clamp(q, 0.0, 1.0) ).r, uGroundBeyond, smoothstep(0.0, ${EDGE_EASE.toFixed(1)}, max(max(past.x, past.y), 0.0)));
          float tuft = 0.5;
          if (uGroundDetail > 0.5) {                                            // (not on the lowest quality step)
            // patches at three sizes break up the picture's coarse cells
            cov += (groundNoise(vGroundAt * 0.21) - 0.5) * 0.24 + (groundNoise(vGroundAt * 1.3 + 31.0) - 0.5) * 0.18 + (groundNoise(vGroundAt * 6.1 + 5.0) - 0.5) * 0.1;
            tuft = texture2D( tGrassOrm, gUv ).b;                               // grass takes hold where its own tufts stand tallest
          }
          gGrassy = smoothstep(0.2, 0.36, cov + (tuft - 0.5) * 0.22);
          float lush = smoothstep(0.5, 0.8, cov);
          vec3 dry = texture2D( tDry, gUv ).rgb * vec3(0.92, 0.86, 0.66);
          vec3 green = texture2D( tGreen, vGroundAt / 2.9 ).rgb * vec3(0.84, 1.0, 0.7);
          diffuseColor.rgb = mix(diffuseColor.rgb, mix(dry, green, lush), gGrassy);
        }
        ${at}`);
      f = inject(f, '#include <roughnessmap_fragment>', (at) => `${at}\nroughnessFactor = mix(roughnessFactor, 1.0, gGrassy);`);
      f = inject(f, '#include <normal_fragment_maps>', (at) => `${at}
        #ifdef USE_NORMALMAP_TANGENTSPACE
          if (uGroundDetail > 0.5) normal = normalize(mix(normal, normalize(tbn * (texture2D( tGrassN, gUv ).xyz * 2.0 - 1.0)), gGrassy));
        #endif`);
      shader.fragmentShader = f;
    },
  });
  return { material, dispose() { cover.dispose(); material.dispose(); } };
}

/** Old tarmac with no kerb: its edges break up and the earth shows through. Wants the `side`
 *  attribute a FlatBuilder ribbon has. The material itself is changed. */
export function crumbling<T extends THREE.Material>(m: T): T {
  return addPatch(m, {
    key: 'crumbling',
    apply(shader) {
      shader.vertexShader = inject(shader.vertexShader, 'void main() {', (at) => `attribute float side; varying float vRoadSide; varying vec2 vRoadAt;\n${at}\nvRoadSide = side; vRoadAt = position.xz;`);
      shader.fragmentShader = inject(shader.fragmentShader, 'void main() {', (at) => `varying float vRoadSide; varying vec2 vRoadAt;${NOISE}\n${at}
        // (thrown away, not blended: where two roads meet, the one beneath shows through the other's edge)
        if (abs(vRoadSide) > 0.78 + 0.22 * (groundNoise(vRoadAt * 1.9) * 0.6 + groundNoise(vRoadAt * 7.3 + 3.0) * 0.4)) discard;`);
    },
  });
}
