import * as THREE from 'three';

const VERT = 'varying vec2 vUv; void main() { vUv = position.xy + 0.5; gl_Position = vec4(position.xy * 2.0, 0.0, 1.0); }';
const LEVELS = 5;

/**
 * A small HDR pipeline: scene, bloom pyramid, then one combined finishing pass.
 * It does the job of a stack of full-screen effects at a fraction of the cost.
 */
export class Post {
  private sceneRT: THREE.WebGLRenderTarget;
  private mips: THREE.WebGLRenderTarget[] = [];
  private cam = new THREE.OrthographicCamera();
  private quadScene = new THREE.Scene();
  private quad: THREE.Mesh;
  private down: THREE.ShaderMaterial;
  private up: THREE.ShaderMaterial;
  private final: THREE.ShaderMaterial;
  private packedFloat: boolean;
  private floatFallback: boolean;
  private samples = 4;
  bloomStrength = 0.6;

  constructor(private renderer: THREE.WebGLRenderer) {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    // Request float colour-buffer support before querying R11F_G11F_B10F MSAA counts.
    const hasFloat = !!gl.getExtension('EXT_color_buffer_float');
    const hasHalfFloat = hasFloat || !!gl.getExtension('EXT_color_buffer_half_float');
    // Half the memory traffic of RGBA16F, when the driver can also antialias it.
    const counts = hasFloat
      ? (gl.getInternalformatParameter(gl.RENDERBUFFER, gl.R11F_G11F_B10F, gl.SAMPLES) as Int32Array | null)
      : null;
    this.packedFloat = !!counts && counts.length > 0 && counts[0] >= 4;
    this.floatFallback = hasHalfFloat;
    this.sceneRT = this.makeSceneTarget(4, 4);
    const common = { vertexShader: VERT, depthTest: false, depthWrite: false };
    this.down = new THREE.ShaderMaterial({
      ...common,
      uniforms: { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uFirst: { value: 0 } },
      fragmentShader: /* glsl */ `
        varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uFirst;
        vec3 tap(vec2 o) {
          vec3 c = min(texture2D(tSrc, vUv + o * uTexel).rgb, vec3(24.0));
          float l = max(c.r, max(c.g, c.b));
          float w = uFirst > 0.5 ? smoothstep(0.92, 1.7, l) / (1.0 + l * 0.25) : 1.0;
          return c * w;
        }
        void main() {
          vec3 c = tap(vec2(0.0)) * 0.25;
          c += (tap(vec2(-1.0, -1.0)) + tap(vec2(1.0, -1.0)) + tap(vec2(-1.0, 1.0)) + tap(vec2(1.0, 1.0))) * 0.125;
          c += (tap(vec2(-2.0, 0.0)) + tap(vec2(2.0, 0.0)) + tap(vec2(0.0, -2.0)) + tap(vec2(0.0, 2.0))) * 0.0625;
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
    this.up = new THREE.ShaderMaterial({
      ...common,
      transparent: true,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      uniforms: { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } },
      fragmentShader: /* glsl */ `
        varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uTexel;
        void main() {
          vec3 c = texture2D(tSrc, vUv).rgb * 0.25;
          for (int i = 0; i < 4; i++) {
            float s = i < 2 ? -1.0 : 1.0; float t = (i == 0 || i == 2) ? -1.0 : 1.0;
            c += texture2D(tSrc, vUv + vec2(s, t) * uTexel).rgb * 0.0625;
            vec2 o = i == 0 ? vec2(-1.0, 0.0) : i == 1 ? vec2(1.0, 0.0) : i == 2 ? vec2(0.0, -1.0) : vec2(0.0, 1.0);
            c += texture2D(tSrc, vUv + o * uTexel).rgb * 0.125;
          }
          gl_FragColor = vec4(c * 0.85, 1.0);
        }`,
    });
    this.final = new THREE.ShaderMaterial({
      ...common,
      uniforms: {
        tScene: { value: null },
        tBloom: { value: null },
        uBloom: { value: 0.6 },
        uExposure: { value: 1 },
        uVignette: { value: 0.32 },
        uFlash: { value: 0 },
        uSeed: { value: 0 },
      },
      fragmentShader: /* glsl */ `
        varying vec2 vUv; uniform sampler2D tScene; uniform sampler2D tBloom;
        uniform float uBloom; uniform float uExposure; uniform float uVignette; uniform float uFlash; uniform float uSeed;
        // Filmic shoulder applied to brightness first, so warm lights keep their hue.
        vec3 curve(vec3 x) { return clamp((x * (2.43 * x + 0.05)) / (x * (2.35 * x + 0.62) + 0.13), 0.0, 1.0); }
        vec3 toSrgb(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
        void main() {
          vec3 c = texture2D(tScene, vUv).rgb + texture2D(tBloom, vUv).rgb * uBloom;
          c *= uExposure;
          vec2 q = vUv - 0.5;
          c *= 1.0 - uVignette * smoothstep(0.18, 0.95, dot(q, q) * 2.1);
          c += uFlash * vec3(1.0, 0.96, 0.88);
          float l = max(max(c.r, c.g), max(c.b, 1e-4));
          vec3 hue = c / l * curve(vec3(l)).r;
          c = mix(curve(c), hue, 0.45);
          c = toSrgb(c);
          float n = fract(sin(dot(gl_FragCoord.xy + uSeed, vec2(12.9898, 78.233))) * 43758.5453);
          gl_FragColor = vec4(c + (n - 0.5) / 160.0, 1.0);
        }`,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.final);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
  }

  get width(): number {
    return this.sceneRT.width;
  }
  get height(): number {
    return this.sceneRT.height;
  }
  set exposure(v: number) {
    this.final.uniforms.uExposure.value = v;
  }
  set flash(v: number) {
    this.final.uniforms.uFlash.value = v;
  }

  private makeSceneTarget(w: number, h: number): THREE.WebGLRenderTarget {
    return new THREE.WebGLRenderTarget(w, h, {
      samples: this.samples,
      type: this.packedFloat ? THREE.UnsignedInt101111Type : this.floatFallback ? THREE.HalfFloatType : THREE.UnsignedByteType,
      format: this.packedFloat ? THREE.RGBFormat : THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
  }

  setSize(width: number, height: number, samples: number): void {
    const w = Math.max(16, Math.round(width));
    const h = Math.max(16, Math.round(height));
    if (this.sceneRT.width === w && this.sceneRT.height === h && this.samples === samples && this.mips.length === LEVELS) return;
    this.samples = samples;
    this.sceneRT.dispose();
    this.sceneRT = this.makeSceneTarget(w, h);
    this.mips.forEach((m) => m.dispose());
    this.mips = Array.from({ length: LEVELS }, (_, i) => {
      const d = 2 ** (i + 2);
      return new THREE.WebGLRenderTarget(Math.max(2, Math.round(w / d)), Math.max(2, Math.round(h / d)), {
        type: this.packedFloat ? THREE.UnsignedInt101111Type : this.floatFallback ? THREE.HalfFloatType : THREE.UnsignedByteType,
        format: this.packedFloat ? THREE.RGBFormat : THREE.RGBAFormat,
        depthBuffer: false,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      });
    });
  }

  /** Builds the shaders for a scene ahead of time, as they will be needed for this pipeline. */
  compile(scene: THREE.Scene, camera: THREE.Camera): void {
    this.renderer.setRenderTarget(this.sceneRT);
    this.renderer.compile(scene, camera);
    this.renderer.setRenderTarget(null);
  }

  private pass(mat: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null): void {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.quadScene, this.cam);
  }

  render(scene: THREE.Scene, camera: THREE.Camera, target: THREE.WebGLRenderTarget | null = null): void {
    const r = this.renderer;
    r.setRenderTarget(this.sceneRT);
    r.autoClear = true;
    r.render(scene, camera);
    r.autoClear = false;
    let src: THREE.WebGLRenderTarget = this.sceneRT;
    this.mips.forEach((mip, i) => {
      this.down.uniforms.tSrc.value = src.texture;
      this.down.uniforms.uTexel.value.set(1 / src.width, 1 / src.height).multiplyScalar(i === 0 ? 1.5 : 1);
      this.down.uniforms.uFirst.value = i === 0 ? 1 : 0;
      this.pass(this.down, mip);
      src = mip;
    });
    for (let i = LEVELS - 1; i > 0; i--) {
      this.up.uniforms.tSrc.value = this.mips[i].texture;
      this.up.uniforms.uTexel.value.set(1 / this.mips[i].width, 1 / this.mips[i].height);
      this.pass(this.up, this.mips[i - 1]);
    }
    this.final.uniforms.tScene.value = this.sceneRT.texture;
    this.final.uniforms.tBloom.value = this.mips[0].texture;
    this.final.uniforms.uBloom.value = this.bloomStrength;
    this.final.uniforms.uSeed.value = Math.random() * 100;
    this.pass(this.final, target);
    r.setRenderTarget(null);
    r.autoClear = true;
  }
}
