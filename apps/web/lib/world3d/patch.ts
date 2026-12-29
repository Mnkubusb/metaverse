// Changes to three's own shaders that can be stacked on one material (the ground's layers and the
// cut for water; a worn wall and its see-through twin), and that survive copying the material.
import * as THREE from 'three';

type Shader = { uniforms: Record<string, unknown>; vertexShader: string; fragmentShader: string };
export interface Patch {
  /** names the change in the compiled program's key: materials with the same patches share a program */
  key: string;
  apply(shader: Shader): void;
}

const patches = new WeakMap<THREE.Material, Patch[]>();
let missed = 0; // places inject() could not find, so far

function wire(m: THREE.Material, list: Patch[]) {
  patches.set(m, list);
  m.onBeforeCompile = (compiled) => {
    const shader = compiled as unknown as Shader;
    for (const p of list) {
      // all of a change or none of it: its parts lean on each other (one declares what another uses)
      const was = { vertex: shader.vertexShader, fragment: shader.fragmentShader, uniforms: { ...shader.uniforms } }, before = missed;
      p.apply(shader);
      if (missed === before) continue;
      shader.vertexShader = was.vertex;
      shader.fragmentShader = was.fragment;
      for (const k of Object.keys(shader.uniforms)) delete shader.uniforms[k];
      Object.assign(shader.uniforms, was.uniforms);
      console.warn(`shader patch: "${p.key}" left out (the surface is drawn plain)`);
    }
  };
  m.customProgramCacheKey = () => list.map((p) => p.key).join('|');
}

/** Adds a change to the material's shader, after any it already has. */
export function addPatch<T extends THREE.Material>(m: T, p: Patch): T {
  wire(m, [...(patches.get(m) ?? []), p]);
  return m;
}

/** A copy that keeps the shader changes (three's own clone() drops them). */
export function clonePatched<T extends THREE.Material>(m: T): T {
  const copy = m.clone() as T, list = patches.get(m);
  if (list) wire(copy, list);
  return copy;
}

/** Puts code in at a place in a shader. If three no longer has that place, a warning says so, the
 *  text comes back unchanged, and the patch that asked is then left out whole (see wire). */
export function inject(src: string, at: string, change: (at: string) => string) {
  if (!src.includes(at)) {
    missed++;
    console.warn(`shader patch: "${at}" not found; left out`);
    return src;
  }
  return src.replace(at, change(at));
}
