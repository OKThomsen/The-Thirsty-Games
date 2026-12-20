import { randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { and, count, desc, eq, inArray, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { requireGamemaster } from '../auth/plugin.js';
import type { Database } from '../db/client.js';
import { arenas, games, tributes, users } from '../db/schema.js';
import { buildRecap } from '../games/recap.js';
import type { LiveHub } from '../live.js';
import { idParams } from './schemas.js';

/** Recap videos can be long: up to 8 GB. */
const MAX_VIDEO_BYTES = 8 * 1024 ** 3;

const EXTENSIONS: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/x-matroska': 'mkv',
};

/**
 * The front page: what anyone may see without logging in. Past games (not test games) with their
 * recap, the game being played now (only what players see: how many remain), and the arenas.
 */
export const publicRoutes: FastifyPluginAsync<{ db: Database; recapsDir: string }> = async (
  app,
  { db, recapsDir },
) => {
  app.get('/public/overview', async () => {
    const shown = await db
      .select()
      .from(games)
      .where(and(eq(games.testMode, false), inArray(games.status, ['running', 'finished'])))
      .orderBy(desc(games.startedAt));
    const ids = shown.map((g) => g.id);
    const people =
      ids.length === 0
        ? []
        : await db
            .select({
              gameId: tributes.gameId,
              name: users.displayName,
              alive: tributes.alive,
              announced: sql<boolean>`${tributes.deathAnnouncedAt} is not null`,
            })
            .from(tributes)
            .innerJoin(users, eq(users.id, tributes.userId))
            .where(inArray(tributes.gameId, ids));
    const of = (id: number) => people.filter((p) => p.gameId === id);
    const arenaRows = await db.select().from(arenas).orderBy(desc(arenas.updatedAt));
    const played = await db
      .select({ arenaId: games.arenaId, n: count() })
      .from(games)
      .where(and(eq(games.testMode, false), inArray(games.status, ['running', 'finished'])))
      .groupBy(games.arenaId);
    return {
      live: shown
        .filter((g) => g.status === 'running')
        .map((g) => ({
          id: g.id,
          name: g.name,
          startedAt: g.startedAt,
          total: of(g.id).length,
          // Like on the phones: deaths count once they're announced.
          remaining: of(g.id).filter((p) => !p.announced).length,
        })),
      past: shown
        .filter((g) => g.status === 'finished')
        .sort((a, b) => (b.finishedAt?.getTime() ?? 0) - (a.finishedAt?.getTime() ?? 0))
        .map((g) => ({
          id: g.id,
          name: g.name,
          startedAt: g.startedAt,
          finishedAt: g.finishedAt,
          arenaName: arenaRows.find((a) => a.id === g.arenaId)?.name ?? null,
          tributes: of(g.id).length,
          winners: of(g.id)
            .filter((p) => p.alive)
            .map((p) => p.name),
          hasVideo: g.recap !== null,
        })),
      // Without their preset loot: that's for players to find out.
      arenas: arenaRows.map((a) => ({
        id: a.id,
        name: a.name,
        zone: a.zone,
        cornucopia: a.cornucopia,
        hotspots: a.hotspots.map(({ name, position, radiusM }) => ({ name, position, radiusM })),
        timesPlayed: played.find((p) => p.arenaId === a.id)?.n ?? 0,
      })),
    };
  });

  app.get<{ Params: { id: number } }>(
    '/public/games/:id',
    { schema: { params: idParams } },
    async (request, reply) => {
      const [game] = await db.select().from(games).where(eq(games.id, request.params.id));
      if (!game || game.status !== 'finished' || game.testMode)
        return reply.code(404).send({ error: 'not_found' });
      return buildRecap(db, game);
    },
  );

  /** The recap video, with Range support so it can be scrubbed through. */
  app.get<{ Params: { id: number } }>(
    '/public/games/:id/video',
    { schema: { params: idParams } },
    async (request, reply) => {
      const [game] = await db.select().from(games).where(eq(games.id, request.params.id));
      if (!game?.recap) return reply.code(404).send({ error: 'not_found' });
      const path = join(recapsDir, game.recap.file);
      const total = await stat(path).then(
        (s) => s.size,
        () => null,
      );
      if (total === null) return reply.code(404).send({ error: 'not_found' });
      reply.type(game.recap.type).header('accept-ranges', 'bytes');
      const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range ?? '');
      if (!range || (range[1] === '' && range[2] === '')) {
        reply.header('content-length', total);
        return reply.send(createReadStream(path));
      }
      let start: number;
      let end: number;
      if (range[1] === '') {
        // The last N bytes.
        start = Math.max(0, total - Number(range[2]));
        end = total - 1;
      } else {
        start = Number(range[1]);
        end = range[2] === '' ? total - 1 : Math.min(Number(range[2]), total - 1);
      }
      if (start > end || start >= total) {
        return reply.code(416).header('content-range', `bytes */${total}`).send();
      }
      return reply
        .code(206)
        .header('content-range', `bytes ${start}-${end}/${total}`)
        .header('content-length', end - start + 1)
        .send(createReadStream(path, { start, end }));
    },
  );
};

