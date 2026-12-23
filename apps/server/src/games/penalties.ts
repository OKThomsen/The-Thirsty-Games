import {
  duePenalties,
  hazardKey,
  intervalText,
  recordHits,
  zoneAt,
  ZONE_DAMAGE,
  ZONE_INTERVAL_S,
  type Death,
} from '@thirsty/core';
import { and, eq, inArray, lte, sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import type { Database } from '../db/client.js';
import { gameEvents, gameHazards, games, tributes } from '../db/schema.js';
import type { LiveHub } from '../live.js';
import { AIRDROP_CHECK_MS, moveAirdrops } from './airdrops.js';
import { releaseExpiredSpoils } from './battles.js';
import { hazardMoment, recordMoment } from './moments.js';
import { districtOf, hazardsOf } from './state.js';
import { bumpStats } from './stats.js';
import { landDueAirstrikes } from './strikes.js';

/** How often the server checks who is outside the zone or in a hazard. */
export const PENALTY_CHECK_MS = 15_000;

/**
 * Hurts the tributes standing outside the zone or inside hazards in running games, each source at
 * most once per its interval, measured against the zone as it is now (mid-shrink included). A
 * tribute brought to 0 HP dies; the gamemaster announces it later.
 */
export async function applyPenalties(db: Database, hub: LiveHub, now = new Date()): Promise<void> {
  // First: a hazard whose time is up doesn't get a last hit in.
  await endDueHazards(db, hub, now);
  const running = await db.select().from(games).where(eq(games.status, 'running'));
  for (const found of running) {
    const game = await advanceZone(db, hub, found, now);
    const zone = zoneAt(game.zone, game.zoneShrink, now.getTime());
    await startDueHazards(db, hub, game.id, now);
    const hazards = await hazardsOf(db, game.id);
    const needDistricts = hazards.some((h) => h.district !== null);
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
      const penalties = duePenalties(
        position,
        zone,
        hazards,
        t.penaltyLog,
        now,
        needDistricts ? districtOf(game, t) : null,
      );
      if (penalties.length === 0) continue;
      const damage = penalties.reduce((sum, p) => sum + p.damage, 0);
      const log = recordHits(t.penaltyLog, penalties, now);
      const hp = Math.max(0, t.hp - damage);
      const zoneDamage = penalties
        .filter((p) => p.key === 'zone')
        .reduce((s, p) => s + p.damage, 0);
      // What finished them: a hazard if one hit them now, else the zone.
      const hazard = penalties.find((p) => p.key !== 'zone');
      const death: Death = hazard ? { cause: 'hazard', detail: hazard.label } : { cause: 'zone' };
      await db.transaction(async (tx) => {
        await tx
          .update(tributes)
          .set({
            hp,
            penaltyLog: log,
            stats: bumpStats({ zoneDamage, hazardDamage: damage - zoneDamage }),
            ...(hp === 0 ? { alive: false, diedAt: now, death } : {}),
          })
          .where(and(eq(tributes.id, t.id), eq(tributes.alive, true)));
        // These hurt every few seconds: tell them once each time they walk into it.
        const told = penalties.filter((p) => p.first);
        if (told.length === 0) return;
        await tx.insert(gameEvents).values(
          told.map((p) => ({
            gameId: game.id,
            tributeId: t.id,
            kind: 'damage' as const,
            message:
              p.key === 'zone'
                ? `You are outside the arena and lose ${ZONE_DAMAGE} HP every ${ZONE_INTERVAL_S} seconds. Get back inside!`
                : `You are in the ${p.label} and lose ${p.damage} HP every ${intervalText(
                    hazards.find((h) => hazardKey(h.id) === p.key)!.intervalS,
                  )}. Get out!`,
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
    applyPenalties(db, hub).catch((error: unknown) =>
      log.error(error, 'Applying penalties failed'),
    );
    landDueAirstrikes(db, hub).catch((error: unknown) =>
      log.error(error, 'Landing airstrikes failed'),
    );
    // The winner of a fight had their time to loot: leave the rest where the fight was.
    releaseExpiredSpoils(db)
      .then((gameIds) => gameIds.forEach((id) => hub.gameChanged(id)))
      .catch((error: unknown) => log.error(error, 'Releasing loot failed'));
  }, PENALTY_CHECK_MS);
  // Things with a countdown on everyone's screen: checked more often.
  const airdrops = setInterval(() => {
    endDueHazards(db, hub).catch((error: unknown) => log.error(error, 'Ending hazards failed'));
    moveAirdrops(db, hub).catch((error: unknown) => log.error(error, 'Moving airdrops failed'));
  }, AIRDROP_CHECK_MS);
  return () => {
    clearInterval(timer);
    clearInterval(airdrops);
  };
}

const minutesText = (min: number) => {
  const n = Math.round(min);
  return `${n} minute${n === 1 ? '' : 's'}`;
};

/** Hazards in running games that have lasted as long as they were set to clear by themselves. */
async function endDueHazards(db: Database, hub: LiveHub, now = new Date()) {
  const running = db.select({ id: games.id }).from(games).where(eq(games.status, 'running'));
  const over = await db.transaction(async (tx) => {
    const rows = await tx
      .delete(gameHazards)
      .where(
        and(
          eq(gameHazards.started, true),
          lte(gameHazards.endsAt, now),
          inArray(gameHazards.gameId, running),
        ),
      )
      .returning();
    if (rows.length > 0) {
      for (const h of rows) await recordMoment(tx, h.gameId, { kind: 'hazard_end', id: h.id }, now);
      await tx.insert(gameEvents).values(
        rows.map((h) => ({
          gameId: h.gameId,
          kind: 'hazard' as const,
          message: `The ${h.name} has cleared.`,
        })),
      );
    }
    return rows;
  });
  for (const gameId of new Set(over.map((h) => h.gameId))) hub.gameChanged(gameId);
}

/** Hazards whose warning time is up take effect: everyone hears of it, and they start to hurt. */
async function startDueHazards(db: Database, hub: LiveHub, gameId: number, now: Date) {
  const due = await db
    .update(gameHazards)
    .set({
      started: true,
      // It starts a little after its time: it lasts as long as was set all the same.
      endsAt: sql`${gameHazards.endsAt} + (${now.toISOString()}::timestamptz - ${gameHazards.startsAt})`,
    })
    .where(
      and(
        eq(gameHazards.gameId, gameId),
        eq(gameHazards.started, false),
        lte(gameHazards.startsAt, now),
      ),
    )
    .returning();
  if (due.length === 0) return;
  for (const h of due) await recordMoment(db, gameId, hazardMoment(h), now);
  await db.insert(gameEvents).values(
    due.map((h) => ({
      gameId,
      kind: 'hazard' as const,
      message: `☣ ${h.name} has ${h.district === null ? 'arrived' : `filled ${h.district}`}! It costs ${h.damage} HP every ${intervalText(h.intervalS)} inside it.${h.endsAt ? ` It clears in ${minutesText((h.endsAt.getTime() - now.getTime()) / 60_000)}.` : ''}`,
    })),
  );
  hub.gameChanged(gameId);
}

/**
 * A grace period: tributes aren't hurt by `key` until its interval has passed (a new, smaller
 * zone or a new hazard gives everyone time to get out).
 */
export async function startGrace(
  db: Database,
  gameId: number,
  key: 'zone' | number,
  at = new Date(),
) {
  const name = key === 'zone' ? 'zone' : hazardKey(key);
  await db
    .update(tributes)
    .set({
      penaltyLog: sql`${tributes.penaltyLog} || jsonb_build_object(${name}::text, ${at.toISOString()}::text)`,
    })
    .where(eq(tributes.gameId, gameId));
}

type Game = typeof games.$inferSelect;

/**
 * Moves an announced zone shrink along: news when it starts closing in, and when it's done the
 * target becomes the zone. Returns the game as it is afterwards.
 */
export async function advanceZone(
  db: Database,
  hub: LiveHub,
  game: Game,
  now = new Date(),
): Promise<Game> {
  const shrink = game.zoneShrink;
  if (!shrink) return game;
  const t = now.getTime();
  if (t >= Date.parse(shrink.endsAt)) {
    await db
      .update(games)
      .set({ zone: shrink.target, zoneShrink: null })
      .where(eq(games.id, game.id));
    await db.insert(gameEvents).values({
      gameId: game.id,
      kind: 'zone',
      message: '⭕ The zone has stopped closing in. For now.',
    });
    hub.gameChanged(game.id);
    return { ...game, zone: shrink.target, zoneShrink: null };
  }
  if (t >= Date.parse(shrink.startsAt) && !shrink.started) {
    const started = { ...shrink, started: true };
    await recordMoment(
      db,
      game.id,
      { kind: 'zone', from: game.zone, to: shrink.target, endsAt: shrink.endsAt },
      new Date(shrink.startsAt),
    );
    await db.update(games).set({ zoneShrink: started }).where(eq(games.id, game.id));
    await db.insert(gameEvents).values({
      gameId: game.id,
      kind: 'zone',
      message: '⭕ The zone is closing in! Get inside the next zone.',
    });
    hub.gameChanged(game.id);
    return { ...game, zoneShrink: started };
  }
  return game;
}
