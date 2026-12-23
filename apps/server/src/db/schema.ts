import { sql } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import type {
  Circle,
  Death,
  Hotspot,
  LatLng,
  Districts,
  LootChances,
  PenaltyLog,
  TributeStats,
  ZoneShrink,
} from '@thirsty/core';

/** A mine or spycam: who planted it, and when. */
export interface PlantedItem {
  tributeId: number;
  at: string;
  /** Mines: tributes who found it with a scanner (they see it on their map until it goes off). */
  seenBy?: number[];
}

/** A recap video attached to a game, stored in RECAPS_DIR. */
export interface RecapVideo {
  file: string;
  type: string;
  size: number;
  uploadedAt: string;
}

/** The recap video the app makes from a finished game, until it's put on the public page. */
export interface RecapDraft {
  /** Which attempt this is: a cancelled one that's still finishing up is ignored. */
  id: string;
  status: 'queued' | 'rendering' | 'ready' | 'failed';
  /** 0–1. */
  progress: number;
  startedAt: string;
  /** Once ready: a file in RECAPS_DIR. */
  file?: string;
  size?: number;
  durationS?: number;
}

/** What the map showed at some point in a game, for the recap video. */
export type Moment =
  | { kind: 'zone'; from: Circle; to: Circle; endsAt: string }
  | { kind: 'hazard'; id: number; name: string; area: Circle | null; district: string | null }
  /** Announced; `hazard` follows when it takes effect, or `hazard_end` when it's called off. */
  | {
      kind: 'hazard_warning';
      id: number;
      name: string;
      area: Circle | null;
      district: string | null;
      landsAt: string;
    }
  | { kind: 'hazard_end'; id: number }
  | { kind: 'airdrop_warning'; id: number; lat: number; lng: number; landsAt: string }
  | { kind: 'airdrop'; id: number; lat: number; lng: number }
  | { kind: 'airdrop_end'; id: number }
  | { kind: 'airstrike'; hotspotId: number; lat: number; lng: number; radiusM: number }
  /** A tribute started following another with a tracker. */
  | { kind: 'track'; tributeId: number; targetId: number };

