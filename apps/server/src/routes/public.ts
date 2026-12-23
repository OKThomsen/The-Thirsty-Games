import { join } from 'node:path';
import { and, count, desc, eq, inArray, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { requireGamemaster } from '../auth/plugin.js';
import type { Database } from '../db/client.js';
import { battleVideos, arenas, gamePhotos, games, tributes, users } from '../db/schema.js';
import { AVATAR_TYPES, avatarsDir } from '../avatars.js';
import { buildRecap } from '../games/recap.js';
import { startReplay, stopReplay } from '../replay/job.js';
import { battlesDir } from '../games/battleVideos.js';
import type { LiveHub } from '../live.js';
import { contentType, mediaName, removeMedia, saveUpload, sendMedia } from '../media.js';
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
export const publicRoutes: FastifyPluginAsync<{
  db: Database;
  recapsDir: string;
  photosDir: string;
}> = async (app, { db, recapsDir, photosDir }) => {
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
        hotspots: a.hotspots.map(({ kind, name, position, radiusM }) => ({
          kind: kind ?? 'bar',
          name,
          position,
          radiusM,
        })),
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
      return sendMedia(request, reply, join(recapsDir, game.recap.file), game.recap.type);
    },
  );

  /**
   * A photo from a point of interest: for the gamemaster, the tribute who took it, and, once the
   * game is over (and not a test), everyone.
   */
  app.get<{ Params: { id: number } }>(
    '/photos/:id',
    { schema: { params: idParams } },
    async (request, reply) => {
      const [row] = await db
        .select({ photo: gamePhotos, game: games, userId: tributes.userId })
        .from(gamePhotos)
        .innerJoin(games, eq(games.id, gamePhotos.gameId))
        .innerJoin(tributes, eq(tributes.id, gamePhotos.tributeId))
        .where(eq(gamePhotos.id, request.params.id));
      if (!row) return reply.code(404).send({ error: 'not_found' });
      const isPublic = row.game.status === 'finished' && !row.game.testMode;
      const allowed = isPublic || request.gamemaster !== null || request.user?.id === row.userId;
      if (!allowed) return reply.code(404).send({ error: 'not_found' });
      return sendMedia(
        request,
        reply,
        join(photosDir, row.photo.file),
        row.photo.type,
        isPublic ? 'public, max-age=86400' : 'private, max-age=3600',
      );
    },
  );
};

/** A profile picture: to anyone logged in (they show on the maps and on /live). */
export const avatarRoutes: FastifyPluginAsync<{ db: Database; photosDir: string }> = async (
  app,
  { db, photosDir },
) => {
  app.get<{ Params: { id: number } }>(
    '/avatars/:id',
    { schema: { params: idParams } },
    async (request, reply) => {
      if (!request.gamemaster && !request.user) return reply.code(404).send({ error: 'not_found' });
      const [user] = await db
        .select({ avatar: users.avatar })
        .from(users)
        .where(eq(users.id, request.params.id));
      if (!user?.avatar) return reply.code(404).send({ error: 'not_found' });
      const type = AVATAR_TYPES[user.avatar.split('.').pop()!] ?? 'image/jpeg';
      // The URL changes with every new picture, so it can be kept for long.
      return sendMedia(
        request,
        reply,
        join(avatarsDir(photosDir), user.avatar),
        type,
        'private, max-age=604800, immutable',
      );
    },
  );
};

/** A filmed battle: the gamemaster, whoever filmed it, or anyone once the game is over. */
export const battleVideoRoutes: FastifyPluginAsync<{ db: Database; photosDir: string }> = async (
  app,
  { db, photosDir },
) => {
  app.get<{ Params: { id: number } }>(
    '/battle-videos/:id',
    { schema: { params: idParams } },
    async (request, reply) => {
      const [row] = await db
        .select({ video: battleVideos, game: games, userId: tributes.userId })
        .from(battleVideos)
        .innerJoin(games, eq(games.id, battleVideos.gameId))
        .innerJoin(tributes, eq(tributes.id, battleVideos.tributeId))
        .where(eq(battleVideos.id, request.params.id));
      if (!row?.video.file || !row.video.type) return reply.code(404).send({ error: 'not_found' });
      const isPublic = row.game.status === 'finished' && !row.game.testMode;
      const allowed = isPublic || request.gamemaster !== null || request.user?.id === row.userId;
      if (!allowed) return reply.code(404).send({ error: 'not_found' });
      return sendMedia(
        request,
        reply,
        join(battlesDir(photosDir), row.video.file),
        row.video.type,
        isPublic ? 'public, max-age=86400' : 'private, max-age=3600',
      );
    },
  );
};

