import type {
  Circle,
  Districts,
  Hazard,
  Hotspot,
  LatLng,
  LootChances,
  Recap,
  PlaceKind,
  ZoneShrink,
} from '@thirsty/core';

export interface Position {
  lat: number;
  lng: number;
  accuracyM: number | null;
  battery: number | null;
  source: 'browser' | 'owntracks' | 'test';
  seenAt: string;
}

export interface GameHotspot {
  id: number;
  /** A bar, or a point of interest (take a photo there to unlock its items). */
  kind: PlaceKind;
  /** Airdrops: when it lands; until `landed` it's only a mark on the map. */
  landsAt: string | null;
  landed: boolean;
  /** Points of interest: what the photo should show (players see it only when standing there). */
  task: string | null;
  /** Blown up: "Ruin of …", holds nothing. */
  ruined: boolean;
  name: string;
  lat: number;
  lng: number;
  radiusM: number;
  /** Item keys lying at the bar. */
  stock: string[];
  /**
   * Mines and spycams planted here. The gamemaster gets all (who, when); a player only the mines
   * they planted or scanned and their own spycams (when only).
   */
  mines?: Planted[];
  spycams?: Planted[];
}

/** A mine or spycam at a place. */
export interface Planted {
  /** Gamemaster only. */
  tributeId?: number;
  at: string;
}

/** An airstrike asked for by radio, or on its way. */
export interface Airstrike {
  id: number;
  hotspotId: number;
  /** The tribute whose radio asked for it; null when the gamemaster ordered it. */
  requestedBy: number | null;
  status: 'requested' | 'scheduled';
  damage: number;
  announced: boolean;
  landsAt: string | null;
  createdAt: string;
}

/** A tribute seen on the map without knowing whether they live (tracker, spycam). */
export interface Sighting {
  id: number;
  name: string;
  avatar: string | null;
  position: Position;
}

export type GameStatus = 'setup' | 'running' | 'finished';

/**
 * News in a game. "fallen" is the full-screen announcement (who fell, how many remain); the rest
 * are news lines, to everyone or (tributeId) to one tribute.
 */
export interface GameEvent {
  id: number;
  kind:
    | 'fallen'
    | 'airdrop'
    | 'sponsor'
    | 'hazard'
    | 'zone'
    | 'damage'
    | 'gamemaker'
    | 'battle'
    | 'trade'
    | 'explosion'
    | 'tracker'
    | 'airstrike'
    | 'mine'
    | 'spycam'
    | 'scanner';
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
  /** Players may set their location on the map; the gamemaster may drag tributes. */
  testMode: boolean;
  /** The recap video on the game's public page. */
  recap: { type: string; size: number } | null;
  /** The recap video the app is making, or has made and the gamemaster hasn't published yet. */
  recapDraft: {
    id: string;
    status: 'queued' | 'rendering' | 'ready' | 'failed';
    progress: number;
    size: number | null;
    durationS: number | null;
  } | null;
  /** Finished games: whether the tributes' walks were kept for the recap video. */
  hasTracks: boolean;
  /** The zone before the current shrink; see zoneAt for the zone now. */
  zone: Circle;
  zoneShrink: ZoneShrink | null;
  /** Item chances for random loot at bars and points of interest; null: the default table. */
  loot: LootChances | null;
  /** The arena's districts, cut from startZone (the zone the game began with). */
  districts: Districts | null;
  startZone: Circle;
  /** Radio calls waiting for the gamemaster, and airstrikes on their way. */
  airstrikes: Airstrike[];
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
    /** Profile picture URL, or null: the map shows initials. */
    avatar: string | null;
    /** The tribute they follow with a tracker. */
    trackerTargetId: number | null;
    /** The weapon they start battles with. */
    primaryWeapon: string;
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
  /** Newest first: open battles and the last ones that ended. */
  battles: GmBattle[];
  /** Photos from points of interest, newest first. */
  /** hotspotId null: taken away from any place. district: where it was taken, if known. */
  photos: {
    id: number;
    hotspotId: number | null;
    tributeId: number;
    district: string | null;
    type: string;
    createdAt: string;
  }[];
  /** Fights filmed on phones, newest first. */
  battleVideos: {
    id: number;
    battleId: number;
    tributeId: number;
    status: 'recording' | 'processing' | 'ready';
    type: string | null;
    createdAt: string;
    readyAt: string | null;
  }[];
  /** The battle video put on /live, and when. */
  liveVideo: { id: number; at: string } | null;
  trades: GmTrade[];
  caches: (Cache & { createdAt: string })[];
}

export interface GameSummary {
  id: number;
  name: string;
  status: GameStatus;
  testMode: boolean;
  createdAt: string;
  tributeCount: number;
}

export interface Arena {
  id: number;
  name: string;
  zone: Circle;
  cornucopia: LatLng;
  hotspots: Hotspot[];
  loot: LootChances | null;
  districts?: Districts | null;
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
  avatar: string | null;
  status: 'pending' | 'active';
  createdAt: string;
  /** The unfinished game they're in: a player plays one at a time. */
  inGame: string | null;
  /** Whether they set up OwnTracks, and when it last sent something. */
  hasTracking: boolean;
  trackedAt: string | null;
}

