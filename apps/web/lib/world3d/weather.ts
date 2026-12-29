// Years of sun and monsoon on a building: rain streaks under every ledge, a damp, mossy band where
// walls meet the ground, paint faded in patches, and black stains pooled on flat concrete roofs.
// Worked out in the shader from where each point is in the world, so every wall is worn differently
// and no pictures are needed.
import * as THREE from 'three';
import { PLINTH, STOREY } from './sizes';
import { addPatch, inject } from './patch';

export type Wear = 'wall' | 'trim' | 'roof';

// how strongly each kind is worn: [streaks, damp at the foot, blotches, fading, roof stains]
const AMOUNT: Record<Wear, [number, number, number, number, number]> = {
  wall: [0.55, 0.5, 0.16, 0.4, 0.5],
  trim: [0.45, 0.4, 0.24, 0.95, 0.6],
  roof: [0.25, 0.3, 0.3, 0.3, 0.85],
};

const NOISE = `
  float weatherHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float weatherNoise(vec3 x) {
    vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(weatherHash(i), weatherHash(i + vec3(1, 0, 0)), f.x), mix(weatherHash(i + vec3(0, 1, 0)), weatherHash(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(weatherHash(i + vec3(0, 0, 1)), weatherHash(i + vec3(1, 0, 1)), f.x), mix(weatherHash(i + vec3(0, 1, 1)), weatherHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }`;

const wear = (kind: Wear) => {
  const [streaks, damp, blotches, fading, stains] = AMOUNT[kind].map((v) => v.toFixed(2));
  return `
    float wGrime = 0.0;
    {
      vec3 wp = vWeatherAt;
      float flat_ = smoothstep(0.55, 0.9, vWeatherUp.y);                       // 1 on a roof or a ledge's top
      // without detail (the lowest quality step): the same wear spread evenly, no patches worked out
      float blotch = 0.5, run = 0.12, reach = 0.3, pool = 0.3, speck = 0.0, bleach = 0.4;
      if (uWeatherDetail > 0.5) {
        blotch = weatherNoise(wp * vec3(0.9, 0.7, 0.9)) * 0.6 + weatherNoise(wp * 2.3 + 7.0) * 0.4;
        // rain runs down from the ledge at each floor line, in thin wavering lines
        float line = weatherNoise(vec3(wp.x * 9.0, wp.y * 0.55, wp.z * 9.0)) * 0.7 + weatherNoise(vec3(wp.x * 23.0, wp.y * 1.3, wp.z * 23.0)) * 0.3;
        float under = smoothstep(0.5, 1.0, fract((wp.y - ${PLINTH.toFixed(3)}) / ${STOREY.toFixed(3)}));
        run = smoothstep(0.5, 0.8, line) * (0.3 + 0.7 * under) * smoothstep(0.3, 0.7, blotch + 0.15);
        // splashed earth and damp rise a hand or two from the ground, higher in places
        reach = 0.16 + 0.34 * weatherNoise(vec3(wp.x * 1.7, 0.0, wp.z * 1.7));
        // water stands on flat concrete and leaves it black
        pool = smoothstep(0.42, 0.72, weatherNoise(vec3(wp.x * 0.33, 3.0, wp.z * 0.33)) * 0.6 + weatherNoise(vec3(wp.x * 1.4, 9.0, wp.z * 1.4)) * 0.4);
        speck = smoothstep(0.62, 0.9, weatherNoise(wp * 6.0));
        bleach = smoothstep(0.4, 0.85, weatherNoise(wp * 0.6 + 13.0));
      }
      float foot = 1.0 - smoothstep(0.0, reach, wp.y);
      float onWall = clamp(run * ${streaks} + foot * ${damp} + (blotch - 0.45) * ${blotches}, 0.0, 1.0);
      float onRoof = clamp(pool * ${stains} + speck * 0.25 + (blotch - 0.45) * ${blotches}, 0.0, 1.0);
      wGrime = mix(onWall, onRoof, flat_);
      vec3 c = diffuseColor.rgb;
      // sun-bleached patches: paler and less of their colour
      float fade = (0.3 + 0.7 * bleach) * ${fading} * (1.0 - flat_);
      c = mix(c, mix(vec3(dot(c, vec3(0.299, 0.587, 0.114))), c, 0.55) * 1.06 + 0.02, fade);
      c = mix(c, c * vec3(0.52, 0.47, 0.40), wGrime);
      c = mix(c, vec3(0.075, 0.085, 0.06), foot * ${damp} * 0.55 * smoothstep(0.35, 0.75, blotch) * (1.0 - flat_)); // moss in the damp
      diffuseColor.rgb = c;
    }`;
};

/** Makes a standard material look weathered (see above). The material itself is changed.
 *  `detail` (1 or 0) is read every frame: at 0 the wear is spread evenly, which costs next to nothing. */
export function weathered<T extends THREE.Material>(m: T, kind: Wear, detail: { value: number } = { value: 1 }): T {
  return addPatch(m, {
    key: `weather:${kind}`,
    apply(shader) {
      shader.uniforms.uWeatherDetail = detail;
      shader.vertexShader = inject(inject(shader.vertexShader, 'void main() {', (at) => `varying vec3 vWeatherAt; varying vec3 vWeatherUp;\n${at}`),
        '#include <project_vertex>', (at) => `${at}
        vec4 weatherAt = vec4(transformed, 1.0);
        vec3 weatherUp = objectNormal;
        #ifdef USE_INSTANCING
          weatherAt = instanceMatrix * weatherAt;
          weatherUp = mat3(instanceMatrix) * weatherUp;
        #endif
        vWeatherAt = (modelMatrix * weatherAt).xyz;
        vWeatherUp = normalize(mat3(modelMatrix) * weatherUp);`);
      let f = inject(shader.fragmentShader, 'void main() {', (at) => `uniform float uWeatherDetail; varying vec3 vWeatherAt; varying vec3 vWeatherUp;${NOISE}\n${at}`);
      f = inject(f, '#include <color_fragment>', (at) => `${at}${wear(kind)}`);
      f = inject(f, '#include <roughnessmap_fragment>', (at) => `${at}\nroughnessFactor = min(1.0, roughnessFactor + wGrime * 0.3);`);
      shader.fragmentShader = f;
    },
  });
}
