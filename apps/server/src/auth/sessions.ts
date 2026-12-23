import { and, eq, gt, lte } from 'drizzle-orm';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import type { Database } from '../db/client.js';
import { gamemasters, gmSessions, users, userSessions } from '../db/schema.js';

export const SESSION_DAYS = 30;
const sessionExpiry = () => new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);

/** Only this hash is stored, so a copy of the database can't be used to log in. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export const newToken = () => randomBytes(32).toString('base64url');

/** Letters and digits that can't be mistaken for each other. */
const KEY_CHARACTERS = 'abcdefghjkmnpqrstuvwxyz23456789';
/** A key for OwnTracks: 20 characters (99 bits), short enough to type into a phone. */
export const newTrackingKey = () =>
  Array.from({ length: 20 }, () => KEY_CHARACTERS[randomInt(KEY_CHARACTERS.length)]).join('');

export interface SessionGamemaster {
  id: number;
  username: string;
}

export interface SessionUser {
  id: number;
  username: string;
  displayName: string;
  status: 'pending' | 'active';
  avatar: string | null;
}

export async function createGmSession(db: Database, gamemasterId: number): Promise<string> {
  const token = newToken();
  await db.delete(gmSessions).where(lte(gmSessions.expiresAt, new Date()));
  await db
    .insert(gmSessions)
    .values({ id: hashToken(token), gamemasterId, expiresAt: sessionExpiry() });
  return token;
}

export async function gamemasterForToken(
  db: Database,
  token: string,
): Promise<SessionGamemaster | null> {
  const [row] = await db
    .select({ id: gamemasters.id, username: gamemasters.username })
    .from(gmSessions)
    .innerJoin(gamemasters, eq(gamemasters.id, gmSessions.gamemasterId))
    .where(and(eq(gmSessions.id, hashToken(token)), gt(gmSessions.expiresAt, new Date())));
  return row ?? null;
}

export async function createUserSession(db: Database, userId: number): Promise<string> {
  const token = newToken();
  await db.delete(userSessions).where(lte(userSessions.expiresAt, new Date()));
  await db
    .insert(userSessions)
    .values({ id: hashToken(token), userId, expiresAt: sessionExpiry() });
  return token;
}

export async function userForToken(db: Database, token: string): Promise<SessionUser | null> {
  const [row] = await db
    .select({
      id: users.id,
      username: users.username,
      displayName: users.displayName,
      avatar: users.avatar,
      status: users.status,
    })
    .from(userSessions)
    .innerJoin(users, eq(users.id, userSessions.userId))
    .where(and(eq(userSessions.id, hashToken(token)), gt(userSessions.expiresAt, new Date())));
  return row ?? null;
}

export async function deleteSessions(db: Database, gmToken?: string, userToken?: string) {
  if (gmToken) await db.delete(gmSessions).where(eq(gmSessions.id, hashToken(gmToken)));
  if (userToken) await db.delete(userSessions).where(eq(userSessions.id, hashToken(userToken)));
}