/** Gamemasters. Created only with the CLI (src/cli/gm.ts); never through the API. */
export const gamemasters = pgTable('gamemasters', {
  id: serial('id').primaryKey(),
  username: text('username').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const gmSessions = pgTable('gm_sessions', {
  /** SHA-256 of the cookie's token, so a copy of the database can't be used to log in. */
  id: text('id').primaryKey(),
  gamemasterId: integer('gamemaster_id')
    .notNull()
    .references(() => gamemasters.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
});

/** Players' accounts: they sign up, a gamemaster approves them. Kept between games. */
export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    username: text('username').notNull(),
    /** The name shown in games and on /live. */
    displayName: text('display_name').notNull(),
    /** Profile picture: a file in PHOTOS_DIR/avatars, or null for initials. */
    avatar: text('avatar'),
    passwordHash: text('password_hash').notNull(),
    status: text('status', { enum: ['pending', 'active'] })
      .notNull()
      .default('pending'),
    /** SHA-256 of the key their OwnTracks app sends. Null until they set it up. */
    trackingTokenHash: text('tracking_token_hash').unique(),
    /** When their OwnTracks app last sent something. */
    trackedAt: timestamp('tracked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('users_username_lower').on(sql`lower(${t.username})`)],
);

export const userSessions = pgTable('user_sessions', {
  id: text('id').primaryKey(),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
});

/** A play area the gamemaster designs and reuses: zone, cornucopia and bars. */
export const arenas = pgTable('arenas', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  zone: jsonb('zone').$type<Circle>().notNull(),
  cornucopia: jsonb('cornucopia').$type<LatLng>().notNull(),
  hotspots: jsonb('hotspots').$type<Hotspot[]>().notNull().default([]),
  /** Item weights for random loot at bars and points of interest; null: the default table. */
  loot: jsonb('loot').$type<LootChances>(),
  /** The arena cut into named districts; null: none. */
  districts: jsonb('districts').$type<Districts>(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * One game (one pub crawl). Copies the arena's layout when created, so editing the arena later
 * doesn't change a game.
 */
export const games = pgTable('games', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  arenaId: integer('arena_id').references(() => arenas.id, { onDelete: 'set null' }),
  status: text('status', { enum: ['setup', 'running', 'finished'] })
    .notNull()
    .default('setup'),
  /** The play zone before the shrink in progress (if any); see `zoneAt` in core for the zone now. */
  zone: jsonb('zone').$type<Circle>().notNull(),
  /** An announced or running shrink. When it ends, `target` becomes `zone`. */
  zoneShrink: jsonb('zone_shrink').$type<ZoneShrink>(),
  cornucopia: jsonb('cornucopia').$type<LatLng>().notNull(),
  /** Item weights for random loot (copied from the arena, changeable mid-game); null: default. */
  loot: jsonb('loot').$type<LootChances>(),
  /** The arena's districts, cut from its zone as it was at creation (startZone). */
  districts: jsonb('districts').$type<Districts>(),
  startZone: jsonb('start_zone').$type<Circle>(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  startedAt: timestamp('started_at', { withTimezone: true }),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  /**
   * Testing mode: players may set their location by clicking the map and the gamemaster may drag
   * tributes. Test games are left off the public front page.
   */
  testMode: boolean('test_mode').notNull().default(false),
  /** The recap video shown on the game's public page. */
  recap: jsonb('recap').$type<RecapVideo>(),
  /** A recap video being made by the app, or made and waiting for the gamemaster's approval. */
  recapDraft: jsonb('recap_draft').$type<RecapDraft>(),
  /** The battle video the gamemaster put on /live, and when (a newer pick plays again). */
  liveVideo: jsonb('live_video').$type<{ id: number; at: string }>(),
});

/** A game's bars, copied from the arena, with the items lying there. */
export const gameHotspots = pgTable(
  'game_hotspots',
  {
    id: serial('id').primaryKey(),
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    lat: doublePrecision('lat').notNull(),
    lng: doublePrecision('lng').notNull(),
    radiusM: integer('radius_m').notNull(),
    /** Item keys lying at the bar: players at the bar see them and take what they can carry. */
    stock: jsonb('stock').$type<string[]>().notNull().default([]),
    /** A bar, or a point of interest (take a photo there to unlock its items). */
    kind: text('kind', { enum: ['bar', 'poi', 'airdrop'] })
      .notNull()
      .default('bar'),
    /** Airdrops: when it lands. Until `landed` it's only a mark on the map. */
    landsAt: timestamp('lands_at', { withTimezone: true }),
    landed: boolean('landed').notNull().default(true),
    /** Airdrops: when the last item was taken; soon after it disappears. */
    emptiedAt: timestamp('emptied_at', { withTimezone: true }),
    /** Points of interest: what the photo should show. */
    task: text('task'),
    /** When items were last added (airdrop, gamemaker): players coming back are asked for a new photo. */
    restockedAt: timestamp('restocked_at', { withTimezone: true }),
    /** Blown up by the gamemaster: "Ruin of …", holds nothing and is no longer a bar. */
    ruined: boolean('ruined').notNull().default(false),
    /** Mines planted here, oldest first: the next tribute to touch the loot sets one off. */
    mines: jsonb('mines').$type<PlantedItem[]>().notNull().default([]),
    /** Spycams planted here: each shows its planter the tributes standing here. */
    spycams: jsonb('spycams').$type<PlantedItem[]>().notNull().default([]),
  },
  (t) => [index('game_hotspots_game').on(t.gameId)],
);

/** A user taking part in one game. */
export const tributes = pgTable(
  'tributes',
  {
    id: serial('id').primaryKey(),
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    hp: integer('hp').notNull(),
    maxHp: integer('max_hp').notNull(),
    alive: boolean('alive').notNull().default(true),
    diedAt: timestamp('died_at', { withTimezone: true }),
    /** How they died, for the recap. */
    death: jsonb('death').$type<Death>(),
    /** The bar or point of interest they're at, and since when (from their positions). */
    atPlace: jsonb('at_place').$type<{ hotspotId: number; since: string }>(),
    /** Counters for the recap (walked, bars visited, healed…). */
    stats: jsonb('stats').$type<TributeStats>().notNull().default({}),
    /** When the gamemaster announced the death. Until then players and /live think they're alive. */
    deathAnnouncedAt: timestamp('death_announced_at', { withTimezone: true }),
    /** Item keys from the core catalogue (weapons and supplies). */
    items: jsonb('items').$type<string[]>().notNull().default([]),
    lastLat: doublePrecision('last_lat'),
    lastLng: doublePrecision('last_lng'),
    lastAccuracyM: doublePrecision('last_accuracy_m'),
    lastBattery: integer('last_battery'),
    lastSource: text('last_source', { enum: ['browser', 'owntracks', 'test'] }),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    /**
     * The tribute this one follows with a tracker. Shown only while they carry a tracker and the
     * target hasn't been announced fallen; cleared when the target is announced.
     */
    trackerTargetId: integer('tracker_target_id').references((): AnyPgColumn => tributes.id, {
      onDelete: 'set null',
    }),
    /** The weapon they start every battle with (and must use in round 1); null: the first carried. */
    primaryWeapon: text('primary_weapon'),
    /** A weapon found with both hands full, waiting for the player to swap it in or leave it. */
    pendingItem: text('pending_item'),
    /** When the zone and each hazard last hurt this tribute. */
    penaltyLog: jsonb('penalty_log').$type<PenaltyLog>().notNull().default({}),
  },
  (t) => [uniqueIndex('tributes_game_user').on(t.gameId, t.userId)],
);

/**
 * Where living tributes were during a running game, thinned out (recordPosition): only for the
 * recap video. Deleted with the game.
 */
export const tributePositions = pgTable(
  'tribute_positions',
  {
    id: serial('id').primaryKey(),
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    tributeId: integer('tribute_id')
      .notNull()
      .references(() => tributes.id, { onDelete: 'cascade' }),
    lat: doublePrecision('lat').notNull(),
    lng: doublePrecision('lng').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull(),
  },
  (t) => [
    index('tribute_positions_tribute').on(t.tributeId, t.id),
    index('tribute_positions_game').on(t.gameId),
  ],
);

/** Zone shrinks, hazards, airdrops and airstrikes as they came and went, for the recap video. */
export const gameMoments = pgTable(
  'game_moments',
  {
    id: serial('id').primaryKey(),
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    at: timestamp('at', { withTimezone: true }).notNull(),
    moment: jsonb('moment').$type<Moment>().notNull(),
  },
  (t) => [index('game_moments_game').on(t.gameId)],
);

export const EVENT_KINDS = [
  'fallen',
  'airdrop',
  'sponsor',
  'hazard',
  'zone',
  'damage',
  'gamemaker',
  'battle',
  'trade',
  'explosion',
  'tracker',
  'airstrike',
  'mine',
  'spycam',
  'scanner',
] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

/**
 * News in a game. "fallen" is the full-screen announcement on every phone and on /live (who died
 * since the last one, then how many remain); the rest are news lines, to everyone or (with
 * tributeId) to one tribute.
 */
export const gameEvents = pgTable(
  'game_events',
  {
    id: serial('id').primaryKey(),
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: EVENT_KINDS }).notNull(),
    /** Only this tribute sees it (sponsor gifts, damage). Null: everyone in the game. */
    tributeId: integer('tribute_id').references(() => tributes.id, { onDelete: 'cascade' }),
    /** The news line, for everything but "fallen". */
    message: text('message'),
    /** Display names of the fallen, in order of death. */
    fallen: jsonb('fallen').$type<string[]>().notNull().default([]),
    remaining: integer('remaining'),
    total: integer('total'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('game_events_game').on(t.gameId)],
);

/** A danger zone the gamemaster places: hurts tributes inside it every `intervalS` seconds. */
export const gameHazards = pgTable(
  'game_hazards',
  {
    id: serial('id').primaryKey(),
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** A circle, or null when it fills a whole district. */
    area: jsonb('area').$type<Circle>(),
    /** The name of the district it fills (one of the game's districts). */
    district: text('district'),
    damage: integer('damage').notNull(),
    intervalS: integer('interval_s').notNull(),
    /** When it takes effect: until then everyone only sees the warning. */
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull().defaultNow(),
    /** Whether it has taken effect (and everyone was told). */
    started: boolean('started').notNull().default(true),
    /** When it clears by itself; null: only when the gamemaster clears it. */
    endsAt: timestamp('ends_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('game_hazards_game').on(t.gameId)],
);

/** One line of a battle's log. */
export interface BattleLogEntry {
  at: string;
  round: number;
  side: 'attacker' | 'defender';
  kind: 'hit' | 'miss' | 'flee' | 'fled';
  dice: [number, number];
  /** The weapon used (strikes only). */
  weapon?: string;
  damage?: number;
  /** The target's HP after a hit. */
  hp?: number;
}

export const BATTLE_STATUSES = ['pending', 'active', 'ended'] as const;
/** How a battle ended: someone died, got away, the challenge was withdrawn, or it was stopped. */
export const BATTLE_OUTCOMES = ['killed', 'fled', 'cancelled', 'stopped'] as const;

/**
 * A fight between two tributes. `pending` until the defender accepts (or tries to flee); then
 * rounds of: both pick a weapon (`choose`), then strikes in speed order (`turn`).
 * A tribute is in at most one open battle.
 */
export const gameBattles = pgTable(
  'game_battles',
  {
    id: serial('id').primaryKey(),
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    attackerId: integer('attacker_id')
      .notNull()
      .references(() => tributes.id, { onDelete: 'cascade' }),
    defenderId: integer('defender_id')
      .notNull()
      .references(() => tributes.id, { onDelete: 'cascade' }),
    status: text('status', { enum: BATTLE_STATUSES }).notNull().default('pending'),
    round: integer('round').notNull().default(1),
    attackerWeapon: text('attacker_weapon'),
    defenderWeapon: text('defender_weapon'),
    /** Whose strike it is; null between rounds, while both pick and confirm their weapons. */
    turn: text('turn', { enum: ['attacker', 'defender'] }),
    /** Between rounds: whether each side has confirmed its weapon for the next round. */
    attackerReady: boolean('attacker_ready').notNull().default(false),
    defenderReady: boolean('defender_ready').notNull().default(false),
    /** Strikes done this round (0, 1; the round ends after 2). */
    strikes: integer('strikes').notNull().default(0),
    /** A side whose strike this round was spent on a failed escape. */
    forfeit: text('forfeit', { enum: ['attacker', 'defender'] }),
    log: jsonb('log').$type<BattleLogEntry[]>().notNull().default([]),
    outcome: text('outcome', { enum: BATTLE_OUTCOMES }),
    /** The side that won (killed, or the one left standing when the other fled). */
    winner: text('winner', { enum: ['attacker', 'defender'] }),
    /** The fallen's items, for the winner to loot; null once the rest has been left behind. */
    spoils: jsonb('spoils').$type<string[]>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
  },
  (t) => [index('game_battles_game').on(t.gameId)],
);

/**
 * Items left on the ground away from a bar: dropped, or what the winner of a fight didn't take.
 * Players see a cache only when they're close to it.
 */
export const gameCaches = pgTable(
  'game_caches',
  {
    id: serial('id').primaryKey(),
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    lat: doublePrecision('lat').notNull(),
    lng: doublePrecision('lng').notNull(),
    items: jsonb('items').$type<string[]>().notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('game_caches_game').on(t.gameId)],
);

export const TRADE_STATUSES = ['open', 'done', 'cancelled'] as const;

/**
 * A trade between two tributes: each puts items from their own inventory on the table. Any change
 * clears both confirmations; it happens when both have confirmed.
 */
export const gameTrades = pgTable(
  'game_trades',
  {
    id: serial('id').primaryKey(),
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    fromId: integer('from_id')
      .notNull()
      .references(() => tributes.id, { onDelete: 'cascade' }),
    toId: integer('to_id')
      .notNull()
      .references(() => tributes.id, { onDelete: 'cascade' }),
    fromItems: jsonb('from_items').$type<string[]>().notNull().default([]),
    toItems: jsonb('to_items').$type<string[]>().notNull().default([]),
    fromOk: boolean('from_ok').notNull().default(false),
    toOk: boolean('to_ok').notNull().default(false),
    status: text('status', { enum: TRADE_STATUSES }).notNull().default('open'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
  },
  (t) => [index('game_trades_game').on(t.gameId)],
);

/** A photo a tribute took at a bar (with a drink) or a point of interest. All are kept. */
export const gamePhotos = pgTable(
  'game_photos',
  {
    id: serial('id').primaryKey(),
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    /** The place it was taken at (unlocking its items); null: taken anywhere else. */
    hotspotId: integer('hotspot_id').references(() => gameHotspots.id, { onDelete: 'cascade' }),
    tributeId: integer('tribute_id')
      .notNull()
      .references(() => tributes.id, { onDelete: 'cascade' }),
    /** The district the tribute was in (by their last position), if any. */
    district: text('district'),
    /** File name in PHOTOS_DIR. */
    file: text('file').notNull(),
    type: text('type').notNull(),
    size: integer('size').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('game_photos_game').on(t.gameId),
    index('game_photos_place_tribute').on(t.hotspotId, t.tributeId),
  ],
);

/**
 * A fight filmed on a fighter's phone: uploaded in chunks while recording, joined and converted to
 * MP4 when done. Files live in PHOTOS_DIR/battles.
 */
/**
 * Airstrikes on places: asked for by a tribute with a radio (`requested`) or ordered by the
 * gamemaster, `scheduled` to land at `landsAt`, then `landed`; or `denied` / `cancelled`.
 */
export const airstrikes = pgTable(
  'airstrikes',
  {
    id: serial('id').primaryKey(),
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    hotspotId: integer('hotspot_id')
      .notNull()
      .references(() => gameHotspots.id, { onDelete: 'cascade' }),
    /** The tribute whose radio asked for it; null when the gamemaster ordered it. */
    requestedBy: integer('requested_by').references(() => tributes.id, { onDelete: 'set null' }),
    status: text('status', {
      enum: ['requested', 'scheduled', 'landed', 'denied', 'cancelled'],
    }).notNull(),
    damage: integer('damage').notNull(),
    /** Players were told it is coming (and see the target and countdown). */
    announced: boolean('announced').notNull().default(true),
    landsAt: timestamp('lands_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('airstrikes_game').on(t.gameId)],
);

export const battleVideos = pgTable(
  'battle_videos',
  {
    id: serial('id').primaryKey(),
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    battleId: integer('battle_id')
      .notNull()
      .references(() => gameBattles.id, { onDelete: 'cascade' }),
    /** Who filmed it. */
    tributeId: integer('tribute_id')
      .notNull()
      .references(() => tributes.id, { onDelete: 'cascade' }),
    /** The district the fight was in, if any. */
    district: text('district'),
    status: text('status', { enum: ['recording', 'processing', 'ready'] })
      .notNull()
      .default('recording'),
    /** What the phone recorded (video/webm on Android, video/mp4 on iPhones). */
    sourceType: text('source_type').notNull(),
    /** Chunks received so far. */
    chunks: integer('chunks').notNull().default(0),
    /** The finished file and its type (video/mp4 once converted). */
    file: text('file'),
    type: text('type'),
    size: integer('size'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    readyAt: timestamp('ready_at', { withTimezone: true }),
  },
  (t) => [index('battle_videos_game').on(t.gameId)],
);
