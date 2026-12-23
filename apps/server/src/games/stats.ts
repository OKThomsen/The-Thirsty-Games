import {
  distanceM,
  WALK_JUMP_M,
  WALK_MAX_ACCURACY_M,
  WALK_STEP_M,
  type LatLng,
  type TributeStats,
} from '@thirsty/core';
import { eq, sql, type SQL } from 'drizzle-orm';
import { gameHotspots, tributes } from '../db/schema.js';
import { recordPosition } from './moments.js';
import { atBar, type Db } from './places.js';

type Counter = 'zoneDamage' | 'hazardDamage' | 'healed' | 'itemsTaken';

/**
 * A `stats` value that adds to counters in the database itself, so updates running at the same
 * time (a pick-up during a zone tick) don't overwrite each other.
 */
export function bumpStats(add: Partial<Record<Counter, number>>): SQL {
  const parts = Object.entries(add)
    .filter(([, n]) => n)
    .map(
      ([key, n]) =>
        sql`${key}::text, coalesce((${tributes.stats}->>${key})::numeric, 0) + ${n}::numeric`,
    );
  if (parts.length === 0) return sql`${tributes.stats}`;
  return sql`${tributes.stats} || jsonb_build_object(${sql.join(parts, sql`, `)})`;
}

type Tribute = typeof tributes.$inferSelect;

/**
 * Walking and bar visits from a new position of a living tribute in a running game. Steps under
 * WALK_STEP_M are GPS jitter; huge jumps aren't walking.
 */
export async function trackMovement(
  db: Db,
  tribute: Tribute,
  spot: LatLng & { accuracyM: number | null },
  at = new Date(),
) {
  await recordPosition(db, tribute, spot, at);
  const stats: TributeStats = tribute.stats;
  const change: TributeStats = {};
  const accurate = spot.accuracyM === null || spot.accuracyM <= WALK_MAX_ACCURACY_M;
  if (accurate) {
    const here = { lat: spot.lat, lng: spot.lng };
    if (!stats.anchor) change.anchor = here;
    else {
      const step = distanceM(stats.anchor, here);
      if (step >= WALK_STEP_M) {
        change.anchor = here;
        if (step <= WALK_JUMP_M) change.walkedM = (stats.walkedM ?? 0) + step;
      }
    }
  }
  const places = await db
    .select({
      id: gameHotspots.id,
      kind: gameHotspots.kind,
      lat: gameHotspots.lat,
      lng: gameHotspots.lng,
      radiusM: gameHotspots.radiusM,
      ruined: gameHotspots.ruined,
      landed: gameHotspots.landed,
    })
    .from(gameHotspots)
    .where(eq(gameHotspots.gameId, tribute.gameId));
  const here = places.filter((p) => !p.ruined && p.kind !== 'airdrop' && atBar(spot, p));
  // Only bars count for "bars visited".
  const visited = stats.bars ?? [];
  const fresh = here.filter((p) => p.kind === 'bar' && !visited.includes(p.id)).map((p) => p.id);
  if (fresh.length > 0) change.bars = [...visited, ...fresh];
  // Where they are now, and since when: arriving after a restock asks for a new photo.
  const stillThere = here.find((p) => p.id === tribute.atPlace?.hotspotId);
  const place = stillThere ?? here[0];
  const moved = (place?.id ?? null) !== (tribute.atPlace?.hotspotId ?? null);
  if (Object.keys(change).length === 0 && !moved) return;
  await db
    .update(tributes)
    .set({
      ...(Object.keys(change).length > 0
        ? { stats: sql`${tributes.stats} || ${JSON.stringify(change)}::jsonb` }
        : {}),
      ...(moved
        ? { atPlace: place ? { hotspotId: place.id, since: at.toISOString() } : null }
        : {}),
    })
    .where(eq(tributes.id, tribute.id));
}
