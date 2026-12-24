import * as THREE from 'three';
import { clamp, fbm2, lerp, smoothstep } from '../core/math';

/** Snowballs and snowmen stay inside this circle. */
export const FIELD_RADIUS = 20;
export const CABIN = { x: 14.5, z: -21.5, yaw: -0.52 };
export const BIG_TREE = { x: -7.5, z: -22 };

const flattenSpots = [
  { x: CABIN.x, z: CABIN.z, r: 5.5 },
  { x: BIG_TREE.x, z: BIG_TREE.z, r: 2.6 },
];

function rawHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const gentle = (fbm2(x * 0.055 + 40, z * 0.055 + 40, 2) - 0.5) * 1.3;
  const hills = smoothstep(27, 110, r) * (5 + 26 * fbm2(x * 0.02 + 9, z * 0.02 + 3, 3));
  return gentle + hills;
}

export function terrainHeight(x: number, z: number): number {
  let h = rawHeight(x, z);
  for (const s of flattenSpots) {
    const d = Math.hypot(x - s.x, z - s.z);
    if (d < s.r * 2) h = lerp(rawHeight(s.x, s.z), h, smoothstep(s.r, s.r * 2, d));
  }
  return h;
}

/** Where a ray first meets the ground, or null when it only sees sky. */
export function raycastTerrain(ray: THREE.Ray, out: THREE.Vector3, maxDist = 160): THREE.Vector3 | null {
  const { origin: o, direction: d } = ray;
  let t = 0;
  let prev = 0;
  for (let i = 0; i < 160 && t < maxDist; i++) {
    const gap = o.y + d.y * t - terrainHeight(o.x + d.x * t, o.z + d.z * t);
    if (gap < 0) {
      let lo = prev;
      let hi = t;
      for (let k = 0; k < 14; k++) {
        const mid = (lo + hi) / 2;
        const g = o.y + d.y * mid - terrainHeight(o.x + d.x * mid, o.z + d.z * mid);
        if (g < 0) hi = mid;
        else lo = mid;
      }
      return out.copy(d).multiplyScalar(hi).add(o);
    }
    prev = t;
    t += clamp(gap * 0.6, 0.08, 6);
  }
  return null;
}

/** One grid, dense in the middle where you play and coarse towards the hills. */
export function buildTerrainGeometry(cells = 288): THREE.BufferGeometry {
  const n = cells + 1;
  const pos = new Float32Array(n * n * 3);
  const nor = new Float32Array(n * n * 3);
  const spread = (u: number) => 32 * u + 118 * Math.sign(u) * Math.abs(u) ** 9;
  const v = new THREE.Vector3();
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = spread((i / cells) * 2 - 1);
      const z = spread((j / cells) * 2 - 1);
      const k = (j * n + i) * 3;
      pos[k] = x;
      pos[k + 1] = terrainHeight(x, z);
      pos[k + 2] = z;
      const e = 0.35;
      v.set(
        terrainHeight(x - e, z) - terrainHeight(x + e, z),
        2 * e,
        terrainHeight(x, z - e) - terrainHeight(x, z + e),
      ).normalize();
      nor[k] = v.x;
      nor[k + 1] = v.y;
      nor[k + 2] = v.z;
    }
  }
  const index = new Uint32Array(cells * cells * 6);
  let p = 0;
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const a = j * n + i;
      index.set([a, a + n, a + 1, a + 1, a + n, a + n + 1], p);
      p += 6;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  g.computeBoundingSphere();
  return g;
}
