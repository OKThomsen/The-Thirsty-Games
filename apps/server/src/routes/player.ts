import { asc, count, eq, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { requireActiveUser } from '../auth/plugin.js';
import type { Database } from '../db/client.js';
import { gameHotspots, tributes } from '../db/schema.js';
import { currentTributeOf, latestEvent, positionOf } from '../games/state.js';
import type { LiveHub } from '../live.js';

/**
 * A player's own view. Everything here acts on the logged-in user's own tribute only: there is
 * no tribute id in these routes to tamper with.
 */
export const playerRoutes: FastifyPluginAsync<{ db: Database; hub: LiveHub }> = async (app, { db, hub }) => {
  app.addHook('preHandler', requireActiveUser);

  /** The player's current game, or `{ game: null }` when they aren't in one. */
  app.get('/me/game', async (request) => {
    const current = await currentTributeOf(db, request.user!.id);
    if (!current) return { game: null };
    const { game, tribute } = current;
    const hotspots = await db
      .select()
      .from(gameHotspots)
      .where(eq(gameHotspots.gameId, game.id))
      .orderBy(asc(gameHotspots.name));
    // Other tributes stay secret: only how many there are, and how many haven't been announced
    // as fallen. Deaths count only once the gamemaster announces them.
    const [counts] = await db
      .select({ total: count(), remaining: sql`count(*) filter (where ${tributes.deathAnnouncedAt} is null)`.mapWith(Number) })
      .from(tributes)
      .where(eq(tributes.gameId, game.id));
    return {
      game: {
        id: game.id,
        name: game.name,
        status: game.status,
        zone: game.zone,
        cornucopia: game.cornucopia,
        hotspots: hotspots.map(({ gameId: _, ...h }) => h),
        total: counts?.total ?? 0,
        remaining: counts?.remaining ?? 0,
        latestEvent: await latestEvent(db, game.id),
      },
      me: {
        id: tribute.id,
        hp: tribute.hp,
        maxHp: tribute.maxHp,
        alive: tribute.alive,
        items: tribute.items,
        position: positionOf(tribute),
      },
    };
  });

  /** The phone's own GPS while the app is open. */
  app.post<{ Body: { lat: number; lng: number; accuracyM?: number } }>(
    '/me/position',
    {
      schema: {
        body: {
          type: 'object',
          required: ['lat', 'lng'],
          additionalProperties: false,
          properties: {
            lat: { type: 'number', minimum: -90, maximum: 90 },
            lng: { type: 'number', minimum: -180, maximum: 180 },
            accuracyM: { type: 'number', minimum: 0 },
          },
        },
      },
    },
    async (request, reply) => {
      const current = await currentTributeOf(db, request.user!.id);
      if (!current) return reply.code(409).send({ error: 'not_in_a_game' });
      const { tribute, game } = current;
      const seenAt = new Date();
      const { lat, lng } = request.body;
      const accuracyM = request.body.accuracyM ?? null;
      await db
        .update(tributes)
        .set({ lastLat: lat, lastLng: lng, lastAccuracyM: accuracyM, lastSource: 'browser', lastSeenAt: seenAt })
        .where(eq(tributes.id, tribute.id));
      hub.position({
        type: 'position',
        gameId: game.id,
        tributeId: tribute.id,
        userId: tribute.userId,
        lat,
        lng,
        accuracyM,
        battery: tribute.lastBattery,
        source: 'browser',
        seenAt: seenAt.toISOString(),
      });
      return reply.code(204).send();
    },
  );
};