/** A player's own view of their game. */
export interface MyGame {
  game: {
    id: number;
    name: string;
    status: GameStatus;
    testMode: boolean;
    zone: Circle;
    zoneShrink: ZoneShrink | null;
    districts: Districts | null;
    startZone: Circle;
    cornucopia: LatLng;
    /**
     * `stock` only where the player stands with the place unlocked by their photo; standing at a
     * bar before that, only `hasItems`; elsewhere neither. `done`: their photo here counts
     * (a point of interest's task is done). `task` only while standing at a point of interest
     * whose task isn't done.
     */
    hotspots: (Omit<GameHotspot, 'stock'> & {
      stock?: string[];
      hasItems?: boolean;
      done?: boolean;
    })[];
    hazards: Hazard[];
    /** Tributes in the game, and how many haven't been announced as fallen. */
    total: number;
    remaining: number;
    latestFallen: FallenEvent | null;
    /** Newest first: public news and the player's own. */
    news: GameEvent[];
    /**
     * The other tributes, to pick an opponent (alive or not is secret; `fallen` only once a death
     * is announced).
     */
    tributes: { id: number; name: string; avatar: string | null; fallen: boolean }[];
    /** Caches close enough to see. */
    caches: Cache[];
  } | null;
  trade?: MyTrade | null;
  /** The player's open battle, or one that ended in the last few minutes. */
  battle?: MyBattle | null;
  /** Photos the player took at bars and points of interest, newest first. */
  photos?: { id: number; hotspotId: number | null; type: string }[];
  /** Places where a photo is asked for before the loot opens. */
  photoNeeded?: number[];
  /** Who the player's spycams see now: tributes standing at those places. */
  spotted?: (Sighting & { hotspotId: number })[];
  /** Places where the player's mines and spycams are. */
  planted?: { mines: number[]; spycams: number[] };
  /** Airstrikes everyone was told about. */
  airstrikes?: { hotspotId: number; landsAt: string }[];
  /** Who the player follows with a tracker (never whether they are alive). */
  tracked?: {
    id: number;
    name: string;
    avatar: string | null;
    position: Position | null;
  } | null;
  me?: {
    id: number;
    hp: number;
    maxHp: number;
    alive: boolean;
    items: string[];
    pendingItem: string | null;
    position: Position | null;
    /** The weapon they start battles with. */
    primaryWeapon: string;
  };
}

export type Side = 'attacker' | 'defender';

export interface BattleLogEntry {
  at: string;
  round: number;
  side: Side;
  kind: 'hit' | 'miss' | 'flee' | 'fled';
  dice: [number, number];
  weapon?: string;
  damage?: number;
  hp?: number;
}

interface BattleBase {
  id: number;
  status: 'pending' | 'active' | 'ended';
  round: number;
  /** Whose strike it is; null while both pick a weapon. */
  turn: Side | null;
  /** A side that spent this round's strike on a failed escape. */
  forfeit: Side | null;
  log: BattleLogEntry[];
  outcome: 'killed' | 'fled' | 'cancelled' | 'stopped' | null;
  winner: Side | null;
  createdAt: string;
  endedAt: string | null;
}

/** A player's own battle. */
/** One side of a player's battle: both are open, the fight is run at one table. */
export interface BattleFighter {
  name: string;
  hp: number;
  maxHp: number;
  /** The weapon they hold, kept from round to round. */
  weapon: string;
  /** What they can switch to: fists and what's in their hands. */
  weapons: string[];
  /** Between rounds: whether they confirmed their weapon for the next round. */
  ready: boolean;
}

/** A player's own battle. */
export interface MyBattle extends BattleBase {
  side: Side;
  attacker: BattleFighter;
  defender: BattleFighter;
  /** What the fallen left, for the winner to loot (null otherwise or once done). */
  spoils: string[] | null;
  lootUntil: string | null;
}

/** A battle as the gamemaster and /live see it. */
export interface GmBattle extends BattleBase {
  attacker: { id: number; name: string; weapon: string | null };
  defender: { id: number; name: string; weapon: string | null };
}

/** Items left on the ground. */
export interface Cache {
  id: number;
  lat: number;
  lng: number;
  items: string[];
}

/** The player's open trade. */
export interface MyTrade {
  id: number;
  startedByMe: boolean;
  partner: string;
  mine: string[];
  theirs: string[];
  myOk: boolean;
  theirOk: boolean;
}

export interface GmTrade {
  id: number;
  status: 'open' | 'done' | 'cancelled';
  from: { name: string; items: string[]; ok: boolean };
  to: { name: string; items: string[]; ok: boolean };
  createdAt: string;
  endedAt: string | null;
}

/** The front page: no login needed. */
export interface PublicOverview {
  live: { id: number; name: string; startedAt: string | null; total: number; remaining: number }[];
  past: {
    id: number;
    name: string;
    startedAt: string | null;
    finishedAt: string | null;
    arenaName: string | null;
    tributes: number;
    winners: string[];
    hasVideo: boolean;
  }[];
  arenas: {
    id: number;
    name: string;
    zone: Circle;
    cornucopia: LatLng;
    hotspots: { kind: 'bar' | 'poi'; name: string; position: LatLng; radiusM: number }[];
    timesPlayed: number;
  }[];
}

export interface Highlight {
  at: string;
  kind: string;
  icon: string;
  text: string;
}

/** A finished game's public page. */
export interface PublicRecap extends Recap {
  game: {
    id: number;
    name: string;
    arenaName: string | null;
    startedAt: string | null;
    finishedAt: string | null;
    zone: Circle;
    cornucopia: LatLng;
    hotspots: Omit<GameHotspot, 'stock' | 'task'>[];
  };
  highlights: Highlight[];
  photos: {
    id: number;
    tributeId: number;
    type: string;
    /** Null: taken away from any place. */
    place: string | null;
    district: string | null;
    createdAt: string;
  }[];
  video: { type: string; size: number } | null;
}
