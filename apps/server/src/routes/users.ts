import { asc, eq } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { requireGamemaster } from '../auth/plugin.js';
import type { Database } from '../db/client.js';
import { users } from '../db/schema.js';
import type { LiveHub } from '../live.js';

const idParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'integer', minimum: 1 } },
} as const;

/** The gamemaster's list of player accounts: approve new sign-ups, remove accounts. */
export const userRoutes: FastifyPluginAsync<{ db: Database; hub: LiveHub }> = async (
  app,
  { db, hub },
) => {
  app.addHook('preHandler', requireGamemaster);

  app.get('/users', async () =>
    db
      .select({
        id: users.id,
        username: users.username,
        displayName: users.displayName,
        status: users.status,
        createdAt: users.createdAt,
      })
      .from(users)
      .orderBy(asc(users.status), asc(users.displayName)),
  );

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

  app.delete<{ Params: { id: number } }>(
    '/users/:id',
    { schema: { params: idParams } },
    async (request, reply) => {
      const [row] = await db
        .delete(users)
        .where(eq(users.id, request.params.id))
        .returning({ id: users.id });
      if (!row) return reply.code(404).send({ error: 'not_found' });
      hub.gamesChanged();
      return reply.code(204).send();
    },
  );
};
