import type { Circle, Hotspot, LatLng } from '@thirsty/core';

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
}

export type GameStatus = 'setup' | 'running' | 'finished';

/** An announcement the gamemaster played: who fell since the last one, and how many remain. */
export interface GameEvent {
  id: number;
  kind: 'fallen';
  fallen: string[];
  remaining: number;
  total: number;
  createdAt: string;
}

/** A game as the gamemaster and /live see it. */
export interface GameState {
  id: number;
  name: string;
  status: GameStatus;
  zone: Circle;
  cornucopia: LatLng;
  startedAt: string | null;
  finishedAt: string | null;
  hotspots: GameHotspot[];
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
    hasTracking: boolean;
    position: Position | null;
  }[];
  latestEvent: GameEvent | null;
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
    cornucopia: LatLng;
    hotspots: GameHotspot[];
    /** Tributes in the game, and how many haven't been announced as fallen. */
    total: number;
    remaining: number;
    latestEvent: GameEvent | null;
  } | null;
  me?: {
    id: number;
    hp: number;
    maxHp: number;
    alive: boolean;
    items: string[];
    position: Position | null;
  };
}
