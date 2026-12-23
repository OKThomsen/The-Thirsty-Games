import { distanceM, type Circle, type LatLng } from '@thirsty/core';
import { and, desc, eq, isNotNull, lte } from 'drizzle-orm';
import { gameMoments, tributePositions, tributes, type Moment } from '../db/schema.js';
import type { Db } from './places.js';

/** Fixes less accurate than this would send tributes across the river in the recap video. */
const MAX_ACCURACY_M = 100;
/** A fix this close to the last kept one says nothing new… */
const SAME_SPOT_M = 4;
/** …unless this much time has passed: they were still there. */
const KEEP_EVERY_MS = 60_000;

/** Keeps a position of a living tribute in a running game, for the recap video. */
export async function recordPosition(
  db: Db,
  tribute: { id: number; gameId: number },
  spot: LatLng & { accuracyM: number | null },
  at = new Date(),
) {
  if ((spot.accuracyM ?? 0) > MAX_ACCURACY_M) return;
  const [last] = await db
    .select()
    .from(tributePositions)
    // Phones send some late: the one before it in time counts.
    .where(and(eq(tributePositions.tributeId, tribute.id), lte(tributePositions.at, at)))
    .orderBy(desc(tributePositions.at))
    .limit(1);
  if (
    last &&
    at.getTime() - last.at.getTime() < KEEP_EVERY_MS &&
    distanceM(last, spot) < SAME_SPOT_M
  )
    return;
  await db.insert(tributePositions).values({
    gameId: tribute.gameId,
    tributeId: tribute.id,
    lat: spot.lat,
    lng: spot.lng,
    at,
  });
}

/** Where everyone stands when the game starts. */
export async function recordStart(db: Db, gameId: number, at: Date) {
  const rows = await db
    .select()
    .from(tributes)
    .where(and(eq(tributes.gameId, gameId), isNotNull(tributes.lastLat)));
  for (const t of rows)
    await recordPosition(db, t, { lat: t.lastLat!, lng: t.lastLng!, accuracyM: null }, at);
}

/** Remembers something the map showed that the game itself forgets once it's over. */
export const recordMoment = (db: Db, gameId: number, moment: Moment, at = new Date()) =>
  db.insert(gameMoments).values({ gameId, at, moment });

export const hazardMoment = (h: {
  id: number;
  name: string;
  area: Circle | null;
  district: string | null;
}): Extract<Moment, { kind: 'hazard' }> => ({
  kind: 'hazard',
  id: h.id,
  name: h.name,
  area: h.area,
  district: h.district,
});
