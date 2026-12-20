import { duePenalties, hazardKey, type PenaltyLog } from '@thirsty/core';
import { and, eq, sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import type { Database } from '../db/client.js';
import { gameEvents, games, tributes } from '../db/schema.js';
import type { LiveHub } from '../live.js';
import { hazardsOf } from './state.js';

/** How often the server checks who is outside the zone or in a hazard. */
export const PENALTY_CHECK_MS = 30_000;

/**
 * Hurts the tributes standing outside the zone or inside hazards in running games, each source at
 * most once per its interval. A tribute brought to 0 HP dies; the gamemaster announces it later.
 */
export async function applyPenalties(db: Database, hub: LiveHub, now = new Date()): Promise<void> {
  const running = await db.select().from(games).where(eq(games.status, 'running'));
  for (const game of running) {
    const hazards = await hazardsOf(db, game.id);
    const alive = await db
      .select()
      .from(tributes)
      .where(and(eq(tributes.gameId, game.id), eq(tributes.alive, true)));
    let changed = false;
    for (const t of alive) {
      const position =
        t.lastLat !== null && t.lastLng !== null && t.lastSeenAt
          ? { lat: t.lastLat, lng: t.lastLng, seenAt: t.lastSeenAt }
          : null;
      const penalties = duePenalties(position, game.zone, hazards, t.penaltyLog, now);
      if (penalties.length === 0) continue;
      const damage = penalties.reduce((sum, p) => sum + p.damage, 0);
      const log: PenaltyLog = { ...t.penaltyLog };
      for (const p of penalties) log[p.key] = now.toISOString();
      const hp = Math.max(0, t.hp - damage);
      await db.transaction(async (tx) => {
        await tx
          .update(tributes)
          .set({ hp, penaltyLog: log, ...(hp === 0 ? { alive: false, diedAt: now } : {}) })
          .where(and(eq(tributes.id, t.id), eq(tributes.alive, true)));
        await tx.insert(gameEvents).values(
          penalties.map((p) => ({
            gameId: game.id,
            tributeId: t.id,
            kind: 'damage' as const,
            message:
              p.key === 'zone'
                ? `You are outside the arena and lost ${p.damage} HP. Get back inside!`
                : `${p.label} hit you for ${p.damage} HP.`,
          })),
        );
      });
      changed = true;
    }
    if (changed) hub.gameChanged(game.id);
  }
}

export function schedulePenalties(db: Database, hub: LiveHub, log: FastifyBaseLogger) {
  const timer = setInterval(() => {
    applyPenalties(db, hub).catch((error: unknown) => log.error(error, 'Applying penalties failed'));
  }, PENALTY_CHECK_MS);
  return () => clearInterval(timer);
}

/**
 * A grace period: tributes aren't hurt by `key` until its interval has passed (a new, smaller
 * zone or a new hazard gives everyone time to get out).
 */
export async function startGrace(db: Database, gameId: number, key: 'zone' | number, at = new Date()) {
  const name = key === 'zone' ? 'zone' : hazardKey(key);
  await db
    .update(tributes)
    .set({ penaltyLog: sql`${tributes.penaltyLog} || jsonb_build_object(${name}::text, ${at.toISOString()}::text)` })
    .where(eq(tributes.gameId, gameId));
}
