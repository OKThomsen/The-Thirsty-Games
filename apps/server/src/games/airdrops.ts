import { AIRDROP_GONE_MS } from '@thirsty/core';
import { and, eq, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { gameEvents, gameHotspots, gamePhotos, games } from '../db/schema.js';
import type { LiveHub } from '../live.js';
import { recordMoment } from './moments.js';
import { lockGame, type Tx } from './places.js';

/** How often airdrops are checked: people are standing there waiting for it to land. */
export const AIRDROP_CHECK_MS = 3000;

/** Takes an airdrop off the map. The photos taken there stay, as ones taken anywhere. */
export async function removeAirdrop(tx: Tx, id: number) {
  await tx.update(gamePhotos).set({ hotspotId: null }).where(eq(gamePhotos.hotspotId, id));
  const [drop] = await tx.delete(gameHotspots).where(eq(gameHotspots.id, id)).returning();
  if (drop?.landed) await recordMoment(tx, drop.gameId, { kind: 'airdrop_end', id });
}

/**
 * Moves airdrops in running games along: they land when their time is up, and disappear
 * AIRDROP_GONE_MS after the last item was taken.
 */
export async function moveAirdrops(db: Database, hub: LiveHub, now = new Date()) {
  const active = await db
    .selectDistinct({ gameId: gameHotspots.gameId })
    .from(gameHotspots)
    .innerJoin(games, eq(games.id, gameHotspots.gameId))
    .where(and(eq(gameHotspots.kind, 'airdrop'), eq(games.status, 'running')));
  for (const { gameId } of active) {
    const changed = await db.transaction(async (tx) => {
      await lockGame(tx, gameId);
      const mine = and(eq(gameHotspots.gameId, gameId), eq(gameHotspots.kind, 'airdrop'));
      const landed = await tx
        .update(gameHotspots)
        .set({ landed: true })
        .where(and(mine, eq(gameHotspots.landed, false), lte(gameHotspots.landsAt, now)))
        .returning({ id: gameHotspots.id, lat: gameHotspots.lat, lng: gameHotspots.lng });
      for (const drop of landed) await recordMoment(tx, gameId, { kind: 'airdrop', ...drop }, now);
      if (landed.length > 0) {
        await tx.insert(gameEvents).values(
          landed.map(() => ({
            gameId,
            kind: 'airdrop' as const,
            message: '📦 The airdrop has landed! Take a photo right next to it to open it.',
          })),
        );
      }
      // The clock starts when it's empty (also when the gamemaster empties it), and stops when
      // something is put back.
      const empty = sql`jsonb_array_length(${gameHotspots.stock}) = 0`;
      await tx
        .update(gameHotspots)
        .set({ emptiedAt: now })
        .where(and(mine, eq(gameHotspots.landed, true), empty, isNull(gameHotspots.emptiedAt)));
      await tx
        .update(gameHotspots)
        .set({ emptiedAt: null })
        .where(and(mine, sql`not (${empty})`, isNotNull(gameHotspots.emptiedAt)));
      const gone = await tx
        .select({ id: gameHotspots.id })
        .from(gameHotspots)
        .where(and(mine, lte(gameHotspots.emptiedAt, new Date(now.getTime() - AIRDROP_GONE_MS))));
      for (const { id } of gone) await removeAirdrop(tx, id);
      return landed.length + gone.length > 0;
    });
    if (changed) hub.gameChanged(gameId);
  }
}
