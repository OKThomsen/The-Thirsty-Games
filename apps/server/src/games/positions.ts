import type { LatLng } from '@thirsty/core';
import { and, eq, isNull, lte, or } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { gameHotspots, tributes, type games } from '../db/schema.js';
import type { LiveHub } from '../live.js';
import { recordPosition } from './moments.js';
import { atBar, freshPosition } from './places.js';
import { positionOf } from './state.js';
import { trackMovement } from './stats.js';
import { spycamViewers } from './strikes.js';
import { watchersOf } from './tracker.js';

export type PositionSource = 'browser' | 'owntracks' | 'test';

export interface Fix extends LatLng {
  accuracyM: number | null;
  /** Left out: the source doesn't know. */
  battery?: number | null;
  source: PositionSource;
  /** When they were there. */
  at: Date;
}

/** A position put on the map by hand (testing mode) isn't overruled by the phone for this long. */
const TEST_HOLDS_MS = 2 * 60_000;
/** A fix this rough doesn't replace a better one that's younger than BETTER_HOLDS_MS. */
const ROUGH_M = 60;
const BETTER_HOLDS_MS = 60_000;

/**
 * Takes in where a tribute is, from whichever source: their marker moves, their walk and visits
 * count, and everyone who can see them hears about it. The newest fix counts: one that arrives late
 * (phones save them up without a signal) only fills in the walk for the recap. The fallen stay
 * where they fell, unless the gamemaster moves them in a test.
 */
export async function acceptPosition(
  db: Database,
  hub: LiveHub,
  { tribute, game }: { tribute: typeof tributes.$inferSelect; game: typeof games.$inferSelect },
  fix: Fix,
) {
  const { lat, lng, accuracyM, source, at } = fix;
  if (!tribute.alive && source !== 'test') return;
  const spot = { lat, lng, accuracyM };
  const before = positionOf(tribute);
  const played =
    tribute.alive && game.status === 'running' && game.startedAt !== null && at >= game.startedAt;
  if (before && source === 'owntracks') {
    const age = at.getTime() - Date.parse(before.seenAt);
    if (before.source === 'test' && age < TEST_HOLDS_MS) return;
    const rougher = (accuracyM ?? 0) > Math.max(ROUGH_M, before.accuracyM ?? 0);
    if (rougher && age >= 0 && age < BETTER_HOLDS_MS) return;
  }

  const battery = fix.battery ?? tribute.lastBattery;
  const [moved] = await db
    .update(tributes)
    .set({
      lastLat: lat,
      lastLng: lng,
      lastAccuracyM: accuracyM,
      lastBattery: battery,
      lastSource: source,
      lastSeenAt: at,
    })
    .where(
      and(
        eq(tributes.id, tribute.id),
        // They may have died just now.
        source === 'test' ? undefined : eq(tributes.alive, true),
        or(isNull(tributes.lastSeenAt), lte(tributes.lastSeenAt, at)),
      ),
    )
    .returning({ id: tributes.id });
  if (!moved) {
    if (played) await recordPosition(db, tribute, spot, at);
    return;
  }

  // Which places they stand at, before and after: their own view of those changes.
  const places = await db
    .select({
      id: gameHotspots.id,
      lat: gameHotspots.lat,
      lng: gameHotspots.lng,
      radiusM: gameHotspots.radiusM,
      kind: gameHotspots.kind,
      landed: gameHotspots.landed,
    })
    .from(gameHotspots)
    .where(eq(gameHotspots.gameId, game.id));
  const whereabouts = (at: Parameters<typeof atBar>[0] | null) =>
    places
      .filter((h) => at !== null && atBar(at, h))
      .map((h) => h.id)
      .join(',');
  const placesBefore = whereabouts(freshPosition(tribute));
  if (played) await trackMovement(db, tribute, spot, at);
  hub.position(
    {
      type: 'position',
      gameId: game.id,
      tributeId: tribute.id,
      userId: tribute.userId,
      lat,
      lng,
      accuracyM,
      battery,
      source,
      seenAt: at.toISOString(),
    },
    await watchersOf(db, tribute.id),
  );
  // Arrived at a place or left one: what they may see of it changed.
  if (whereabouts(spot) !== placesBefore) hub.refresh(game.id, [tribute.userId]);
  // Spycams that saw them before or see them now: their owners' view changes.
  hub.refresh(
    game.id,
    await spycamViewers(db, game.id, tribute.id, [spot, ...(before ? [before] : [])]),
  );
}
