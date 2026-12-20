import type { Circle } from './geo.js';

/**
 * A zone shrink the gamemaster has announced: from `startsAt` the zone closes in linearly until it
 * reaches `target` at `endsAt`. Before `startsAt`, players see where it will end up.
 */
export interface ZoneShrink {
  target: Circle;
  /** ISO times. */
  announcedAt: string;
  startsAt: string;
  endsAt: string;
  /** Whether the "closing now" news has gone out. */
  started: boolean;
}

export type ZonePhase =
  | { phase: 'stable' }
  | { phase: 'announced'; msLeft: number }
  | { phase: 'shrinking'; msLeft: number };

/** The zone as it is at `now`: the old zone, part of the way to the target, or the target. */
export function zoneAt(zone: Circle, shrink: ZoneShrink | null, now: number): Circle {
  if (!shrink) return zone;
  const start = Date.parse(shrink.startsAt);
  const end = Date.parse(shrink.endsAt);
  if (now <= start) return zone;
  if (now >= end || end <= start) return shrink.target;
  const t = (now - start) / (end - start);
  const lerp = (a: number, b: number) => a + (b - a) * t;
  return {
    center: {
      lat: lerp(zone.center.lat, shrink.target.center.lat),
      lng: lerp(zone.center.lng, shrink.target.center.lng),
    },
    radiusM: lerp(zone.radiusM, shrink.target.radiusM),
  };
}

export function zonePhase(shrink: ZoneShrink | null, now: number): ZonePhase {
  if (!shrink) return { phase: 'stable' };
  const start = Date.parse(shrink.startsAt);
  const end = Date.parse(shrink.endsAt);
  if (now < start) return { phase: 'announced', msLeft: start - now };
  if (now < end) return { phase: 'shrinking', msLeft: end - now };
  return { phase: 'stable' };
}

/** Limits for announcing a shrink, in minutes. */
export const MAX_SHRINK_DELAY_MIN = 120;
export const MAX_SHRINK_DURATION_MIN = 120;
