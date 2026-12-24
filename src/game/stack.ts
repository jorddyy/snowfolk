import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { at, lumpy } from '../core/geo';
import { noise3, uid } from '../core/math';
import { makeSnowMaterial } from '../world/snowMaterial';
import { terrainHeight } from '../world/terrain';
import { type BuildContext, demoContext, itemById, type ItemDef, type NeckShape } from './items';
import { jointCircle, jointDistance } from './rules';

const VARIANTS = 4;
const bumps = (x: number, y: number, z: number, seed: number) =>
  1 + (noise3(x * 2.1 + seed, y * 2.1, z * 2.1) - 0.5) * 0.085 + (noise3(x * 6 + seed, y * 6, z * 6) - 0.5) * 0.03;

const ballGeometries = Array.from({ length: VARIANTS }, (_, k) => {
  const base = new THREE.IcosahedronGeometry(1, 12);
  base.deleteAttribute('uv');
  base.deleteAttribute('normal');
  const g = mergeVertices(base, 1e-4);
  base.dispose();
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    const s = bumps(x, y, z, k * 13.7);
    p.setXYZ(i, x * s, y * s, z * s);
  }
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
});
const collarGeometry = lumpy(new THREE.TorusGeometry(1, 0.13, 12, 60), 0.05, 4.2);

export interface DecoData {
  item: string;
  color: string;
  /** Position and rotation inside the ball's frame. */
  p: [number, number, number];
  q: [number, number, number, number];
  s: number;
  flip?: boolean;
}
export interface BallData {
  r: number;
  v: number;
  q: [number, number, number, number];
  decos: DecoData[];
}
export interface StackData {
  id: string;
  x: number;
  z: number;
  facing: number;
  name: string;
  awake: boolean;
  balls: BallData[];
}

const Y = new THREE.Vector3(0, 1, 0);
const tmp = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();

/** One decoration. `outer` holds where it sits, `inner` is free for animation. */
export class Deco {
  readonly outer = new THREE.Group();
  readonly inner = new THREE.Group();
  readonly def: ItemDef;
  hover = 0;

  constructor(
    readonly data: DecoData,
    ctx: BuildContext,
  ) {
    const def = itemById.get(data.item);
    if (!def) throw new Error(`Unknown item ${data.item}`);
    this.def = def;
    const model = def.build(ctx);
    if (data.flip) model.scale.x = -1;
    this.inner.add(model);
    this.outer.add(this.inner);
    this.outer.position.fromArray(data.p);
    this.outer.quaternion.fromArray(data.q);
    this.outer.scale.setScalar(data.s);
    this.outer.userData.deco = this;
  }

  dispose(): void {
    this.outer.removeFromParent();
    this.inner.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
  }
}

export class Ball {
  /** Rotates and carries everything above it. */
  readonly pivot = new THREE.Group();
  readonly mesh: THREE.Mesh;
  /** Decorations live here; it does not spin with the ball's surface. */
  readonly mount = new THREE.Group();
  readonly decos: Deco[] = [];
  readonly material = makeSnowMaterial();
  private collar: THREE.Mesh | null = null;
  radius: number;

  constructor(
    radius: number,
    readonly variant = Math.floor(Math.random() * VARIANTS),
  ) {
    this.radius = radius;
    this.mesh = new THREE.Mesh(ballGeometries[variant % VARIANTS], this.material);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.quaternion.random();
    this.pivot.add(this.mesh, this.mount);
    this.setRadius(radius);
  }

  setRadius(r: number): void {
    this.radius = r;
    this.mesh.scale.setScalar(r);
    this.material.userData.uScale.value = r;
  }

  /** Exact distance from centre to snow, in a direction given in the ball's frame. */
  surface(dir: THREE.Vector3): number {
    tmp.copy(dir).normalize().applyQuaternion(tmpQ.copy(this.mesh.quaternion).invert());
    return this.radius * bumps(tmp.x, tmp.y, tmp.z, (this.variant % VARIANTS) * 13.7);
  }

  roll(dx: number, dz: number): void {
    const dist = Math.hypot(dx, dz);
    if (dist < 1e-6) return;
    tmp.set(dz / dist, 0, -dx / dist);
    this.mesh.quaternion.premultiply(tmpQ.setFromAxisAngle(tmp, dist / this.radius)).normalize();
  }

  /** The rim of pressed snow that welds this ball to the one below. */
  setCollar(lower: number | null): void {
    this.collar?.removeFromParent();
    this.collar = null;
    if (lower === null) return;
    const { rho, height } = jointCircle(lower, this.radius);
    const c = new THREE.Mesh(collarGeometry, makeCollarMaterial());
    c.receiveShadow = true;
    c.applyMatrix4(at(0, height - jointDistance(lower, this.radius), 0, Math.PI / 2, 0, 0, rho * 0.98, rho * 0.98, Math.min(1, rho * 1.5)));
    this.pivot.add(c);
    this.collar = c;
  }

  dispose(): void {
    this.decos.forEach((d) => d.dispose());
    this.material.dispose();
    this.pivot.removeFromParent();
  }
}

let collarMaterial: THREE.Material | null = null;
const makeCollarMaterial = () => (collarMaterial ??= makeSnowMaterial());

