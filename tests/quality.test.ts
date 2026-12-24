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
  it('recovers after something else slowed the computer down for a while', () => {
    let clock = 0;
    const g = new QualityGovernor(noTimer, 'auto', 5, () => {});
    while (clock < 900) {
      // 25 slow seconds, twice, in which only the lightest picture keeps up
      const busy = (clock > 20 && clock < 45) || (clock > 100 && clock < 125);
      const dt = busy && g.level > 0 ? 1 / 24 : 1 / 60;
      g.tick(dt);
      clock += dt;
    }
    expect(g.level).toBeGreaterThanOrEqual(3);
  });
  it('leaves a chosen setting alone', () => {
    const g = new QualityGovernor(noTimer, 'fast', 4, () => {});
    for (let i = 0; i < 500; i++) g.tick(0.05);
    expect(g.level).toBe(1);
  });
  it('handles null GPU queries safely during context loss', () => {
    const lostGl = {
      getExtension: () => ({ TIME_ELAPSED_EXT: 1, GPU_DISJOINT_EXT: 2 }),
      createQuery: () => null,
    } as unknown as WebGL2RenderingContext;
    const g = new QualityGovernor(lostGl, 'auto', 2, () => {});
    let drew = false;
    g.measure(() => {
      drew = true;
    });
    expect(drew).toBe(true);
  });
});
