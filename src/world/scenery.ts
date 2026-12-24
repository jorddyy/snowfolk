import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { at, Bake, between, faceted, lumpy, vec } from '../core/geo';
import { fbm2, lerp, noise2, rng, smoothstep, TAU } from '../core/math';
import { BIG_TREE, CABIN, FIELD_RADIUS, terrainHeight } from './terrain';
import { makeSnowMaterial } from './snowMaterial';

const SNOW = '#f4f8ff';
const BULBS = ['#ff4a3d', '#ffc23d', '#3fd07a', '#4aa8ff', '#ff7ac0'];

/** Coloured bulbs shared by the whole scene; they twinkle in a few groups. */
export const bulbMaterials = BULBS.map((c) => {
  const m = new THREE.MeshBasicMaterial({ color: c });
  m.userData.base = new THREE.Color(c);
  return m;
});
export const glowMaterial = new THREE.MeshBasicMaterial({ color: '#ffc36b' });
const glowBase = new THREE.Color('#ffb257');
const windowBase = new THREE.Color('#ffa646');
const starBase = new THREE.Color('#ffd873');

function pineGeometry(seed: number, layers: number, height: number, width: number, segs = 13): THREE.BufferGeometry {
  const r = rng(seed);
  const bake = new Bake();
  bake.add(new THREE.CylinderGeometry(0.13, 0.2, height * 0.3, 7), '#5b4336', at(0, height * 0.12, 0));
  const dark = new THREE.Color('#1f4b46');
  const light = new THREE.Color('#3c7a66');
  const snow = new THREE.Color(SNOW);
  const pos: number[] = [];
  const col: number[] = [];
  for (let l = 0; l < layers; l++) {
    const f = l / layers;
    const yBase = lerp(height * 0.14, height * 0.8, f);
    const yTop = yBase + (height / layers) * 1.75 * lerp(1, 0.75, f);
    const rad = width * (1 - f) ** 0.85 + 0.13;
    const spin = r() * TAU;
    const jag = Array.from({ length: segs }, (_, i) => (i % 2 ? 1 : 0.82) * (0.93 + r() * 0.16));
    // Rings from the tip outwards: radius fraction, height fraction.
    const rings = [
      [0, 1],
      [0.34, 0.56],
      [0.7, 0.2],
      [1, 0],
      [0.5, 0.13],
    ];
    const point = (ring: number, i: number, lift: number, reach = 1): number[] => {
      const k = ((i % segs) + segs) % segs;
      const a = spin + (k / segs) * TAU;
      const rr = rings[ring][0] * rad * (ring >= 3 ? jag[k] : ring === 2 ? lerp(1, jag[k], 0.6) : 1) * reach;
      return [Math.cos(a) * rr, lerp(yBase, yTop, rings[ring][1]) + lift, Math.sin(a) * rr];
    };
    const tri = (a: number[], b: number[], c: number[], ca: THREE.Color, cb: THREE.Color, cc: THREE.Color) => {
      pos.push(...a, ...b, ...c);
      for (const x of [ca, cb, cc]) col.push(x.r, x.g, x.b);
    };
    const tone = dark.clone().lerp(light, 0.25 + f * 0.6);
    const under = dark.clone().multiplyScalar(0.55);
    for (let i = 0; i < segs; i++) {
      for (let ring = 0; ring < 4; ring++) {
        const c0 = ring === 3 ? tone : dark;
        const c1 = ring === 3 ? under : ring === 2 ? tone : dark;
        const a = point(ring, i, 0);
        const b = point(ring, i + 1, 0);
        const c = point(ring + 1, i, 0);
        const d = point(ring + 1, i + 1, 0);
        if (ring > 0) tri(a, b, c, c0, c0, c1);
        tri(b, d, c, c0, c1, c1);
      }
      // A blanket of snow with a ragged edge, just above the branches.
      const e0 = 0.74 + 0.24 * noise2(i * 1.7 + seed * 9, l * 3.1);
      const e1 = 0.74 + 0.24 * noise2(((i + 1) % segs) * 1.7 + seed * 9, l * 3.1);
      const lift = 0.055 * width;
      const edge = (k: number, e: number) => {
        const p2 = point(2, k, lift);
        const p3 = point(3, k, lift * 0.5);
        return [0, 1, 2].map((n) => lerp(p2[n], p3[n], (e - 0.7) * 2.6));
      };
      tri(point(0, i, lift), point(1, i + 1, lift), point(1, i, lift), snow, snow, snow);
      tri(point(1, i, lift), point(1, i + 1, lift), point(2, i, lift), snow, snow, snow);
      tri(point(1, i + 1, lift), point(2, i + 1, lift), point(2, i, lift), snow, snow, snow);
      tri(point(2, i, lift), point(2, i + 1, lift), edge(i, e0), snow, snow, snow);
      tri(point(2, i + 1, lift), edge(i + 1, e1), edge(i, e0), snow, snow, snow);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  // Lean the shading outwards so each tree reads as one soft volume.
  const n = g.attributes.normal as THREE.BufferAttribute;
  const p = g.attributes.position as THREE.BufferAttribute;
  const v = vec();
  const o = vec();
  for (let i = 0; i < n.count; i++) {
    v.fromBufferAttribute(n, i);
    o.set(p.getX(i), 0.35 * width, p.getZ(i)).normalize();
    v.lerp(o, 0.5).normalize();
    n.setXYZ(i, v.x, v.y, v.z);
  }
  return bake.add(g, SNOW).build();
}

/** Snowy peaks; they fade towards the sky colour by themselves, so they stay readable at dusk. */
const haze = { value: new THREE.Color() };
function mountains(): THREE.Mesh {
  const seg = 190;
  const rows = 20;
  const pos: number[] = [];
  const index: number[] = [];
  const height = (x: number, z: number, f: number) => {
    const n = (k: number, s: number) => fbm2(x * k + s, z * k + s * 1.7, 2);
    const ridge = (k: number, s: number) => 1 - Math.abs(n(k, s) * 2 - 1);
    const mass = smoothstep(0.36, 0.72, n(0.0085, 31)) * 62 + 24;
    const shape = ridge(0.017, 7) ** 2 * 0.75 + ridge(0.041, 19) * 0.32 + n(0.1, 3) * 0.12;
    return smoothstep(0, 0.72, f) * mass * 0.8 * shape * (1 - 0.35 * smoothstep(0.8, 1, f)) - 8;
  };
  for (let j = 0; j <= rows; j++) {
    const f = j / rows;
    for (let i = 0; i < seg; i++) {
      const a = ((i + (j % 2) * 0.5) / seg) * TAU;
      const rad = lerp(122, 262, f) + (noise2(i * 3.1, j * 5.7) - 0.5) * 4;
      const x = Math.cos(a) * rad;
      const z = Math.sin(a) * rad;
      pos.push(x, height(x, z, f), z);
      if (j === rows) continue;
      const k = j * seg + i;
      const right = j * seg + ((i + 1) % seg);
      const up = k + seg;
      const upRight = right + seg;
      if (j % 2) index.push(k, right, upRight, k, upRight, up);
      else index.push(k, right, up, right, upRight, up);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  const flat = faceted(g);
  const p = flat.attributes.position as THREE.BufferAttribute;
  const n = flat.attributes.normal as THREE.BufferAttribute;
  const col = new Float32Array(p.count * 3);
  const snow = new THREE.Color('#eef4ff');
  const rock = new THREE.Color('#53628c');
  for (let i = 0; i < p.count; i += 3) {
    // Snow slides off steep faces and leaves bare rock.
    const c = snow.clone().lerp(rock, (1 - smoothstep(0.3, 0.46, Math.abs(n.getY(i)))) * 0.8);
    for (let k = 0; k < 3; k++) col.set([c.r, c.g, c.b], (i + k) * 3);
  }
  flat.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uHaze = haze;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vHaze;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHaze = mix(0.7, 0.3, smoothstep(5.0, 55.0, position.y));');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vHaze; uniform vec3 uHaze;')
      .replace('#include <opaque_fragment>', 'outgoingLight = mix(outgoingLight, uHaze, vHaze);\n#include <opaque_fragment>');
  };
  const mesh = new THREE.Mesh(flat, mat);
  mesh.matrixAutoUpdate = false;
  return mesh;
}

export interface Obstacle {
  x: number;
  z: number;
  r: number;
}

/** Everything around the field: forest, cabin, fence, lamps, the big tree and the mountains. */
export class Scenery {
  readonly group = new THREE.Group();
  readonly obstacles: Obstacle[] = [];
  readonly chimney = vec();
  private lights: { light: THREE.PointLight; power: number; flicker: number }[] = [];
  private windowMat = new THREE.MeshBasicMaterial({ color: '#ffb65c' });
  private starMat = new THREE.MeshBasicMaterial({ color: '#ffe08a' });

  constructor() {
    const matte = new THREE.MeshLambertMaterial({ vertexColors: true });
    const treeMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    this.group.add(mountains());
    this.forest(treeMat);
    this.cabin(matte);
    this.bigTree(treeMat, matte);
    this.fence(matte);
    this.lamp(-13.2, -15.6, matte);
    this.lamp(18.6, -9.2, matte);
    this.group.traverse((o) => {
      o.updateMatrix();
      o.matrixAutoUpdate = false;
    });
  }

  private mesh(geo: THREE.BufferGeometry, mat: THREE.Material, shadow = true): THREE.Mesh {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = shadow;
    m.receiveShadow = shadow;
    this.group.add(m);
    return m;
  }

  private addLight(x: number, y: number, z: number, color: string, power: number, range: number, flicker = 0): void {
    const light = new THREE.PointLight(color, 0, range, 1.7);
    light.position.set(x, y, z);
    this.group.add(light);
    this.lights.push({ light, power, flicker });
  }

  private forest(mat: THREE.Material): void {
    const r = rng(2024);
    const pines = (segs: number) => [pineGeometry(1, 5, 5.6, 1.75, segs), pineGeometry(2, 6, 7.4, 1.9, segs), pineGeometry(3, 4, 4, 1.5, segs)];
    const placed: { x: number; z: number; s: number; kind: number; near: boolean }[] = [];
    for (let tries = 0; tries < 6000 && placed.length < 300; tries++) {
      const a = r() * TAU;
      const rad = lerp(FIELD_RADIUS + 5.5, 105, r() ** 1.7);
      const x = Math.cos(a) * rad;
      const z = Math.sin(a) * rad;
      if (Math.hypot(x - CABIN.x, z - CABIN.z) < 7.5 || Math.hypot(x - BIG_TREE.x, z - BIG_TREE.z) < 5) continue;
      // Keep the view of the cabin clear.
      const toCabin = Math.abs(Math.atan2(x, -z) - Math.atan2(CABIN.x, -CABIN.z));
      if (toCabin < 0.2 && rad < 27) continue;
      if (noise2(x * 0.07 + 50, z * 0.07) < 0.33) continue;
      const gap = 2.3 + rad * 0.028;
      if (placed.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < gap * gap)) continue;
      placed.push({ x, z, s: 0.75 + r() * 0.75 + rad * 0.004, kind: Math.floor(r() * 3), near: rad < 38 });
    }
    const m = new THREE.Matrix4();
    const tint = new THREE.Color();
    for (const near of [true, false]) {
      // Distant trees get by with fewer branches.
      pines(near ? 13 : 8).forEach((geo, kind) => {
        const list = placed.filter((p) => p.near === near && p.kind === kind);
        if (!list.length) return;
        const inst = new THREE.InstancedMesh(geo, mat, list.length);
        list.forEach((p, i) => {
          m.copy(at(p.x, terrainHeight(p.x, p.z) - 0.12, p.z, (r() - 0.5) * 0.07, r() * TAU, (r() - 0.5) * 0.07, p.s));
          inst.setMatrixAt(i, m);
          inst.setColorAt(i, tint.setHSL(0.45, 0.12, 0.9 + r() * 0.1));
        });
        inst.castShadow = near;
        inst.receiveShadow = near;
        inst.computeBoundingSphere();
        this.group.add(inst);
      });
    }
    for (const p of placed) if (p.near && Math.hypot(p.x, p.z) < FIELD_RADIUS + 6) this.obstacles.push({ x: p.x, z: p.z, r: 0.5 });
  }

  private cabin(matte: THREE.Material): void {
    const W = 6.2;
    const D = 4.6;
    const H = 2.5;
    const base = at(CABIN.x, terrainHeight(CABIN.x, CABIN.z), CABIN.z, 0, CABIN.yaw, 0);
    const b = new Bake();
    const woods = ['#8a5a3c', '#7d5036', '#946344', '#855539'];
    const put = (g: THREE.BufferGeometry, color: string, m: THREE.Matrix4) => b.add(g, color, m.premultiply(base));
    const log = (len: number) => new THREE.CylinderGeometry(0.17, 0.17, len, 9);
    put(new THREE.BoxGeometry(W - 0.2, H + 0.3, D - 0.2), '#5d3d2b', at(0, H / 2, 0));
    const rows = 8;
    for (let i = 0; i < rows; i++) {
      const y = 0.12 + (i * H) / rows + 0.02;
      const color = woods[i % 4];
      for (const s of [-1, 1]) {
        put(log(W + 0.5), color, at(0, y, (s * D) / 2, 0, 0, Math.PI / 2));
        put(log(D + 0.5), woods[(i + 2) % 4], at((s * W) / 2, y + 0.15, 0, Math.PI / 2, 0, 0));
      }
    }
    // Gable ends
    const gable = new THREE.Shape([new THREE.Vector2(-D / 2 - 0.05, 0), new THREE.Vector2(D / 2 + 0.05, 0), new THREE.Vector2(0, 1.75)]);
    const gableGeo = new THREE.ExtrudeGeometry(gable, { depth: 0.24, bevelEnabled: false });
    for (const s of [-1, 1]) put(gableGeo, '#7d5036', at((s * W) / 2 - 0.12, H + 0.02, 0, 0, Math.PI / 2, 0));
    // Roof planks and a thick quilt of snow
    const slope = Math.atan2(1.75, D / 2 + 0.05);
    const roofLen = 3.35;
    const snow = new Bake();
    for (const s of [-1, 1]) {
      const m = () => at(0, H + 0.9, s * 1.32, s * slope, 0, 0);
      put(new THREE.BoxGeometry(W + 1.1, 0.13, roofLen), '#4e3427', m());
      const quilt = lumpy(new RoundedBoxGeometry(W + 1.3, 0.42, roofLen + 0.18, 5, 0.2), 0.07, 0.9, s * 7);
      snow.add(quilt, SNOW, at(0, 0.25, 0).premultiply(m()).premultiply(base));
    }
    snow.add(lumpy(new THREE.CapsuleGeometry(0.3, W + 0.5, 6, 12), 0.06, 1.4), SNOW, at(0, H + 2.0, 0, 0, 0, Math.PI / 2).premultiply(base));
    // Chimney
    for (let i = 0; i < 6; i++) {
      put(new THREE.BoxGeometry(0.72 - (i % 2) * 0.05, 0.3, 0.72 - (i % 2) * 0.05), i % 2 ? '#8e8a93' : '#7b7884', at(-1.75, H + 0.95 + i * 0.3, -0.75));
    }
    snow.add(lumpy(new RoundedBoxGeometry(0.88, 0.24, 0.88, 4, 0.11), 0.03, 2), SNOW, at(-1.75, H + 2.72, -0.75).premultiply(base));
    this.chimney.set(-1.75, H + 2.9, -0.75).applyMatrix4(base);
    // Door, porch and windows on the side facing the field
    const front = D / 2 + 0.16;
    put(new RoundedBoxGeometry(1.15, 1.95, 0.14, 3, 0.05), '#b43c32', at(0, 1.05, front));
    put(new THREE.BoxGeometry(1.4, 0.14, 0.2), '#f0e4d2', at(0, 2.09, front));
    for (const s of [-1, 1]) put(new THREE.BoxGeometry(0.13, 2.05, 0.2), '#f0e4d2', at(s * 0.64, 1.05, front));
    put(new THREE.SphereGeometry(0.055, 10, 8), '#f2c14e', at(0.4, 1.0, front + 0.1));
    put(new RoundedBoxGeometry(2.3, 0.2, 1.2, 3, 0.05), '#6d4a36', at(0, 0.08, front + 0.55));
    const wreath = lumpy(new THREE.TorusGeometry(0.26, 0.085, 9, 26), 0.03, 7);
    put(wreath, '#2f6b4f', at(0, 1.42, front + 0.12));
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * TAU;
      put(new THREE.SphereGeometry(0.035, 8, 6), '#e5483a', at(Math.cos(a) * 0.26, 1.42 + Math.sin(a) * 0.26, front + 0.2));
    }
    const panes = new Bake();
    const window_ = (m: THREE.Matrix4) => {
      const local = m.premultiply(base);
      panes.add(new THREE.BoxGeometry(1.0, 0.95, 0.05), '#ffffff', at(0, 0, 0.0).premultiply(local));
      const bar = (g: THREE.BufferGeometry, mm: THREE.Matrix4) => b.add(g, '#f0e4d2', mm.premultiply(local));
      for (const s of [-1, 1]) {
        bar(new THREE.BoxGeometry(1.2, 0.1, 0.16), at(0, s * 0.52, 0.02));
        bar(new THREE.BoxGeometry(0.1, 1.1, 0.16), at(s * 0.55, 0, 0.02));
      }
      bar(new THREE.BoxGeometry(0.05, 1, 0.1), at(0, 0, 0.02));
      bar(new THREE.BoxGeometry(1, 0.05, 0.1), at(0, 0, 0.02));
      snow.add(lumpy(new THREE.CapsuleGeometry(0.1, 1.05, 5, 10), 0.03, 3), SNOW, at(0, -0.42, 0.12, 0, 0, Math.PI / 2, 1, 1, 0.9).premultiply(local));
    };
    window_(at(-1.95, 1.35, front - 0.02));
    window_(at(1.95, 1.35, front - 0.02));
    window_(at(-W / 2 - 0.16, 1.35, 0, 0, -Math.PI / 2, 0));
    window_(at(W / 2 + 0.16, 1.35, 0, 0, Math.PI / 2, 0));
    // Snow banks along the walls
    const bank = lumpy(new THREE.SphereGeometry(1, 20, 12), 0.12, 1.6);
    for (const [x, z, sx, sz] of [[-2.4, 2.5, 1.3, 0.7], [2.5, 2.5, 1.2, 0.75], [-3.3, -0.6, 0.7, 1.9], [3.3, -0.5, 0.75, 1.8], [0, -2.5, 3.4, 0.8]]) {
      snow.add(bank, SNOW, at(x, 0, z, 0, 0, 0, sx, 0.52, sz).premultiply(base));
    }
    this.mesh(b.build(), matte);
    this.mesh(panes.build(), this.windowMat, false);
    this.mesh(snow.build(), makeSnowMaterial());
    // Fairy lights along the eaves
    const wire: THREE.Vector3[] = [];
    for (let i = 0; i <= 22; i++) {
      const f = i / 22;
      const sag = Math.abs(Math.sin(f * Math.PI * 5)) * 0.14;
      wire.push(vec(lerp(-W / 2 - 0.5, W / 2 + 0.5, f), H + 0.0 - sag, 2.72).applyMatrix4(base));
    }
    this.bulbs(wire, 0.062);
    const f = vec(0, 1.75, front + 1.5).applyMatrix4(base);
    this.addLight(f.x, f.y, f.z, '#ffa04d', 26, 15, 0.08);
  }

  private bulbs(points: THREE.Vector3[], size: number): void {
    const geo = new THREE.SphereGeometry(size, 8, 6);
    bulbMaterials.forEach((mat, k) => {
      const mine = points.filter((_, i) => i % bulbMaterials.length === k);
      if (!mine.length) return;
      const inst = new THREE.InstancedMesh(geo, mat, mine.length);
      mine.forEach((p, i) => inst.setMatrixAt(i, at(p.x, p.y, p.z)));
      inst.computeBoundingSphere();
      this.group.add(inst);
    });
  }

  private bigTree(treeMat: THREE.Material, matte: THREE.Material): void {
    const { x, z } = BIG_TREE;
    const y = terrainHeight(x, z) - 0.1;
    const H = 8.6;
    const width = 2.7;
    const tree = this.mesh(pineGeometry(12, 7, H, width), treeMat);
    tree.position.set(x, y, z);
    const lights: THREE.Vector3[] = [];
    const baubles = new Bake();
    const r = rng(8);
    for (let i = 0; i < 120; i++) {
      const f = i / 120;
      const a = f * TAU * 7.5;
      const rad = width * (1 - f) ** 0.85 * (0.98 + r() * 0.05) + 0.16;
      const yy = lerp(H * 0.16, H * 0.93, f);
      lights.push(vec(x + Math.cos(a) * rad, y + yy, z + Math.sin(a) * rad));
      if (i % 4 === 0) {
        const a2 = a + 0.5 + r();
        baubles.add(
          new THREE.SphereGeometry(0.13, 12, 9),
          ['#d63b34', '#e9b44c', '#e8eef8'][Math.floor(r() * 3)],
          at(x + Math.cos(a2) * rad, y + yy - 0.12, z + Math.sin(a2) * rad),
        );
      }
    }
    this.bulbs(lights, 0.07);
    // Parcels under the branches
    const box = (px: number, pz: number, w: number, h: number, color: string, ribbon: string, ry: number) => {
      const gy = terrainHeight(x + px, z + pz) - y;
      const m = () => at(x + px, y + gy + h / 2, z + pz, 0, ry, 0);
      baubles.add(new RoundedBoxGeometry(w, h, w, 2, 0.03), color, m());
      baubles.add(new THREE.BoxGeometry(w * 0.18, h * 1.02, w * 1.02), ribbon, m());
      baubles.add(new THREE.BoxGeometry(w * 1.02, h * 1.02, w * 0.18), ribbon, m());
      for (const s of [-1, 1]) {
        baubles.add(new THREE.TorusGeometry(w * 0.13, w * 0.04, 6, 12), ribbon, at(s * w * 0.12, h / 2 + w * 0.08, 0, 0.3, 0, s * 0.6).premultiply(m()));
      }
    };
    box(-1.5, 2.5, 0.8, 0.6, '#c9403a', '#f7e7c1', 0.3);
    box(-0.4, 3.0, 0.6, 0.75, '#2f6f8f', '#f1f5ff', -0.2);
    box(0.7, 2.8, 0.9, 0.45, '#e2b04a', '#b8362f', 0.6);
    box(1.8, 2.2, 0.55, 0.55, '#3d7d5c', '#f7e7c1', -0.5);
    this.mesh(baubles.build(), matte);
    const star = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * TAU + Math.PI / 2;
      const rad = i % 2 ? 0.2 : 0.46;
      if (i) star.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
      else star.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
    }
    const starMesh = this.mesh(new THREE.ExtrudeGeometry(star, { depth: 0.1, bevelSize: 0.04, bevelThickness: 0.05, bevelSegments: 2 }), this.starMat, false);
    starMesh.position.set(x, y + H + 0.42, z);
    this.addLight(x + 0.6, y + 2.4, z + 4.2, '#ffb56b', 22, 15, 0.12);
    this.obstacles.push({ x, z, r: 3.6 });
  }

  private fence(matte: THREE.Material): void {
    const wood = new Bake();
    const snow = new Bake();
    const r = rng(31);
    const R = FIELD_RADIUS + 2.4;
    const posts: (THREE.Vector3 | null)[] = [];
    const step = 0.098;
    for (let a = 0; a < TAU; a += step) {
      const x = Math.sin(a) * R;
      const z = -Math.cos(a) * R;
      const open = Math.hypot(x - CABIN.x, z - CABIN.z) < 5.6 || Math.hypot(x - BIG_TREE.x, z - BIG_TREE.z) < 5.2;
      posts.push(open ? null : vec(x, terrainHeight(x, z), z));
    }
    const post = faceted(new THREE.CylinderGeometry(0.085, 0.1, 1.25, 7));
    const cap = lumpy(new THREE.SphereGeometry(0.15, 10, 8), 0.02, 6);
    const rail = new THREE.CylinderGeometry(0.05, 0.05, 1, 6);
    const railSnow = new THREE.CylinderGeometry(0.055, 0.055, 1, 6);
    posts.forEach((p, i) => {
      if (!p) return;
      const lean = (r() - 0.5) * 0.1;
      wood.add(post, r() > 0.5 ? '#80604a' : '#735541', at(p.x, p.y + 0.5, p.z, lean, r(), lean));
      snow.add(cap, SNOW, at(p.x, p.y + 1.13, p.z, 0, r() * 6, 0, 1, 0.65, 1));
      const nextPost = posts[(i + 1) % posts.length];
      if (!nextPost) return;
      for (const h of [0.45, 0.86]) {
        const a = p.clone().add(vec(0, h + (r() - 0.5) * 0.06, 0));
        const b = nextPost.clone().add(vec(0, h + (r() - 0.5) * 0.06, 0));
        wood.add(rail, '#8a6950', between(a, b));
        if (h > 0.5) snow.add(railSnow, SNOW, between(a.add(vec(0, 0.045, 0)), b.add(vec(0, 0.045, 0))));
      }
    });
    this.mesh(wood.build(), matte);
    this.mesh(snow.build(), matte);
  }

  private lamp(x: number, z: number, matte: THREE.Material): void {
    const y = terrainHeight(x, z);
    const iron = '#2b3446';
    const b = new Bake();
    b.add(new THREE.CylinderGeometry(0.05, 0.07, 2.9, 9), iron, at(x, y + 1.4, z));
    b.add(new THREE.CylinderGeometry(0.13, 0.19, 0.4, 9), iron, at(x, y + 0.2, z));
    b.add(new THREE.CylinderGeometry(0.17, 0.11, 0.09, 6), iron, at(x, y + 2.88, z));
    b.add(faceted(new THREE.ConeGeometry(0.3, 0.24, 6)), iron, at(x, y + 3.48, z));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU;
      b.add(new THREE.CylinderGeometry(0.012, 0.012, 0.46, 4), iron, at(x + Math.sin(a) * 0.19, y + 3.14, z + Math.cos(a) * 0.19));
    }
    b.add(lumpy(new THREE.SphereGeometry(0.3, 14, 9), 0.03, 4), SNOW, at(x, y + 3.55, z, 0, 0, 0, 1, 0.5, 1));
    b.add(lumpy(new THREE.SphereGeometry(0.42, 14, 9), 0.06, 3), SNOW, at(x, y, z, 0, 0, 0, 1, 0.4, 1));
    this.mesh(b.build(), matte);
    const flame = this.mesh(new THREE.CylinderGeometry(0.14, 0.12, 0.38, 6), glowMaterial, false);
    flame.position.set(x, y + 3.13, z);
    this.addLight(x, y + 2.9, z, '#ffac58', 17, 13);
    this.obstacles.push({ x, z, r: 0.45 });
  }

  update(time: number, lamps: number, fog: THREE.Color): void {
    haze.value.copy(fog);
    for (const { light, power, flicker } of this.lights) {
      light.intensity = power * lamps * (1 + flicker * Math.sin(time * 7.3) * Math.sin(time * 3.1 + 1));
    }
    this.windowMat.color.copy(windowBase).multiplyScalar(0.5 + lamps * 1.5);
    this.starMat.color.copy(starBase).multiplyScalar(0.8 + lamps * 1.7);
    glowMaterial.color.copy(glowBase).multiplyScalar(0.6 + lamps * 3);
    bulbMaterials.forEach((m, i) => {
      const twinkle = 0.55 + 0.45 * Math.sin(time * 1.9 + i * 1.7);
      m.color.copy(m.userData.base as THREE.Color).multiplyScalar(0.5 + lamps * (0.5 + twinkle * 2));
    });
  }
}
