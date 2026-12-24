import { describe, expect, it } from 'vitest';
import { fitAspect } from '../src/core/camera';

describe('narrow screens', () => {
  it('leaves the view on a laptop alone', () => {
    for (const aspect of [1.2, 1.6, 16 / 9, 2.2]) expect(fitAspect(aspect)).toEqual({ lens: 1, distance: 1 });
  });
  it('shows more of the field on a phone held upright, within reason', () => {
    const phone = fitAspect(360 / 780);
    expect(phone.lens * phone.distance).toBeGreaterThan(1.4);
    expect(phone.lens).toBeLessThan(1.6);
    expect(phone.distance).toBeLessThan(1.3);
  });
});
