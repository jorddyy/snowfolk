import * as THREE from 'three';

interface EmitOptions {
  x: number;
  y: number;
  z: number;
  vx?: number;
  vy?: number;
  vz?: number;
  spread?: number;
  jitter?: number;
  size?: number;
  life?: number;
  color?: THREE.Color;
  gravity?: number;
  drag?: number;
}

/** A fixed pool of short-lived specks, used for snow spray, magic dust, smoke and confetti. */
export class Particles {
  readonly points: THREE.Points;
  readonly uniforms = { uScale: { value: 800 } };
  private pos: Float32Array;
  private vel: Float32Array;
  private col: Float32Array;
  private info: Float32Array; // size, alpha
  private life: Float32Array; // remaining, total, gravity, drag
  private baseSize: Float32Array;
  private next = 0;
  private alive = 0;
  private colorDirty = false;

  constructor(
    private max: number,
    private grow: number,
    additive: boolean,
  ) {
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.info = new Float32Array(max * 2);
    this.life = new Float32Array(max * 4);
    this.baseSize = new Float32Array(max);
    const g = new THREE.BufferGeometry();
    const attr = (a: Float32Array, n: number) => new THREE.BufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', attr(this.pos, 3));
    g.setAttribute('aColor', attr(this.col, 3));
    g.setAttribute('aInfo', attr(this.info, 2));
    const m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: this.uniforms,
      vertexShader: /* glsl */ `
        attribute vec3 aColor; attribute vec2 aInfo; uniform float uScale;
        varying vec3 vC; varying float vA;
        void main() {
          vC = aColor; vA = aInfo.y;
          vec4 mv = viewMatrix * vec4(position, 1.0);
          gl_Position = aInfo.y > 0.0 ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0);
          gl_PointSize = clamp(aInfo.x * uScale / max(-mv.z, 0.1), 1.0, 90.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vC; varying float vA;
        void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float a = ${additive ? 'pow(max(1.0 - d, 0.0), 2.2)' : 'smoothstep(1.0, 0.25, d)'} * vA;
          if (a < 0.004) discard;
          gl_FragColor = vec4(vC, a);
        }`,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 62 : 61;
    this.points.visible = false;
  }

  emit(count: number, o: EmitOptions): void {
    const spread = o.spread ?? 0;
    const jitter = o.jitter ?? 0;
    const vx = o.vx ?? 0;
    const vy = o.vy ?? 0;
    const vz = o.vz ?? 0;
    const c = o.color;
    const cr = c ? c.r : 1;
    const cg = c ? c.g : 1;
    const cb = c ? c.b : 1;
    const size = o.size ?? 0.08;
    const baseLife = o.life ?? 1;
    const gravity = o.gravity ?? 0;
    const drag = o.drag ?? 0;
    for (let n = 0; n < count; n++) {
      const i = this.next;
      this.next = (this.next + 1) % this.max;
      const p = i * 3;
      this.pos[p] = o.x + (Math.random() * 2 - 1) * jitter;
      this.pos[p + 1] = o.y + (Math.random() * 2 - 1) * jitter;
      this.pos[p + 2] = o.z + (Math.random() * 2 - 1) * jitter;
      this.vel[p] = vx + (Math.random() * 2 - 1) * spread;
      this.vel[p + 1] = vy + (Math.random() * 2 - 1) * spread;
      this.vel[p + 2] = vz + (Math.random() * 2 - 1) * spread;
      this.col[p] = cr;
      this.col[p + 1] = cg;
      this.col[p + 2] = cb;
      this.baseSize[i] = size * (0.6 + Math.random() * 0.8);
      const life = baseLife * (0.6 + Math.random() * 0.8);
      const l = i * 4;
      this.life[l] = life;
      this.life[l + 1] = life;
      this.life[l + 2] = gravity;
      this.life[l + 3] = drag;
    }
    this.colorDirty = true;
    this.alive = Math.max(this.alive, 1);
  }

  update(dt: number): void {
    if (!this.alive) return;
    let alive = 0;
    for (let i = 0; i < this.max; i++) {
      const l = i * 4;
      if (this.life[l] <= 0) continue;
      this.life[l] -= dt;
      if (this.life[l] <= 0) {
        this.info[i * 2 + 1] = 0;
        continue;
      }
      alive++;
      const p = i * 3;
      const drag = Math.exp(-this.life[l + 3] * dt);
      this.vel[p] *= drag;
      this.vel[p + 1] = this.vel[p + 1] * drag - this.life[l + 2] * dt;
      this.vel[p + 2] *= drag;
      this.pos[p] += this.vel[p] * dt;
      this.pos[p + 1] += this.vel[p + 1] * dt;
      this.pos[p + 2] += this.vel[p + 2] * dt;
      const f = this.life[l] / this.life[l + 1];
      this.info[i * 2] = this.baseSize[i] * (1 + (1 - f) * this.grow);
      this.info[i * 2 + 1] = Math.min(1, f * 2.2) * Math.min(1, (1 - f) * 12 + 0.15);
    }
    this.alive = alive;
    this.points.visible = alive > 0;
    const attrs = this.points.geometry.attributes;
    attrs.position.needsUpdate = true;
    attrs.aInfo.needsUpdate = true;
    if (this.colorDirty) {
      attrs.aColor.needsUpdate = true;
      this.colorDirty = false;
    }
  }
}