/** The gamemaster attaches (or removes) a finished game's recap video. */
export const recapRoutes: FastifyPluginAsync<{
  db: Database;
  hub: LiveHub;
  recapsDir: string;
}> = async (app, { db, hub, recapsDir }) => {
  app.addHook('preHandler', requireGamemaster);
  // The video arrives as the raw request body: streamed to disk, never held in memory.
  app.addContentTypeParser(/^video\//, (_request, _payload, done) => done(null));
  app.addContentTypeParser('application/octet-stream', (_request, _payload, done) => done(null));

  app.put<{ Params: { id: number } }>(
    '/games/:id/recap',
    { schema: { params: idParams } },
    async (request, reply) => {
      const [game] = await db.select().from(games).where(eq(games.id, request.params.id));
      if (!game) return reply.code(404).send({ error: 'not_found' });
      if (game.status !== 'finished') return reply.code(409).send({ error: 'not_finished' });
      const type = (request.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
      const ext = EXTENSIONS[type];
      if (!ext) return reply.code(415).send({ error: 'unsupported_video' });
      if (Number(request.headers['content-length'] ?? 0) > MAX_VIDEO_BYTES)
        return reply.code(413).send({ error: 'too_large' });

      await mkdir(recapsDir, { recursive: true });
      const file = `game-${game.id}-${randomBytes(6).toString('hex')}.${ext}`;
      const partial = join(recapsDir, `${file}.part`);
      let size = 0;
      const limit = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          size += chunk.length;
          callback(size > MAX_VIDEO_BYTES ? new Error('too_large') : null, chunk);
        },
      });
      try {
        await pipeline(request.raw, limit, createWriteStream(partial));
      } catch (error) {
        await rm(partial, { force: true });
        if ((error as Error).message === 'too_large')
          return reply.code(413).send({ error: 'too_large' });
        throw error;
      }
      if (size === 0) {
        await rm(partial, { force: true });
        return reply.code(400).send({ error: 'empty' });
      }
      await rename(partial, join(recapsDir, file));
      await db
        .update(games)
        .set({ recap: { file, type, size, uploadedAt: new Date().toISOString() } })
        .where(eq(games.id, game.id));
      if (game.recap) await rm(join(recapsDir, game.recap.file), { force: true });
      hub.gameChanged(game.id);
      return { type, size };
    },
  );

  app.delete<{ Params: { id: number } }>(
    '/games/:id/recap',
    { schema: { params: idParams } },
    async (request, reply) => {
      const [game] = await db.select().from(games).where(eq(games.id, request.params.id));
      if (!game?.recap) return reply.code(404).send({ error: 'not_found' });
      await db.update(games).set({ recap: null }).where(eq(games.id, game.id));
      await rm(join(recapsDir, game.recap.file), { force: true });
      hub.gameChanged(game.id);
      return reply.code(204).send();
    },
  );
};