/** The gamemaster attaches (or removes) a finished game's recap video. */
export const recapRoutes: FastifyPluginAsync<{
  db: Database;
  hub: LiveHub;
  recapsDir: string;
  photosDir: string;
}> = async (app, { db, hub, recapsDir, photosDir }) => {
  app.addHook('preHandler', requireGamemaster);

  /**
   * Makes a recap video from everything that happened in a finished game. It becomes a draft only
   * the gamemaster sees, until they publish it.
   */
  app.post<{ Params: { id: number } }>(
    '/games/:id/recap-video',
    { schema: { params: idParams } },
    async (request, reply) => {
      const [game] = await db.select().from(games).where(eq(games.id, request.params.id));
      if (!game) return reply.code(404).send({ error: 'not_found' });
      if (game.status !== 'finished' || !game.startedAt)
        return reply.code(409).send({ error: 'not_finished' });
      const old = game.recapDraft;
      if (old?.status === 'queued' || old?.status === 'rendering')
        return reply.code(409).send({ error: 'already_making' });
      await startReplay({ db, hub, log: app.log, recapsDir, photosDir }, game.id);
      if (old?.file) await removeMedia(recapsDir, old.file);
      return reply.code(202).send({ ok: true });
    },
  );

  /** Stops making the video, or throws the draft away. */
  app.delete<{ Params: { id: number } }>(
    '/games/:id/recap-video',
    { schema: { params: idParams } },
    async (request, reply) => {
      const [game] = await db.select().from(games).where(eq(games.id, request.params.id));
      if (!game?.recapDraft) return reply.code(404).send({ error: 'not_found' });
      await db.update(games).set({ recapDraft: null }).where(eq(games.id, game.id));
      stopReplay(game.id);
      if (game.recapDraft.file) await removeMedia(recapsDir, game.recapDraft.file);
      hub.gameChanged(game.id);
      return reply.code(204).send();
    },
  );

  /** The draft, for the gamemaster to watch. */
  app.get<{ Params: { id: number } }>(
    '/games/:id/recap-video',
    { schema: { params: idParams } },
    async (request, reply) => {
      const [game] = await db.select().from(games).where(eq(games.id, request.params.id));
      if (!game?.recapDraft?.file) return reply.code(404).send({ error: 'not_found' });
      return sendMedia(request, reply, join(recapsDir, game.recapDraft.file), 'video/mp4');
    },
  );

  /** Puts the draft on the game's public page, in place of the video there. */
  app.post<{ Params: { id: number } }>(
    '/games/:id/recap-video/publish',
    { schema: { params: idParams } },
    async (request, reply) => {
      const [game] = await db.select().from(games).where(eq(games.id, request.params.id));
      const draft = game?.recapDraft;
      if (!game || !draft?.file) return reply.code(404).send({ error: 'not_found' });
      const recap = {
        file: draft.file,
        type: 'video/mp4',
        size: draft.size ?? 0,
        uploadedAt: new Date().toISOString(),
      };
      await db.update(games).set({ recap, recapDraft: null }).where(eq(games.id, game.id));
      if (game.recap) await removeMedia(recapsDir, game.recap.file);
      hub.gameChanged(game.id);
      return reply.code(204).send();
    },
  );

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
      const type = contentType(request);
      const ext = EXTENSIONS[type];
      if (!ext) return reply.code(415).send({ error: 'unsupported_video' });
      if (Number(request.headers['content-length'] ?? 0) > MAX_VIDEO_BYTES)
        return reply.code(413).send({ error: 'too_large' });
      const file = mediaName(`game-${game.id}`, ext);
      const size = await saveUpload(request.raw, recapsDir, file, MAX_VIDEO_BYTES);
      if (size === 'too_large') return reply.code(413).send({ error: 'too_large' });
      if (size === 'empty') return reply.code(400).send({ error: 'empty' });
      await db
        .update(games)
        .set({ recap: { file, type, size, uploadedAt: new Date().toISOString() } })
        .where(eq(games.id, game.id));
      if (game.recap) await removeMedia(recapsDir, game.recap.file);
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
      await removeMedia(recapsDir, game.recap.file);
      hub.gameChanged(game.id);
      return reply.code(204).send();
    },
  );
};
