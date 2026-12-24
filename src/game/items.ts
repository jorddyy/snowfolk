import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { at, Bake, between, curve, faceted, lathe, lumpy, taperedTube, vec } from '../core/geo';
import { lerp, noise3, TAU } from '../core/math';
import type { Text } from '../i18n';
import { bulbMaterials, glowMaterial } from '../world/scenery';

export type Category = 'face' | 'hats' | 'clothes' | 'arms' | 'friends';
/**
 * How an item sits on the snowman.
 * surface: stands on the snow, z pointing outwards · centre: wraps the ball's front, z pointing at the spot
 * hat: y pointing at the spot · neck: around the joint below a ball · wrap: around the whole ball
 */
export type Placement = 'surface' | 'centre' | 'hat' | 'neck' | 'wrap';
export type Role = 'eye' | 'arm' | 'mouth' | 'nose' | 'prop' | 'friend';

export interface NeckShape {
  /** Radius of the circle where the two balls meet. */
  rho: number;
  /** How far the lower ball's centre lies below that circle. */
  drop: number;
  /** Radius of the lower ball in a direction from its centre. */
  lower(dir: THREE.Vector3): number;
}

export interface BuildContext {
  color: string;
  /** Radius of the snowball in a direction, in units where the ball's average radius is 1. */
  surface(dir: THREE.Vector3): number;
  neck: NeckShape;
  /** How large the item is meant to be; 1 is the normal size. Only needed by shapes that hug the snow. */
  size: number;
}

export interface ItemDef {
  id: string;
  label: Text;
  category: Category;
  colors?: string[];
  placement: Placement;
  on: 'ball' | 'ground' | 'any';
  /** Placed left and right at once when mirroring is on. */
  pair?: boolean;
  role?: Role;
  build(ctx: BuildContext): THREE.Group;
}

const matte = new THREE.MeshLambertMaterial({ vertexColors: true });
const gloss = new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 70, specular: 0x8a8f9c });
const gold = new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 45, specular: 0xffdf8a, emissive: 0x3a2200 });
const blush = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });

const COAL = '#23242f';
const WOOL = ['#c8402f', '#2f7f79', '#e2a93b', '#3b5ba5', '#8a4f9e', '#f1ece2'];
const BRIGHT = ['#c8402f', '#e2a93b', '#2f7f79', '#3b5ba5', '#e77fa3', '#2b2d3a'];

function group(...parts: [Bake, THREE.Material][]): THREE.Group {
  const g = new THREE.Group();
  for (const [bake, mat] of parts) {
    if (bake.empty) continue;
    const m = new THREE.Mesh(bake.build(), mat);
    m.castShadow = mat !== blush;
    m.receiveShadow = true;
    g.add(m);
  }
  return g;
}

