import * as THREE from 'three';
import { clamp } from '../core/math';
import { type ItemDef, itemById } from './items';
import type { DecoData, Stack } from './stack';

export interface Tool {
  def: ItemDef;
  color: string;
  /** Turn around the item's own axis, in radians. */
  roll: number;
  /** 1 is the normal size. */
  size: number;
  /** Moving something that is already there: never adds a mirrored copy. */
  single?: boolean;
}

const Y = new THREE.Vector3(0, 1, 0);

function frame(z: THREE.Vector3, up: THREE.Vector3): THREE.Quaternion {
  const x = new THREE.Vector3().crossVectors(up, z).normalize();
  const y = new THREE.Vector3().crossVectors(z, x);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
}
const spin = (axis: THREE.Vector3, angle: number) => new THREE.Quaternion().setFromAxisAngle(axis, angle);
const Z = new THREE.Vector3(0, 0, 1);

/** Which ball an item ends up on when you point at ball `index` in direction `dir`. */
export function homeBall(stack: Stack, tool: Tool, index: number, dir: THREE.Vector3): number {
  const last = stack.balls.length - 1;
  if (tool.def.placement === 'hat') return last;
  if (tool.def.placement === 'neck') {
    const lower = dir.y > 0 || index === 0 ? index : index - 1;
    return clamp(lower, 0, Math.max(0, last - 1));
  }
  return index;
}

/** Position, rotation and size of an item, in the frame of the ball it belongs to. */
export function placeOnBall(stack: Stack, tool: Tool, index: number, dirIn: THREE.Vector3, flip = false): DecoData {
  const ball = stack.balls[index];
  const R = ball.radius;
  const dir = dirIn.clone().normalize();
  const facing = stack.faceDir();
  const roll = flip ? -tool.roll : tool.roll;
  const p = new THREE.Vector3();
  let q: THREE.Quaternion;
  let s: number;
  const upFor = (z: THREE.Vector3) => (Math.abs(z.y) > 0.94 ? facing.clone().multiplyScalar(-Math.sign(z.y)) : Y);

  switch (tool.def.placement) {
    case 'surface': {
      s = ((0.3 + 0.5 * R) / 0.55) * tool.size;
      p.copy(dir).multiplyScalar(ball.surface(dir));
      if (tool.def.role === 'friend' || tool.def.id === 'lantern') {
        // Birds and lanterns stay upright wherever they are.
        const flat = new THREE.Vector3(dir.x, 0, dir.z);
        const z = flat.length() > 0.45 && tool.def.role !== 'friend' ? flat.normalize() : facing.clone();
        q = frame(z, Y).multiply(spin(Y, roll));
        s *= tool.def.role === 'friend' ? 1.15 : 1;
      } else {
        q = frame(dir, upFor(dir)).multiply(spin(Z, roll));
      }
      break;
    }
    case 'centre':
      s = R * tool.size;
      q = frame(dir, upFor(dir)).multiply(spin(Z, roll));
      break;
    case 'hat': {
      s = R * tool.size;
      // Pointing further from the crown tips the hat at a jaunty angle.
      const angle = Math.acos(clamp(dir.y, -1, 1));
      const tilt = clamp((angle - 0.42) * 0.5, 0, 0.55);
      const side = new THREE.Vector3(dir.x, 0, dir.z);
      const y = side.lengthSq() > 1e-4 ? Y.clone().multiplyScalar(Math.cos(tilt)).addScaledVector(side.normalize(), Math.sin(tilt)) : Y.clone();
      const z = facing.clone().addScaledVector(y, -facing.dot(y)).normalize();
      q = frame(z, y).multiply(spin(Y, roll));
      // Smaller hats sit higher, larger ones slide down.
      const rim = Math.min(0.98, 0.6 * tool.size);
      p.copy(y).multiplyScalar(R * (Math.sqrt(1 - rim * rim) - 0.8 * tool.size));
      break;
    }
    case 'neck': {
      s = 1;
      q = stack.facingQuaternion().multiply(spin(Y, roll));
      p.set(0, stack.neckShape(index).drop * (stack.balls[index + 1] ? 1 : -1), 0);
      break;
    }
    default:
      s = R;
      q = stack.facingQuaternion().multiply(spin(Y, roll));
  }
  return {
    item: tool.def.id,
    color: tool.color,
    p: p.toArray() as DecoData['p'],
    q: q.toArray() as DecoData['q'],
    s,
    ...(flip ? { flip: true } : {}),
  };
}

