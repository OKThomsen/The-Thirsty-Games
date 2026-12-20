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
} from 'drizzle-orm/pg-core';
import type { Circle, Hotspot, LatLng } from '@thirsty/core';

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
  /** The current play zone; shrinks during the game. */
  zone: jsonb('zone').$type<Circle>().notNull(),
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
  },
  (t) => [uniqueIndex('tributes_game_user').on(t.gameId, t.userId)],
);

/**
 * Something the gamemaster plays on every phone and on /live. For now only "the fallen": the
 * tributes who died since the last announcement, shown one by one, then how many remain.
 */
export const gameEvents = pgTable(
  'game_events',
  {
    id: serial('id').primaryKey(),
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['fallen'] }).notNull(),
    /** Display names of the fallen, in order of death. */
    fallen: jsonb('fallen').$type<string[]>().notNull(),
    remaining: integer('remaining').notNull(),
    total: integer('total').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('game_events_game').on(t.gameId)],
);
