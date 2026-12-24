import * as THREE from 'three';
import { angleDelta, clamp, damp, smoothstep, TAU } from '../core/math';
import type { Deco, Stack } from './stack';

export type WakeEvent = 'gather' | 'burst' | 'land' | 'hello' | 'done';
export interface LifeContext {
  time: number;
  /** Position within the current beat (0..1) and the beat number, for dancing in step. */
  beat: number;
  beatIndex: number;
  /** Where the pointer touches the world, for looking at it. */
  gaze: THREE.Vector3 | null;
}

const axis = new THREE.Vector3();
const pitchAxis = new THREE.Vector3();
const localAxis = new THREE.Vector3();
const q = new THREE.Quaternion();
const q2 = new THREE.Quaternion();
const Y = new THREE.Vector3(0, 1, 0);

/** Wakes a snowman up and keeps it breathing, blinking, waving, looking and dancing. */
export class Life {
  private wakeT = -1;
  private fired = new Set<WakeEvent>();
  private dance = 0;
  private danceGoal = 0;
  private hopT = -1;
  private waveT = -1;
  private blinkT = 0;
  private nextBlink = 2;
  private nextWave = 9 + Math.random() * 10;
  private yaw = 0;
  private pitch = 0;
  /** Where the head pointed when the shadows were last drawn. */
  private castYaw = 0;
  private castPitch = 0;
  private seed = Math.random() * 10;

  constructor(
    readonly stack: Stack,
    private onEvent: (e: WakeEvent) => void,
  ) {}

  get waking(): boolean {
    return this.wakeT >= 0;
  }
  get active(): boolean {
    return this.stack.awake || this.waking;
  }
  /** True when the snowman is doing visible motion that warrants shadow updates. */
  get activeMotion(): boolean {
    const turned = Math.abs(this.yaw - this.castYaw) + Math.abs(this.pitch - this.castPitch);
    return this.waking || this.hopT >= 0 || this.waveT >= 0 || this.dance > 0.01 || turned > 0.01;
  }
  /** Call when the shadows are redrawn, so a head that has turned since then can be noticed. */
  shadowsDrawn(): void {
    this.castYaw = this.yaw;
    this.castPitch = this.pitch;
  }

  wake(): void {
    this.wakeT = 0;
    this.fired.clear();
  }
  hop(): void {
    if (this.hopT < 0) this.hopT = 0;
  }
  wave(): void {
    if (this.waveT < 0) this.waveT = 0;
  }
  setDancing(on: boolean): void {
    this.danceGoal = on ? 1 : 0;
  }
  get dancing(): boolean {
    return this.danceGoal > 0;
  }

  private fire(e: WakeEvent, when: number): void {
    if (this.wakeT >= when && !this.fired.has(e)) {
      this.fired.add(e);
      this.onEvent(e);
    }
  }

