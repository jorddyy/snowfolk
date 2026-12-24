import * as THREE from 'three';
import { rng } from '../core/math';
import { snowUniforms } from './snowMaterial';

const COUNT = 4200;
const BOX = new THREE.Vector3(34, 20, 34);

/** Falling flakes that always surround the camera; all movement happens on the graphics card. */
export class Snowfall {
  readonly points: THREE.Points;
  amount = 0.4;
  density = 1;
  readonly uniforms = {
    uTime: snowUniforms.uTime,
    uBox: { value: BOX },
    uScale: { value: 800 },
    uTint: { value: new THREE.Color(1, 1, 1) },
  };

  constructor() {
    const r = rng(77);
    const seed = new Float32Array(COUNT * 4);
    const pos = new Float32Array(COUNT * 3);
    for (let i = 0; i < COUNT; i++) {
      pos.set([r() * BOX.x, r() * BOX.y, r() * BOX.z], i * 3);
      seed.set([r(), r(), r(), r()], i * 4);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
    const m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: this.uniforms,
      vertexShader: /* glsl */ `
        attribute vec4 aSeed;
        uniform float uTime; uniform vec3 uBox; uniform float uScale;
        varying float vAlpha;
        void main() {
          vec3 p = position;
          float speed = 0.75 + aSeed.x * 0.9;
          p.y -= uTime * speed;
          p.x += uTime * 0.35 + sin(uTime * (0.4 + aSeed.y) + aSeed.z * 6.28) * 0.5;
          p.z += cos(uTime * (0.35 + aSeed.z) + aSeed.w * 6.28) * 0.5;
          vec3 origin = cameraPosition - uBox * vec3(0.5, 0.45, 0.5);
          p = origin + mod(p - origin, uBox);
          vec4 mv = viewMatrix * vec4(p, 1.0);
          float dist = -mv.z;
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp((0.035 + aSeed.w * 0.045) * uScale / max(dist, 0.1), 1.0, 26.0);
          vAlpha = smoothstep(0.8, 3.0, dist) * (1.0 - smoothstep(12.0, 17.0, dist)) * (0.55 + 0.45 * aSeed.z);
        }`,
      fragmentShader: /* glsl */ `
        varying float vAlpha; uniform vec3 uTint;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          float a = smoothstep(0.5, 0.12, d) * vAlpha;
          if (a < 0.01) discard;
          gl_FragColor = vec4(uTint, a * 0.9);
        }`,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = 60;
  }

  update(tint: THREE.Color): void {
    this.uniforms.uTint.value.copy(tint);
    this.points.geometry.setDrawRange(0, Math.floor(COUNT * this.amount * this.density));
    this.points.visible = this.amount > 0.01;
  }
}
