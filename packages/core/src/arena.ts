import type { Circle, LatLng } from './geo.js';

/** A bar on the arena map, where tributes collect supplies. */
export interface Hotspot {
  name: string;
  position: LatLng;
  /** How close (metres) a tribute must be to count as being at the bar. */
  radiusM: number;
  /**
   * Items lying here when a game starts; RANDOM_ITEM entries are rolled then. Left out:
   * STARTING_STOCK random items.
   */
  stock?: string[];
}

/** An arena as the gamemaster designs it; a game takes a copy when it is created. */
export interface ArenaLayout {
  zone: Circle;
  cornucopia: LatLng;
  hotspots: Hotspot[];
}

export const DEFAULT_HOTSPOT_RADIUS_M = 40;
export const MIN_ZONE_RADIUS_M = 50;
