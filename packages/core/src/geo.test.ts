import { describe, expect, it } from 'vitest';
import { canShrinkTo, distanceM, insideCircle, ODENSE } from './geo.js';

describe('geo', () => {
  it('measures about 1 km per 0.009 degrees of latitude', () => {
    const d = distanceM(ODENSE, { lat: ODENSE.lat + 0.009, lng: ODENSE.lng });
    expect(d).toBeGreaterThan(990);
    expect(d).toBeLessThan(1010);
  });

  it('tells inside from outside a circle', () => {
    const zone = { center: ODENSE, radiusM: 500 };
    expect(insideCircle({ lat: ODENSE.lat + 0.004, lng: ODENSE.lng }, zone)).toBe(true);
    expect(insideCircle({ lat: ODENSE.lat + 0.005, lng: ODENSE.lng }, zone)).toBe(false);
  });

  it('lets a zone shrink to any smaller one centred inside it', () => {
    const zone = { center: ODENSE, radiusM: 1000 };
    const north = (deg: number) => ({ lat: ODENSE.lat + deg, lng: ODENSE.lng });
    expect(canShrinkTo({ center: ODENSE, radiusM: 400 }, zone)).toBe(true);
    // About 780 m away: sticks out over the edge, but its centre is inside.
    expect(canShrinkTo({ center: north(0.007), radiusM: 400 }, zone)).toBe(true);
    // About 1110 m away: centre outside, even though the circles overlap.
    expect(canShrinkTo({ center: north(0.01), radiusM: 400 }, zone)).toBe(false);
    expect(canShrinkTo({ center: ODENSE, radiusM: 1000 }, zone)).toBe(false);
  });
});