/** The direction an item was placed in, seen from the middle of its ball. */
function dirOf(data: DecoData): THREE.Vector3 {
  const def = itemById.get(data.item)!;
  const q = new THREE.Quaternion().fromArray(data.q);
  const dir = new THREE.Vector3();
  if (def.placement === 'surface') dir.fromArray(data.p);
  else if (def.placement === 'hat') {
    const up = Y.clone().applyQuaternion(q);
    const tilt = Math.acos(clamp(up.y, -1, 1));
    if (tilt < 1e-3) dir.copy(Y);
    else dir.set(up.x, 0, up.z).normalize().multiplyScalar(Math.sin(tilt * 2 + 0.42)).addScaledVector(Y, Math.cos(tilt * 2 + 0.42));
  } else dir.copy(Z).applyQuaternion(q);
  return dir;
}

/** The turn an item was given when it was placed: the reverse of placeOnBall. */
export function rollOf(stack: Stack, index: number, data: DecoData): number {
  const def = itemById.get(data.item)!;
  const q = new THREE.Quaternion().fromArray(data.q);
  const dir = dirOf(data);
  const plain = placeOnBall(stack, { def, color: data.color, roll: 0, size: 1 }, index, dir);
  const turn = new THREE.Quaternion().fromArray(plain.q).invert().multiply(q);
  const roll = 2 * Math.atan2(Math.abs(turn.y) > Math.abs(turn.z) ? turn.y : turn.z, turn.w);
  return data.flip ? -roll : roll;
}

/** The tool size an item was placed with. */
export function sizeOf(stack: Stack, index: number, data: DecoData): number {
  const def = itemById.get(data.item)!;
  const R = stack.balls[index].radius;
  if (def.placement === 'surface') return data.s / ((0.3 + 0.5 * R) / 0.55) / (def.role === 'friend' ? 1.15 : 1);
  return def.placement === 'centre' || def.placement === 'hat' ? data.s / R : 1;
}

export const clampSize = (size: number) => clamp(size, 0.6, 1.7);

/** The same item in the same spot, turned by `turn` radians and `grow` times as big. */
export function adjusted(stack: Stack, index: number, data: DecoData, turn: number, grow: number): DecoData {
  const tool: Tool = {
    def: itemById.get(data.item)!,
    color: data.color,
    roll: rollOf(stack, index, data) + turn,
    size: clampSize(sizeOf(stack, index, data) * grow),
  };
  return placeOnBall(stack, tool, index, dirOf(data), data.flip);
}

/** Where the middle of the face is: at the nose if there is one, otherwise straight ahead. */
export function frontAngle(stack: Stack): number {
  for (const ball of [...stack.balls].reverse()) {
    const nose = ball.decos.find((d) => d.def.role === 'nose');
    if (!nose) continue;
    const [x, , z] = nose.data.p;
    const angle = Math.atan2(x, z);
    if (Math.hypot(x, z) > 0.3 * ball.radius && Math.cos(angle - stack.facing) > 0.3) return angle;
  }
  return stack.facing;
}

/** The same direction on the other half of the snowman, or null when it lies on the middle line. */
export function mirrored(stack: Stack, dir: THREE.Vector3): THREE.Vector3 | null {
  const front = frontAngle(stack);
  const side = new THREE.Vector3(Math.cos(front), 0, -Math.sin(front));
  const across = dir.dot(side);
  if (Math.abs(across) < 0.09) return null;
  return dir.clone().addScaledVector(side, -2 * across);
}

/** True when a direction is on the snowman's left half, seen from the front as the right side. */
export const onPositiveSide = (stack: Stack, dir: THREE.Vector3) => {
  const front = frontAngle(stack);
  return dir.x * Math.cos(front) - dir.z * Math.sin(front) >= 0;
};
