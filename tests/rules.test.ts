import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { canStack, growth, jointCircle, jointDistance, MAX_BALLS, MAX_RADIUS, MIN_RADIUS } from '../src/game/rules';
import { raycastTerrain, terrainHeight } from '../src/world/terrain';

describe('rolling', () => {
  it('never grows past the largest size', () => {
    let r = MIN_RADIUS;
    for (let i = 0; i < 5000; i++) r += growth(r, 0.1, 1);
    expect(r).toBeLessThanOrEqual(MAX_RADIUS + 1e-9);
    expect(r).toBeCloseTo(MAX_RADIUS, 3);
  });
  it('grows faster on fresh snow, and not at all when still', () => {
    expect(growth(0.3, 1, 1)).toBeGreaterThan(growth(0.3, 1, 0));
    expect(growth(0.3, 0, 1)).toBe(0);
  });
});

describe('stacking', () => {
  it('accepts smaller balls and refuses much larger or too many', () => {
    expect(canStack(0.8, 0.5, 1)).toBe('ok');
    expect(canStack(0.4, 0.8, 1)).toBe('too-big');
    expect(canStack(0.8, 0.3, MAX_BALLS)).toBe('too-tall');
  });
  it('places the joint on both surfaces', () => {
    const { rho, height } = jointCircle(0.8, 0.5);
    expect(Math.hypot(rho, height)).toBeCloseTo(0.8, 5);
    expect(Math.hypot(rho, jointDistance(0.8, 0.5) - height)).toBeCloseTo(0.5, 5);
  });
});

describe('terrain', () => {
  it('finds the ground under a ray', () => {
    const ray = new THREE.Ray(new THREE.Vector3(3, 12, 9), new THREE.Vector3(-0.2, -0.8, -0.5).normalize());
    const p = raycastTerrain(ray, new THREE.Vector3())!;
    expect(p.y).toBeCloseTo(terrainHeight(p.x, p.z), 2);
  });
  it('returns null for the sky', () => {
    expect(raycastTerrain(new THREE.Ray(new THREE.Vector3(0, 5, 0), new THREE.Vector3(0, 1, 0)), new THREE.Vector3())).toBeNull();
  });
});
