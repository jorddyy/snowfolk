import * as THREE from 'three';
import { FIELD_RADIUS } from './terrain';

/** Half the width of the square of snow that can be dented. */
export const TRAIL_HALF = FIELD_RADIUS + 3;
const MAX_STAMPS = 96;
const GRID = 116;

/**
 * Remembers where the snow has been pressed down. The GPU texture drives the visible track
 * (red: depth, green: ridge along the edge); the small CPU grid tells how fresh the snow is.
 */
export class Trail {
  readonly texture: THREE.Texture;
  private rt: THREE.WebGLRenderTarget;
  private cam = new THREE.OrthographicCamera(-TRAIL_HALF, TRAIL_HALF, TRAIL_HALF, -TRAIL_HALF, 0, 2);
  private scene = new THREE.Scene();
  private fadeScene = new THREE.Scene();
  private stamps: THREE.InstancedBufferAttribute;
  private geo: THREE.InstancedBufferGeometry;
  private count = 0;
  private fadeMat: THREE.ShaderMaterial;
  private needsClear = true;
  private pressed = new Float32Array(GRID * GRID);
  private refillTimer = 0;

  constructor(size = 1024) {
    this.rt = new THREE.WebGLRenderTarget(size, size, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      depthBuffer: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    this.texture = this.rt.texture;

    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3),
    );
    this.geo.setIndex([0, 1, 2, 0, 2, 3]);
    this.stamps = new THREE.InstancedBufferAttribute(new Float32Array(MAX_STAMPS * 4), 4);
    this.stamps.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('aStamp', this.stamps); // x, z, half width, depth
    const stampMat = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      transparent: true,
      blending: THREE.CustomBlending,
      blendEquation: THREE.MaxEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      vertexShader: /* glsl */ `
        attribute vec4 aStamp;
        varying vec2 vP; varying vec2 vW; varying float vDepth;
        void main() {
          vP = position.xy * 1.6; vDepth = aStamp.w;
          vW = aStamp.xy + vP * aStamp.z;
          gl_Position = vec4(vW / ${TRAIL_HALF.toFixed(1)}, 0.0, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vP; varying vec2 vW; varying float vDepth;
        float h(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 4375.5); }
        void main() {
          float d = length(vP) + (h(floor(vW * 16.0)) - 0.5) * 0.07;
          float dent = vDepth * (1.0 - smoothstep(0.62, 1.02, d));
          float ridge = smoothstep(0.86, 1.08, d) * (1.0 - smoothstep(1.1, 1.52, d));
          gl_FragColor = vec4(dent, ridge * vDepth * 0.55, 0.0, 1.0);
        }`,
    });
    const mesh = new THREE.Mesh(this.geo, stampMat);
    mesh.frustumCulled = false;
    this.scene.add(mesh);

    this.fadeMat = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      transparent: true,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.ZeroFactor,
      blendDst: THREE.SrcAlphaFactor,
      uniforms: { uKeep: { value: 1 } },
      vertexShader: 'void main() { gl_Position = vec4(position.xy * 2.0, 0.0, 1.0); }',
      fragmentShader: 'uniform float uKeep; void main() { gl_FragColor = vec4(0.0, 0.0, 0.0, uKeep); }',
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.fadeMat);
    quad.frustumCulled = false;
    this.fadeScene.add(quad);
  }

  private cell(x: number, z: number): number {
    const i = Math.floor(((x + TRAIL_HALF) / (2 * TRAIL_HALF)) * GRID);
    const j = Math.floor(((z + TRAIL_HALF) / (2 * TRAIL_HALF)) * GRID);
    return i < 0 || j < 0 || i >= GRID || j >= GRID ? -1 : j * GRID + i;
  }

  /** 1 for untouched snow, 0 for a packed track. */
  freshness(x: number, z: number): number {
    const c = this.cell(x, z);
    return c < 0 ? 0 : 1 - this.pressed[c];
  }

  stamp(x: number, z: number, halfWidth: number, depth: number): void {
    if (this.count < MAX_STAMPS) {
      this.stamps.setXYZW(this.count++, x, z, halfWidth, depth);
      this.stamps.needsUpdate = true;
    }
    const step = (2 * TRAIL_HALF) / GRID;
    for (let dz = -halfWidth; dz <= halfWidth; dz += step) {
      for (let dx = -halfWidth; dx <= halfWidth; dx += step) {
        if (dx * dx + dz * dz > halfWidth * halfWidth) continue;
        const c = this.cell(x + dx, z + dz);
        if (c >= 0) this.pressed[c] = 1;
      }
    }
  }

  clear(): void {
    this.needsClear = true;
    this.count = 0;
    this.pressed.fill(0);
  }

  /** Draws queued stamps, and lets falling snow slowly fill the tracks. */
  render(renderer: THREE.WebGLRenderer, dt: number, snowfall: number): void {
    this.refillTimer += dt;
    const refill = this.refillTimer > 1 && snowfall > 0.02;
    if (!this.count && !this.needsClear && !refill) return;
    const prevTarget = renderer.getRenderTarget();
    const prevAuto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(this.rt);
    if (this.needsClear) {
      const old = renderer.getClearColor(new THREE.Color());
      const alpha = renderer.getClearAlpha();
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, false, false);
      renderer.setClearColor(old, alpha);
      this.needsClear = false;
    }
    if (refill) {
      const keep = 1 - 0.008 * snowfall;
      this.refillTimer = 0;
      this.fadeMat.uniforms.uKeep.value = keep;
      renderer.render(this.fadeScene, this.cam);
      for (let i = 0; i < this.pressed.length; i++) this.pressed[i] *= keep;
    }
    if (this.count) {
      this.geo.instanceCount = this.count;
      renderer.render(this.scene, this.cam);
      this.count = 0;
    }
    renderer.setRenderTarget(prevTarget);
    renderer.autoClear = prevAuto;
  }
}
