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

/** Whether `inner` lies completely inside `outer` (a shrunken zone must fit in the old one). */
export function circleWithin(inner: Circle, outer: Circle): boolean {
  return distanceM(inner.center, outer.center) + inner.radiusM <= outer.radiusM + 0.5;
}

/** Odense city centre (Flakhaven), where new arenas start. */
export const ODENSE: LatLng = { lat: 55.3959, lng: 10.3883 };
