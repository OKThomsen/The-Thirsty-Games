import { eq, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { FailedLogins } from '../auth/failedLogins.js';
import { hashPassword, verifyPassword } from '../auth/password.js';
import { GM_COOKIE, USER_COOKIE } from '../auth/plugin.js';
import {
  createGmSession,
  createUserSession,
  deleteSessions,
  SESSION_DAYS,
} from '../auth/sessions.js';
import type { Database } from '../db/client.js';
import { gamemasters, users } from '../db/schema.js';
import { avatarUrl } from '../avatars.js';
import type { LiveHub } from '../live.js';

export interface AuthRoutesOptions {
  db: Database;
  hub: LiveHub;
  secureCookies: boolean;
}

// Checked when the username doesn't exist, so response time doesn't reveal which names exist.
const dummyHash = hashPassword('not a real password');

const credentialsSchema = {
  type: 'object',
  required: ['username', 'password'],
  additionalProperties: false,
  properties: {
    username: { type: 'string', minLength: 1, maxLength: 100 },
    password: { type: 'string', minLength: 1, maxLength: 200 },
  },
} as const;

/**
 * Login (one form for gamemasters and players; gamemaster names are tried first), logout,
 * sign-up and "who am I". There is deliberately no route that creates gamemasters.
 */
export const authRoutes: FastifyPluginAsync<AuthRoutesOptions> = async (
  app,
  { db, hub, secureCookies },
) => {
  const cookieOptions = {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: secureCookies,
  } as const;
  const maxAge = SESSION_DAYS * 24 * 60 * 60;
  const failures = new FailedLogins();

  app.post<{ Body: { username: string; password: string } }>(
    '/auth/login',
    { schema: { body: credentialsSchema } },
    async (request, reply) => {
      const { username, password } = request.body;
      if (failures.blocked(request.ip, username)) {
        return reply.code(429).send({ error: 'too_many_attempts' });
      }
      const wrong = () => {
        failures.failed(request.ip, username);
        return reply.code(401).send({ error: 'invalid_credentials' });
      };
      const [gm] = await db.select().from(gamemasters).where(eq(gamemasters.username, username));
      if (gm) {
        if (!(await verifyPassword(password, gm.passwordHash))) return wrong();
        reply.setCookie(GM_COOKIE, await createGmSession(db, gm.id), { ...cookieOptions, maxAge });
        return { role: 'gamemaster' };
      }
      const [user] = await db
        .select()
        .from(users)
        .where(eq(sql`lower(${users.username})`, username.trim().toLowerCase()));
      const valid = await verifyPassword(password, user?.passwordHash ?? (await dummyHash));
      if (!user || !valid) return wrong();
      reply.setCookie(USER_COOKIE, await createUserSession(db, user.id), {
        ...cookieOptions,
        maxAge,
      });
      return { role: 'player' };
    },
  );

  app.post<{ Body: { username: string; displayName: string; password: string } }>(
    '/auth/signup',
    {
      schema: {
        body: {
          type: 'object',
          required: ['username', 'displayName', 'password'],
          additionalProperties: false,
          properties: {
            username: { type: 'string', minLength: 2, maxLength: 40, pattern: '^[A-Za-z0-9_.-]+$' },
            displayName: { type: 'string', minLength: 1, maxLength: 40 },
            password: { type: 'string', minLength: 8, maxLength: 200 },
          },
        },
      },
    },
    async (request, reply) => {
      const username = request.body.username.trim();
      const displayName = request.body.displayName.trim();
      if (!displayName) return reply.code(400).send({ error: 'display_name_required' });
      const [gm] = await db
        .select({ id: gamemasters.id })
        .from(gamemasters)
        .where(eq(sql`lower(${gamemasters.username})`, username.toLowerCase()));
      const [taken] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(sql`lower(${users.username})`, username.toLowerCase()));
      if (gm || taken) return reply.code(409).send({ error: 'username_taken' });
      const [user] = await db
        .insert(users)
        .values({ username, displayName, passwordHash: await hashPassword(request.body.password) })
        .returning({ id: users.id });
      reply.setCookie(USER_COOKIE, await createUserSession(db, user!.id), {
        ...cookieOptions,
        maxAge,
      });
      // The gamemaster's list of accounts waiting for approval.
      hub.gamesChanged();
      return reply.code(201).send({ role: 'player' });
    },
  );

  app.post('/auth/logout', async (request, reply) => {
    await deleteSessions(db, request.cookies[GM_COOKIE], request.cookies[USER_COOKIE]);
    reply.clearCookie(GM_COOKIE, cookieOptions);
    reply.clearCookie(USER_COOKIE, cookieOptions);
    return reply.code(204).send();
  });

  /** Who is logged in. A gamemaster session wins if a browser somehow has both. */
  app.get('/auth/me', async (request, reply) => {
    if (request.gamemaster) {
      return { role: 'gamemaster', username: request.gamemaster.username };
    }
    if (request.user) {
      const { id, username, displayName, status, avatar } = request.user;
      return { role: 'player', username, displayName, status, avatar: avatarUrl(id, avatar) };
    }
    return reply.code(401).send({ error: 'unauthorized' });
  });
};
