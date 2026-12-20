import { describe, expect, it } from 'vitest';
import { ODENSE } from './geo.js';
import { zoneAt, zonePhase, type ZoneShrink } from './zone.js';

const t0 = Date.parse('2026-12-20T20:00:00Z');
const min = 60_000;
const zone = { center: ODENSE, radiusM: 1000 };
const shrink: ZoneShrink = {
  target: { center: { lat: ODENSE.lat + 0.002, lng: ODENSE.lng }, radiusM: 400 },
  announcedAt: new Date(t0).toISOString(),
  startsAt: new Date(t0 + 10 * min).toISOString(),
  endsAt: new Date(t0 + 20 * min).toISOString(),
  started: false,
};

describe('zone shrink', () => {
  it('keeps the old zone until the shrink starts', () => {
    expect(zoneAt(zone, shrink, t0 + 5 * min)).toEqual(zone);
    expect(zonePhase(shrink, t0 + 5 * min)).toEqual({ phase: 'announced', msLeft: 5 * min });
  });

  it('closes in linearly, centre and radius together', () => {
    const half = zoneAt(zone, shrink, t0 + 15 * min);
    expect(half.radiusM).toBeCloseTo(700);
    expect(half.center.lat).toBeCloseTo(ODENSE.lat + 0.001);
    expect(zonePhase(shrink, t0 + 15 * min)).toEqual({ phase: 'shrinking', msLeft: 5 * min });
  });

  it('ends at the target', () => {
    expect(zoneAt(zone, shrink, t0 + 25 * min)).toEqual(shrink.target);
    expect(zonePhase(shrink, t0 + 25 * min)).toEqual({ phase: 'stable' });
  });

  it('jumps straight to the target when the shrink takes no time', () => {
    const instant = { ...shrink, endsAt: shrink.startsAt };
    expect(zoneAt(zone, instant, t0 + 10 * min + 1)).toEqual(shrink.target);
    expect(zoneAt(zone, null, t0)).toEqual(zone);
  });
});
