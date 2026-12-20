import fastifyCookie from '@fastify/cookie';
import type { FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import type { Database } from '../db/client.js';
import {
  gamemasterForToken,
  userForToken,
  type SessionGamemaster,
  type SessionUser,
} from './sessions.js';

export const GM_COOKIE = 'gm_session';
export const USER_COOKIE = 'user_session';

declare module 'fastify' {
  interface FastifyRequest {
    /** The logged-in gamemaster, or null. */
    gamemaster: SessionGamemaster | null;
    /** The logged-in player account, or null. */
    user: SessionUser | null;
  }
}

/** preHandler: gamemasters only. */
export async function requireGamemaster(request: FastifyRequest, reply: FastifyReply) {
  if (!request.gamemaster) return reply.code(401).send({ error: 'unauthorized' });
}

/** preHandler: approved player accounts only. */
export async function requireActiveUser(request: FastifyRequest, reply: FastifyReply) {
  if (!request.user) return reply.code(401).send({ error: 'unauthorized' });
  if (request.user.status !== 'active') return reply.code(403).send({ error: 'not_approved' });
}

/** Reads both session cookies on every request (WebSocket upgrades included). */
export const sessionPlugin = fp<{ db: Database }>(async (app, { db }) => {
  await app.register(fastifyCookie);
  app.decorateRequest('gamemaster', null);
  app.decorateRequest('user', null);
  app.addHook('onRequest', async (request) => {
    const gmToken = request.cookies[GM_COOKIE];
    request.gamemaster = gmToken ? await gamemasterForToken(db, gmToken) : null;
    const userToken = request.cookies[USER_COOKIE];
    request.user = userToken ? await userForToken(db, userToken) : null;
  });
});
