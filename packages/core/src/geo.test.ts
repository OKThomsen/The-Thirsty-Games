import { describe, expect, it } from 'vitest';
import { circleWithin, distanceM, insideCircle, ODENSE } from './geo.js';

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

  it('checks that a shrunken zone fits inside the old one', () => {
    const outer = { center: ODENSE, radiusM: 1000 };
    expect(circleWithin({ center: ODENSE, radiusM: 400 }, outer)).toBe(true);
    const shifted = { center: { lat: ODENSE.lat + 0.007, lng: ODENSE.lng }, radiusM: 400 };
    expect(circleWithin(shifted, outer)).toBe(false);
  });
});
