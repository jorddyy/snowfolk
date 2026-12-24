import { clamp, lerp } from '../core/math';
import type { Text } from '../i18n';

export const MIN_RADIUS = 0.17;
export const MAX_RADIUS = 1.05;
export const MAX_BALLS = 5;

/** How much a ball's radius grows after rolling `distance` metres over snow of a given freshness (0..1). */
export function growth(radius: number, distance: number, freshness: number): number {
  const slowing = 1 - 0.45 * (radius / MAX_RADIUS);
  const gain = 0.037 * distance * slowing * lerp(0.3, 1, clamp(freshness, 0, 1));
  return Math.min(gain, Math.max(0, MAX_RADIUS - radius));
}

/** Heavier balls roll slower. */
export const topSpeed = (radius: number) => lerp(9.5, 5.5, clamp(radius / MAX_RADIUS, 0, 1));

/** Distance between the centres of two stacked balls; they sink into each other a little. */
export const jointDistance = (lower: number, upper: number) => (lower + upper) * 0.86;

/** Where two stacked balls meet: circle radius, and its height above the lower centre. */
export function jointCircle(lower: number, upper: number): { rho: number; height: number } {
  const d = jointDistance(lower, upper);
  const height = clamp((d * d + lower * lower - upper * upper) / (2 * d), -lower * 0.98, lower * 0.98);
  return { rho: Math.sqrt(Math.max(0.0004, lower * lower - height * height)), height };
}

export type StackVerdict = 'ok' | 'too-big' | 'too-tall';
export function canStack(topRadius: number, newRadius: number, count: number, adding = 1): StackVerdict {
  if (count + adding > MAX_BALLS) return 'too-tall';
  return newRadius > topRadius * 1.12 ? 'too-big' : 'ok';
}

export function sizeName(r: number): Text {
  if (r < 0.27) return 'Snowball';
  if (r < 0.48) return 'Good head';
  if (r < 0.7) return 'Good middle';
  if (r < MAX_RADIUS - 0.005) return 'Good base';
  return 'As big as it gets';
}
