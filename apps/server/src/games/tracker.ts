import { TRACKER } from '@thirsty/core';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { gameEvents, tributes, users } from '../db/schema.js';
import { avatarUrl } from '../avatars.js';
import type { Tx } from './places.js';
import { positionOf } from './state.js';

/** Carries a tracker: the items list holds one. */
const carriesTracker = sql`${tributes.items} @> ${JSON.stringify([TRACKER])}::jsonb`;

/** The users following this tribute with a tracker: they get its positions live. */
export async function watchersOf(db: Database, tributeId: number): Promise<number[]> {
  const rows = await db
    .select({ userId: tributes.userId })
    .from(tributes)
    .where(and(eq(tributes.trackerTargetId, tributeId), eq(tributes.alive, true), carriesTracker));
  return rows.map((r) => r.userId);
}

/**
 * Who this tribute is tracking, for their own view: name, picture and last position. Never
 * whether the target is alive (a death stays secret until it's announced; their position just
 * stops where they fell). Null without a tracker, or once the target is announced fallen.
 */
export async function trackedBy(
  db: Database,
  tribute: { trackerTargetId: number | null; items: string[]; alive: boolean },
) {
  if (tribute.trackerTargetId === null || !tribute.alive || !tribute.items.includes(TRACKER))
    return null;
  const [row] = await db
    .select({ target: tributes, name: users.displayName, avatar: users.avatar })
    .from(tributes)
    .innerJoin(users, eq(users.id, tributes.userId))
    .where(and(eq(tributes.id, tribute.trackerTargetId), isNull(tributes.deathAnnouncedAt)));
  if (!row) return null;
  return {
    id: row.target.id,
    name: row.name,
    avatar: avatarUrl(row.target.userId, row.avatar),
    position: positionOf(row.target),
  };
}

/**
 * The fallen were just announced: trackers following them lose the signal and may pick someone
 * new. Each tracker's carrier gets a private note.
 */
export async function loseTrackedFallen(
  tx: Tx,
  gameId: number,
  fallen: { id: number; name: string }[],
) {
  if (fallen.length === 0) return;
  const lost = await tx
    .update(tributes)
    .set({ trackerTargetId: null })
    .where(
      and(
        eq(tributes.gameId, gameId),
        inArray(
          tributes.trackerTargetId,
          fallen.map((f) => f.id),
        ),
      ),
    )
    .returning({ id: tributes.id, alive: tributes.alive, items: tributes.items });
  const notes = lost
    .filter((t) => t.alive && t.items.includes(TRACKER))
    .map((t) => ({
      gameId,
      tributeId: t.id,
      kind: 'tracker' as const,
      message: 'Your tracker lost its signal. Use it again to track another tribute.',
    }));
  if (notes.length > 0) await tx.insert(gameEvents).values(notes);
}
