import { describe, expect, it } from 'vitest';
import { AIRDROP_RADIUS_M, atPlace } from './airdrop.js';
import { ODENSE } from './geo.js';

describe('being at a place', () => {
  const north = (m: number, accuracyM: number | null = null) => ({
    lat: ODENSE.lat + m / 111_195,
    lng: ODENSE.lng,
    accuracyM,
  });
  it('needs a tribute within 6 m of an airdrop, with a little slack for GPS', () => {
    const drop = { ...ODENSE, radiusM: AIRDROP_RADIUS_M, kind: 'airdrop' as const };
    expect(atPlace(north(5), drop)).toBe(true);
    expect(atPlace(north(8), drop)).toBe(false);
    expect(atPlace(north(8, 5), drop)).toBe(true);
    // Never more than 10 m of slack, however bad the GPS.
    expect(atPlace(north(17, 50), drop)).toBe(false);
  });
  it('allows more slack in bars', () => {
    const bar = { ...ODENSE, radiusM: 40, kind: 'bar' as const };
    expect(atPlace(north(65, 50), bar)).toBe(true);
    expect(atPlace(north(75, 50), bar)).toBe(false);
  });
});
