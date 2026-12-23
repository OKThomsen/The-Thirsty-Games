import { and, asc, eq, ne } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { requireGamemaster } from '../auth/plugin.js';
import type { Database } from '../db/client.js';
import { games, tributes, users } from '../db/schema.js';
import type { LiveHub } from '../live.js';
import { removeMedia } from '../media.js';
import { avatarsDir, avatarUrl, removeAvatar, replaceAvatar, userChanged } from '../avatars.js';

const idParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'integer', minimum: 1 } },
} as const;

/**
 * The gamemaster's list of player accounts: approve new sign-ups, rename players, set their
 * profile pictures, remove accounts.
 */
export const userRoutes: FastifyPluginAsync<{
  db: Database;
  hub: LiveHub;
  photosDir: string;
}> = async (app, { db, hub, photosDir }) => {
  app.addHook('preHandler', requireGamemaster);
  // Profile pictures arrive as the raw request body.
  app.addContentTypeParser(/^image\//, (_request, _payload, done) => done(null));

  app.get('/users', async () => {
    const rows = await db
      .select({
        id: users.id,
        username: users.username,
        displayName: users.displayName,
        avatar: users.avatar,
        status: users.status,
        createdAt: users.createdAt,
        trackingTokenHash: users.trackingTokenHash,
        trackedAt: users.trackedAt,
      })
      .from(users)
      .orderBy(asc(users.status), asc(users.displayName));
    // A player can be in one unfinished game at a time.
    const playing = await db
      .select({ userId: tributes.userId, game: games.name })
      .from(tributes)
      .innerJoin(games, eq(games.id, tributes.gameId))
      .where(and(ne(games.status, 'finished')));
    return rows.map(({ trackingTokenHash, ...u }) => ({
      ...u,
      hasTracking: trackingTokenHash !== null,
      avatar: avatarUrl(u.id, u.avatar),
      inGame: playing.find((p) => p.userId === u.id)?.game ?? null,
    }));
  });

  app.post<{ Params: { id: number } }>(
    '/users/:id/approve',
    { schema: { params: idParams } },
    async (request, reply) => {
      const [row] = await db
        .update(users)
        .set({ status: 'active' })
        .where(eq(users.id, request.params.id))
        .returning({ id: users.id });
      if (!row) return reply.code(404).send({ error: 'not_found' });
      hub.gamesChanged();
      return reply.code(204).send();
    },
  );

  /** Renames a player: the name shown in games, on maps and on /live. */
  app.patch<{ Params: { id: number }; Body: { displayName: string } }>(
    '/users/:id',
    {
      schema: {
        params: idParams,
        body: {
          type: 'object',
          required: ['displayName'],
          additionalProperties: false,
          properties: { displayName: { type: 'string', minLength: 1, maxLength: 40 } },
        },
      },
    },
    async (request, reply) => {
      const displayName = request.body.displayName.trim();
      if (!displayName) return reply.code(400).send({ error: 'display_name_required' });
      const [row] = await db
        .update(users)
        .set({ displayName })
        .where(eq(users.id, request.params.id))
        .returning({ id: users.id });
      if (!row) return reply.code(404).send({ error: 'not_found' });
      await userChanged(db, hub, row.id);
      return reply.code(204).send();
    },
  );

  /** Sets a player's profile picture (the raw image as the body). */
  app.put<{ Params: { id: number } }>(
    '/users/:id/avatar',
    { schema: { params: idParams } },
    (request, reply) => replaceAvatar(db, hub, photosDir, request.params.id, request, reply),
  );

  app.delete<{ Params: { id: number } }>(
    '/users/:id/avatar',
    { schema: { params: idParams } },
    (request, reply) => removeAvatar(db, hub, photosDir, request.params.id, reply),
  );

  /** Stops a player's OwnTracks key (a lost phone, say): they make a new one themselves. */
  app.delete<{ Params: { id: number } }>(
    '/users/:id/tracking',
    { schema: { params: idParams } },
    async (request, reply) => {
      const [row] = await db
        .update(users)
        .set({ trackingTokenHash: null, trackedAt: null })
        .where(eq(users.id, request.params.id))
        .returning({ id: users.id });
      if (!row) return reply.code(404).send({ error: 'not_found' });
      hub.gamesChanged();
      return reply.code(204).send();
    },
  );

  app.delete<{ Params: { id: number } }>(
    '/users/:id',
    { schema: { params: idParams } },
    async (request, reply) => {
      const [row] = await db
        .delete(users)
        .where(eq(users.id, request.params.id))
        .returning({ id: users.id, avatar: users.avatar });
      if (!row) return reply.code(404).send({ error: 'not_found' });
      if (row.avatar) await removeMedia(avatarsDir(photosDir), row.avatar);
      hub.gamesChanged();
      return reply.code(204).send();
    },
  );
};