/** A snowball on the ground, or several on top of each other: a snowman. */
export class Stack {
  readonly root = new THREE.Group();
  readonly balls: Ball[] = [];
  id = uid();
  facing = 0;
  name = '';
  awake = false;

  constructor(
    public x: number,
    public z: number,
  ) {
    this.place(x, z);
  }

  get top(): Ball {
    return this.balls[this.balls.length - 1];
  }
  get base(): Ball {
    return this.balls[0];
  }
  get groundY(): number {
    return terrainHeight(this.x, this.z);
  }
  get isSnowman(): boolean {
    return this.balls.length > 1;
  }
  get decorated(): boolean {
    return this.balls.some((b) => b.decos.length > 0);
  }

  place(x: number, z: number): void {
    this.x = x;
    this.z = z;
    this.root.position.set(x, terrainHeight(x, z), z);
  }

  add(ball: Ball): void {
    this.balls.push(ball);
    this.layout();
  }

  removeTop(): Ball {
    const ball = this.balls.pop()!;
    ball.pivot.removeFromParent();
    ball.setCollar(null);
    this.layout();
    return ball;
  }

  layout(): void {
    this.balls.forEach((b, i) => {
      const below = this.balls[i - 1];
      (below ? below.pivot : this.root).add(b.pivot);
      b.pivot.position.set(0, below ? jointDistance(below.radius, b.radius) : this.restHeight(b.radius), 0);
      b.pivot.rotation.set(0, 0, 0);
      b.setCollar(below ? below.radius : null);
    });
    this.root.updateMatrixWorld(true);
  }

  /** A ball presses into the snow, more so when it is big. */
  restHeight(r: number): number {
    return r * 0.93 - 0.03;
  }

  /** Height of a ball's centre above the ground at rest. */
  centreY(index: number): number {
    let y = this.restHeight(this.base.radius);
    for (let i = 1; i <= index; i++) y += jointDistance(this.balls[i - 1].radius, this.balls[i].radius);
    return y;
  }

  get height(): number {
    return this.centreY(this.balls.length - 1) + this.top.radius;
  }

  neckShape(lowerIndex: number): NeckShape {
    const lower = this.balls[lowerIndex];
    const upper = this.balls[lowerIndex + 1];
    if (!upper) {
      // A lone head: wear the scarf around its lower half.
      const h = -0.45 * lower.radius;
      return { rho: Math.sqrt(lower.radius ** 2 - h * h), drop: h, lower: (d) => lower.surface(d) };
    }
    const { rho, height } = jointCircle(lower.radius, upper.radius);
    return { rho, drop: height, lower: (d) => lower.surface(d) };
  }

  context(ballIndex: number, data: Pick<DecoData, 'color' | 'q' | 's' | 'flip' | 'item'>): BuildContext {
    const ball = this.balls[ballIndex];
    const q = new THREE.Quaternion().fromArray(data.q);
    const world = new THREE.Vector3();
    const toBall = (d: THREE.Vector3) => {
      world.copy(d);
      if (data.flip) world.x *= -1;
      return world.applyQuaternion(q);
    };
    const neck = itemById.get(data.item)?.placement === 'neck' ? this.neckShape(ballIndex) : demoContext('').neck;
    return {
      color: data.color,
      size: data.s / ball.radius,
      surface: (d) => ball.surface(toBall(d)) / data.s,
      neck: { ...neck, lower: (d) => neck.lower(toBall(d)) },
    };
  }

  decorate(ballIndex: number, data: DecoData): Deco {
    const deco = new Deco(data, this.context(ballIndex, data));
    this.balls[ballIndex].decos.push(deco);
    this.balls[ballIndex].mount.add(deco.outer);
    return deco;
  }

  undecorate(deco: Deco): void {
    for (const b of this.balls) {
      const i = b.decos.indexOf(deco);
      if (i >= 0) b.decos.splice(i, 1);
    }
    deco.dispose();
  }

  faceDir(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(Math.sin(this.facing), 0, Math.cos(this.facing));
  }

  facingQuaternion(): THREE.Quaternion {
    return new THREE.Quaternion().setFromAxisAngle(Y, this.facing);
  }

  toData(): StackData {
    const round = (n: number) => Math.round(n * 1e4) / 1e4;
    return {
      id: this.id,
      x: round(this.x),
      z: round(this.z),
      facing: round(this.facing),
      name: this.name,
      awake: this.awake,
      balls: this.balls.map((b) => ({
        r: round(b.radius),
        v: b.variant,
        q: b.mesh.quaternion.toArray().map(round) as BallData['q'],
        decos: b.decos.map((d) => ({ ...d.data })),
      })),
    };
  }

  static fromData(d: StackData): Stack {
    const s = new Stack(d.x, d.z);
    s.id = d.id;
    s.facing = d.facing;
    s.name = d.name;
    s.awake = d.awake;
    d.balls.forEach((bd) => {
      const b = new Ball(bd.r, bd.v);
      b.mesh.quaternion.fromArray(bd.q).normalize();
      s.balls.push(b);
    });
    s.layout();
    d.balls.forEach((bd, i) => bd.decos.forEach((deco) => s.decorate(i, { ...deco })));
    return s;
  }

  dispose(): void {
    this.balls.forEach((b) => b.dispose());
    this.root.removeFromParent();
  }
}