/** Colours a shape point by point. */
function paint(geo: THREE.BufferGeometry, pick: (x: number, y: number, z: number) => THREE.ColorRepresentation): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  const p = g.attributes.position as THREE.BufferAttribute;
  const col = new Float32Array(p.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < p.count; i += 3) {
    // One colour per triangle keeps stripes crisp.
    const mean = (f: (k: number) => number) => (f(i) + f(i + 1) + f(i + 2)) / 3;
    c.set(pick(mean((k) => p.getX(k)), mean((k) => p.getY(k)), mean((k) => p.getZ(k))));
    for (let k = 0; k < 3; k++) col.set([c.r, c.g, c.b], (i + k) * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

const shade = (color: string, k: number) => {
  const c = new THREE.Color(color);
  return k < 1 ? c.multiplyScalar(k) : c.lerp(new THREE.Color(1, 1, 1), k - 1);
};
const contrast = (color: string) => (new THREE.Color(color).getHSL({ h: 0, s: 0, l: 0 }).l > 0.75 ? '#c8402f' : '#f6efe2');
const coal = (r: number, seed: number) => faceted(lumpy(new THREE.IcosahedronGeometry(r, 1), r * 0.22, 7 / r / 4, seed));
/** Direction at horizontal and vertical angles around z. */
const dirAt = (ax: number, ay: number) => vec(Math.sin(ax) * Math.cos(ay), Math.sin(ay), Math.cos(ax) * Math.cos(ay));
const fluff = (r: number, seed = 1) => lumpy(new THREE.IcosahedronGeometry(r, 5), r * 0.16, 5.5 / r, seed);

function heartShape(s: number): THREE.Shape {
  const h = new THREE.Shape();
  h.moveTo(0, -s);
  h.bezierCurveTo(-s * 0.3, -s * 0.6, -s * 1.15, -s * 0.15, -s, s * 0.45);
  h.bezierCurveTo(-s * 0.85, s * 1.0, -s * 0.15, s * 0.95, 0, s * 0.4);
  h.bezierCurveTo(s * 0.15, s * 0.95, s * 0.85, s * 1.0, s, s * 0.45);
  h.bezierCurveTo(s * 1.15, -s * 0.15, s * 0.3, -s * 0.6, 0, -s);
  return h;
}

function starShape(outer: number, inner: number): THREE.Shape {
  const s = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * TAU + Math.PI / 2;
    const r = i % 2 ? inner : outer;
    if (i) s.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    else s.moveTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  s.closePath();
  return s;
}

/** A patch that hugs the snow; `inside` maps the unit square to angles. */
function hug(ctx: BuildContext, map: (u: number, v: number) => [number, number], nu: number, nv: number, lift: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(1, 1, nu, nv);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const [ax, ay] = map(p.getX(i) * 2, p.getY(i) + 0.5);
    const d = dirAt(ax * ctx.size, ay * ctx.size);
    d.multiplyScalar(ctx.surface(d) + lift);
    p.setXYZ(i, d.x, d.y, d.z);
  }
  g.computeVertexNormals();
  return g;
}

function twig(b: Bake, seed: number): void {
  const bark = seed % 2 ? '#5d4231' : '#674a37';
  const main = curve([0, 0, -0.12], [0.02, 0.05, 0.2], [-0.02, 0.17, 0.45], [0.02, 0.3, 0.74]);
  b.add(taperedTube(main, (t) => lerp(0.032, 0.015, t), 14, 7), bark);
  b.add(taperedTube(curve([0, 0.19, 0.48], [0.07, 0.25, 0.6], [0.13, 0.38, 0.68]), (t) => lerp(0.017, 0.007, t), 7, 6), bark);
  b.add(taperedTube(curve([0, 0.22, 0.56], [-0.06, 0.24, 0.68], [-0.13, 0.27, 0.78]), (t) => lerp(0.016, 0.007, t), 7, 6), bark);
  b.add(taperedTube(curve([0, 0.08, 0.27], [0.03, 0.03, 0.36], [0.07, 0.02, 0.43]), (t) => lerp(0.013, 0.006, t), 6, 5), bark);
}

export const ITEMS: ItemDef[] = [
  // ───────────── Face
  {
    id: 'coal', label: 'Coal', category: 'face', placement: 'surface', on: 'ball', pair: true, role: 'eye',
    build: () => group([new Bake().add(coal(0.062, 3), COAL, at(0, 0, 0.012, 0.3, 0.2, 0, 1, 1, 0.75)), gloss]),
  },
  {
    id: 'bright-eye', label: 'Bright eye', category: 'face', placement: 'surface', on: 'ball', pair: true, role: 'eye',
    build: () => {
      const b = new Bake();
      b.add(new THREE.SphereGeometry(0.075, 20, 14), '#181a24', at(0, 0, 0.012, 0, 0, 0, 0.92, 1.12, 0.62));
      b.add(new THREE.SphereGeometry(0.022, 10, 8), '#ffffff', at(0.022, 0.034, 0.05));
      b.add(new THREE.SphereGeometry(0.011, 8, 6), '#dbe7ff', at(-0.022, -0.026, 0.053));
      return group([b, gloss]);
    },
  },
  {
    id: 'button-eye', label: 'Button', category: 'face', placement: 'surface', on: 'ball', pair: true, role: 'eye', colors: BRIGHT,
    build: ({ color }) => {
      const b = new Bake();
      const flat = (z: number) => at(0, 0, z, Math.PI / 2, 0, 0);
      b.add(new THREE.CylinderGeometry(0.068, 0.072, 0.026, 22), color, flat(0.014));
      b.add(new THREE.TorusGeometry(0.06, 0.014, 8, 24), shade(color, 1.18), at(0, 0, 0.026));
      for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        b.add(new THREE.CylinderGeometry(0.009, 0.009, 0.006, 8), shade(color, 0.3), at(x * 0.018, y * 0.018, 0.0275, Math.PI / 2, 0, 0));
      }
      return group([b, gloss]);
    },
  },
  {
    id: 'carrot', label: 'Carrot', category: 'face', placement: 'surface', on: 'ball', role: 'nose',
    build: () => {
      const c = curve([0, 0, -0.06], [0, 0.005, 0.12], [0.004, 0, 0.26], [0.012, -0.022, 0.4]);
      const g = taperedTube(c, (t) => 0.062 * (1 - t) ** 0.75 * (1 + 0.06 * Math.sin(t * 46)) + 0.004, 40, 14);
      return group([new Bake().add(paint(g, (_x, _y, z) => shade('#f07a1f', 0.86 + 0.2 * (Math.sin(z * 118) > 0.72 ? 0 : 1))), '#fff'), matte]);
    },
  },
  {
    id: 'pompom-nose', label: 'Round nose', category: 'face', placement: 'surface', on: 'ball', role: 'nose', colors: ['#d8362c', '#e77fa3', '#f07a1f', '#2b2d3a'],
    build: ({ color }) => group([new Bake().add(new THREE.SphereGeometry(0.085, 24, 18), color, at(0, 0, 0.05)), gloss]),
  },
  {
    id: 'smile', label: 'Pebble smile', category: 'face', placement: 'centre', on: 'ball', role: 'mouth',
    build: (ctx) => {
      const b = new Bake();
      for (let i = 0; i < 7; i++) {
        const u = (i - 3) / 3;
        const d = dirAt(u * 0.47 * ctx.size, (0.17 * u * u - 0.03) * ctx.size);
        const p = d.clone().multiplyScalar(ctx.surface(d) + 0.012);
        b.add(coal(0.062 - 0.012 * Math.abs(u), i + 1), COAL, at(p.x, p.y, p.z, i, i * 2, 0));
      }
      return group([b, gloss]);
    },
  },
  {
    id: 'grin', label: 'Big laugh', category: 'face', placement: 'centre', on: 'ball', role: 'mouth',
    build: (ctx) => {
      const top = (u: number) => 0.07 * u * u;
      const depth = (u: number) => 0.31 * Math.sqrt(Math.max(0, 1 - u * u));
      const b = new Bake();
      b.add(hug(ctx, (u, v) => [u * 0.4, top(u) - depth(u) * (1 - v)], 28, 9, 0.014), '#5c1a22');
      b.add(hug(ctx, (u, v) => [u * 0.22, -0.31 + 0.02 + 0.13 * v * Math.sqrt(Math.max(0, 1 - u * u)) + 0.05 * u * u], 18, 5, 0.022), '#ea6f74');
      b.add(hug(ctx, (u, v) => [u * 0.31, top(u * 0.77) - 0.065 * (1 - v) * (1 - u ** 6)], 22, 3, 0.026), '#ffffff');
      const rim: THREE.Vector3[] = [];
      for (let i = 0; i <= 40; i++) {
        const a = (i / 40) * TAU;
        const u = Math.cos(a);
        const d = dirAt(u * 0.4 * ctx.size, (Math.sin(a) > 0 ? top(u) : top(u) - depth(u)) * ctx.size);
        rim.push(d.multiplyScalar(ctx.surface(d) + 0.014));
      }
      b.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rim), 70, 0.017, 6), '#3b1218');
      return group([b, matte]);
    },
  },
  {
    id: 'moustache', label: 'Moustache', category: 'face', placement: 'centre', on: 'ball', role: 'mouth', colors: ['#4a2f22', '#23242f', '#d9862f', '#f1ece2'],
    build: ({ color, surface, size }) => {
      const b = new Bake();
      for (const s of [-1, 1]) {
        const pts = [[0.0, 0.0], [0.12, 0.012], [0.25, -0.045], [0.38, 0.0], [0.44, 0.09]].map(([x, y]) => {
          const d = dirAt(x * s * size, y * size);
          return d.multiplyScalar(surface(d) + 0.035);
        });
        const c = new THREE.CatmullRomCurve3(pts);
        b.add(taperedTube(c, (t) => 0.012 + 0.066 * Math.sin(Math.min(1, t * 1.25 + 0.18) * Math.PI) ** 0.8 * (1 - t * 0.45), 26, 10), color);
      }
      return group([b, matte]);
    },
  },
  {
    id: 'cheek', label: 'Rosy cheek', category: 'face', placement: 'centre', on: 'ball', pair: true,
    build: (ctx) => {
      const g = hug(ctx, (u, v) => [u * 0.135, (v * 2 - 1) * 0.12], 12, 12, 0.012);
      const n = g.attributes.position.count;
      const plain = new THREE.PlaneGeometry(1, 1, 12, 12).attributes.position;
      const c = new THREE.Color('#ff6f7d');
      const col = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) {
        const r = Math.hypot(plain.getX(i), plain.getY(i)) * 2;
        col.set([c.r, c.g, c.b, 0.72 * Math.max(0, 1 - r) ** 0.7], i * 4);
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 4));
      const m = new THREE.Mesh(g, blush);
      m.receiveShadow = true;
      return new THREE.Group().add(m);
    },
  },
  {
    id: 'glasses', label: 'Glasses', category: 'face', placement: 'centre', on: 'ball', colors: ['#2b2d3a', '#c8402f', '#e2a93b', '#2f7f79'],
    build: ({ color, size }) => {
      const b = new Bake();
      const z = 1.1 / size;
      for (const s of [-1, 1]) {
        b.add(new THREE.TorusGeometry(0.21, 0.026, 10, 36), color, at(s * 0.29, 0, z - 0.05, 0, s * 0.24, 0));
        b.add(new THREE.CylinderGeometry(0.02, 0.02, 1, 7), color, between(vec(s * 0.49, 0.05, z - 0.11), vec(s * 0.99, 0.05, 0.2)));
      }
      b.add(new THREE.TorusGeometry(0.095, 0.022, 8, 16, Math.PI), color, at(0, 0.0, z));
      return group([b, gloss]);
    },
  },
  // ───────────── Hats (unit ball, y up)
  {
    id: 'top-hat', label: 'Top hat', category: 'hats', placement: 'hat', on: 'ball', colors: ['#c8402f', '#2f7f79', '#e2a93b', '#8a4f9e'],
    build: ({ color }) => {
      const felt = '#2a2b38';
      const b = new Bake();
      b.add(lathe([[0, 0.8], [0.98, 0.83], [1.02, 0.86], [0.98, 0.89], [0.6, 0.875], [0.575, 0.93], [0.565, 1.2], [0.61, 1.72], [0.6, 1.76], [0.55, 1.775], [0, 1.75]], 40), felt);
      b.add(lathe([[0.575, 0.88], [0.605, 0.89], [0.592, 1.08], [0.565, 1.09]], 40), color);
      for (let i = 0; i < 3; i++) {
        b.add(taperedTube(curve([0.05 * (i - 1), 0, 0], [0.1 * (i - 1), 0.12, 0.03], [0.17 * (i - 1), 0.22 - 0.05 * Math.abs(i - 1), 0.0]), (t) => 0.034 * Math.sin((0.12 + t * 0.85) * Math.PI), 8, 6), '#3d7d5c', at(0.4, 1.03, 0.47, 0.1, 0.7, -0.3));
      }
      for (const [x, y] of [[-0.04, 0], [0.04, 0.01], [0, 0.06]]) b.add(new THREE.SphereGeometry(0.042, 10, 8), '#e5483a', at(0.41 + x, 1.0 + y, 0.47 - x * 0.8));
      return group([b, matte]);
    },
  },
  {
    id: 'santa', label: 'Santa hat', category: 'hats', placement: 'hat', on: 'ball', colors: ['#c8302a', '#2f6b4f', '#3b5ba5', '#8a4f9e'],
    build: ({ color }) => {
      const b = new Bake();
      const spine = curve([0, 0.62, 0], [0.02, 1.15, 0], [0.12, 1.62, -0.03], [0.5, 1.86, -0.04], [0.86, 1.55, 0.02], [0.93, 1.3, 0.05]);
      b.add(taperedTube(spine, (t) => 0.8 * (1 - t) ** 0.85 * (1 + 0.035 * Math.sin(t * 34)) + 0.035, 44, 24), color);
      const rim = lumpy(new THREE.TorusGeometry(0.77, 0.155, 14, 60), 0.05, 7);
      b.add(rim, '#fdfaf3', at(0, 0.66, 0, Math.PI / 2, 0, 0));
      b.add(fluff(0.2), '#fdfaf3', at(0.94, 1.2, 0.05));
      return group([b, matte]);
    },
  },
  {
    id: 'beanie', label: 'Woolly hat', category: 'hats', placement: 'hat', on: 'ball', colors: WOOL,
    build: ({ color }) => {
      const b = new Bake();
      const pts: [number, number][] = [];
      for (let i = 0; i <= 22; i++) {
        const a = lerp(0.42, Math.PI / 2, i / 22);
        const r = 1.07 + 0.09 * Math.sin((i / 22) * Math.PI) + (i % 2 ? 0.012 : 0);
        pts.push([Math.max(0, Math.cos(a) * r), Math.sin(a) * (r + 0.12)]);
      }
      const band = contrast(color);
      b.add(paint(lathe(pts, 48), (x, y, z) => {
        const zig = Math.abs(((Math.atan2(z, x) / TAU) * 16) % 1) - 0.5;
        const k = y - 0.05 * Math.abs(zig) * 2;
        return (k > 0.74 && k < 0.8) || (k > 0.9 && k < 0.96) ? band : color;
      }), '#fff');
      const cuff = lathe([[0.94, 0.3], [1.09, 0.28], [1.13, 0.36], [1.11, 0.52], [1.0, 0.56]], 72);
      const p = cuff.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const a = Math.atan2(p.getZ(i), p.getX(i));
        const k = 1 + 0.014 * Math.sin(a * 36);
        p.setXYZ(i, p.getX(i) * k, p.getY(i), p.getZ(i) * k);
      }
      cuff.computeVertexNormals();
      b.add(cuff, shade(color, 1.12));
      b.add(fluff(0.27, 4), band, at(0, 1.4, 0));
      return group([b, matte]);
    },
  },
  {
    id: 'bucket', label: 'Bucket', category: 'hats', placement: 'hat', on: 'ball', colors: ['#c8402f', '#5f8fb5', '#e2a93b', '#8d95a3'],
    build: ({ color }) => {
      const b = new Bake();
      b.add(lathe([[0, 0.7], [0.72, 0.7], [0.79, 0.69], [0.8, 0.74], [0.77, 0.76], [0.55, 1.62], [0.53, 1.65], [0.5, 1.63], [0, 1.6]], 36), color);
      b.add(lathe([[0.7, 1.02], [0.72, 1.03], [0.7, 1.09], [0.67, 1.09]], 36), shade(color, 1.35));
      b.add(new THREE.TorusGeometry(0.79, 0.02, 7, 36, Math.PI), '#d5dae3', at(0, 0.78, 0, -0.75, 0, 0));
      for (const s of [-1, 1]) b.add(new THREE.SphereGeometry(0.05, 10, 8), '#d5dae3', at(s * 0.78, 0.8, 0));
      return group([b, gloss]);
    },
  },
  {
    id: 'crown', label: 'Crown', category: 'hats', placement: 'hat', on: 'ball',
    build: () => {
      const g = new THREE.CylinderGeometry(0.66, 0.58, 0.5, 60, 4, true);
      const p = g.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const a = Math.atan2(p.getZ(i), p.getX(i));
        const up = (p.getY(i) + 0.25) / 0.5;
        const spike = Math.abs((((a / TAU) * 6 + 12) % 1) - 0.5) * 2;
        p.setY(i, p.getY(i) + up * up * (spike * 0.34 - 0.12));
      }
      g.computeVertexNormals();
      const inner = g.clone().applyMatrix4(at(0, 0, 0, 0, 0, 0, 0.965, 1, 0.965));
      const ix = inner.index!.array as Uint16Array;
      for (let i = 0; i < ix.length; i += 3) [ix[i], ix[i + 1]] = [ix[i + 1], ix[i]];
      inner.computeVertexNormals();
      const b = new Bake().add(g, '#f0b429', at(0, 1.0, 0)).add(inner, '#c98a1b', at(0, 1.0, 0));
      b.add(new THREE.TorusGeometry(0.585, 0.045, 10, 48), '#f7c948', at(0, 0.78, 0, Math.PI / 2, 0, 0));
      const jewels = new Bake();
      const gems = ['#d8362c', '#3b7dd8', '#3aa76d'];
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * TAU;
        b.add(new THREE.SphereGeometry(0.055, 12, 9), '#f7c948', at(Math.cos(a) * 0.68, 1.5, Math.sin(a) * 0.68));
        const a2 = a + TAU / 12;
        jewels.add(faceted(new THREE.OctahedronGeometry(0.075, 0)), gems[i % 3], at(Math.cos(a2) * 0.63, 0.96, Math.sin(a2) * 0.63, 0, -a2, 0, 0.6, 1.2, 1));
      }
      return group([b, gold], [jewels, gloss]);
    },
  },
  {
    id: 'earmuffs', label: 'Earmuffs', category: 'hats', placement: 'hat', on: 'ball', colors: ['#e77fa3', '#c8402f', '#5f8fb5', '#f1ece2'],
    build: ({ color }) => {
      const b = new Bake();
      b.add(new THREE.TorusGeometry(1.1, 0.045, 10, 40, Math.PI), '#e9e3d8');
      for (const s of [-1, 1]) {
        b.add(fluff(0.3, 3 + s), color, at(s * 1.08, 0.0, 0, 0, 0, 0, 0.72, 1, 1));
        b.add(new THREE.CylinderGeometry(0.17, 0.17, 0.12, 20), '#e9e3d8', at(s * 1.28, 0, 0, 0, 0, Math.PI / 2));
      }
      return group([b, matte]);
    },
  },
  {
    id: 'antlers', label: 'Antlers', category: 'hats', placement: 'hat', on: 'ball',
    build: () => {
      const b = new Bake();
      for (const s of [-1, 1]) {
        const c = '#8a6244';
        b.add(taperedTube(curve([s * 0.34, 0.86, 0], [s * 0.46, 1.25, -0.03], [s * 0.78, 1.55, 0], [s * 0.8, 1.98, 0.05]), (t) => lerp(0.075, 0.03, t), 18, 9), c);
        b.add(taperedTube(curve([s * 0.45, 1.2, 0], [s * 0.3, 1.42, 0.05], [s * 0.32, 1.66, 0.08]), (t) => lerp(0.05, 0.022, t), 10, 8), c);
        b.add(taperedTube(curve([s * 0.7, 1.46, 0], [s * 0.95, 1.55, 0], [s * 1.1, 1.75, 0.02]), (t) => lerp(0.05, 0.022, t), 10, 8), c);
      }
      b.add(new THREE.TorusGeometry(1.03, 0.045, 8, 40, Math.PI), '#c8402f');
      return group([b, matte]);
    },
  },
  // ───────────── Clothes
  {
    id: 'scarf', label: 'Scarf', category: 'clothes', placement: 'neck', on: 'ball', colors: WOOL,
    build: ({ color, neck }) => {
      const { rho, drop, lower } = neck;
      const thick = Math.max(0.06, rho * 0.24);
      const other = contrast(color);
      const b = new Bake();
      const ring = new THREE.TorusGeometry(rho + thick * 0.42, thick, 12, 72);
      const p = ring.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const a = Math.atan2(p.getY(i), p.getX(i));
        const k = 1 + 0.02 * Math.sin(a * 44) + 0.03 * Math.sin(a * 3 + 1);
        p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * 1.35 + 0.18 * thick * Math.sin(a * 2 + 0.6));
      }
      ring.computeVertexNormals();
      const stripes = (f: number) => (Math.floor(f) % 3 === 0 ? other : color);
      b.add(paint(ring, (x, y) => stripes((Math.atan2(y, x) / TAU + 1) * 21)), '#fff', at(0, thick * 0.1, 0, Math.PI / 2, 0, 0));
      // Two tails that lie on the ball below
      const tail = (azimuth: number, length: number, layer: number) => {
        const nu = 5;
        const nv = 22;
        const width = thick * 2.3;
        const lowerR = lower(vec(Math.sin(azimuth), 0, Math.cos(azimuth)));
        const start = Math.asin(Math.min(0.98, (rho + thick * 0.4) / lowerR));
        const point = (u: number, v: number, lift: number) => {
          const theta = start + (v * length) / lowerR;
          const sway = 0.05 * Math.sin(v * 3 + layer);
          const side = ((u - 0.5) * width) / (lowerR * Math.max(0.3, Math.sin(theta)));
          const d = vec(Math.sin(azimuth + side + sway) * Math.sin(theta), Math.cos(theta), Math.cos(azimuth + side + sway) * Math.sin(theta));
          const fold = 0.008 * Math.sin(u * 9 + v * 3);
          d.multiplyScalar(lower(d) + lift + fold + 0.02 * layer);
          d.y -= drop;
          return d;
        };
        const sheet = new THREE.PlaneGeometry(1, 1, nu, nv);
        const sp = sheet.attributes.position as THREE.BufferAttribute;
        const top = sheet.clone();
        const tp = top.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < sp.count; i++) {
          const u = sp.getX(i) + 0.5;
          const v = 0.5 - sp.getY(i);
          const edge = 1 - Math.abs(u - 0.5) ** 4 * 14;
          const d = point(u, v, 0.012 + 0.032 * edge);
          tp.setXYZ(i, d.x, d.y, d.z);
        }
        top.computeVertexNormals();
        const flat = top.toNonIndexed();
        const fuv = flat.attributes.uv as THREE.BufferAttribute;
        const col = new Float32Array(fuv.count * 3);
        const c = new THREE.Color();
        for (let i = 0; i < fuv.count; i += 3) {
          const v = 1 - (fuv.getY(i) + fuv.getY(i + 1) + fuv.getY(i + 2)) / 3;
          c.set(stripes(v * nv * 0.5 + 0.02));
          for (let k = 0; k < 3; k++) col.set([c.r, c.g, c.b], (i + k) * 3);
        }
        flat.setAttribute('color', new THREE.BufferAttribute(col, 3));
        b.add(flat, '#fff');
        for (let i = 0; i < 6; i++) {
          const u = (i + 0.5) / 6;
          b.add(new THREE.CylinderGeometry(0.009, 0.006, 1, 5), i % 2 ? color : other, between(point(u, 0.98, 0.022), point(u + (i % 2 ? 0.02 : -0.02), 1.0 + 0.07 / length, 0.02)));
        }
      };
      tail(0.42, Math.max(0.34, rho * 1.75), 0);
      tail(0.72, Math.max(0.26, rho * 1.25), 1);
      const kd = vec(Math.sin(0.55), 0, Math.cos(0.55)).multiplyScalar(rho + thick * 0.95);
      b.add(lumpy(new THREE.SphereGeometry(thick * 1.12, 16, 12), thick * 0.12, 3 / thick), color, at(kd.x, -thick * 0.45, kd.z, 0, 0.55, 0.2, 1, 1.05, 0.72));
      return group([b, matte]);
    },
  },
  {
    id: 'bow-tie', label: 'Bow tie', category: 'clothes', placement: 'surface', on: 'ball', colors: BRIGHT,
    build: ({ color }) => {
      const b = new Bake();
      for (const s of [-1, 1]) {
        const g = lumpy(new THREE.SphereGeometry(0.1, 20, 14), 0.008, 24);
        const p = g.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < p.count; i++) {
          const f = (p.getX(i) * s + 0.1) / 0.2;
          p.setXYZ(i, p.getX(i) * 1.25, p.getY(i) * lerp(0.32, 1.12, Math.max(0, f)), p.getZ(i) * 0.42);
        }
        g.computeVertexNormals();
        b.add(paint(g, (x, y) => (((Math.floor(x * 26 + 40) + Math.floor(y * 26 + 40)) % 4) === 0 ? contrast(color) : color)), '#fff', at(s * 0.118, 0, 0.045, 0, -s * 0.12, 0));
      }
      b.add(new RoundedBoxGeometry(0.075, 0.085, 0.075, 4, 0.03), shade(color, 0.82), at(0, 0, 0.055));
      return group([b, matte]);
    },
  },
  {
    id: 'coat-button', label: 'Big button', category: 'clothes', placement: 'surface', on: 'ball', colors: ['#23242f', ...BRIGHT.slice(0, 5)],
    build: ({ color }) => {
      const b = new Bake();
      b.add(lathe([[0.07, -0.02], [0.082, 0.014], [0.078, 0.036], [0.062, 0.042], [0.045, 0.028], [0, 0.03]], 26), color, at(0, 0, 0, Math.PI / 2, 0, 0));
      for (const [x, y] of [[-1, 0], [1, 0], [0, 1], [0, -1]]) {
        b.add(new THREE.CylinderGeometry(0.01, 0.01, 0.006, 8), shade(color, 0.35), at(x * 0.021, y * 0.021, 0.0305, Math.PI / 2, 0, 0));
      }
      return group([b, gloss]);
    },
  },
  {
    id: 'fairy-lights', label: 'Fairy lights', category: 'clothes', placement: 'wrap', on: 'ball', role: 'prop',
    build: ({ surface }) => {
      const pts: THREE.Vector3[] = [];
      const turns = 2.6;
      const steps = 120;
      for (let i = 0; i <= steps; i++) {
        const f = i / steps;
        const a = f * turns * TAU + 0.4;
        const lat = lerp(-0.42, 0.5, f) + 0.04 * Math.sin(a * 6);
        const d = vec(Math.sin(a) * Math.cos(lat), Math.sin(lat), Math.cos(a) * Math.cos(lat));
        pts.push(d.multiplyScalar(surface(d) + 0.018));
      }
      const path = new THREE.CatmullRomCurve3(pts);
      const g = group([new Bake().add(new THREE.TubeGeometry(path, 170, 0.011, 5), '#27523f'), matte]);
      const bulb = lumpy(new THREE.SphereGeometry(0.043, 10, 8), 0, 1);
      const sets = bulbMaterials.map(() => new Bake());
      const n = 38;
      for (let i = 0; i < n; i++) {
        const p = path.getPointAt((i + 0.5) / n);
        const out = p.clone().multiplyScalar(1 + 0.03 / p.length());
        sets[i % sets.length].add(bulb, '#fff', at(out.x, out.y, out.z, 0, 0, 0, 1, 1.25, 1));
      }
      sets.forEach((s, i) => {
        const geo = s.build();
        geo.deleteAttribute('color');
        g.add(new THREE.Mesh(geo, bulbMaterials[i]));
      });
      return g;
    },
  },
  {
    id: 'heart', label: 'Heart', category: 'clothes', placement: 'surface', on: 'ball', colors: ['#d8362c', '#e77fa3', '#e2a93b', '#5f8fb5'],
    build: ({ color }) => {
      const g = new THREE.ExtrudeGeometry(heartShape(0.1), { depth: 0.02, bevelSize: 0.02, bevelThickness: 0.025, bevelSegments: 5, curveSegments: 18 });
      return group([new Bake().add(g, color, at(0, 0, 0.012)), gloss]);
    },
  },
  {
    id: 'star', label: 'Gold star', category: 'clothes', placement: 'surface', on: 'ball',
    build: () => {
      const g = new THREE.ExtrudeGeometry(starShape(0.13, 0.062), { depth: 0.015, bevelSize: 0.015, bevelThickness: 0.025, bevelSegments: 3 });
      return group([new Bake().add(g, '#f5b82e', at(0, 0, 0.014)), gold]);
    },
  },
  {
    id: 'holly', label: 'Holly', category: 'clothes', placement: 'surface', on: 'ball',
    build: () => {
      const b = new Bake();
      for (const s of [-1, 1]) {
        const leaf = new THREE.Shape();
        const n = 20;
        for (let i = 0; i <= n; i++) {
          const t = i / n;
          const w = Math.sin(t * Math.PI) ** 0.8 * 0.062 * (1 + 0.34 * Math.abs(Math.sin(t * Math.PI * 4)));
          if (i) leaf.lineTo(t * 0.23, w);
          else leaf.moveTo(0, 0);
        }
        for (let i = n; i >= 0; i--) {
          const t = i / n;
          leaf.lineTo(t * 0.23, -(Math.sin(t * Math.PI) ** 0.8) * 0.062 * (1 + 0.34 * Math.abs(Math.sin(t * Math.PI * 4))));
        }
        const g = new THREE.ExtrudeGeometry(leaf, { depth: 0.008, bevelSize: 0.005, bevelThickness: 0.006, bevelSegments: 2 });
        b.add(g, s > 0 ? '#2f7a4e' : '#286a44', at(0, 0, 0.02, 0, -0.18, s > 0 ? 0.35 : Math.PI - 0.35));
      }
      for (const [x, y] of [[-0.032, -0.02], [0.034, -0.016], [0, 0.036]]) b.add(new THREE.SphereGeometry(0.034, 14, 10), '#dc3529', at(x, y, 0.05));
      return group([b, gloss]);
    },
  },
  // ───────────── Arms and things to hold
  {
    id: 'twig', label: 'Twig arm', category: 'arms', placement: 'surface', on: 'ball', pair: true, role: 'arm',
    build: () => {
      const b = new Bake();
      twig(b, 1);
      return group([b, matte]);
    },
  },
  {
    id: 'mitten', label: 'Mitten arm', category: 'arms', placement: 'surface', on: 'ball', pair: true, role: 'arm', colors: WOOL,
    build: ({ color }) => {
      const b = new Bake();
      twig(b, 2);
      const hand = () => at(0, 0.3, 0.76, -1.05, 0, 0).multiply(at(0, 0, 0));
      const palm = lumpy(new THREE.SphereGeometry(0.11, 18, 14), 0.006, 20);
      b.add(palm, color, at(0, 0, 0.08, 0, 0, 0, 0.95, 0.62, 1.25).premultiply(hand()));
      b.add(new THREE.SphereGeometry(0.05, 12, 10), color, at(0.105, 0, 0.03, 0, 0.5, 0, 0.85, 0.8, 1.35).premultiply(hand()));
      b.add(new THREE.CylinderGeometry(0.088, 0.082, 0.075, 18), contrast(color), at(0, 0, -0.065, Math.PI / 2, 0, 0).premultiply(hand()));
      return group([b, matte]);
    },
  },
  {
    id: 'broom', label: 'Broom', category: 'arms', placement: 'surface', on: 'ball', role: 'arm',
    build: () => {
      const b = new Bake();
      b.add(new THREE.CylinderGeometry(0.021, 0.021, 1.5, 9), '#a9794f', at(0, 0.18, 0.2, 0.12, 0, 0));
      const m = () => at(0, 0.95, 0.29, 0.12, 0, 0);
      b.add(lathe([[0.02, -0.07], [0.055, -0.05], [0.075, 0.05], [0.14, 0.32], [0.12, 0.34], [0, 0.31]], 14), '#d8a852', m());
      for (let i = 0; i < 20; i++) {
        const a = (i / 20) * TAU;
        const r = 0.07 + 0.06 * noise3(i, 1, 1);
        b.add(new THREE.CylinderGeometry(0.007, 0.005, 1, 4), i % 3 ? '#e4ba69' : '#c28f3c', between(vec(Math.cos(a) * 0.055, 0.02, Math.sin(a) * 0.055), vec(Math.cos(a) * (r + 0.04), 0.4, Math.sin(a) * (r + 0.04))).premultiply(m()));
      }
      b.add(new THREE.TorusGeometry(0.066, 0.013, 7, 20), '#c8402f', at(0, 0.02, 0, Math.PI / 2, 0, 0).premultiply(m()));
      return group([b, matte]);
    },
  },
  {
    id: 'candy-cane', label: 'Candy cane', category: 'arms', placement: 'surface', on: 'any', role: 'prop',
    build: () => {
      const path = curve([0, -0.18, 0], [0, 0.1, 0], [0, 0.34, 0], [0.025, 0.45, 0], [0.11, 0.5, 0], [0.195, 0.45, 0], [0.21, 0.36, 0]);
      const g = new THREE.TubeGeometry(path, 90, 0.034, 12).toNonIndexed();
      const uv = g.attributes.uv as THREE.BufferAttribute;
      const col = new Float32Array(uv.count * 3);
      const red = new THREE.Color('#d6322b');
      const white = new THREE.Color('#fffaf2');
      for (let i = 0; i < uv.count; i += 3) {
        const x = (uv.getX(i) + uv.getX(i + 1) + uv.getX(i + 2)) / 3;
        const ys = [uv.getY(i), uv.getY(i + 1), uv.getY(i + 2)];
        const c = (x * 9 + (ys[0] + ys[1] + ys[2]) / 3) % 1 < 0.45 ? red : white;
        for (let k = 0; k < 3; k++) col.set([c.r, c.g, c.b], (i + k) * 3);
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const b = new Bake().add(g, '#fff', at(0, 0, 0.04));
      b.add(new THREE.SphereGeometry(0.034, 10, 8), '#fffaf2', at(0.21, 0.36, 0.04));
      return group([b, gloss]);
    },
  },
  {
    id: 'lantern', label: 'Lantern', category: 'arms', placement: 'surface', on: 'any', role: 'prop',
    build: () => {
      const b = new Bake();
      const iron = '#343a4d';
      b.add(new THREE.CylinderGeometry(0.115, 0.13, 0.045, 8), iron, at(0, 0.02, 0));
      b.add(faceted(new THREE.ConeGeometry(0.15, 0.1, 8)), iron, at(0, 0.36, 0));
      b.add(new THREE.TorusGeometry(0.055, 0.01, 7, 18), iron, at(0, 0.44, 0));
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * TAU + 0.4;
        b.add(new THREE.CylinderGeometry(0.009, 0.009, 0.29, 5), iron, at(Math.cos(a) * 0.1, 0.18, Math.sin(a) * 0.1));
      }
      const g = group([b, gloss]);
      const flame = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.2, 12), glowMaterial);
      flame.position.y = 0.16;
      flame.userData.lantern = true;
      return g.add(flame);
    },
  },
  // ───────────── Friends that stand in the snow
  {
    id: 'penguin', label: 'Penguin', category: 'friends', placement: 'surface', on: 'ground', role: 'friend', colors: WOOL,
    build: ({ color }) => {
      const b = new Bake();
      const navy = '#2b3553';
      b.add(new THREE.SphereGeometry(0.26, 26, 20), navy, at(0, 0.32, 0, 0, 0, 0, 0.95, 1.22, 0.9));
      b.add(new THREE.SphereGeometry(0.22, 24, 18), '#fbfaf5', at(0, 0.29, 0.06, 0, 0, 0, 0.9, 1.15, 0.88));
      b.add(new THREE.SphereGeometry(0.2, 24, 18), navy, at(0, 0.68, 0));
      for (const s of [-1, 1]) {
        b.add(new THREE.SphereGeometry(0.1, 16, 12), '#fbfaf5', at(s * 0.068, 0.695, 0.118, 0, 0, 0, 0.98, 1.12, 0.9));
        b.add(new THREE.SphereGeometry(0.034, 14, 10), '#14161f', at(s * 0.07, 0.71, 0.19));
        b.add(new THREE.SphereGeometry(0.011, 8, 6), '#ffffff', at(s * 0.07 + 0.011, 0.724, 0.219));
        b.add(new THREE.SphereGeometry(0.17, 16, 12), navy, at(s * 0.25, 0.36, 0, 0.1, 0, s * 0.35, 0.24, 1.05, 0.6));
        b.add(new THREE.SphereGeometry(0.09, 14, 10), '#f0932b', at(s * 0.1, 0.03, 0.12, 0, s * 0.25, 0, 0.9, 0.38, 1.3));
      }
      b.add(new THREE.ConeGeometry(0.045, 0.12, 12), '#f0932b', at(0, 0.648, 0.24, Math.PI / 2, 0, 0, 1, 1, 0.7));
      b.add(new THREE.TorusGeometry(0.165, 0.052, 10, 32), color, at(0, 0.535, 0.005, Math.PI / 2, 0, 0, 1, 1, 0.9));
      b.add(new RoundedBoxGeometry(0.085, 0.2, 0.04, 3, 0.015), shade(color, 0.9), at(0.1, 0.43, 0.2, -0.12, 0.35, 0.1));
      return group([b, matte]);
    },
  },
  {
    id: 'bunny', label: 'Bunny', category: 'friends', placement: 'surface', on: 'ground', role: 'friend', colors: ['#c9b49c', '#8f7a6a', '#f7f4ee', '#6d6f7d'],
    build: ({ color }) => {
      const b = new Bake();
      const pale = shade(color, 1.45);
      b.add(new THREE.SphereGeometry(0.2, 24, 18), color, at(0, 0.18, -0.05, 0.2, 0, 0, 0.92, 0.92, 1.15));
      b.add(new THREE.SphereGeometry(0.135, 22, 16), color, at(0, 0.39, 0.13, 0, 0, 0, 1, 0.95, 1));
      b.add(fluff(0.075, 2), '#ffffff', at(0, 0.16, -0.29));
      for (const s of [-1, 1]) {
        b.add(new THREE.SphereGeometry(0.1, 16, 12), color, at(s * 0.055, 0.6, 0.07, -0.18, 0, -s * 0.16, 0.42, 1.55, 0.3));
        b.add(new THREE.SphereGeometry(0.1, 14, 10), '#f0a3ad', at(s * 0.055, 0.6, 0.086, -0.18, 0, -s * 0.16, 0.25, 1.25, 0.22));
        b.add(new THREE.SphereGeometry(0.021, 10, 8), '#16171f', at(s * 0.065, 0.42, 0.244));
        b.add(new THREE.SphereGeometry(0.05, 12, 9), pale, at(s * 0.032, 0.355, 0.235, 0, 0, 0, 1, 0.8, 0.7));
        b.add(new THREE.SphereGeometry(0.06, 12, 9), pale, at(s * 0.09, 0.035, 0.15, 0, 0, 0, 0.8, 0.6, 1.4));
        b.add(new THREE.SphereGeometry(0.11, 16, 12), color, at(s * 0.13, 0.11, -0.08, 0, 0, 0, 0.6, 0.95, 1.2));
      }
      b.add(new THREE.SphereGeometry(0.018, 10, 8), '#e77f8c', at(0, 0.387, 0.268, 0, 0, 0, 1.2, 0.8, 0.8));
      return group([b, matte]);
    },
  },
  {
    id: 'robin', label: 'Robin', category: 'friends', placement: 'surface', on: 'any', role: 'friend',
    build: () => {
      const b = new Bake();
      const brown = '#7a5b45';
      b.add(new THREE.SphereGeometry(0.1, 22, 16), brown, at(0, 0.15, 0, -0.35, 0, 0, 0.95, 0.95, 1.18));
      b.add(new THREE.SphereGeometry(0.083, 20, 14), '#f3ece0', at(0, 0.127, 0.036, 0, 0, 0, 0.95, 0.85, 0.95));
      b.add(new THREE.SphereGeometry(0.086, 20, 14), '#e2562b', at(0, 0.183, 0.052, 0, 0, 0, 0.98, 0.92, 0.88));
      b.add(new THREE.SphereGeometry(0.073, 20, 14), brown, at(0, 0.262, 0.05));
      b.add(new THREE.SphereGeometry(0.056, 18, 12), '#e2562b', at(0, 0.247, 0.078, 0, 0, 0, 1, 0.95, 0.85));
      b.add(new THREE.ConeGeometry(0.014, 0.05, 9), '#3b3330', at(0, 0.262, 0.145, Math.PI / 2, 0, 0));
      for (const s of [-1, 1]) {
        b.add(new THREE.SphereGeometry(0.0115, 9, 7), '#101117', at(s * 0.043, 0.282, 0.1));
        b.add(new THREE.SphereGeometry(0.08, 14, 10), '#69503d', at(s * 0.085, 0.155, -0.02, -0.4, 0, s * 0.12, 0.3, 0.68, 1.15));
        b.add(new THREE.CylinderGeometry(0.006, 0.006, 0.08, 5), '#4c3a33', at(s * 0.032, 0.035, 0.012));
      }
      b.add(new RoundedBoxGeometry(0.06, 0.016, 0.14, 2, 0.006), '#5f4636', at(0, 0.15, -0.155, 0.3, 0, 0));
      return group([b, matte]);
    },
  },
  {
    id: 'gift', label: 'Present', category: 'friends', placement: 'surface', on: 'ground', role: 'prop', colors: BRIGHT,
    build: ({ color }) => {
      const b = new Bake();
      const ribbon = contrast(color);
      b.add(new RoundedBoxGeometry(0.42, 0.34, 0.42, 3, 0.02), color, at(0, 0.17, 0));
      b.add(new RoundedBoxGeometry(0.46, 0.08, 0.46, 3, 0.02), shade(color, 1.12), at(0, 0.35, 0));
      b.add(new THREE.BoxGeometry(0.075, 0.396, 0.468), ribbon, at(0, 0.197, 0));
      b.add(new THREE.BoxGeometry(0.468, 0.396, 0.075), ribbon, at(0, 0.197, 0));
      for (const s of [-1, 1]) {
        b.add(new THREE.TorusGeometry(0.07, 0.022, 8, 20), ribbon, at(s * 0.068, 0.45, 0, 0, 0.35 * s, 0, 1.15, 0.8, 1.4));
      }
      b.add(new THREE.SphereGeometry(0.035, 12, 9), ribbon, at(0, 0.43, 0));
      return group([b, matte]);
    },
  },
];

export const itemById = new Map(ITEMS.map((i) => [i.id, i]));
export const CATEGORIES: { id: Category; label: Text }[] = [
  { id: 'face', label: 'Face' },
  { id: 'hats', label: 'Hats' },
  { id: 'clothes', label: 'Clothes' },
  { id: 'arms', label: 'Arms & props' },
  { id: 'friends', label: 'Friends' },
];

/** Stand-in shape for thumbnails and previews that are not on a snowman yet. */
export const demoContext = (color: string): BuildContext => ({
  color,
  size: 1,
  surface: () => 1,
  neck: { rho: 0.3, drop: 0.42, lower: () => 0.55 },
});
