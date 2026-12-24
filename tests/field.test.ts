import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { demoContext, itemById, ITEMS } from '../src/game/items';
import { Life, type WakeEvent } from '../src/game/life';
import { adjusted, mirrored, placeOnBall, rollOf, sizeOf, type Tool } from '../src/game/placing';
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
  it('knows how far an item was turned, so moving it keeps the turn', () => {
    const s = snowman();
    s.facing = 0.4;
    for (const def of ITEMS) {
      if (def.on === 'ground' || def.placement === 'wrap') continue;
      for (const flip of [false, true]) {
        for (const dir of [new THREE.Vector3(0.3, 0.2, 0.9), new THREE.Vector3(-0.5, 0.75, 0.4)]) {
          const data = placeOnBall(s, { def, color: '#fff', roll: 0.7, size: 1.2 }, 1, dir.clone().normalize(), flip);
          expect(rollOf(s, 1, data), `${def.id} ${flip}`).toBeCloseTo(0.7, 4);
        }
      }
    }
  });
  it('mirrors around the nose when there is one', () => {
    const s = snowman();
    s.facing = 0;
    const at = (a: number) => new THREE.Vector3(Math.sin(a), 0, Math.cos(a));
    const def = itemById.get('carrot')!;
    const top = s.balls.length - 1;
    s.decorate(top, placeOnBall(s, { def, color: '#fff', roll: 0, size: 1 }, top, at(0.25)));
    expect(mirrored(s, at(0.6))!.distanceTo(at(-0.1))).toBeLessThan(1e-6);
  });
});

describe('saving', () => {
  it('survives a round trip', () => {
    const field = welcomeField();
    // Balls start at a random angle, whose rounded values can shift by 0.0001 when loaded. These are exact.
    const turns: [number, number, number, number][] = [[0.5, 0.5, 0.5, 0.5], [0.6, 0, 0.8, 0], [0, 0.28, 0, 0.96]];
    field.stacks[0].balls.forEach((b, i) => (b.q = turns[i]));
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

describe('life', () => {
  afterEach(() => vi.restoreAllMocks());
  it('fires wake events in order and settles to calm idle motion', () => {
    // Snowmen wave by themselves after 9 to 19 seconds; this makes it 14, after the test is over.
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const s = snowman();
    const events: WakeEvent[] = [];
    const life = new Life(s, (e) => {
      events.push(e);
      if (e === 'land') s.awake = true;
    });
    life.wake();
    expect(life.activeMotion).toBe(true);
    for (let t = 0; t < 11; t += 0.05) {
      life.update(0.05, { time: t, beat: (t * 2) % 1, beatIndex: Math.floor(t * 2), gaze: null });
    }
    expect(events).toEqual(['gather', 'burst', 'land', 'hello', 'done']);
    expect(life.waking).toBe(false);
    expect(life.activeMotion).toBe(false);
    life.hop();
    expect(life.activeMotion).toBe(true);
    s.dispose();
  });
  it('asks for new shadows when an idle head turns, and stops once they are drawn', () => {
    const s = snowman();
    s.awake = true;
    const life = new Life(s, () => {});
    const look = (gaze: THREE.Vector3 | null) => {
      for (let t = 0; t < 3; t += 0.05) life.update(0.05, { time: t, beat: 0, beatIndex: 0, gaze });
    };
    look(null);
    expect(life.activeMotion).toBe(false);
    look(new THREE.Vector3(s.x + 5, 1, s.z + 5));
    expect(life.activeMotion).toBe(true);
    life.shadowsDrawn();
    expect(life.activeMotion).toBe(false);
    s.dispose();
  });
});

describe('adjusting a placed item with buttons', () => {
  const near = (a: number[], b: number[]) => a.forEach((n, i) => expect(n).toBeCloseTo(b[i], 4));
  for (const def of ITEMS.filter((i) => i.on !== 'ground')) {
    it(`${def.id} turns and resizes without moving away`, () => {
      const s = snowman();
      const dir = new THREE.Vector3(0.35, 0.3, 0.9).normalize();
      for (const flip of def.pair ? [false, true] : [false]) {
        const tool: Tool = { def, color: '#c8402f', roll: 0.3, size: 1.1 };
        const index = def.placement === 'hat' ? 2 : 1;
        const start = placeOnBall(s, tool, index, dir, flip);
        const same = adjusted(s, index, start, 0, 1);
        near(same.p, start.p);
        expect(new THREE.Quaternion().fromArray(same.q).angleTo(new THREE.Quaternion().fromArray(start.q))).toBeLessThan(1e-3);
        expect(same.s).toBeCloseTo(start.s, 5);
        expect(same.flip).toBe(start.flip);
        const turned = adjusted(s, index, start, 0.25, 1);
        expect(rollOf(s, index, turned)).toBeCloseTo(0.55, 3);
        if (def.placement === 'neck' || def.placement === 'wrap') continue;
        expect(sizeOf(s, index, adjusted(s, index, start, 0, 1.2))).toBeCloseTo(1.32, 4);
        expect(sizeOf(s, index, adjusted(s, index, start, 0, 9))).toBeCloseTo(1.7, 4);
      }
    });
  }
});
