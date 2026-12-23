import { readOwnTracks } from '@thirsty/core';
import { and, eq } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { hashToken } from '../auth/sessions.js';
import type { Database } from '../db/client.js';
import { users } from '../db/schema.js';
import { acceptPosition } from '../games/positions.js';
import { currentTributeOf } from '../games/state.js';
import type { LiveHub } from '../live.js';

/** Messages are a few hundred bytes. */
const MAX_MESSAGE_BYTES = 64 * 1024;

/** The key in an `Authorization: Basic` header (its password), or null. */
function keyOf(header: string | undefined): string | null {
  const encoded = /^Basic\s+(\S+)$/i.exec(header ?? '')?.[1];
  if (!encoded) return null;
  const pair = Buffer.from(encoded, 'base64').toString('utf8');
  const colon = pair.indexOf(':');
  return colon === -1 ? null : pair.slice(colon + 1).trim() || null;
}

/**
 * Where players' OwnTracks apps send their positions. The key says who it is (the username is only
 * for show). Everything with a good key is answered with 200 and an empty list, also what we have no
 * use for: the apps send a refused message again and again, holding up the ones behind it.
 */
export const ownTracksRoutes: FastifyPluginAsync<{ db: Database; hub: LiveHub }> = async (
  app,
  { db, hub },
) => {
  // Also empty and broken messages.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', { parseAs: 'string' }, (_request, body, done) => {
    try {
      done(null, JSON.parse(body as string));
    } catch {
      done(null, null);
    }
  });

  app.post('/owntracks', { bodyLimit: MAX_MESSAGE_BYTES }, async (request, reply) => {
    const key = keyOf(request.headers.authorization);
    const now = new Date();
    const [user] = key
      ? await db
          .update(users)
          .set({ trackedAt: now })
          .where(and(eq(users.trackingTokenHash, hashToken(key)), eq(users.status, 'active')))
          .returning({ id: users.id })
      : [];
    if (!user)
      return reply
        .code(401)
        .header('www-authenticate', 'Basic realm="The Thirsty Games"')
        .send({ error: 'unauthorized' });
    const fix = readOwnTracks(request.body, now.getTime());
    // Outside a game nothing is kept but that the app works.
    const row = fix && (await currentTributeOf(db, user.id));
    if (row)
      await acceptPosition(db, hub, row, { ...fix, source: 'owntracks', at: new Date(fix.at) });
    return [];
  });
};
