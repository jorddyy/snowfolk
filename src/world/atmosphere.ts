import * as THREE from 'three';
import { clamp, damp, lerp, smoothstep } from '../core/math';
import { Sky } from './sky';
import { snowUniforms } from './snowMaterial';

interface Key {
  at: number;
  top: string;
  mid: string;
  horizon: string;
  cloud: string;
  sunDir: [number, number, number];
  sunGlow: string;
  glow: number;
  lightDir: [number, number, number];
  light: string;
  power: number;
  skyLight: string;
  groundLight: string;
  ambient: number;
  stars: number;
  moon: number;
  lamps: number;
  exposure: number;
}

/** The slider runs from sunrise (0) through midday and sunset to deep night (1). */
const KEYS: Key[] = [
  {
    at: 0, top: '#5f86c4', mid: '#f3b7b4', horizon: '#ffd9a8', cloud: '#ffd3c4',
    sunDir: [-0.55, 0.09, -0.8], sunGlow: '#ffb066', glow: 1.1,
    lightDir: [-0.8, 0.3, -0.3], light: '#ffc091', power: 1.9,
    skyLight: '#a9b9ee', groundLight: '#e6b8b4', ambient: 1.35, stars: 0.05, moon: 0, lamps: 0.55, exposure: 0.92,
  },
  {
    at: 0.27, top: '#2f7bd0', mid: '#84bdee', horizon: '#dcefff', cloud: '#ffffff',
    sunDir: [-0.6, 0.72, -0.35], sunGlow: '#fff2d6', glow: 0.7,
    lightDir: [-0.62, 0.7, 0.28], light: '#fff0d8', power: 2.25,
    skyLight: '#a8c8ff', groundLight: '#c9d6ee', ambient: 1.35, stars: 0, moon: 0, lamps: 0.05, exposure: 0.98,
  },
  {
    at: 0.52, top: '#3f64ad', mid: '#f0a08c', horizon: '#ffc275', cloud: '#ff9f86',
    sunDir: [-0.52, 0.11, -0.85], sunGlow: '#ff9a45', glow: 1.35,
    lightDir: [-0.85, 0.3, -0.12], light: '#ffa763', power: 2.35,
    skyLight: '#8ea3ea', groundLight: '#e29c92', ambient: 1.2, stars: 0.03, moon: 0, lamps: 0.75, exposure: 0.92,
  },
  {
    at: 0.72, top: '#1a2558', mid: '#6b4a93', horizon: '#f08a86', cloud: '#a45f8d',
    sunDir: [-0.5, -0.05, -0.86], sunGlow: '#ff6e54', glow: 0.8,
    lightDir: [-0.75, 0.42, 0.05], light: '#e58fae', power: 0.95,
    skyLight: '#6a78d2', groundLight: '#8a5f92', ambient: 1.15, stars: 0.45, moon: 0.25, lamps: 1, exposure: 1.02,
  },
  {
    at: 1, top: '#050a24', mid: '#0e1f4d', horizon: '#264a7c', cloud: '#1b2a55',
    sunDir: [-0.4, -0.5, -0.8], sunGlow: '#000000', glow: 0,
    lightDir: [0.6, 0.55, 0.42], light: '#a9c4ff', power: 1.15,
    skyLight: '#3f5fb4', groundLight: '#27376e', ambient: 1.05, stars: 1, moon: 1, lamps: 1.12, exposure: 1.12,
  },
];

const mix = (out: THREE.Color, a: string, b: string, t: number) => out.set(a).lerp(tmpColor.set(b), t);
const tmpColor = new THREE.Color();
const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();

