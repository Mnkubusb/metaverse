// Light that shaders outside three.js's own lighting need to know about: water, mist, petals.
import * as THREE from 'three';

/** Shared uniforms; World3D keeps them current with the time of day. */
export const sceneLight = {
  uSun: { value: new THREE.Vector3(0, 1, 0) }, uSunColour: { value: new THREE.Color(1, 1, 1) },
  uSky: { value: new THREE.Color(0.3, 0.5, 0.8) }, uHorizon: { value: new THREE.Color(0.7, 0.8, 0.9) }, uDay: { value: 1 },
};
