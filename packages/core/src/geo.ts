/** A point on the map, in degrees. */
export interface LatLng {
  lat: number;
  lng: number;
}

/** A circular area: the arena's play zone, a hazard, a bar's check-in radius. */
export interface Circle {
  center: LatLng;
  /** Metres. */
  radiusM: number;
}

const EARTH_RADIUS_M = 6_371_000;
const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance in metres (haversine). Plenty accurate at city scale. */
export function distanceM(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function insideCircle(point: LatLng, circle: Circle): boolean {
  return distanceM(point, circle.center) <= circle.radiusM;
}

/**
 * Whether the zone can shrink to `target`: it must be smaller, with its centre inside the current
 * zone. It may stick out over the current edge.
 */
export function canShrinkTo(target: Circle, zone: Circle): boolean {
  return target.radiusM < zone.radiusM && insideCircle(target.center, zone);
}

/** Odense city centre (Flakhaven), where new arenas start. */
export const ODENSE: LatLng = { lat: 55.3959, lng: 10.3883 };
