import { describe, expect, it } from 'vitest';
import { QualityGovernor } from '../src/core/quality';

const noTimer = { getExtension: () => null } as unknown as WebGL2RenderingContext;
/** Plays for a while on an imaginary machine whose frame time depends on the level. */
function play(start: number, frame: (level: number) => number, seconds = 90) {
  const seen: number[] = [];
  const g = new QualityGovernor(noTimer, 'auto', start, (l) => seen.push(l));
  for (let t = 0; t < seconds; ) {
    const dt = frame(g.level);
    g.tick(dt);
    t += dt;
  }
  return { level: g.level, changes: seen.length };
}

describe('automatic quality', () => {
  it('settles on the richest level that runs smoothly', () => {
    const r = play(3, (l) => (l <= 1 ? 1 / 60 : 1 / 30));
    expect(r.level).toBe(1);
    expect(r.changes).toBeLessThan(6);
  });
  it('climbs on a fast machine', () => {
    expect(play(2, () => 1 / 60).level).toBe(5);
  });
  it('keeps the nicer picture when the browser itself limits the speed', () => {
    const r = play(3, () => 1 / 30);
    expect(r.level).toBe(2);
    expect(r.changes).toBeLessThan(5);
  });
  it('leaves a chosen setting alone', () => {
    const g = new QualityGovernor(noTimer, 'fast', 4, () => {});
    for (let i = 0; i < 500; i++) g.tick(0.05);
    expect(g.level).toBe(1);
  });
});
