import type { HotspotKind } from './arena.js';
import { distanceM, type LatLng } from './geo.js';

/** A place in a running game: the arena's bars and points of interest, or an airdrop. */
export type PlaceKind = HotspotKind | 'airdrop';

/** An airdrop opens to a photo taken this close to it. */
export const AIRDROP_RADIUS_M = 6;
/** Once empty, it stays on the map this long. */
export const AIRDROP_GONE_MS = 2 * 60 * 1000;
/** Minutes until it lands, and how many random items it holds, unless the gamemaster changes them. */
export const AIRDROP_DELAY_MIN = 5;
export const MAX_AIRDROP_DELAY_MIN = 60;
export const AIRDROP_ITEMS = 5;
export const MAX_AIRDROP_ITEMS = 20;

/**
 * How much of a phone's reported inaccuracy counts on top of a place's radius: GPS inside bars is
 * poor; airdrops lie outdoors, and are small.
 */
const ACCURACY_ALLOWANCE_M: Record<PlaceKind, number> = { bar: 30, poi: 30, airdrop: 10 };

/** Whether a position is at a place. */
export const atPlace = (
  spot: LatLng & { accuracyM?: number | null },
  place: LatLng & { radiusM: number; kind: PlaceKind },
): boolean =>
  distanceM(spot, place) <=
  place.radiusM + Math.min(spot.accuracyM ?? 0, ACCURACY_ALLOWANCE_M[place.kind]);
