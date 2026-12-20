import { photoNeeded } from '@thirsty/core';
import { and, eq, max } from 'drizzle-orm';
import { gameHotspots, gamePhotos, tributes } from '../db/schema.js';
import type { Db } from './places.js';

type Tribute = typeof tributes.$inferSelect;
type Place = Pick<typeof gameHotspots.$inferSelect, 'id' | 'restockedAt' | 'ruined'>;

/** When the tribute last took a photo at each place. */
async function lastPhotos(db: Db, tributeId: number) {
  const rows = await db
    .select({ hotspotId: gamePhotos.hotspotId, at: max(gamePhotos.createdAt) })
    .from(gamePhotos)
    .where(eq(gamePhotos.tributeId, tributeId))
    .groupBy(gamePhotos.hotspotId);
  return new Map(rows.map((r) => [r.hotspotId, r.at ? r.at.getTime() : null]));
}

const needed = (t: Tribute, place: Place, last: number | null) =>
  !place.ruined &&
  photoNeeded(
    last,
    place.restockedAt?.getTime() ?? null,
    t.atPlace?.hotspotId === place.id ? Date.parse(t.atPlace.since) : null,
  );

/** The places (bars and points of interest) where the tribute must take a photo first. */
export async function photosNeeded(db: Db, t: Tribute): Promise<number[]> {
  const places = await db
    .select({
      id: gameHotspots.id,
      restockedAt: gameHotspots.restockedAt,
      ruined: gameHotspots.ruined,
    })
    .from(gameHotspots)
    .where(eq(gameHotspots.gameId, t.gameId));
  const last = await lastPhotos(db, t.id);
  return places.filter((p) => needed(t, p, last.get(p.id) ?? null)).map((p) => p.id);
}

/** Whether the tribute must take a photo at this place before taking its items. */
export async function photoNeededAt(db: Db, t: Tribute, place: Place): Promise<boolean> {
  const [row] = await db
    .select({ at: max(gamePhotos.createdAt) })
    .from(gamePhotos)
    .where(and(eq(gamePhotos.tributeId, t.id), eq(gamePhotos.hotspotId, place.id)));
  return needed(t, place, row?.at ? row.at.getTime() : null);
}
