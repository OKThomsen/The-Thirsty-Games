import type { Circle, LatLng } from './geo.js';
import type { Districts } from './districts.js';
import type { LootChances } from './loot.js';

/**
 * What a hotspot is: a bar, or a point of interest, where a tribute must take a photo before they
 * can pick up the items lying there.
 */
export type HotspotKind = 'bar' | 'poi';

export const DEFAULT_POI_TASK = 'Take a photo here.';

/** A place on the arena map where tributes collect supplies: a bar or a point of interest. */
export interface Hotspot {
  /** Left out: a bar. */
  kind?: HotspotKind;
  name: string;
  position: LatLng;
  /** How close (metres) a tribute must be to count as being at the bar. */
  radiusM: number;
  /**
   * Items lying here when a game starts; RANDOM_ITEM entries are rolled then. Left out:
   * STARTING_STOCK random items.
   */
  stock?: string[];
  /** Points of interest: what the photo should show, e.g. "A selfie with the statue". */
  task?: string;
}

/** An arena as the gamemaster designs it; a game takes a copy when it is created. */
export interface ArenaLayout {
  zone: Circle;
  cornucopia: LatLng;
  hotspots: Hotspot[];
  /** How likely each item is in random loot, for bars and points of interest. Left out: defaults. */
  loot?: LootChances | null;
  /** The arena cut into named parts; left out: none. */
  districts?: Districts | null;
}

export const DEFAULT_HOTSPOT_RADIUS_M = 40;
export const MIN_ZONE_RADIUS_M = 50;
