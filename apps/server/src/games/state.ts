import { districtAt, startingWeapon, type Hazard } from '@thirsty/core';
import { and, asc, desc, eq, isNull, ne, or } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import {
  gameCaches,
  gamePhotos,
  battleVideos,
  gameEvents,
  gameHazards,
  gameHotspots,
  tributePositions,
  games,
  tributes,
  users,
} from '../db/schema.js';
import { avatarUrl } from '../avatars.js';
import { battlesOf } from './battles.js';
import { airstrikesOf } from './strikes.js';
import { tradesOf } from './trades.js';

export interface TributePosition {
  lat: number;
  lng: number;
  accuracyM: number | null;
  battery: number | null;
  source: 'browser' | 'owntracks' | 'test';
  seenAt: string;
}

type EventRow = typeof gameEvents.$inferSelect;

/** An event as the API sends it. */
export function eventOut({ gameId: _, createdAt, ...rest }: EventRow) {
  return { ...rest, createdAt: createdAt.toISOString() };
}

export async function hazardsOf(db: Database, gameId: number): Promise<Hazard[]> {
  const rows = await db
    .select()
    .from(gameHazards)
    .where(eq(gameHazards.gameId, gameId))
    .orderBy(asc(gameHazards.id));
  return rows.map(({ id, name, area, district, damage, intervalS, startsAt, started, endsAt }) => ({
    id,
    name,
    area,
    district,
    damage,
    intervalS,
    startsAt: startsAt.toISOString(),
    started,
    endsAt: endsAt?.toISOString() ?? null,
  }));
}

async function hasTracks(db: Database, gameId: number) {
  const [row] = await db
    .select({ id: tributePositions.id })
    .from(tributePositions)
    .where(eq(tributePositions.gameId, gameId))
    .limit(1);
  return row !== undefined;
}

/** A game as the gamemaster (and /live) sees it: everything, positions and private news included. */
export async function gameState(db: Database, gameId: number) {
  const [game] = await db.select().from(games).where(eq(games.id, gameId));
  if (!game) return null;
  const hotspots = await db
    .select()
    .from(gameHotspots)
    .where(eq(gameHotspots.gameId, gameId))
    .orderBy(asc(gameHotspots.name));
  const rows = await db
    .select({
      tribute: tributes,
      name: users.displayName,
      username: users.username,
      avatar: users.avatar,
      trackingTokenHash: users.trackingTokenHash,
    })
    .from(tributes)
    .innerJoin(users, eq(users.id, tributes.userId))
    .where(eq(tributes.gameId, gameId))
    .orderBy(asc(users.displayName));
  const news = await db
    .select()
    .from(gameEvents)
    .where(and(eq(gameEvents.gameId, gameId), ne(gameEvents.kind, 'fallen')))
    .orderBy(desc(gameEvents.id))
    .limit(50);
  return {
    id: game.id,
    name: game.name,
    status: game.status,
    testMode: game.testMode,
    recap: game.recap ? { type: game.recap.type, size: game.recap.size } : null,
    recapDraft: game.recapDraft && {
      id: game.recapDraft.id,
      status: game.recapDraft.status,
      progress: game.recapDraft.progress,
      size: game.recapDraft.size ?? null,
      durationS: game.recapDraft.durationS ?? null,
    },
    /** Whether the tributes' walks were kept: games from before the app did have none. */
    hasTracks: game.status === 'finished' && (await hasTracks(db, gameId)),
    zone: game.zone,
    zoneShrink: game.zoneShrink,
    loot: game.loot,
    districts: game.districts,
    startZone: game.startZone ?? game.zone,
    cornucopia: game.cornucopia,
    startedAt: game.startedAt,
    finishedAt: game.finishedAt,
    hotspots: hotspots.map(({ gameId: _, ...h }) => h),
    hazards: await hazardsOf(db, gameId),
    tributes: rows.map(({ tribute: t, name, username, avatar, trackingTokenHash }) => ({
      id: t.id,
      userId: t.userId,
      name,
      username,
      avatar: avatarUrl(t.userId, avatar),
      hp: t.hp,
      maxHp: t.maxHp,
      alive: t.alive,
      diedAt: t.diedAt,
      deathAnnounced: t.deathAnnouncedAt !== null,
      items: t.items,
      pendingItem: t.pendingItem,
      trackerTargetId: t.trackerTargetId,
      primaryWeapon: startingWeapon(t.items, t.primaryWeapon),
      hasTracking: trackingTokenHash !== null,
      position: positionOf(t),
    })),
    latestFallen: await latestFallen(db, gameId),
    airstrikes: await airstrikesOf(db, gameId),
    news: news.map(eventOut),
    battles: await battlesOf(db, gameId),
    photos: (
      await db
        .select({
          id: gamePhotos.id,
          hotspotId: gamePhotos.hotspotId,
          tributeId: gamePhotos.tributeId,
          district: gamePhotos.district,
          type: gamePhotos.type,
          createdAt: gamePhotos.createdAt,
        })
        .from(gamePhotos)
        .where(eq(gamePhotos.gameId, gameId))
        .orderBy(desc(gamePhotos.createdAt))
    ).map((p) => ({ ...p, createdAt: p.createdAt.toISOString() })),
    battleVideos: (
      await db
        .select({
          id: battleVideos.id,
          battleId: battleVideos.battleId,
          tributeId: battleVideos.tributeId,
          status: battleVideos.status,
          type: battleVideos.type,
          createdAt: battleVideos.createdAt,
          readyAt: battleVideos.readyAt,
        })
        .from(battleVideos)
        .where(eq(battleVideos.gameId, gameId))
        .orderBy(desc(battleVideos.id))
    ).map((v) => ({
      ...v,
      createdAt: v.createdAt.toISOString(),
      readyAt: v.readyAt?.toISOString() ?? null,
    })),
    liveVideo: game.liveVideo,
    trades: await tradesOf(db, gameId),
    caches: (await db.select().from(gameCaches).where(eq(gameCaches.gameId, gameId))).map(
      ({ gameId: _, createdAt, ...c }) => ({ ...c, createdAt: createdAt.toISOString() }),
    ),
  };
}

