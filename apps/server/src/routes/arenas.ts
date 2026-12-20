import type { ArenaLayout } from '@thirsty/core';
import { desc, eq } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { requireGamemaster } from '../auth/plugin.js';
import type { Database } from '../db/client.js';
import { arenas } from '../db/schema.js';
import { arenaSchema, idParams } from './schemas.js';

type ArenaBody = ArenaLayout & { name: string };

/** The gamemaster's arenas: play areas with a zone, a cornucopia and bars, reused across games. */
export const arenaRoutes: FastifyPluginAsync<{ db: Database }> = async (app, { db }) => {
  app.addHook('preHandler', requireGamemaster);

  app.get('/arenas', async () =>
    db
      .select({
        id: arenas.id,
        name: arenas.name,
        hotspots: arenas.hotspots,
        updatedAt: arenas.updatedAt,
      })
      .from(arenas)
      .orderBy(desc(arenas.updatedAt))
      .then((rows) =>
        rows.map(({ hotspots, ...row }) => ({ ...row, hotspotCount: hotspots.length })),
      ),
  );

  app.get<{ Params: { id: number } }>(
    '/arenas/:id',
    { schema: { params: idParams } },
    async (request, reply) => {
      const [arena] = await db.select().from(arenas).where(eq(arenas.id, request.params.id));
      return arena ?? reply.code(404).send({ error: 'not_found' });
    },
  );

  app.post<{ Body: ArenaBody }>(
    '/arenas',
    { schema: { body: arenaSchema } },
    async (request, reply) => {
      const [arena] = await db.insert(arenas).values(request.body).returning();
      return reply.code(201).send(arena);
    },
  );

  app.put<{ Params: { id: number }; Body: ArenaBody }>(
    '/arenas/:id',
    { schema: { params: idParams, body: arenaSchema } },
    async (request, reply) => {
      const [arena] = await db
        .update(arenas)
        .set({ ...request.body, updatedAt: new Date() })
        .where(eq(arenas.id, request.params.id))
        .returning();
      return arena ?? reply.code(404).send({ error: 'not_found' });
    },
  );

  app.delete<{ Params: { id: number } }>(
    '/arenas/:id',
    { schema: { params: idParams } },
    async (request, reply) => {
      const [row] = await db
        .delete(arenas)
        .where(eq(arenas.id, request.params.id))
        .returning({ id: arenas.id });
      if (!row) return reply.code(404).send({ error: 'not_found' });
      return reply.code(204).send();
    },
  );
};
