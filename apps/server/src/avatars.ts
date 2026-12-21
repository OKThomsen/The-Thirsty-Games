import { join } from 'node:path';
import { and, eq, ne } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Database } from './db/client.js';
import { games, tributes, users } from './db/schema.js';
import type { LiveHub } from './live.js';
import { contentType, mediaName, removeMedia, saveUpload } from './media.js';

/** Profile pictures are cropped and shrunk on the phone first: 5 MB is plenty. */
const MAX_AVATAR_BYTES = 5 * 1024 ** 2;
const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};
export const AVATAR_TYPES: Record<string, string> = Object.fromEntries(
  Object.entries(EXTENSIONS).map(([type, ext]) => [ext, type]),
);

export const avatarsDir = (photosDir: string) => join(photosDir, 'avatars');

/** Where the browser loads a user's picture; the file name in it changes with every new one. */
export const avatarUrl = (userId: number, file: string | null) =>
  file ? `/api/avatars/${userId}?v=${file.replace(/^.*-|\..*$/g, '')}` : null;

/** Tells every screen showing this user (their games, the gamemaster's lists) to reload. */
async function announce(db: Database, hub: LiveHub, userId: number) {
  const rows = await db
    .select({ gameId: tributes.gameId })
    .from(tributes)
    .innerJoin(games, eq(games.id, tributes.gameId))
    .where(and(eq(tributes.userId, userId), ne(games.status, 'finished')));
  for (const { gameId } of rows) hub.gameChanged(gameId);
  hub.gamesChanged();
}

/** Saves the raw image in the request as the user's picture, replacing the old one. */
export async function replaceAvatar(
  db: Database,
  hub: LiveHub,
  photosDir: string,
  userId: number,
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const [user] = await db.select({ avatar: users.avatar }).from(users).where(eq(users.id, userId));
  if (!user) return reply.code(404).send({ error: 'not_found' });
  const ext = EXTENSIONS[contentType(request)];
  if (!ext) return reply.code(415).send({ error: 'unsupported_photo' });
  const file = mediaName(`user-${userId}`, ext);
  const size = await saveUpload(request.raw, avatarsDir(photosDir), file, MAX_AVATAR_BYTES);
  if (size === 'too_large') return reply.code(413).send({ error: 'too_large' });
  if (size === 'empty') return reply.code(400).send({ error: 'empty' });
  await db.update(users).set({ avatar: file }).where(eq(users.id, userId));
  if (user.avatar) await removeMedia(avatarsDir(photosDir), user.avatar);
  await announce(db, hub, userId);
  return { avatar: avatarUrl(userId, file) };
}

/** Back to initials. */
export async function removeAvatar(
  db: Database,
  hub: LiveHub,
  photosDir: string,
  userId: number,
  reply: FastifyReply,
) {
  const [user] = await db.select({ avatar: users.avatar }).from(users).where(eq(users.id, userId));
  if (!user) return reply.code(404).send({ error: 'not_found' });
  await db.update(users).set({ avatar: null }).where(eq(users.id, userId));
  if (user.avatar) await removeMedia(avatarsDir(photosDir), user.avatar);
  await announce(db, hub, userId);
  return reply.code(204).send();
}

/** After the gamemaster renames a player. */
export const userChanged = announce;
