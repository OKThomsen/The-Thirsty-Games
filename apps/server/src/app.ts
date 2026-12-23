import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify from 'fastify';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sessionPlugin } from './auth/plugin.js';
import type { Database } from './db/client.js';
import { LiveHub } from './live.js';
import { arenaRoutes } from './routes/arenas.js';
import { authRoutes } from './routes/auth.js';
import { gameRoutes } from './routes/games.js';
import { ownTracksRoutes } from './routes/owntracks.js';
import { playerRoutes } from './routes/player.js';
import { avatarRoutes, battleVideoRoutes, publicRoutes, recapRoutes } from './routes/public.js';
import { failInterruptedReplays, stopAllReplays } from './replay/job.js';
import { resumeProcessing } from './games/battleVideos.js';
import { userRoutes } from './routes/users.js';
import { wsRoutes } from './routes/ws.js';

export interface AppOptions {
  db: Database;
  /** Built frontend to serve. Leave unset in development, where Vite serves it. */
  webDist?: string;
  secureCookies?: boolean;
  /** The reverse proxy's addresses, in Fastify's `trustProxy` form (e.g. "uniquelocal"). */
  trustProxy?: string;
  /** Where recap videos are kept. */
  recapsDir?: string;
  /** Where photos from points of interest are kept. */
  photosDir?: string;
  logger?: boolean;
  hub?: LiveHub;
}

export async function buildApp({
  db,
  webDist,
  secureCookies = false,
  trustProxy,
  recapsDir = join(process.cwd(), 'data', 'recaps'),
  photosDir = join(process.cwd(), 'data', 'photos'),
  logger = true,
  hub = new LiveHub(),
}: AppOptions) {
  const app = Fastify({ logger, forceCloseConnections: true, trustProxy: trustProxy ?? false });
  await app.register(fastifyWebsocket);
  await app.register(sessionPlugin, { db });
  app.get('/api/health', async () => ({ ok: true }));
  await app.register(authRoutes, { prefix: '/api', db, hub, secureCookies });
  await app.register(userRoutes, { prefix: '/api', db, hub, photosDir });
  await app.register(arenaRoutes, { prefix: '/api', db });
  await app.register(gameRoutes, { prefix: '/api', db, hub, recapsDir, photosDir });
  await app.register(playerRoutes, { prefix: '/api', db, hub, photosDir });
  await app.register(ownTracksRoutes, { prefix: '/api', db, hub });
  await app.register(wsRoutes, { prefix: '/api', hub });
  await app.register(publicRoutes, { prefix: '/api', db, recapsDir, photosDir });
  await app.register(battleVideoRoutes, { prefix: '/api', db, photosDir });
  await app.register(avatarRoutes, { prefix: '/api', db, photosDir });
  // Battle videos that were being converted when the server stopped.
  app.addHook('onReady', () => resumeProcessing(db, hub, photosDir, app.log));
  await app.register(recapRoutes, { prefix: '/api', db, hub, recapsDir, photosDir });
  app.addHook('onReady', () => failInterruptedReplays(db, recapsDir));
  app.addHook('onClose', async () => stopAllReplays());

  if (webDist) {
    await app.register(fastifyStatic, { root: webDist, wildcard: false });
    // Client-side routes (/gm, /live, …) all load the single-page app.
    const index = readFileSync(join(webDist, 'index.html'), 'utf8');
    app.setNotFoundHandler((request, reply) => {
      if (request.method === 'GET' && !request.url.startsWith('/api/')) {
        return reply
          .type('text/html; charset=utf-8')
          .header('cache-control', 'no-cache')
          .send(index);
      }
      return reply.code(404).send({ error: 'not_found' });
    });
  }
  return app;
}
