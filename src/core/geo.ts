import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { noise3 } from './math';

const e = new THREE.Euler();
const q = new THREE.Quaternion();
const c = new THREE.Color();

/** A transform matrix from position, rotation (radians) and scale. */
export function at(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx): THREE.Matrix4 {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    q.setFromEuler(e.set(rx, ry, rz)).clone(),
    new THREE.Vector3(sx, sy, sz),
  );
}

/** A transform that stretches a unit-height, y-aligned shape from a to b. */
export function between(a: THREE.Vector3, b: THREE.Vector3, thickness = 1): THREE.Matrix4 {
  const d = b.clone().sub(a);
  const len = d.length();
  const rot = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  return new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), rot, new THREE.Vector3(thickness, len, thickness));
}

/** Collects coloured shapes and bakes them into a single geometry, so a whole object is one draw call. */
export class Bake {
  private parts: THREE.BufferGeometry[] = [];

  add(geo: THREE.BufferGeometry, color: THREE.ColorRepresentation, m?: THREE.Matrix4): this {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const name of Object.keys(g.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'color') g.deleteAttribute(name);
    }
    if (!g.attributes.normal) g.computeVertexNormals();
    if (m) {
      g.applyMatrix4(m);
      if (m.determinant() < 0) flip(g);
    }
    if (!g.attributes.color) {
      const n = g.attributes.position.count;
      const arr = new Float32Array(n * 3);
      c.set(color);
      for (let i = 0; i < n; i++) arr.set([c.r, c.g, c.b], i * 3);
      g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    }
    this.parts.push(g);
    return this;
  }

  get empty(): boolean {
    return this.parts.length === 0;
  }

  build(): THREE.BufferGeometry {
    const g = mergeGeometries(this.parts);
    this.parts.forEach((p) => p.dispose());
    this.parts = [];
    return g;
  }
}

function flip(g: THREE.BufferGeometry): void {
  for (const attr of Object.values(g.attributes) as THREE.BufferAttribute[]) {
    const a = attr.array as Float32Array;
    const n = attr.itemSize;
    for (let t = 0; t < attr.count; t += 3) {
      for (let k = 0; k < n; k++) {
        const i = (t + 1) * n + k;
        const j = (t + 2) * n + k;
        [a[i], a[j]] = [a[j], a[i]];
      }
    }
  }
}

/** Gives a shape crisp facets. */
export function faceted(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  g.computeVertexNormals();
  return g;
}

/** Pushes the surface in and out with soft noise for a hand-made look. */
export function lumpy(geo: THREE.BufferGeometry, amount: number, freq: number, seed = 0): THREE.BufferGeometry {
  let g = geo.clone();
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  g = mergeVertices(g, 1e-4);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const l = Math.hypot(x, y, z) || 1;
    const k = 1 + ((noise3(x * freq + seed, y * freq, z * freq) - 0.5) * 2 * amount) / l;
    p.setXYZ(i, x * k, y * k, z * k);
  }
  g.computeVertexNormals();
  return g;
}

/** A tube along a curve whose thickness can change from start to end. */
export function taperedTube(
  curve: THREE.Curve<THREE.Vector3>,
  radius: (t: number) => number,
  segments = 24,
  sides = 8,
): THREE.BufferGeometry {
  const g = new THREE.TubeGeometry(curve, segments, 1, sides, false);
  const p = g.attributes.position as THREE.BufferAttribute;
  const centre = new THREE.Vector3();
  const v = new THREE.Vector3();
  for (let i = 0; i <= segments; i++) {
    curve.getPointAt(i / segments, centre);
    const r = radius(i / segments);
    for (let j = 0; j <= sides; j++) {
      const k = i * (sides + 1) + j;
      v.fromBufferAttribute(p, k).sub(centre).multiplyScalar(r).add(centre);
      p.setXYZ(k, v.x, v.y, v.z);
    }
  }
  g.computeVertexNormals();
  return g;
}

export const lathe = (points: [number, number][], segments = 28) =>
  new THREE.LatheGeometry(
    points.map(([x, y]) => new THREE.Vector2(x, y)),
    segments,
  );

export const vec = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const curve = (...pts: [number, number, number][]) => new THREE.CatmullRomCurve3(pts.map((p) => vec(...p)));