export type GameState = NonNullable<Awaited<ReturnType<typeof gameState>>>;

/** The newest "fallen" announcement, which phones and /live play if they haven't yet. */
export async function latestFallen(db: Database, gameId: number) {
  const [event] = await db
    .select()
    .from(gameEvents)
    .where(and(eq(gameEvents.gameId, gameId), eq(gameEvents.kind, 'fallen')))
    .orderBy(desc(gameEvents.id))
    .limit(1);
  return event ? eventOut(event) : null;
}

/** News one tribute may see: everyone's, and their own private ones. */
export async function newsFor(db: Database, gameId: number, tributeId: number) {
  const rows = await db
    .select()
    .from(gameEvents)
    .where(
      and(
        eq(gameEvents.gameId, gameId),
        ne(gameEvents.kind, 'fallen'),
        or(isNull(gameEvents.tributeId), eq(gameEvents.tributeId, tributeId)),
      ),
    )
    .orderBy(desc(gameEvents.id))
    .limit(30);
  return rows.map(eventOut);
}

export function positionOf(t: typeof tributes.$inferSelect): TributePosition | null {
  if (t.lastLat === null || t.lastLng === null || !t.lastSeenAt || !t.lastSource) return null;
  return {
    lat: t.lastLat,
    lng: t.lastLng,
    accuracyM: t.lastAccuracyM,
    battery: t.lastBattery,
    source: t.lastSource,
    seenAt: t.lastSeenAt.toISOString(),
  };
}

/** The district a tribute is in by their last known position, if the arena has districts. */
export function districtOf(
  game: Pick<typeof games.$inferSelect, 'districts' | 'startZone' | 'zone'>,
  t: typeof tributes.$inferSelect,
): string | null {
  const spot = positionOf(t);
  return spot && game.districts
    ? districtAt(game.startZone ?? game.zone, game.districts, spot)
    : null;
}

/** The game a user plays in now: the newest one of theirs that isn't finished. */
export async function currentTributeOf(db: Database, userId: number) {
  const [row] = await db
    .select({ tribute: tributes, game: games })
    .from(tributes)
    .innerJoin(games, eq(games.id, tributes.gameId))
    .where(and(eq(tributes.userId, userId), ne(games.status, 'finished')))
    .orderBy(desc(games.createdAt))
    .limit(1);
  return row ?? null;
}

/** The game /live shows: the running one, else the newest in setup, else the newest finished. */
export async function liveGameId(db: Database): Promise<number | null> {
  for (const status of ['running', 'setup', 'finished'] as const) {
    const [row] = await db
      .select({ id: games.id })
      .from(games)
      .where(eq(games.status, status))
      .orderBy(desc(games.createdAt))
      .limit(1);
    if (row) return row.id;
  }
  return null;
}