export class Atmosphere {
  readonly sky = new Sky();
  readonly sun = new THREE.DirectionalLight();
  readonly hemi = new THREE.HemisphereLight();
  readonly fog = new THREE.FogExp2(0xffffff, 0.0052);
  time = 0.62;
  auroraOn = true;
  /** 0..1, how strongly lamps, windows and fairy lights glow. */
  lamps = 1;
  exposure = 1;
  night = 0;
  /** What distant mountains fade into. */
  readonly haze = new THREE.Color();
  private shownTime = -1;
  private auroraShown = 0;
  private lightDir = new THREE.Vector3(0, 1, 0);
  private lastShadowKey = '';
  private lightRight = new THREE.Vector3();
  private lightUp = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.045;
    this.sun.shadow.radius = 2.2;
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 130;
    scene.add(this.sky.mesh, this.sun, this.sun.target, this.hemi);
    scene.fog = this.fog;
  }

  setShadowSize(size: number): void {
    const s = this.sun.shadow;
    if (s.mapSize.x === size) return;
    s.mapSize.set(size, size);
    s.map?.dispose();
    s.map = null;
    this.lastShadowKey = '';
  }

  /** Returns true when the light moved, so shadows must be redrawn. */
  update(dt: number, focus: THREE.Vector3, viewSize: number): boolean {
    this.shownTime = this.shownTime < 0 ? this.time : damp(this.shownTime, this.time, 5, dt);
    const t = clamp(this.shownTime, 0, 1);
    let i = 0;
    while (i < KEYS.length - 2 && t > KEYS[i + 1].at) i++;
    const a = KEYS[i];
    const b = KEYS[i + 1];
    const k = smoothstep(0, 1, (t - a.at) / (b.at - a.at));
    const u = this.sky.uniforms;
    const num = (key: 'glow' | 'power' | 'ambient' | 'stars' | 'moon' | 'lamps' | 'exposure') => lerp(a[key], b[key], k);

    mix(u.uTop.value, a.top, b.top, k);
    mix(u.uMid.value, a.mid, b.mid, k);
    mix(u.uHorizon.value, a.horizon, b.horizon, k);
    mix(u.uCloud.value, a.cloud, b.cloud, k);
    mix(u.uSunColor.value, a.sunGlow, b.sunGlow, k).multiplyScalar(num('glow'));
    u.uSunDir.value.copy(tmpA.fromArray(a.sunDir)).lerp(tmpB.fromArray(b.sunDir), k).normalize();
    u.uStars.value = num('stars');
    u.uMoon.value = num('moon');
    this.night = smoothstep(0.6, 0.85, t);
    this.auroraShown = damp(this.auroraShown, this.auroraOn ? this.night : 0, 1.6, dt);
    u.uAurora.value = this.auroraShown;
    u.uCloudAmount.value = lerp(0.9, 0.35, this.night);

    mix(this.sun.color, a.light, b.light, k);
    this.sun.intensity = num('power');
    this.lightDir.copy(tmpA.fromArray(a.lightDir)).lerp(tmpB.fromArray(b.lightDir), k).normalize();
    mix(this.hemi.color, a.skyLight, b.skyLight, k);
    mix(this.hemi.groundColor, a.groundLight, b.groundLight, k);
    if (this.auroraShown > 0.01) {
      this.hemi.color.lerp(tmpColor.set('#3fae9a'), 0.22 * this.auroraShown);
    }
    this.hemi.intensity = num('ambient');
    this.lamps = num('lamps');
    this.exposure = num('exposure');
    this.fog.color.copy(u.uHorizon.value).lerp(u.uMid.value, 0.4);

    this.haze.copy(u.uMid.value).lerp(u.uTop.value, 0.3);

    snowUniforms.uSunDir.value.copy(this.lightDir);
    snowUniforms.uSunColor.value.copy(this.sun.color).multiplyScalar(this.sun.intensity * 0.8);
    snowUniforms.uSkyTint.value.copy(this.hemi.color).multiplyScalar(this.hemi.intensity * 0.45);
    snowUniforms.uSparkle.value = lerp(1, 1.5, this.night);

    // Keep the shadow area tight around what the camera looks at, moving in whole shadow pixels.
    const half = Math.round(clamp(viewSize, 5, 30));
    const texel = (half * 2) / this.sun.shadow.mapSize.x;
    this.lightRight.set(0, 1, 0).cross(this.lightDir).normalize();
    this.lightUp.copy(this.lightDir).cross(this.lightRight);
    const x = Math.round(focus.dot(this.lightRight) / (texel * 16)) * texel * 16;
    const y = Math.round(focus.dot(this.lightUp) / (texel * 16)) * texel * 16;
    const z = focus.dot(this.lightDir);
    const target = this.sun.target.position;
    target.set(0, 0, 0).addScaledVector(this.lightRight, x).addScaledVector(this.lightUp, y).addScaledVector(this.lightDir, z);
    this.sun.position.copy(target).addScaledVector(this.lightDir, 60);
    const key = `${half}|${x.toFixed(2)}|${y.toFixed(2)}|${this.lightDir.x.toFixed(3)}|${this.lightDir.y.toFixed(3)}`;
    if (key === this.lastShadowKey) return false;
    this.lastShadowKey = key;
    const cam = this.sun.shadow.camera;
    cam.left = cam.bottom = -half;
    cam.right = cam.top = half;
    cam.updateProjectionMatrix();
    return true;
  }
}
