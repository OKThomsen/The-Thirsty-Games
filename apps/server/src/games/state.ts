import { and, asc, desc, eq, ne } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { gameEvents, gameHotspots, games, tributes, users } from '../db/schema.js';

export interface TributePosition {
  lat: number;
  lng: number;
  accuracyM: number | null;
  battery: number | null;
  source: 'browser' | 'owntracks';
  seenAt: string;
}

/** A game as the gamemaster (and /live) sees it: everything, positions included. */
export async function gameState(db: Database, gameId: number) {
  const [game] = await db.select().from(games).where(eq(games.id, gameId));
  if (!game) return null;
  const hotspots = await db
    .select()
    .from(gameHotspots)
    .where(eq(gameHotspots.gameId, gameId))
    .orderBy(asc(gameHotspots.name));
  const rows = await db
    .select({ tribute: tributes, name: users.displayName, username: users.username })
    .from(tributes)
    .innerJoin(users, eq(users.id, tributes.userId))
    .where(eq(tributes.gameId, gameId))
    .orderBy(asc(users.displayName));
  return {
    id: game.id,
    name: game.name,
    status: game.status,
    zone: game.zone,
    cornucopia: game.cornucopia,
    startedAt: game.startedAt,
    finishedAt: game.finishedAt,
    hotspots: hotspots.map(({ gameId: _, ...h }) => h),
    tributes: rows.map(({ tribute: t, name, username }) => ({
      id: t.id,
      userId: t.userId,
      name,
      username,
      hp: t.hp,
      maxHp: t.maxHp,
      alive: t.alive,
      diedAt: t.diedAt,
      deathAnnounced: t.deathAnnouncedAt !== null,
      items: t.items,
      hasTracking: t.trackingTokenHash !== null,
      position: positionOf(t),
    })),
    latestEvent: await latestEvent(db, gameId),
  };
}

/** The newest announcement, which phones and /live play if they haven't yet. */
export async function latestEvent(db: Database, gameId: number) {
  const [event] = await db
    .select()
    .from(gameEvents)
    .where(eq(gameEvents.gameId, gameId))
    .orderBy(desc(gameEvents.id))
    .limit(1);
  if (!event) return null;
  const { gameId: _, createdAt, ...rest } = event;
  return { ...rest, createdAt: createdAt.toISOString() };
}

export type GameState = NonNullable<Awaited<ReturnType<typeof gameState>>>;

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
