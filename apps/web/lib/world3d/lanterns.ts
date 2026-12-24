import * as THREE from 'three';
import { hash2 } from './noise';
import { windTime } from './foliage';

const COLOURS = [0xff5a2a, 0xffb02e, 0xf0386b, 0xffe0a0, 0x35a37c];

/** Paper lanterns: light glows through the paper, brightest round the flame, darker at the ribs. */
export function buildLanterns(spots: [number, number, number][]) {
  if (!spots.length) return null;
  const profile: [number, number][] = [[0.07, -0.17], [0.13, -0.135], [0.165, -0.06], [0.172, 0], [0.165, 0.06], [0.13, 0.135], [0.07, 0.17]];
  const paper = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 14);
  const m = new THREE.MeshStandardMaterial({ roughness: 0.85, side: THREE.DoubleSide });
  const lit = { value: 0.4 };
  const sway = `
    float w = instanceMatrix[3].x * 1.7 + instanceMatrix[3].z;
    float hang = 0.32 - position.y;
    transformed.x += sin(uTime * 1.5 + w) * 0.10 * hang; transformed.z += cos(uTime * 1.2 + w) * 0.07 * hang;`;
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windTime;
    shader.uniforms.uLit = lit;
    shader.vertexShader = 'uniform float uTime; varying vec3 vIn;\n' + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\nvIn = position;${sway}`);
    shader.fragmentShader = 'uniform float uLit, uTime; varying vec3 vIn;\n' + shader.fragmentShader.replace('#include <opaque_fragment>', `
      float flame = exp(-dot(vIn * vec3(3.0, 4.2, 3.0), vIn * vec3(3.0, 4.2, 3.0)) * 0.55);
      float rib = 0.72 + 0.28 * smoothstep(0.0, 0.35, abs(fract(vIn.y * 24.0) - 0.5) * 2.0);
      // through the paper: the flame inside, and by day the sun on the far side
      float facing = pow(abs(dot(normalize(vViewPosition), normal)), 0.7);
      #if NUM_DIR_LIGHTS > 0
        float behind = max(0.0, dot(-normal, directionalLights[0].direction));
        outgoingLight += diffuseColor.rgb * directionalLights[0].color * behind * 0.22 * rib;
      #endif
      outgoingLight += (diffuseColor.rgb * 1.5 + vec3(0.5, 0.26, 0.06) * facing) * flame * facing * rib * uLit * (0.94 + 0.06 * sin(uTime * 11.0));
      #include <opaque_fragment>`);
  };
  const mesh = new THREE.InstancedMesh(paper, m, spots.length), caps = new THREE.CylinderGeometry(0.075, 0.075, 0.03, 10), cord = new THREE.CylinderGeometry(0.006, 0.006, 0.2, 4), m4 = new THREE.Matrix4(), c = new THREE.Color();
  const dark = new THREE.MeshStandardMaterial({ color: 0x3a2417, roughness: 0.7 });
  const fittings = new THREE.InstancedMesh(caps, dark, spots.length * 2), cords = new THREE.InstancedMesh(cord, dark, spots.length);
  spots.forEach(([x, y, z], i) => {
    mesh.setMatrixAt(i, m4.makeTranslation(x, y, z));
    mesh.setColorAt(i, c.setHex(COLOURS[Math.floor(hash2(i, 3) * COLOURS.length)]!));
    fittings.setMatrixAt(i * 2, m4.makeTranslation(x, y + 0.18, z));
    fittings.setMatrixAt(i * 2 + 1, m4.makeTranslation(x, y - 0.18, z));
    cords.setMatrixAt(i, m4.makeTranslation(x, y + 0.28, z));
  });
  mesh.castShadow = true;
  const group = new THREE.Group();
  group.add(mesh, fittings, cords);
  return {
    group,
    night(on: boolean) { lit.value = on ? 2.6 : 0.45; },
    dispose() { for (const o of [mesh, fittings, cords]) o.dispose(); paper.dispose(); caps.dispose(); cord.dispose(); m.dispose(); dark.dispose(); },
  };
}

/** Cloth on a pole, waving: `shape` 1 is a rectangle, 0 a pennant that narrows to a point. */
export function buildFlag(at: THREE.Vector3, w: number, h: number, look: { map?: THREE.Texture; colour?: number }, shape: 0 | 1, pole: number) {
  const g = new THREE.PlaneGeometry(w, h, 14, 6);
  g.translate(w / 2, 0, 0);
  if (!shape) { const p = g.attributes.position!; for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) * (1 - (p.getX(i) / w) * 0.92)); }
  const m = new THREE.MeshStandardMaterial({ map: look.map ?? null, color: look.colour ?? 0xffffff, roughness: 0.8, side: THREE.DoubleSide });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windTime;
    shader.vertexShader = 'uniform float uTime;\n' + shader.vertexShader
      .replace('#include <beginnormal_vertex>', `float k = position.x / ${w.toFixed(3)}, ph = position.x * ${(7 / w).toFixed(3)} - uTime * 5.5 + position.y * 1.4;
        vec3 objectNormal = normalize(vec3(-cos(ph) * k * 0.75, 0.0, 1.0));`)
      .replace('#include <begin_vertex>', `vec3 transformed = position;
        transformed.z += sin(ph) * k * ${(w * 0.13).toFixed(3)}; transformed.y -= k * k * ${(h * 0.16).toFixed(3)}; transformed.x -= k * ${(w * 0.05).toFixed(3)} * (1.0 + sin(uTime * 2.3));`);
  };
  m.customProgramCacheKey = () => `flag${w},${h}`; // the size is written into the shader
  const group = new THREE.Group(), cloth = new THREE.Mesh(g, m), stick = new THREE.CylinderGeometry(0.022, 0.028, pole, 6), wood = new THREE.MeshStandardMaterial({ color: 0xd8d8d2, roughness: 0.4, metalness: 0.5 });
  const staff = new THREE.Mesh(stick, wood);
  staff.position.y = pole / 2;
  cloth.position.y = pole - h / 2 - 0.05;
  cloth.castShadow = staff.castShadow = true;
  group.add(staff, cloth);
  group.position.copy(at);
  group.rotation.y = -0.5; // the usual breeze, from the south-west
  return { group, dispose() { g.dispose(); m.dispose(); stick.dispose(); wood.dispose(); } };
}
