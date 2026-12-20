import type { Circle, Hazard, Hotspot, LatLng, ZoneShrink } from '@thirsty/core';

export interface Position {
  lat: number;
  lng: number;
  accuracyM: number | null;
  battery: number | null;
  source: 'browser' | 'owntracks';
  seenAt: string;
}

export interface GameHotspot {
  id: number;
  name: string;
  lat: number;
  lng: number;
  radiusM: number;
  supplies: number;
  /** Airdrop wave (gamemaster only). */
  wave?: number;
  /** Whether this player has searched it since the last airdrop (player only). */
  searched?: boolean;
}

export type GameStatus = 'setup' | 'running' | 'finished';

/**
 * News in a game. "fallen" is the full-screen announcement (who fell, how many remain); the rest
 * are news lines, to everyone or (tributeId) to one tribute.
 */
export interface GameEvent {
  id: number;
  kind: 'fallen' | 'airdrop' | 'sponsor' | 'hazard' | 'zone' | 'damage';
  tributeId: number | null;
  message: string | null;
  fallen: string[];
  remaining: number | null;
  total: number | null;
  createdAt: string;
}

export type FallenEvent = GameEvent & { kind: 'fallen'; remaining: number; total: number };

/** A game as the gamemaster and /live see it. */
export interface GameState {
  id: number;
  name: string;
  status: GameStatus;
  /** The zone before the current shrink; see zoneAt for the zone now. */
  zone: Circle;
  zoneShrink: ZoneShrink | null;
  cornucopia: LatLng;
  startedAt: string | null;
  finishedAt: string | null;
  hotspots: GameHotspot[];
  hazards: Hazard[];
  tributes: {
    id: number;
    userId: number;
    name: string;
    username: string;
    hp: number;
    maxHp: number;
    alive: boolean;
    diedAt: string | null;
    /** Players and /live only learn of a death once it's announced. */
    deathAnnounced: boolean;
    items: string[];
    pendingItem: string | null;
    hasTracking: boolean;
    position: Position | null;
  }[];
  latestFallen: FallenEvent | null;
  /** Newest first, private ones included. */
  news: GameEvent[];
}

export interface GameSummary {
  id: number;
  name: string;
  status: GameStatus;
  createdAt: string;
  tributeCount: number;
}

export interface Arena {
  id: number;
  name: string;
  zone: Circle;
  cornucopia: LatLng;
  hotspots: Hotspot[];
  updatedAt: string;
}

export interface ArenaSummary {
  id: number;
  name: string;
  hotspotCount: number;
  updatedAt: string;
}

export interface UserAccount {
  id: number;
  username: string;
  displayName: string;
  status: 'pending' | 'active';
  createdAt: string;
}

/** A player's own view of their game. */
export interface MyGame {
  game: {
    id: number;
    name: string;
    status: GameStatus;
    zone: Circle;
    zoneShrink: ZoneShrink | null;
    cornucopia: LatLng;
    hotspots: GameHotspot[];
    hazards: Hazard[];
    /** Tributes in the game, and how many haven't been announced as fallen. */
    total: number;
    remaining: number;
    latestFallen: FallenEvent | null;
    /** Newest first: public news and the player's own. */
    news: GameEvent[];
  } | null;
  me?: {
    id: number;
    hp: number;
    maxHp: number;
    alive: boolean;
    items: string[];
    pendingItem: string | null;
    position: Position | null;
  };
}
