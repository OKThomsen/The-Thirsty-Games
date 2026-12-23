import {
  CACHE_MERGE_M,
  CACHE_VISIBLE_M,
  distanceM,
  atPlace,
  TRADE_DISTANCE_M,
  type LatLng,
} from '@thirsty/core';
import { and, eq, sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { gameCaches, gameHotspots, tributes } from '../db/schema.js';
import { positionOf } from './state.js';

export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
export type Db = Database | Tx;
type Tribute = typeof tributes.$inferSelect;
type Hotspot = typeof gameHotspots.$inferSelect;
type Spot = LatLng & { accuracyM?: number | null };

/** A position must be this fresh to count for being at a bar or a cache. */
export const AT_PLACE_FRESH_MS = 2 * 60 * 1000;
/** Caches are outdoors, and small: less slack. */
const CACHE_ACCURACY_ALLOWANCE_M = 10;
/** Trades happen inside bars too: the two phones' inaccuracy together counts up to this. */
const TRADE_ACCURACY_ALLOWANCE_M = 30;

/** Moves battles, trades and loot one at a time per game. */
export const lockGame = (tx: Tx, gameId: number) =>
  tx.execute(sql`select pg_advisory_xact_lock(4242, ${gameId})`);

/** The tribute's position if it's fresh enough to stand somewhere. */
export function freshPosition(t: Tribute, now = Date.now()) {
  const position = positionOf(t);
  return position && now - Date.parse(position.seenAt) <= AT_PLACE_FRESH_MS ? position : null;
}

/** Whether a spot is at a place. An airdrop still in the air isn't one yet. */
export const atBar = (
  spot: Spot,
  bar: Pick<Hotspot, 'lat' | 'lng' | 'radiusM' | 'kind' | 'landed'>,
) => bar.landed && atPlace(spot, bar);

export const nearCache = (spot: Spot, cache: LatLng) =>
  distanceM(spot, cache) <=
  CACHE_VISIBLE_M + Math.min(spot.accuracyM ?? 0, CACHE_ACCURACY_ALLOWANCE_M);

/**
 * Why these two are too far apart to trade, or null if they can. The other one having no fresh
 * position looks the same as being far away.
 */
export function tradeDistanceCheck(
  me: Tribute,
  them: Tribute | undefined,
): 'no_position' | 'trade_too_far' | null {
  const mine = freshPosition(me);
  if (!mine) return 'no_position';
  const theirs = them && freshPosition(them);
  if (!theirs) return 'trade_too_far';
  const slack = Math.min(
    (mine.accuracyM ?? 0) + (theirs.accuracyM ?? 0),
    TRADE_ACCURACY_ALLOWANCE_M,
  );
  return distanceM(mine, theirs) <= TRADE_DISTANCE_M + slack ? null : 'trade_too_far';
}

/** Why a tribute doesn't count as being at this bar, or null if they do. */
export function barCheck(
  tribute: Tribute,
  bar: Hotspot,
): 'ruined' | 'not_landed' | 'no_position' | 'not_at_bar' | null {
  if (bar.ruined) return 'ruined';
  if (!bar.landed) return 'not_landed';
  const position = freshPosition(tribute);
  if (!position) return 'no_position';
  return atBar(position, bar) ? null : 'not_at_bar';
}

/** The caches a player can see (and reach) from where they are. */
export async function cachesNear(db: Db, gameId: number, tribute: Tribute) {
  const position = freshPosition(tribute);
  if (!position) return [];
  const caches = await db.select().from(gameCaches).where(eq(gameCaches.gameId, gameId));
  return caches
    .filter((c) => nearCache(position, c))
    .map((c) => ({ id: c.id, lat: c.lat, lng: c.lng, items: c.items }));
}

/**
 * Leaves items at a spot: in the stock of the bar there, otherwise in a cache on the ground
 * (joining one that's right there). Returns where they went.
 */
export async function leaveItems(
  tx: Tx,
  gameId: number,
  items: string[],
  spot: Spot,
): Promise<{ bar: string; barId: number } | { cache: number } | null> {
  if (items.length === 0) return null;
  const bars = await tx.select().from(gameHotspots).where(eq(gameHotspots.gameId, gameId));
  // Not in an airdrop: that only empties.
  const bar = bars.find((b) => !b.ruined && b.kind !== 'airdrop' && atBar(spot, b));
  const add = JSON.stringify(items);
  if (bar) {
    await tx
      .update(gameHotspots)
      .set({ stock: sql`${gameHotspots.stock} || ${add}::jsonb` })
      .where(eq(gameHotspots.id, bar.id));
    return { bar: bar.name, barId: bar.id };
  }
  const caches = await tx.select().from(gameCaches).where(eq(gameCaches.gameId, gameId));
  const near = caches.find((c) => distanceM(spot, c) <= CACHE_MERGE_M);
  if (near) {
    await tx
      .update(gameCaches)
      .set({ items: sql`${gameCaches.items} || ${add}::jsonb` })
      .where(and(eq(gameCaches.id, near.id)));
    return { cache: near.id };
  }
  const [cache] = await tx
    .insert(gameCaches)
    .values({ gameId, lat: spot.lat, lng: spot.lng, items })
    .returning({ id: gameCaches.id });
  return { cache: cache!.id };
}
