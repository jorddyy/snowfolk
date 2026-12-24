import * as THREE from 'three';
import { snowUniforms } from './snowMaterial';

const VERTEX = /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = position;
          vec4 p = projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.0);
          gl_Position = p.xyww; // always behind everything else
        }`;

const AURORA = /* glsl */ `
        varying vec3 vDir; uniform float uTime; uniform sampler2D uNoise;
        float curtain(vec2 p) {
          vec4 w = texture2D(uNoise, p * 0.055 + vec2(uTime * 0.0022, -uTime * 0.0016));
          p += (w.rg - 0.5) * 3.4;
          float n = texture2D(uNoise, p * vec2(0.028, 0.075) + uTime * 0.0011).r;
          float ridge = 1.0 - abs(n * 2.0 - 1.0);
          return pow(ridge, 7.0) * smoothstep(0.3, 0.62, w.b) * (0.65 + 0.7 * texture2D(uNoise, p * 0.1).a);
        }
        vec3 aurora(vec3 d) {
          // Neighbouring pixels sample in between each other; the sky then averages four of them.
          vec2 cell = mod(floor(gl_FragCoord.xy), 2.0);
          float shift = 0.125 + 0.5 * cell.x + 0.25 * cell.y;
          vec3 sum = vec3(0.0);
          for (int i = 0; i < 28; i++) {
            float f = (float(i) + shift) / 28.0;
            float t = (1.0 + f * 1.05) / (d.y * 0.92 + 0.13);
            vec2 p = d.xz * t * 1.9;
            float n = curtain(p);
            vec3 col = mix(vec3(0.07, 1.0, 0.42), vec3(0.42, 0.16, 1.0), smoothstep(0.12, 0.75, f));
            col = mix(col, vec3(1.0, 0.2, 0.55), smoothstep(0.75, 1.0, f) * 0.5);
            sum += col * n * exp(-f * 2.3) * smoothstep(0.0, 0.07, f);
          }
          return sum * 0.17 * smoothstep(0.02, 0.2, d.y);
        }
        void main() {
          vec3 d = normalize(vDir);
          gl_FragColor = vec4(d.y > 0.0 ? aurora(d) : vec3(0.0), 1.0);
        }`;

/** The sky dome: gradient, sun, moon, clouds, stars, shooting stars and northern lights. */
export class Sky {
  readonly mesh: THREE.Mesh;
  readonly uniforms = {
    uTime: snowUniforms.uTime,
    uNoise: snowUniforms.uNoise,
    uTop: { value: new THREE.Color() },
    uMid: { value: new THREE.Color() },
    uHorizon: { value: new THREE.Color() },
    uCloud: { value: new THREE.Color() },
    uCloudAmount: { value: 0.4 },
    uSunDir: { value: new THREE.Vector3(0, 0.3, -1).normalize() },
    uSunColor: { value: new THREE.Color() },
    uMoonDir: { value: new THREE.Vector3(0.03, 0.262, -0.96).normalize() },
    uMoon: { value: 0 },
    uStars: { value: 0 },
    uAurora: { value: 0 },
    uAuroraMap: { value: null as THREE.Texture | null },
    uViewport: { value: new THREE.Vector2(1, 1) },
  };

  /** The northern lights are soft, so they are drawn small and stretched over the sky. */
  private auroraRT = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false });
  private auroraScene = new THREE.Scene();
  private auroraTick = 0;
  private lastCamQuat = new THREE.Quaternion();
  private lastAuroraWidth = 0;

  constructor() {
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: this.uniforms,
      vertexShader: VERTEX,
      fragmentShader: /* glsl */ `
        varying vec3 vDir;
        uniform float uTime; uniform sampler2D uNoise;
        uniform vec3 uTop; uniform vec3 uMid; uniform vec3 uHorizon; uniform vec3 uCloud; uniform float uCloudAmount;
        uniform vec3 uSunDir; uniform vec3 uSunColor; uniform vec3 uMoonDir;
        uniform float uMoon; uniform float uStars; uniform float uAurora;
        uniform sampler2D uAuroraMap; uniform vec2 uViewport;

        vec3 hash3(vec3 p) {
          p = fract(p * vec3(0.1031, 0.1030, 0.0973));
          p += dot(p, p.yxz + 33.33);
          return fract((p.xxy + p.yxx) * p.zyx);
        }
        float starLayer(vec3 d, float scale, float keep) {
          vec3 p = d * scale; vec3 c = floor(p); vec3 h = hash3(c);
          float r = length(fract(p) - 0.5 - (h - 0.5) * 0.6);
          float twinkle = 0.65 + 0.35 * sin(uTime * (1.0 + h.y * 3.0) + h.z * 40.0);
          return (1.0 - smoothstep(0.0, 0.13, r)) * step(keep, h.x) * twinkle * (0.4 + h.z * 1.3);
        }
        float shootingStar(vec3 d) {
          float slot = floor(uTime / 7.0); float t = fract(uTime / 7.0) * 7.0;
          if (t > 0.9) return 0.0;
          vec3 h = hash3(vec3(slot, slot * 1.7, 3.0));
          vec2 start = vec2(h.x * 1.6 - 0.8, 0.42 + h.y * 0.3);
          vec2 dir = normalize(vec2(h.z > 0.5 ? 1.0 : -1.0, -0.38));
          vec2 q = d.xy / max(0.2, -d.z + 0.4) - start - dir * t * 1.1;
          float along = dot(q, -dir); float across = abs(dot(q, vec2(-dir.y, dir.x)));
          float tail = smoothstep(0.32, 0.0, along) * step(0.0, along);
          return d.z < 0.2 ? tail * smoothstep(0.0032, 0.0, across) * sin(t / 0.9 * 3.14159) : 0.0;
        }
        void main() {
          vec3 d = normalize(vDir);
          float y = max(d.y, 0.0);
          vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.2, y));
          col = mix(col, uTop, smoothstep(0.1, 0.52, y));

          float s = max(dot(d, uSunDir), 0.0);
          col += uSunColor * (pow(s, 5.0) * 0.16 + pow(s, 42.0) * 0.35);
          col += uSunColor * smoothstep(0.9991, 0.9995, s) * 5.0;

          float cloudMask = 0.0;
          if (d.y > 0.015) {
            vec2 cp = d.xz / (d.y + 0.16);
            float a = texture2D(uNoise, cp * 0.045 + vec2(uTime * 0.0006, 0.0)).b;
            float b = texture2D(uNoise, cp * vec2(0.1, 0.16) + vec2(uTime * 0.0011, 0.2)).b;
            cloudMask = smoothstep(0.47, 0.72, a * 0.68 + b * 0.36) * uCloudAmount * smoothstep(0.015, 0.16, d.y);
            // Thin edges catch the light, thick middles stay in shade.
            vec3 lit = mix(uCloud * 1.12, mix(uCloud, uTop, 0.45), smoothstep(0.35, 1.0, cloudMask));
            lit += uSunColor * pow(s, 6.0) * 0.35;
            col = mix(col, lit, cloudMask);
          }

          float clear = 1.0 - cloudMask;
          if (uStars > 0.01) {
            float st = starLayer(d, 95.0, 0.86) + starLayer(d.zxy, 170.0, 0.88) * 0.55;
            col += vec3(0.85, 0.92, 1.0) * st * uStars * clear * smoothstep(0.0, 0.25, d.y) * 1.8;
            col += vec3(1.0, 0.97, 0.85) * shootingStar(d) * uStars * clear * 2.6;
          }
          if (uAurora > 0.01) {
            vec2 uv = gl_FragCoord.xy / uViewport;
            vec2 o = 0.5 / vec2(textureSize(uAuroraMap, 0));
            vec3 a = texture2D(uAuroraMap, uv + o).rgb + texture2D(uAuroraMap, uv - o).rgb
              + texture2D(uAuroraMap, uv + vec2(o.x, -o.y)).rgb + texture2D(uAuroraMap, uv + vec2(-o.x, o.y)).rgb;
            col += a * 0.25 * uAurora * (0.35 + 0.65 * clear);
          }

          if (uMoon > 0.01) {
            float m = dot(d, uMoonDir);
            float disc = smoothstep(0.99945, 0.99956, m);
            vec3 side = normalize(cross(uMoonDir, vec3(0.0, 1.0, 0.0)));
            vec2 mp = vec2(dot(d, side), dot(d, cross(side, uMoonDir)));
            float crater = texture2D(uNoise, mp * 3.6 + 0.37).b;
            vec3 moon = mix(vec3(0.66, 0.72, 0.86), vec3(1.0, 0.97, 0.9), smoothstep(0.32, 0.6, crater));
            col = mix(col, moon * 1.35, disc * uMoon);
            col += vec3(0.5, 0.65, 1.0) * (pow(max(m, 0.0), 900.0) * 0.5 + pow(max(m, 0.0), 45.0) * 0.1) * uMoon * (1.0 - disc);
          }
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), mat);
    this.mesh.frustumCulled = false;
    const aurora = new THREE.Mesh(
      this.mesh.geometry,
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthTest: false,
        depthWrite: false,
        uniforms: { uTime: this.uniforms.uTime, uNoise: this.uniforms.uNoise },
        vertexShader: VERTEX,
        fragmentShader: AURORA,
      }),
    );
    aurora.frustumCulled = false;
    this.auroraScene.add(aurora);
    this.uniforms.uAuroraMap.value = this.auroraRT.texture;
    this.mesh.renderOrder = 50; // after solid objects, so hidden sky pixels cost nothing
  }

  /** Call before drawing the scene, with the size it will be drawn at. */
  prepare(renderer: THREE.WebGLRenderer, camera: THREE.Camera, width: number, height: number): void {
    const safeH = Math.max(1, height);
    this.uniforms.uViewport.value.set(width, safeH);
    if (this.uniforms.uAurora.value < 0.01) return;
    const h = 128;
    const w = Math.max(4, Math.round((h * width) / safeH));
    const resized = this.auroraRT.width !== w || this.lastAuroraWidth !== w;
    if (resized) {
      this.auroraRT.setSize(w, h);
      this.lastAuroraWidth = w;
    }
    const camMoved = this.lastCamQuat.angleTo(camera.quaternion) > 0.0005;
    if (!resized && !camMoved && this.auroraTick++ % 2 !== 0) return;
    this.lastCamQuat.copy(camera.quaternion);
    renderer.setRenderTarget(this.auroraRT);
    renderer.render(this.auroraScene, camera);
    renderer.setRenderTarget(null);
  }
}