  update(dt: number, ctx: LifeContext): void {
    const s = this.stack;
    if (!this.active || !s.balls.length) return;
    let lift = 0;
    let squash = 0;
    let shiver = 0;
    let turn = 0;
    let lookYaw = 0;
    let lookPitch = 0;

    if (this.wakeT >= 0) {
      this.wakeT += dt;
      const t = this.wakeT;
      this.fire('gather', 0);
      this.fire('burst', 2.1);
      this.fire('land', 2.95);
      this.fire('hello', 3.9);
      this.fire('done', 7.2);
      shiver = smoothstep(0.7, 2.1, t) * (1 - smoothstep(2.1, 2.2, t));
      squash += -0.13 * smoothstep(1.5, 2.1, t) * (1 - smoothstep(2.1, 2.25, t));
      if (t > 2.1 && t < 2.95) {
        const f = (t - 2.1) / 0.85;
        lift = 4 * f * (1 - f) * 0.75;
        squash = 0.14 * Math.sin(f * Math.PI);
        turn = smoothstep(0, 1, f) * TAU;
      }
      if (t >= 2.95 && t < 3.8) squash = -0.17 * Math.exp(-(t - 2.95) * 5) * Math.cos((t - 2.95) * 16);
      if (t > 3.2 && t < 4.3) lookYaw = Math.sin(((t - 3.2) / 1.1) * TAU) * 0.5;
      if (t > 3.95 && !this.fired.has('done') && this.waveT < 0 && t < 4.2) this.waveT = 0;
      if (t > 7.2) this.wakeT = -1;
    } else if (ctx.gaze) {
      const dx = ctx.gaze.x - s.x;
      const dz = ctx.gaze.z - s.z;
      const dist = Math.hypot(dx, dz);
      if (dist > s.base.radius * 0.8) {
        lookYaw = clamp(angleDelta(s.facing, Math.atan2(dx, dz)), -0.75, 0.75);
        if (Math.abs(angleDelta(s.facing, Math.atan2(dx, dz))) > 2.2) lookYaw = 0;
        lookPitch = clamp((s.centreY(s.balls.length - 1) - (ctx.gaze.y - s.root.position.y)) / (dist + 1.5), -0.25, 0.32) * 0.7;
      }
    }

    // Idle: breathe
    const idle = this.wakeT >= 0 && this.wakeT < 2.1 ? 0 : 1;
    squash += idle * 0.011 * Math.sin(ctx.time * 1.9 + this.seed);

    if (this.hopT >= 0) {
      this.hopT += dt;
      const f = this.hopT / 0.5;
      if (f < 1) {
        lift += 4 * f * (1 - f) * 0.34;
        squash += 0.08 * Math.sin(f * Math.PI);
      } else {
        squash += -0.1 * Math.exp(-(this.hopT - 0.5) * 7) * Math.cos((this.hopT - 0.5) * 18);
        if (this.hopT > 1.2) this.hopT = -1;
      }
    }

    // Dance on the beat: bounce, sway, and a twist that alternates per bar
    this.dance = damp(this.dance, this.danceGoal, 4, dt);
    const d = this.dance;
    const swing = Math.sin((ctx.beatIndex + ctx.beat) * Math.PI);
    const bounce = Math.sin(ctx.beat * Math.PI);
    lift += d * bounce * 0.09;
    squash += d * (bounce - 0.55) * 0.075;
    const sway = d * swing * 0.085;
    turn += d * Math.sin((ctx.beatIndex + ctx.beat) * Math.PI * 0.25) * 0.3;

    // Blink now and then
    this.nextBlink -= dt;
    if (this.nextBlink < 0) {
      this.blinkT = 0.17;
      this.nextBlink = Math.random() < 0.2 ? 0.28 : 2 + Math.random() * 3.5;
    }
    this.blinkT = Math.max(0, this.blinkT - dt);
    let open = 1 - 0.92 * Math.sin((this.blinkT / 0.17) * Math.PI);
    if (this.wakeT >= 0 && this.wakeT < 2.9) open = 1 - 0.9 * smoothstep(0.1, 0.7, this.wakeT) * (1 - smoothstep(2.5, 2.9, this.wakeT));

    this.nextWave -= dt;
    if (this.nextWave < 0 && !this.dancing) {
      this.wave();
      this.nextWave = 14 + Math.random() * 16;
    }
    let wave = 0;
    if (this.waveT >= 0) {
      this.waveT += dt;
      wave = smoothstep(0, 0.35, this.waveT) * (1 - smoothstep(1.9, 2.4, this.waveT));
      if (this.waveT > 2.4) this.waveT = -1;
    }

    this.yaw = damp(this.yaw, lookYaw, 6, dt);
    this.pitch = damp(this.pitch, lookPitch, 6, dt);

    s.root.position.y = s.groundY + lift;
    s.root.scale.set(1 - squash * 0.55, 1 + squash, 1 - squash * 0.55);
    const shake = shiver * Math.sin(ctx.time * 58) * 0.028;
    const forward = s.faceDir(axis);
    s.balls.forEach((b, i) => {
      const isTop = i === s.balls.length - 1;
      const phase = Math.sin(ctx.time * 1.3 + this.seed - i * 0.7) * 0.012 * idle;
      const tilt = (i === 0 ? 0.35 : 1) * sway * (i % 2 ? 1 : -0.6) + shake * (i % 2 ? -1 : 1) + phase * (i ? 1 : 0);
      b.pivot.quaternion.setFromAxisAngle(forward, tilt);
      if (i === 0) b.pivot.quaternion.premultiply(q.setFromAxisAngle(Y, turn));
      if (isTop && i > 0) {
        b.pivot.quaternion.multiply(q.setFromAxisAngle(Y, this.yaw));
        pitchAxis.set(Math.cos(s.facing), 0, -Math.sin(s.facing));
        q2.setFromAxisAngle(pitchAxis, this.pitch);
        b.pivot.quaternion.multiply(q2);
      }
    });

    let armTotal = 0;
    for (const b of s.balls) for (const deco of b.decos) if (deco.def.role === 'arm') armTotal++;
    let arm = 0;
    for (const b of s.balls) {
      for (const deco of b.decos) {
        const role = deco.def.role;
        if (role === 'eye') deco.inner.scale.y = open;
        else if (role === 'mouth') {
          const talk = this.wakeT > 3.9 && this.wakeT < 6 ? 0.09 * Math.sin(ctx.time * 19) : 0;
          deco.inner.scale.y = 1 + talk;
        } else if (role === 'arm') {
          const side = this.sideOf(deco);
          let angle = 0.05 * Math.sin(ctx.time * 1.7 + arm) * idle;
          angle += d * (0.32 + 0.38 * Math.sin((ctx.beatIndex + ctx.beat) * Math.PI + (side > 0 ? 0 : Math.PI)));
          // The first arm (or the one on the right) does the waving.
          if (wave > 0 && (side > 0 || armTotal === 1)) angle += wave * (0.62 + 0.36 * Math.sin(this.waveT * 13));
          if (lift > 0.02 && !d) angle += Math.min(0.6, lift * 1.5);
          this.raise(deco, angle, forward);
          arm++;
        }
      }
    }
  }

  /** +1 when the item sits on the snowman's left as you face it from the front, else -1. */
  private sideOf(deco: Deco): number {
    const f = this.stack.facing;
    const p = deco.outer.position;
    return p.x * Math.cos(f) - p.z * Math.sin(f) >= 0 ? 1 : -1;
  }

  /** Lifts an arm in the plane you see from the front. */
  private raise(deco: Deco, angle: number, forward: THREE.Vector3): void {
    localAxis.copy(forward).applyQuaternion(q.copy(deco.outer.quaternion).invert());
    deco.inner.quaternion.setFromAxisAngle(localAxis, angle * this.sideOf(deco));
  }

  /** Puts every part back in its resting pose. */
  reset(): void {
    const s = this.stack;
    s.root.position.y = s.groundY;
    s.root.scale.setScalar(1);
    for (const b of s.balls) {
      b.pivot.quaternion.identity();
      for (const d of b.decos) {
        d.inner.quaternion.identity();
        d.inner.scale.setScalar(1);
      }
    }
  }
}
