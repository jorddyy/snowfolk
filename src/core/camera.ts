import * as THREE from 'three';
import { angleDelta, clamp, damp, TAU } from './math';
import { terrainHeight } from '../world/terrain';

const LIMIT = 24.2;
/** Below this angle the camera stays put, just above the snow, and tilts up to the sky instead. */
const LOWEST = 0.05;

/**
 * On a narrow (portrait) screen the usual view would show only a sliver of the field.
 * Part of the missing width comes from a wider lens and part from standing further back.
 */
export function fitAspect(aspect: number): { lens: number; distance: number } {
  const narrow = Math.max(1, 1.2 / Math.max(aspect, 0.3));
  return { lens: narrow ** 0.3, distance: narrow ** 0.2 };
}

/** An orbiting camera that eases towards its goal and never dips below the snow. */
export class CameraRig {
  readonly camera = new THREE.PerspectiveCamera(42, 1, 0.12, 700);
  readonly target = new THREE.Vector3();
  yaw = 0;
  pitch = 0.3;
  distance = 12;
  /** Moves the picture up (positive) to leave room for panels, as a fraction of the height. */
  shift = 0;
  minDistance = 4;
  maxDistance = 19;
  minPitch = LOWEST;
  /** Vertical field of view in degrees. */
  fov = 42;
  speed = 6;
  private now = { yaw: 0, pitch: 0.3, distance: 12, shift: 0, fov: 42, target: new THREE.Vector3() };
  private dir = new THREE.Vector3();
  private shownShift = 0;
  private stretch = 1;

  snap(): void {
    Object.assign(this.now, { yaw: this.yaw, pitch: this.pitch, distance: this.distance, shift: this.shift, fov: this.fov });
    this.now.target.copy(this.target);
  }

  orbit(dYaw: number, dPitch: number): void {
    this.yaw += dYaw;
    this.pitch = clamp(this.pitch + dPitch, this.minPitch, 1.35);
  }

  zoom(factor: number): void {
    this.distance = clamp(this.distance * factor, this.minDistance, this.maxDistance);
  }

  /** Slides over the field; right and forward are relative to the view. */
  pan(right: number, forward: number): void {
    const s = Math.sin(this.yaw);
    const c = Math.cos(this.yaw);
    this.target.x += right * c - forward * s;
    this.target.z += -right * s - forward * c;
    this.keepInside(17);
  }

  keepInside(radius: number): void {
    const r = Math.hypot(this.target.x, this.target.z);
    if (r > radius) {
      this.target.x *= radius / r;
      this.target.z *= radius / r;
    }
  }

  get viewDistance(): number {
    return this.now.distance * this.stretch;
  }
  get currentYaw(): number {
    return this.now.yaw;
  }

  update(dt: number, aspect: number): void {
    const n = this.now;
    const k = this.speed;
    const fit = fitAspect(aspect);
    this.stretch = fit.distance;
    n.yaw += angleDelta(n.yaw, this.yaw) * (1 - Math.exp(-k * dt));
    if (Math.abs(n.yaw) > TAU * 4) {
      const turns = Math.round(n.yaw / TAU) * TAU;
      n.yaw -= turns;
      this.yaw -= turns;
    }
    n.pitch = damp(n.pitch, this.pitch, k, dt);
    n.distance = damp(n.distance, this.distance, k, dt);
    n.shift = damp(n.shift, this.shift, k, dt);
    n.fov = damp(n.fov, this.fov, k, dt);
    n.target.lerp(this.target, 1 - Math.exp(-k * dt));
    const height = Math.max(n.pitch, LOWEST);
    const cp = Math.cos(height);
    const p = this.camera.position;
    const dir = this.dir.set(Math.sin(n.yaw) * cp, Math.sin(height), Math.cos(n.yaw) * cp);
    // Pull in rather than fly through the forest around the field.
    let dist = n.distance * this.stretch;
    const reach = (d: number) => Math.hypot(n.target.x + dir.x * d, n.target.z + dir.z * d);
    if (reach(dist) > LIMIT) {
      let lo = 0;
      let hi = dist;
      for (let i = 0; i < 12; i++) {
        const mid = (lo + hi) / 2;
        if (reach(mid) > LIMIT) hi = mid;
        else lo = mid;
      }
      dist = lo;
    }
    p.copy(dir).multiplyScalar(dist).add(n.target);
    p.y = Math.max(p.y, terrainHeight(p.x, p.z) + 0.45);
    this.camera.lookAt(n.target);
    if (n.pitch < LOWEST) this.camera.rotateX(LOWEST - n.pitch);
    const fov = (Math.atan(Math.tan((n.fov * Math.PI) / 360) * fit.lens) * 360) / Math.PI;
    if (this.camera.aspect !== aspect || Math.abs(this.camera.fov - fov) > 1e-3 || Math.abs(this.shownShift - n.shift) > 1e-4) {
      this.camera.aspect = aspect;
      this.camera.fov = fov;
      this.shownShift = n.shift;
      this.camera.setViewOffset(1000 * aspect, 1000, 0, n.shift * 1000, 1000 * aspect, 1000);
      this.camera.updateProjectionMatrix();
    }
    this.camera.updateMatrixWorld();
  }
}
