import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { demoContext, ITEMS } from '../src/game/items';
import { mirrored, placeOnBall, type Tool } from '../src/game/placing';
import { Ball, Stack } from '../src/game/stack';
import { welcomeField } from '../src/game/welcome';
import { cleanField, cleanSettings, DEFAULT_SETTINGS } from '../src/storage';

const snowman = () => {
  const s = new Stack(1, 2);
  [0.8, 0.55, 0.4].forEach((r, i) => s.add(new Ball(r, i)));
  return s;
};

describe('items', () => {
  for (const def of ITEMS) {
    it(`${def.id} builds a sound shape in every colour`, () => {
      for (const color of def.colors ?? ['#ffffff']) {
        let points = 0;
        def.build(demoContext(color)).traverse((o) => {
          if (!(o instanceof THREE.Mesh)) return;
          const p = o.geometry.attributes.position.array as Float32Array;
          points += p.length;
          expect(p.every(Number.isFinite)).toBe(true);
        });
        expect(points).toBeGreaterThan(0);
      }
    });
    it(`${def.id} fits every ball of a snowman`, () => {
      if (def.on === 'ground') return;
      const s = snowman();
      const tool: Tool = { def, color: '#c8402f', roll: 0.4, size: 1.2 };
      s.balls.forEach((_, i) => {
        for (const dir of [new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0.2, 0.3), new THREE.Vector3(0, 1, 0)]) {
          const d = s.decorate(i, placeOnBall(s, tool, i, dir));
          expect([...d.data.p, ...d.data.q, d.data.s].every(Number.isFinite)).toBe(true);
          expect(new THREE.Quaternion().fromArray(d.data.q).length()).toBeCloseTo(1, 4);
        }
      });
    });
  }
  it('mirrors across the front of the snowman', () => {
    const s = snowman();
    s.facing = 0.8;
    const dir = new THREE.Vector3(0.4, 0.3, 0.9).normalize();
    const back = mirrored(s, mirrored(s, dir)!)!;
    expect(back.distanceTo(dir)).toBeLessThan(1e-9);
    expect(mirrored(s, s.faceDir())).toBeNull();
  });
});

describe('saving', () => {
  it('survives a round trip', () => {
    const field = welcomeField();
    const clean = cleanField(JSON.parse(JSON.stringify(field)));
    expect(clean).toEqual(field);
    expect(Stack.fromData(clean.stacks[0]).toData()).toEqual(field.stacks[0]);
  });
  it('shrugs off damaged data', () => {
    for (const bad of [null, 5, 'x', [], { stacks: 3 }, { stacks: [null, {}, { x: 0, z: 0, balls: [{ r: 'big' }] }], ground: [{ item: 'dragon', x: 0, z: 0 }] }]) {
      expect(cleanField(bad)).toEqual({ stacks: [], ground: [] });
    }
    expect(cleanSettings({ time: 9, graphics: 'ultra' })).toEqual({ ...DEFAULT_SETTINGS, time: 1 });
  });
});
