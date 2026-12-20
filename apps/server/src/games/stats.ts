import {
  distanceM,
  WALK_JUMP_M,
  WALK_MAX_ACCURACY_M,
  WALK_STEP_M,
  type LatLng,
  type TributeStats,
} from '@thirsty/core';
import { and, eq, sql, type SQL } from 'drizzle-orm';
import { gameHotspots, tributes } from '../db/schema.js';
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
) {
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
  const bars = await db
    .select({
      id: gameHotspots.id,
      lat: gameHotspots.lat,
      lng: gameHotspots.lng,
      radiusM: gameHotspots.radiusM,
    })
    .from(gameHotspots)
    .where(and(eq(gameHotspots.gameId, tribute.gameId), eq(gameHotspots.kind, 'bar')));
  const visited = stats.bars ?? [];
  const fresh = bars.filter((b) => !visited.includes(b.id) && atBar(spot, b)).map((b) => b.id);
  if (fresh.length > 0) change.bars = [...visited, ...fresh];
  if (Object.keys(change).length === 0) return;
  await db
    .update(tributes)
    .set({ stats: sql`${tributes.stats} || ${JSON.stringify(change)}::jsonb` })
    .where(eq(tributes.id, tribute.id));
}
