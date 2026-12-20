import { sql } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { Circle, Hotspot, LatLng, PenaltyLog, ZoneShrink } from '@thirsty/core';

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
    passwordHash: text('password_hash').notNull(),
    status: text('status', { enum: ['pending', 'active'] })
      .notNull()
      .default('pending'),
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
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  startedAt: timestamp('started_at', { withTimezone: true }),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
});

/** A game's bars, copied from the arena. Supplies are what a tribute can still collect there. */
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
    supplies: integer('supplies').notNull().default(3),
    /** Goes up with every airdrop; a tribute may search the bar once per wave. */
    wave: integer('wave').notNull().default(0),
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
    /** When the gamemaster announced the death. Until then players and /live think they're alive. */
    deathAnnouncedAt: timestamp('death_announced_at', { withTimezone: true }),
    /** Item keys from the core catalogue (weapons and supplies). */
    items: jsonb('items').$type<string[]>().notNull().default([]),
    /** SHA-256 of the OwnTracks token. Null until the gamemaster makes one. */
    trackingTokenHash: text('tracking_token_hash'),
    lastLat: doublePrecision('last_lat'),
    lastLng: doublePrecision('last_lng'),
    lastAccuracyM: doublePrecision('last_accuracy_m'),
    lastBattery: integer('last_battery'),
    lastSource: text('last_source', { enum: ['browser', 'owntracks'] }),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    /** A weapon found with both hands full, waiting for the player to swap it in or leave it. */
    pendingItem: text('pending_item'),
    /** When the zone and each hazard last hurt this tribute. */
    penaltyLog: jsonb('penalty_log').$type<PenaltyLog>().notNull().default({}),
  },
  (t) => [uniqueIndex('tributes_game_user').on(t.gameId, t.userId)],
);

export const EVENT_KINDS = ['fallen', 'airdrop', 'sponsor', 'hazard', 'zone', 'damage'] as const;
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

/** A danger zone the gamemaster places: hurts tributes inside it every `intervalMin` minutes. */
export const gameHazards = pgTable(
  'game_hazards',
  {
    id: serial('id').primaryKey(),
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    area: jsonb('area').$type<Circle>().notNull(),
    damage: integer('damage').notNull(),
    intervalMin: integer('interval_min').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('game_hazards_game').on(t.gameId)],
);

/** Which bar a tribute has searched in which airdrop wave: one search per bar per wave. */
export const gameSearches = pgTable(
  'game_searches',
  {
    tributeId: integer('tribute_id')
      .notNull()
      .references(() => tributes.id, { onDelete: 'cascade' }),
    hotspotId: integer('hotspot_id')
      .notNull()
      .references(() => gameHotspots.id, { onDelete: 'cascade' }),
    wave: integer('wave').notNull(),
    item: text('item').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.tributeId, t.hotspotId, t.wave] })],
);
