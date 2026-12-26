import * as THREE from 'three';
import type { PlacementIssue } from '../rules/types';

export type HologramState = 'valid' | 'warning' | 'blocked' | 'dismantle';

/** Fill colours, the game's defaults. People can change them there, so they are settings here too. */
export const HOLOGRAM_COLORS: Record<HologramState, string> = {
  valid: '#00d4ff',
  warning: '#ffe100',
  blocked: '#ff7070',
  dismantle: '#ff7700',
};

/** An error stops the part from being built; a warning only colours it. */
export function hologramState(issues: readonly PlacementIssue[]): HologramState {
  if (issues.some((issue) => issue.severity === 'error')) return 'blocked';
  return issues.length > 0 ? 'warning' : 'valid';
}

/** See-through, brighter where the surface turns away from the camera. */
export function hologramMaterial(state: HologramState): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { color: { value: new THREE.Color(HOLOGRAM_COLORS[state]) } },
    vertexShader: /* glsl */ `
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalMatrix * normal;
        vView = -view.xyz;
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 color;
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        float rim = 1.0 - abs(dot(normalize(vNormal), normalize(vView)));
        gl_FragColor = vec4(color * (0.75 + rim * 0.6), 0.32 + rim * 0.5);
        #include <colorspace_fragment>
      }`,
  });
}

export function setHologramState(material: THREE.ShaderMaterial, state: HologramState): void {
  (material.uniforms.color!.value as THREE.Color).set(HOLOGRAM_COLORS[state]);
}
