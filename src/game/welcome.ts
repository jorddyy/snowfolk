import * as THREE from 'three';
import type { FieldData } from '../storage';
import { itemById } from './items';
import { mirrored, onPositiveSide, placeOnBall, type Tool } from './placing';
import { Ball, Stack } from './stack';

/** The snowman that greets first-time visitors, built with the same rules as yours. */
export function welcomeField(): FieldData {
  const s = new Stack(2.5, -5.2);
  s.name = 'Pip';
  s.facing = -0.12;
  s.awake = true;
  [0.78, 0.56, 0.41].forEach((r, i) => s.balls.push(new Ball(r, i)));
  s.layout();
  const put = (id: string, ball: number, side: number, up: number, color?: string, pair = false) => {
    const def = itemById.get(id)!;
    const tool: Tool = { def, color: color ?? def.colors?.[0] ?? '#fff', roll: 0, size: 1 };
    const a = s.facing + side;
    const dir = new THREE.Vector3(Math.sin(a) * Math.cos(up), Math.sin(up), Math.cos(a) * Math.cos(up));
    s.decorate(ball, placeOnBall(s, tool, ball, dir, !onPositiveSide(s, dir)));
    const other = pair ? mirrored(s, dir) : null;
    if (other) s.decorate(ball, placeOnBall(s, tool, ball, other, !onPositiveSide(s, other)));
  };
  put('bright-eye', 2, 0.34, 0.22, undefined, true);
  put('carrot', 2, 0, 0.0);
  put('smile', 2, 0, -0.34);
  put('cheek', 2, 0.6, -0.14, undefined, true);
  put('top-hat', 2, 0.5, 1.0, '#c8402f');
  put('scarf', 1, 0, 0.9, '#c8402f');
  put('coat-button', 1, 0, 0.12, '#23242f');
  put('coat-button', 1, 0, -0.28, '#23242f');
  put('mitten', 1, 1.5, 0.22, '#2f7f79', true);
  const field: FieldData = {
    stacks: [s.toData()],
    ground: [{ item: 'penguin', color: '#e2a93b', x: 3.9, z: -4.5, yaw: -0.25, s: 1 }],
  };
  s.dispose();
  return field;
}
