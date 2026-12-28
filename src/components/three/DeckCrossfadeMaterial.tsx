import * as THREE from 'three'
import { shaderMaterial } from '@react-three/drei'
import { extend } from '@react-three/fiber'

const CrossfadeMaterial = shaderMaterial(
  {
    map1: null,
    map2: null,
    mixFactor: 0,
    color: new THREE.Color(0xffffff),
  },
  /* glsl */`
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);
  }`,
  /* glsl */`
  uniform sampler2D map1;
  uniform sampler2D map2;
  uniform float mixFactor;
  uniform vec3 color;
  varying vec2 vUv;
  void main() {
    vec4 c1 = texture2D(map1, vUv);
    vec4 c2 = texture2D(map2, vUv);
    vec4 mixed = mix(c1, c2, mixFactor);
    gl_FragColor = vec4(mixed.rgb * color, mixed.a);
  }`
)

// Enregistre le matériau côté R3F
extend({ CrossfadeMaterial })

// ✅ Fallback typing (on *n'utilise pas* le tag JSX <crossfadeMaterial />)
declare global {
  namespace JSX {
    interface IntrinsicElements {
      crossfadeMaterial: any
    }
  }
}

export { CrossfadeMaterial }
