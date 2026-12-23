import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  AIRDROP_RADIUS_M,
  canShrinkTo,
  districtAt,
  districtNames,
  HAZARD_INTERVAL_S,
  intervalText,
  MAX_AIRDROP_DELAY_MIN,
  MAX_AIRDROP_ITEMS,
  MAX_HAZARD_DELAY_MIN,
  MAX_HAZARD_DURATION_MIN,
  distanceM,
  giveItem,
  rollItems,
  itemByKey,
  STOCK_KEYS,
  RANDOM_ITEM,
  type LatLng,
  addedItems,
  DEFAULT_POI_TASK,
  startingStock,
  lootWeightsFor,
  type LootChances,
  MIN_ZONE_RADIUS_M,
  STARTING_HP,
  MAX_SHRINK_DELAY_MIN,
  MAX_SHRINK_DURATION_MIN,
  type ZoneShrink,
  type Circle,
} from '@thirsty/core';
import { and, asc, count, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { requireGamemaster } from '../auth/plugin.js';
import type { Database } from '../db/client.js';
import {
  arenas,
  gamePhotos,
  airstrikes,
  battleVideos,
  gameBattles,
  gameEvents,
  gameHazards,
  gameHotspots,
  games,
  tributes,
  users,
} from '../db/schema.js';
import { removeAirdrop } from '../games/airdrops.js';
import { act } from '../games/battles.js';
import { hazardMoment, recordMoment, recordStart } from '../games/moments.js';
import { advanceZone, startGrace } from '../games/penalties.js';
import { hazardsOf, gameState, liveGameId, positionOf } from '../games/state.js';
import { trackMovement } from '../games/stats.js';
import { lockGame } from '../games/places.js';
import { removeBattleVideoFiles } from '../games/battleVideos.js';
import type { LiveHub } from '../live.js';
import { stopReplay } from '../replay/job.js';
import { landAirstrike, spycamViewers } from '../games/strikes.js';
import { loseTrackedFallen, watchersOf } from '../games/tracker.js';
import { circleSchema, idParams, latLngSchema, lootChancesSchema } from './schemas.js';

const tributeParams = {
  type: 'object',
  required: ['id', 'tributeId'],
  properties: { id: { type: 'integer', minimum: 1 }, tributeId: { type: 'integer', minimum: 1 } },
} as const;

/** Running games, for the gamemaster: create from an arena, add tributes, start, shrink, finish. */
export const gameRoutes: FastifyPluginAsync<{
  db: Database;
  hub: LiveHub;
  recapsDir: string;
  photosDir: string;
}> = async (app, { db, hub, recapsDir, photosDir }) => {
  app.addHook('preHandler', requireGamemaster);

  app.get('/games', async () =>
    db
      .select({
        id: games.id,
        name: games.name,
        status: games.status,
        testMode: games.testMode,
        createdAt: games.createdAt,
        tributeCount: sql<number>`(select count(*)::int from ${tributes} where ${tributes.gameId} = ${games.id})`,
      })
      .from(games)
      .orderBy(desc(games.createdAt)),
  );

  app.post<{ Body: { name: string; arenaId: number; testMode?: boolean; userIds?: number[] } }>(
    '/games',
    {
      schema: {
        body: {
          type: 'object',
          required: ['name', 'arenaId'],
          additionalProperties: false,
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 80 },
            arenaId: { type: 'integer', minimum: 1 },
            testMode: { type: 'boolean' },
            // The players, as tributes from the start.
            userIds: {
              type: 'array',
              maxItems: 200,
              uniqueItems: true,
              items: { type: 'integer', minimum: 1 },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const [arena] = await db.select().from(arenas).where(eq(arenas.id, request.body.arenaId));
      if (!arena) return reply.code(404).send({ error: 'arena_not_found' });
      const userIds = request.body.userIds ?? [];
      if (userIds.length > 0) {
        const found = await db
          .select({ id: users.id, status: users.status })
          .from(users)
          .where(inArray(users.id, userIds));
        if (found.length !== userIds.length)
          return reply.code(404).send({ error: 'user_not_found' });
        if (found.some((u) => u.status !== 'active')) {
          return reply.code(409).send({ error: 'user_not_approved' });
        }
        const [busy] = await db
          .select({ id: tributes.id })
          .from(tributes)
          .innerJoin(games, eq(games.id, tributes.gameId))
          .where(and(inArray(tributes.userId, userIds), ne(games.status, 'finished')))
          .limit(1);
        if (busy) return reply.code(409).send({ error: 'already_in_a_game' });
      }
      const id = await db.transaction(async (tx) => {
        const [game] = await tx
          .insert(games)
          .values({
            name: request.body.name,
            arenaId: arena.id,
            testMode: request.body.testMode ?? false,
            zone: arena.zone,
            cornucopia: arena.cornucopia,
            loot: arena.loot,
            districts: arena.districts,
            startZone: arena.zone,
          })
          .returning({ id: games.id });
        if (arena.hotspots.length > 0) {
          await tx.insert(gameHotspots).values(
            arena.hotspots.map((h) => ({
              gameId: game!.id,
              name: h.name,
              lat: h.position.lat,
              lng: h.position.lng,
              radiusM: Math.round(h.radiusM),
              stock: startingStock(h.stock, Math.random, lootWeightsFor(arena.loot, h.kind)),
              kind: h.kind ?? 'bar',
              task: h.kind === 'poi' ? h.task?.trim() || DEFAULT_POI_TASK : null,
            })),
          );
        }
        if (userIds.length > 0) {
          await tx.insert(tributes).values(
            userIds.map((userId) => ({
              gameId: game!.id,
              userId,
              hp: STARTING_HP,
              maxHp: STARTING_HP,
            })),
          );
        }
        return game!.id;
      });
      hub.gamesChanged();
      return reply.code(201).send({ id });
    },
  );

  app.get<{ Params: { id: number } }>(
    '/games/:id',
    { schema: { params: idParams } },
    async (request, reply) => {
      return (
        (await gameState(db, request.params.id)) ?? reply.code(404).send({ error: 'not_found' })
      );
    },
  );

  /** The game /live shows. */
  app.get('/live/game', async () => {
    const id = await liveGameId(db);
    return { game: id === null ? null : await gameState(db, id) };
  });

  app.delete<{ Params: { id: number } }>(
    '/games/:id',
    { schema: { params: idParams } },
    async (request, reply) => {
      const photos = await db
        .select({ file: gamePhotos.file })
        .from(gamePhotos)
        .where(eq(gamePhotos.gameId, request.params.id));
      await removeBattleVideoFiles(db, photosDir, eq(battleVideos.gameId, request.params.id));
      stopReplay(request.params.id);
      const [row] = await db
        .delete(games)
        .where(eq(games.id, request.params.id))
        .returning({ id: games.id, recap: games.recap, draft: games.recapDraft });
      if (!row) return reply.code(404).send({ error: 'not_found' });
      for (const file of [row.recap?.file, row.draft?.file])
        if (file) await rm(join(recapsDir, file), { force: true });
      for (const p of photos) await rm(join(photosDir, p.file), { force: true });
      hub.gamesChanged();
      hub.gameChanged(row.id);
      return reply.code(204).send();
    },
  );

  /** Adds an approved player. A player is in one unfinished game at a time. */
  app.post<{ Params: { id: number }; Body: { userId: number } }>(
    '/games/:id/tributes',
    {
      schema: {
        params: idParams,
        body: {
          type: 'object',
          required: ['userId'],
          additionalProperties: false,
          properties: { userId: { type: 'integer', minimum: 1 } },
        },
      },
    },
    async (request, reply) => {
      const gameId = request.params.id;
      const [game] = await db.select().from(games).where(eq(games.id, gameId));
      if (!game) return reply.code(404).send({ error: 'not_found' });
      if (game.status === 'finished') return reply.code(409).send({ error: 'game_finished' });
      const [user] = await db.select().from(users).where(eq(users.id, request.body.userId));
      if (!user) return reply.code(404).send({ error: 'user_not_found' });
      if (user.status !== 'active') return reply.code(409).send({ error: 'user_not_approved' });
      const [busy] = await db
        .select({ id: tributes.id })
        .from(tributes)
        .innerJoin(games, eq(games.id, tributes.gameId))
        .where(and(eq(tributes.userId, user.id), ne(games.status, 'finished')))
        .limit(1);
      if (busy) return reply.code(409).send({ error: 'already_in_a_game' });
      await db
        .insert(tributes)
        .values({ gameId, userId: user.id, hp: STARTING_HP, maxHp: STARTING_HP });
      hub.gameChanged(gameId);
      hub.gamesChanged();
      return reply.code(201).send();
    },
  );

  app.delete<{ Params: { id: number; tributeId: number } }>(
    '/games/:id/tributes/:tributeId',
    { schema: { params: tributeParams } },
    async (request, reply) => {
      const photos = await db
        .select({ file: gamePhotos.file })
        .from(gamePhotos)
        .where(eq(gamePhotos.tributeId, request.params.tributeId));
      await removeBattleVideoFiles(
        db,
        photosDir,
        eq(battleVideos.tributeId, request.params.tributeId),
      );
      const [row] = await db
        .delete(tributes)
        .where(
          and(eq(tributes.id, request.params.tributeId), eq(tributes.gameId, request.params.id)),
        )
        .returning({ id: tributes.id });
      if (!row) return reply.code(404).send({ error: 'not_found' });
      for (const p of photos) await rm(join(photosDir, p.file), { force: true });
      hub.gameChanged(request.params.id);
      hub.gamesChanged();
      return reply.code(204).send();
    },
  );

  /** setup → running → finished. */
  const transition =
    (from: 'setup' | 'running', to: 'running' | 'finished') =>
    async (request: { params: { id: number } }, reply: FastifyReply) => {
      const now = new Date();
      const [row] = await db
        .update(games)
        .set(to === 'running' ? { status: to, startedAt: now } : { status: to, finishedAt: now })
        .where(and(eq(games.id, request.params.id), eq(games.status, from)))
        .returning({ id: games.id });
      if (!row) return reply.code(409).send({ error: `not_${from}` });
      // Time to get from the cornucopia into the zone before being outside hurts.
      if (to === 'running') {
        await startGrace(db, row.id, 'zone', now);
        await recordStart(db, row.id, now);
      }
      hub.gameChanged(row.id);
      hub.gamesChanged();
      return reply.code(204).send();
    };
  app.post<{ Params: { id: number } }>(
    '/games/:id/start',
    { schema: { params: idParams } },
    transition('setup', 'running'),
  );
  app.post<{ Params: { id: number } }>(
    '/games/:id/finish',
    { schema: { params: idParams } },
    transition('running', 'finished'),
  );

  /**
   * Kills a tribute by hand (until battles do it). Players don't learn about it until the
   * gamemaster announces the fallen.
   */
  app.post<{ Params: { id: number; tributeId: number } }>(
    '/games/:id/tributes/:tributeId/eliminate',
    { schema: { params: tributeParams } },
    async (request, reply) => {
      const [row] = await db
        .update(tributes)
        .set({ alive: false, hp: 0, diedAt: new Date(), death: { cause: 'gamemaker' } })
        .where(
          and(
            eq(tributes.id, request.params.tributeId),
            eq(tributes.gameId, request.params.id),
            eq(tributes.alive, true),
          ),
        )
        .returning({ id: tributes.id });
      if (!row) return reply.code(404).send({ error: 'not_found' });
      hub.gameChanged(request.params.id);
      return reply.code(204).send();
    },
  );

  /**
   * Full gamemaster control over a tribute, in any game state and outside the players' rules:
   * HP (above max allowed), max HP, the whole inventory (no slot limits), and clearing an
   * unclaimed gift. HP 0 kills a living tribute (unannounced); HP above 0 brings a fallen one back.
   * The tribute is told in a private news line.
   */
  app.patch<{
    Params: { id: number; tributeId: number };
    Body: { hp?: number; maxHp?: number; items?: string[]; clearPending?: boolean };
  }>(
    '/games/:id/tributes/:tributeId',
    {
      schema: {
        params: tributeParams,
        body: {
          type: 'object',
          additionalProperties: false,
          minProperties: 1,
          properties: {
            hp: { type: 'integer', minimum: 0, maximum: 999 },
            maxHp: { type: 'integer', minimum: 1, maximum: 999 },
            items: { type: 'array', maxItems: 100, items: { type: 'string', enum: GIFT_KEYS } },
            clearPending: { type: 'boolean' },
          },
        },
      },
    },
    async (request, reply) => {
      const { id: gameId, tributeId } = request.params;
      const [t] = await db
        .select({ tribute: tributes, name: users.displayName })
        .from(tributes)
        .innerJoin(users, eq(users.id, tributes.userId))
        .where(and(eq(tributes.id, tributeId), eq(tributes.gameId, gameId)));
      if (!t) return reply.code(404).send({ error: 'not_found' });
      const before = t.tribute;
      const { hp, maxHp, items, clearPending } = request.body;
      const now = new Date();
      const change: Partial<typeof tributes.$inferInsert> = {};
      if (maxHp !== undefined) change.maxHp = maxHp;
      if (items !== undefined) change.items = items;
      if (clearPending) change.pendingItem = null;
      let revived = false;
      let killed = false;
      if (hp !== undefined) {
        change.hp = hp;
        if (hp === 0 && before.alive) {
          Object.assign(change, { alive: false, diedAt: now, death: { cause: 'gamemaker' } });
          killed = true;
        } else if (hp > 0 && !before.alive) {
          // A fresh start: no zone damage for one interval after coming back.
          Object.assign(change, {
            alive: true,
            diedAt: null,
            death: null,
            deathAnnouncedAt: null,
            penaltyLog: { zone: now.toISOString() },
          });
          revived = true;
        }
      }
      const notes: string[] = [];
      if (revived) notes.push(`💚 The Gamemakers brought you back with ${hp} HP.`);
      else if (hp !== undefined && hp !== before.hp && !killed)
        notes.push(`🛠 The Gamemakers set your HP to ${hp}.`);
      if (maxHp !== undefined && maxHp !== before.maxHp)
        notes.push(`🛠 Your max HP is now ${maxHp}.`);
      if (items !== undefined && JSON.stringify(items) !== JSON.stringify(before.items)) {
        notes.push('🛠 The Gamemakers changed your inventory.');
      }
      await db.transaction(async (tx) => {
        await tx.update(tributes).set(change).where(eq(tributes.id, tributeId));
        if (notes.length > 0) {
          await tx
            .insert(gameEvents)
            .values({ gameId, tributeId, kind: 'gamemaker', message: notes.join(' ') });
        }
        // Players had been told this tribute fell: tell them it was a mistake.
        if (revived && before.deathAnnouncedAt) {
          await tx.insert(gameEvents).values({
            gameId,
            kind: 'gamemaker',
            message: `💚 The Gamemakers have brought ${t.name} back into the games.`,
          });
        }
      });
      hub.gameChanged(gameId);
      return reply.code(204).send();
    },
  );

  /** Full control over what lies at a bar: replaces its stock. */
  app.put<{ Params: { id: number; hotspotId: number }; Body: { stock: string[] } }>(
    '/games/:id/hotspots/:hotspotId/stock',
    {
      schema: {
        params: {
          type: 'object',
          required: ['id', 'hotspotId'],
          properties: {
            id: { type: 'integer', minimum: 1 },
            hotspotId: { type: 'integer', minimum: 1 },
          },
        },
        body: {
          type: 'object',
          required: ['stock'],
          additionalProperties: false,
          properties: {
            stock: { type: 'array', maxItems: 200, items: { type: 'string', enum: GIFT_KEYS } },
          },
        },
      },
    },
    async (request, reply) => {
      const [before] = await db
        .select({ stock: gameHotspots.stock, ruined: gameHotspots.ruined })
        .from(gameHotspots)
        .where(eq(gameHotspots.id, request.params.hotspotId));
      // Adding items is a restock: players coming back are asked for a new photo.
      if (before?.ruined) return reply.code(409).send({ error: 'ruined' });
      const restocked = before && addedItems(before.stock, request.body.stock).length > 0;
      const [bar] = await db
        .update(gameHotspots)
        .set({ stock: request.body.stock, ...(restocked ? { restockedAt: new Date() } : {}) })
        .where(
          and(
            eq(gameHotspots.id, request.params.hotspotId),
            eq(gameHotspots.gameId, request.params.id),
          ),
        )
        .returning({ id: gameHotspots.id });
      if (!bar) return reply.code(404).send({ error: 'not_found' });
      hub.gameChanged(request.params.id);
      return reply.code(204).send();
    },
  );

  /** Stops a battle (a mistake, a row with the bar staff, or the Gamemakers just say so). */
  app.post<{ Params: { id: number; battleId: number } }>(
    '/games/:id/battles/:battleId/stop',
    {
      schema: {
        params: {
          type: 'object',
          required: ['id', 'battleId'],
          properties: {
            id: { type: 'integer', minimum: 1 },
            battleId: { type: 'integer', minimum: 1 },
          },
        },
      },
    },
    async (request, reply) => {
      const [battle] = await db
        .select({ id: gameBattles.id })
        .from(gameBattles)
        .where(
          and(
            eq(gameBattles.id, request.params.battleId),
            eq(gameBattles.gameId, request.params.id),
          ),
        );
      if (!battle) return reply.code(404).send({ error: 'not_found' });
      const result = await act(db, battle.id, 'gamemaster', { kind: 'stop' });
      if (typeof result === 'string') return reply.code(409).send({ error: result });
      hub.gameChanged(request.params.id);
      return reply.code(204).send();
    },
  );

  /**
   * "The fallen": announces every death since the last announcement. Phones and /live play it,
   * then show the new number of tributes remaining.
   */
  app.post<{ Params: { id: number } }>(
    '/games/:id/announce-fallen',
    { schema: { params: idParams } },
    async (request, reply) => {
      const gameId = request.params.id;
      const event = await db.transaction(async (tx) => {
        const fallen = await tx
          .select({ id: tributes.id, name: users.displayName })
          .from(tributes)
          .innerJoin(users, eq(users.id, tributes.userId))
          .where(
            and(
              eq(tributes.gameId, gameId),
              eq(tributes.alive, false),
              isNull(tributes.deathAnnouncedAt),
            ),
          )
          .orderBy(asc(tributes.diedAt))
          .for('update');
        if (fallen.length === 0) return null;
        await tx
          .update(tributes)
          .set({ deathAnnouncedAt: new Date() })
          .where(
            inArray(
              tributes.id,
              fallen.map((f) => f.id),
            ),
          );
        await loseTrackedFallen(tx, gameId, fallen);
        const [counts] = await tx
          .select({
            total: count(),
            remaining: sql`count(*) filter (where ${tributes.deathAnnouncedAt} is null)`.mapWith(
              Number,
            ),
          })
          .from(tributes)
          .where(eq(tributes.gameId, gameId));
        const [created] = await tx
          .insert(gameEvents)
          .values({
            gameId,
            kind: 'fallen',
            fallen: fallen.map((f) => f.name),
            remaining: counts!.remaining,
            total: counts!.total,
          })
          .returning({ id: gameEvents.id });
        return created;
      });
      if (!event) return reply.code(409).send({ error: 'no_fallen' });
      hub.gameChanged(gameId);
      return reply.code(201).send({ id: event.id });
    },
  );

  /**
   * Announces a zone shrink, as in a battle royale: players see the target zone at once; after
   * `delayMin` the zone starts closing in, and it reaches the target `durationMin` later. The
   * target must be smaller, with its centre inside the current zone. One shrink at a time.
   */
  app.post<{
    Params: { id: number };
    Body: { target: Circle; delayMin: number; durationMin: number };
  }>(
    '/games/:id/zone',
    {
      schema: {
        params: idParams,
        body: {
          type: 'object',
          required: ['target', 'delayMin', 'durationMin'],
          additionalProperties: false,
          properties: {
            target: circleSchema,
            delayMin: { type: 'number', minimum: 0, maximum: MAX_SHRINK_DELAY_MIN },
            durationMin: { type: 'number', minimum: 0, maximum: MAX_SHRINK_DURATION_MIN },
          },
        },
      },
    },
    async (request, reply) => {
      const game = await runningGame(request.params.id, reply);
      if (!game) return;
      if (game.zoneShrink) return reply.code(409).send({ error: 'shrink_in_progress' });
      const { target, delayMin, durationMin } = request.body;
      if (target.radiusM < MIN_ZONE_RADIUS_M)
        return reply.code(400).send({ error: 'zone_too_small' });
      if (!canShrinkTo(target, game.zone))
        return reply.code(400).send({ error: 'zone_not_inside' });
      const now = Date.now();
      const startsAt = now + delayMin * 60_000;
      const zoneShrink: ZoneShrink = {
        target,
        announcedAt: new Date(now).toISOString(),
        startsAt: new Date(startsAt).toISOString(),
        endsAt: new Date(startsAt + durationMin * 60_000).toISOString(),
        started: false,
      };
      await db.update(games).set({ zoneShrink }).where(eq(games.id, game.id));
      const when = delayMin > 0 ? `in ${minutes(delayMin)}` : 'now';
      const how = durationMin > 0 ? `, closing in over ${minutes(durationMin)}` : '';
      await db.insert(gameEvents).values({
        gameId: game.id,
        kind: 'zone',
        message: `⭕ The arena will shrink ${when}${how}. The next zone is marked on your map. Be inside it!`,
      });
      // Catches a shrink with no delay right away instead of on the next check.
      await advanceZone(db, hub, { ...game, zoneShrink });
      hub.gameChanged(game.id);
      return reply.code(201).send(zoneShrink);
    },
  );

  /** Calls off an announced shrink before it starts closing in. */
  app.delete<{ Params: { id: number } }>(
    '/games/:id/zone',
    { schema: { params: idParams } },
    async (request, reply) => {
      const game = await runningGame(request.params.id, reply);
      if (!game) return;
      if (!game.zoneShrink) return reply.code(404).send({ error: 'not_found' });
      if (Date.now() >= Date.parse(game.zoneShrink.startsAt))
        return reply.code(409).send({ error: 'shrink_started' });
      await db.update(games).set({ zoneShrink: null }).where(eq(games.id, game.id));
      await db.insert(gameEvents).values({
        gameId: game.id,
        kind: 'zone',
        message: '⭕ The Gamemakers changed their minds: the arena stays as it is.',
      });
      hub.gameChanged(game.id);
      return reply.code(204).send();
    },
  );

  /** Turns testing mode on or off (see games.testMode). */
  app.put<{ Params: { id: number }; Body: { testMode: boolean } }>(
    '/games/:id/test-mode',
    {
      schema: {
        params: idParams,
        body: {
          type: 'object',
          required: ['testMode'],
          additionalProperties: false,
          properties: { testMode: { type: 'boolean' } },
        },
      },
    },
    async (request, reply) => {
      const [row] = await db
        .update(games)
        .set({ testMode: request.body.testMode })
        .where(eq(games.id, request.params.id))
        .returning({ id: games.id });
      if (!row) return reply.code(404).send({ error: 'not_found' });
      hub.gameChanged(row.id);
      return reply.code(204).send();
    },
  );

  const placeParams = {
    type: 'object',
    required: ['id', 'hotspotId'],
    properties: {
      id: { type: 'integer', minimum: 1 },
      hotspotId: { type: 'integer', minimum: 1 },
    },
  } as const;
  const placeName = { type: 'string', minLength: 1, maxLength: 60 } as const;
  const placeTask = { type: ['string', 'null'], maxLength: 200 } as const;
  const placeRadius = { type: 'integer', minimum: 5, maximum: 500 } as const;

  /** Adds a bar or point of interest to a game, in any state. No preset: random items. */
  app.post<{
    Params: { id: number };
    Body: {
      kind: 'bar' | 'poi';
      name: string;
      task?: string | null;
      position: LatLng;
      radiusM: number;
      stock?: string[];
    };
  }>(
    '/games/:id/hotspots',
    {
      schema: {
        params: idParams,
        body: {
          type: 'object',
          required: ['kind', 'name', 'position', 'radiusM'],
          additionalProperties: false,
          properties: {
            kind: { type: 'string', enum: ['bar', 'poi'] },
            name: placeName,
            task: placeTask,
            position: latLngSchema,
            radiusM: placeRadius,
            stock: {
              type: 'array',
              maxItems: 100,
              items: { type: 'string', enum: [...STOCK_KEYS, RANDOM_ITEM] },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const gameId = request.params.id;
      const [game] = await db.select().from(games).where(eq(games.id, gameId));
      if (!game) return reply.code(404).send({ error: 'not_found' });
      const { kind, name, task, position, radiusM, stock } = request.body;
      const [place] = await db
        .insert(gameHotspots)
        .values({
          gameId,
          kind,
          name: name.trim(),
          task: kind === 'poi' ? task?.trim() || DEFAULT_POI_TASK : null,
          lat: position.lat,
          lng: position.lng,
          radiusM,
          stock: startingStock(stock, Math.random, lootWeightsFor(game.loot, kind)),
        })
        .returning();
      if (game.status === 'running') {
        await db.insert(gameEvents).values({
          gameId,
          kind: 'gamemaker',
          message:
            kind === 'bar'
              ? `🍺 A new bar has opened: ${place!.name}.`
              : `📸 A new point of interest has appeared: ${place!.name}.`,
        });
      }
      hub.gameChanged(gameId);
      return reply.code(201).send({ id: place!.id });
    },
  );

  /** Renames a place, changes its task or check-in radius. */
  app.patch<{
    Params: { id: number; hotspotId: number };
    Body: { name?: string; task?: string | null; radiusM?: number };
  }>(
    '/games/:id/hotspots/:hotspotId',
    {
      schema: {
        params: placeParams,
        body: {
          type: 'object',
          additionalProperties: false,
          properties: { name: placeName, task: placeTask, radiusM: placeRadius },
        },
      },
    },
    async (request, reply) => {
      const { name, task, radiusM } = request.body;
      const [place] = await db
        .update(gameHotspots)
        .set({
          ...(name !== undefined ? { name: name.trim() } : {}),
          ...(task !== undefined ? { task: task?.trim() || DEFAULT_POI_TASK } : {}),
          ...(radiusM !== undefined ? { radiusM } : {}),
        })
        .where(
          and(
            eq(gameHotspots.id, request.params.hotspotId),
            eq(gameHotspots.gameId, request.params.id),
          ),
        )
        .returning({ id: gameHotspots.id });
      if (!place) return reply.code(404).send({ error: 'not_found' });
      hub.gameChanged(request.params.id);
      return reply.code(204).send();
    },
  );

  /** Removes a place and the photos taken there. */
  app.delete<{ Params: { id: number; hotspotId: number } }>(
    '/games/:id/hotspots/:hotspotId',
    { schema: { params: placeParams } },
    async (request, reply) => {
      const [drop] = await db
        .select()
        .from(gameHotspots)
        .where(
          and(
            eq(gameHotspots.id, request.params.hotspotId),
            eq(gameHotspots.gameId, request.params.id),
            eq(gameHotspots.kind, 'airdrop'),
          ),
        );
      if (drop) {
        await db.transaction(async (tx) => {
          await removeAirdrop(tx, drop.id);
          if (!drop.landed) {
            await tx.insert(gameEvents).values({
              gameId: drop.gameId,
              kind: 'airdrop',
              message: '📦 The Gamemakers called off the airdrop.',
            });
          }
        });
        hub.gameChanged(drop.gameId);
        return reply.code(204).send();
      }
      const photos = await db
        .select({ file: gamePhotos.file })
        .from(gamePhotos)
        .where(eq(gamePhotos.hotspotId, request.params.hotspotId));
      const [place] = await db
        .delete(gameHotspots)
        .where(
          and(
            eq(gameHotspots.id, request.params.hotspotId),
            eq(gameHotspots.gameId, request.params.id),
          ),
        )
        .returning({ id: gameHotspots.id });
      if (!place) return reply.code(404).send({ error: 'not_found' });
      for (const p of photos) await rm(join(photosDir, p.file), { force: true });
      hub.gameChanged(request.params.id);
      return reply.code(204).send();
    },
  );

  /**
   * An airstrike on a place: lands after `delayMin` minutes (0: at once), taking `damage` HP from
   * everyone there and flattening it. With `announce`, players hear it's coming and see the
   * target. `requestId` confirms a tribute's radio call instead of ordering a new one.
   */
  app.post<{
    Params: { id: number };
    Body: {
      hotspotId?: number;
      requestId?: number;
      delayMin: number;
      damage: number;
      announce: boolean;
    };
  }>(
    '/games/:id/airstrikes',
    {
      schema: {
        params: idParams,
        body: {
          type: 'object',
          required: ['delayMin', 'damage', 'announce'],
          additionalProperties: false,
          properties: {
            hotspotId: { type: 'integer', minimum: 1 },
            requestId: { type: 'integer', minimum: 1 },
            delayMin: { type: 'number', minimum: 0, maximum: 120 },
            damage: { type: 'integer', minimum: 0, maximum: 100 },
            announce: { type: 'boolean' },
          },
        },
      },
    },
    async (request, reply) => {
      const gameId = request.params.id;
      const game = await runningGame(gameId, reply);
      if (!game) return;
      const { requestId, delayMin, damage, announce } = request.body;
      const now = new Date();
      const landsAt = new Date(now.getTime() + delayMin * 60_000);
      const result = await db.transaction(async (tx) => {
        await lockGame(tx, gameId);
        let hotspotId = request.body.hotspotId;
        if (requestId !== undefined) {
          const [asked] = await tx
            .select()
            .from(airstrikes)
            .where(
              and(
                eq(airstrikes.id, requestId),
                eq(airstrikes.gameId, gameId),
                eq(airstrikes.status, 'requested'),
              ),
            );
          if (!asked) return { error: 'not_found', code: 404 } as const;
          hotspotId = asked.hotspotId;
        }
        if (hotspotId === undefined) return { error: 'bad_request', code: 400 } as const;
        const [place] = await tx
          .select()
          .from(gameHotspots)
          .where(and(eq(gameHotspots.id, hotspotId), eq(gameHotspots.gameId, gameId)));
        if (!place) return { error: 'not_found', code: 404 } as const;
        if (place.ruined) return { error: 'ruined', code: 409 } as const;
        if (place.kind === 'airdrop') return { error: 'not_a_bar', code: 409 } as const;
        const values = { status: 'scheduled' as const, damage, announced: announce, landsAt };
        const [strike] =
          requestId !== undefined
            ? await tx
                .update(airstrikes)
                .set(values)
                .where(eq(airstrikes.id, requestId))
                .returning()
            : await tx
                .insert(airstrikes)
                .values({ gameId, hotspotId, ...values })
                .returning();
        if (strike!.requestedBy !== null) {
          await tx.insert(gameEvents).values({
            gameId,
            tributeId: strike!.requestedBy,
            kind: 'airstrike',
            message: `📻 The Gamemakers answered your call: an airstrike is on its way to ${place.name}.`,
          });
        }
        if (announce && delayMin > 0) {
          const minutes = Math.round(delayMin);
          await tx.insert(gameEvents).values({
            gameId,
            kind: 'airstrike',
            message: `✈ Airstrike incoming at ${place.name}! It lands in ${minutes} minute${minutes === 1 ? '' : 's'}. Get clear.`,
          });
        }
        if (delayMin === 0) await landAirstrike(tx, strike!, now);
        return { id: strike!.id, code: 200 } as const;
      });
      if ('error' in result) return reply.code(result.code).send({ error: result.error });
      hub.gameChanged(gameId);
      return { id: result.id };
    },
  );

  /**
   * Turns down a tribute's radio call (`deny`) or calls off a scheduled airstrike (`cancel`;
   * if players were told, they hear it's off).
   */
  app.post<{ Params: { id: number; strikeId: number; action: 'deny' | 'cancel' } }>(
    '/games/:id/airstrikes/:strikeId/:action',
    {
      schema: {
        params: {
          type: 'object',
          required: ['id', 'strikeId', 'action'],
          properties: {
            id: { type: 'integer', minimum: 1 },
            strikeId: { type: 'integer', minimum: 1 },
            action: { type: 'string', enum: ['deny', 'cancel'] },
          },
        },
      },
    },
    async (request, reply) => {
      const { id: gameId, strikeId, action } = request.params;
      const from = action === 'deny' ? 'requested' : 'scheduled';
      const [strike] = await db
        .update(airstrikes)
        .set({ status: action === 'deny' ? 'denied' : 'cancelled' })
        .where(
          and(
            eq(airstrikes.id, strikeId),
            eq(airstrikes.gameId, gameId),
            eq(airstrikes.status, from),
          ),
        )
        .returning();
      if (!strike) return reply.code(404).send({ error: 'not_found' });
      const [place] = await db
        .select({ name: gameHotspots.name })
        .from(gameHotspots)
        .where(eq(gameHotspots.id, strike.hotspotId));
      if (action === 'deny' && strike.requestedBy !== null) {
        await db.insert(gameEvents).values({
          gameId,
          tributeId: strike.requestedBy,
          kind: 'airstrike',
          message: `📻 The Gamemakers turned down your airstrike on ${place?.name ?? 'that place'}.`,
        });
      }
      if (action === 'cancel' && strike.announced) {
        await db.insert(gameEvents).values({
          gameId,
          kind: 'airstrike',
          message: `✈ The airstrike on ${place?.name ?? 'that place'} was called off.`,
        });
      }
      hub.gameChanged(gameId);
      return reply.code(204).send();
    },
  );

  /** Puts a finished battle video on /live (it plays there once, with sound). */
  app.post<{ Params: { id: number }; Body: { videoId: number } }>(
    '/games/:id/live-video',
    {
      schema: {
        params: idParams,
        body: {
          type: 'object',
          required: ['videoId'],
          additionalProperties: false,
          properties: { videoId: { type: 'integer', minimum: 1 } },
        },
      },
    },
    async (request, reply) => {
      const [video] = await db
        .select({ id: battleVideos.id, status: battleVideos.status })
        .from(battleVideos)
        .where(
          and(
            eq(battleVideos.id, request.body.videoId),
            eq(battleVideos.gameId, request.params.id),
          ),
        );
      if (!video) return reply.code(404).send({ error: 'not_found' });
      if (video.status !== 'ready') return reply.code(409).send({ error: 'not_ready' });
      await db
        .update(games)
        .set({ liveVideo: { id: video.id, at: new Date().toISOString() } })
        .where(eq(games.id, request.params.id));
      hub.gameChanged(request.params.id);
      return reply.code(204).send();
    },
  );

  /** Test tool: moves a tribute, as if their phone had sent this position. Testing mode only. */
  app.post<{ Params: { id: number; tributeId: number }; Body: { lat: number; lng: number } }>(
    '/games/:id/tributes/:tributeId/position',
    { schema: { params: tributeParams, body: latLngSchema } },
    async (request, reply) => {
      const [game] = await db.select().from(games).where(eq(games.id, request.params.id));
      if (!game?.testMode) return reply.code(409).send({ error: 'not_test_mode' });
      const { lat, lng } = request.body;
      const seenAt = new Date();
      const [old] = await db
        .select()
        .from(tributes)
        .where(
          and(eq(tributes.id, request.params.tributeId), eq(tributes.gameId, request.params.id)),
        );
      const before = old ? positionOf(old) : null;
      const [t] = await db
        .update(tributes)
        .set({
          lastLat: lat,
          lastLng: lng,
          lastAccuracyM: 5,
          lastSource: 'browser',
          lastSeenAt: seenAt,
        })
        .where(
          and(eq(tributes.id, request.params.tributeId), eq(tributes.gameId, request.params.id)),
        )
        .returning();
      if (!t) return reply.code(404).send({ error: 'not_found' });
      // Counts as arriving at (or leaving) a bar, like a real position.
      if (game.status === 'running' && t.alive)
        await trackMovement(db, t, { lat, lng, accuracyM: 5 });
      hub.position(
        {
          type: 'position',
          gameId: t.gameId,
          tributeId: t.id,
          userId: t.userId,
          lat,
          lng,
          accuracyM: 5,
          battery: t.lastBattery,
          source: 'browser',
          seenAt: seenAt.toISOString(),
        },
        await watchersOf(db, t.id),
      );
      hub.refresh(
        t.gameId,
        await spycamViewers(db, t.gameId, t.id, [{ lat, lng }, ...(before ? [before] : [])]),
      );
      return reply.code(204).send();
    },
  );

  /** Restocks bars: drops `count` random items at each. Everyone hears where. */
  app.post<{ Params: { id: number }; Body: { hotspotIds: number[]; count: number } }>(
    '/games/:id/restock',
    {
      schema: {
        params: idParams,
        body: {
          type: 'object',
          required: ['hotspotIds', 'count'],
          additionalProperties: false,
          properties: {
            hotspotIds: {
              type: 'array',
              minItems: 1,
              maxItems: 200,
              items: { type: 'integer', minimum: 1 },
            },
            count: { type: 'integer', minimum: 1, maximum: 20 },
          },
        },
      },
    },
    async (request, reply) => {
      const gameId = request.params.id;
      const game = await runningGame(gameId, reply);
      if (!game) return;
      const bars = await db
        .select({ id: gameHotspots.id, name: gameHotspots.name, kind: gameHotspots.kind })
        .from(gameHotspots)
        .where(
          and(
            eq(gameHotspots.gameId, gameId),
            inArray(gameHotspots.id, request.body.hotspotIds),
            eq(gameHotspots.ruined, false),
            ne(gameHotspots.kind, 'airdrop'),
          ),
        );
      // Each bar gets its own random items.
      for (const bar of bars) {
        const drop = JSON.stringify(
          rollItems(
            request.body.count,
            Math.random,
            lootWeightsFor(game.loot, bar.kind === 'poi' ? 'poi' : 'bar'),
          ),
        );
        await db
          .update(gameHotspots)
          .set({ stock: sql`${gameHotspots.stock} || ${drop}::jsonb`, restockedAt: new Date() })
          .where(eq(gameHotspots.id, bar.id));
      }
      const restocked = bars;
      if (restocked.length === 0) return reply.code(404).send({ error: 'not_found' });
      const names = restocked.map((h) => h.name).sort();
      await db.insert(gameEvents).values({
        gameId,
        kind: 'airdrop',
        message: `📦 Fresh supplies at ${listOf(names)}.`,
      });
      hub.gameChanged(gameId);
      return reply.code(204).send();
    },
  );

  /**
   * An airdrop: `count` random items that land on a spot after `delayMin`. Everyone sees where and
   * when at once; what's in it opens to a photo taken right next to it.
   */
  app.post<{
    Params: { id: number };
    Body: { position: LatLng; count: number; delayMin: number };
  }>(
    '/games/:id/airdrops',
    {
      schema: {
        params: idParams,
        body: {
          type: 'object',
          required: ['position', 'count', 'delayMin'],
          additionalProperties: false,
          properties: {
            position: latLngSchema,
            count: { type: 'integer', minimum: 1, maximum: MAX_AIRDROP_ITEMS },
            delayMin: { type: 'integer', minimum: 1, maximum: MAX_AIRDROP_DELAY_MIN },
          },
        },
      },
    },
    async (request, reply) => {
      const gameId = request.params.id;
      const game = await runningGame(gameId, reply);
      if (!game) return;
      const { position, count, delayMin } = request.body;
      const landsAt = new Date(Date.now() + delayMin * 60_000);
      const district = districtAt(game.startZone ?? game.zone, game.districts, position);
      const near = district ? null : await nearestBar(gameId, { center: position, radiusM: 0 });
      const [drop] = await db
        .insert(gameHotspots)
        .values({
          gameId,
          kind: 'airdrop',
          name: 'Airdrop',
          lat: position.lat,
          lng: position.lng,
          radiusM: AIRDROP_RADIUS_M,
          stock: rollItems(count, Math.random, lootWeightsFor(game.loot, 'poi')),
          landsAt,
          landed: false,
        })
        .returning({ id: gameHotspots.id });
      await recordMoment(db, gameId, {
        kind: 'airdrop_warning',
        id: drop!.id,
        lat: position.lat,
        lng: position.lng,
        landsAt: landsAt.toISOString(),
      });
      const where = district ? ` in ${district}` : near ? ` near ${near}` : '';
      await db.insert(gameEvents).values({
        gameId,
        kind: 'airdrop',
        message: `📦 An airdrop is coming! It lands${where} in ${minutes(delayMin)}. The spot is marked on your map.`,
      });
      hub.gameChanged(gameId);
      return reply.code(201).send({ id: drop!.id });
    },
  );

  /**
   * The item chances for random loot from now on (new places, airdrops), for bars and points of
   * interest. Any time, also mid-game. null: back to the default table.
   */
  app.put<{ Params: { id: number }; Body: { loot: LootChances | null } }>(
    '/games/:id/loot',
    {
      schema: {
        params: idParams,
        body: {
          type: 'object',
          required: ['loot'],
          additionalProperties: false,
          properties: { loot: lootChancesSchema },
        },
      },
    },
    async (request, reply) => {
      const [row] = await db
        .update(games)
        .set({ loot: request.body.loot })
        .where(eq(games.id, request.params.id))
        .returning({ id: games.id });
      if (!row) return reply.code(404).send({ error: 'not_found' });
      hub.gameChanged(row.id);
      return reply.code(204).send();
    },
  );

  /**
   * Copies the arena's districts as they are now into the game (a game copies them only when it is
   * made, so districts drawn later need this). Any time, also mid-game; earlier photos keep the
   * district they were tagged with.
   */
  app.post<{ Params: { id: number } }>(
    '/games/:id/districts/from-arena',
    { schema: { params: idParams } },
    async (request, reply) => {
      const [game] = await db
        .select({ arenaId: games.arenaId, startZone: games.startZone, zone: games.zone })
        .from(games)
        .where(eq(games.id, request.params.id));
      if (!game) return reply.code(404).send({ error: 'not_found' });
      const [arena] =
        game.arenaId === null
          ? []
          : await db
              .select({ districts: arenas.districts })
              .from(arenas)
              .where(eq(arenas.id, game.arenaId));
      if (!arena) return reply.code(409).send({ error: 'no_arena' });
      await db
        .update(games)
        .set({ districts: arena.districts })
        .where(eq(games.id, request.params.id));
      // A hazard filling a district that no longer exists would hurt nobody: clear it.
      const names = districtNames(game.startZone ?? game.zone, arena.districts);
      for (const h of await hazardsOf(db, request.params.id)) {
        if (h.district === null || names.includes(h.district)) continue;
        await db.delete(gameHazards).where(eq(gameHazards.id, h.id));
        await recordMoment(db, request.params.id, { kind: 'hazard_end', id: h.id });
        await db.insert(gameEvents).values({
          gameId: request.params.id,
          kind: 'hazard',
          message: `The ${h.name} has cleared.`,
        });
      }
      hub.gameChanged(request.params.id);
      return { districts: arena.districts };
    },
  );

  /** A sponsor's gift to one tribute, with an optional note. Only that tribute hears of it. */
  app.post<{ Params: { id: number }; Body: { tributeId: number; item: string; message?: string } }>(
    '/games/:id/sponsor',
    {
      schema: {
        params: idParams,
        body: {
          type: 'object',
          required: ['tributeId', 'item'],
          additionalProperties: false,
          properties: {
            tributeId: { type: 'integer', minimum: 1 },
            item: { type: 'string', enum: GIFT_KEYS },
            message: { type: 'string', maxLength: 200 },
          },
        },
      },
    },
    async (request, reply) => {
      const gameId = request.params.id;
      const game = await runningGame(gameId, reply);
      if (!game) return;
      const [tribute] = await db
        .select()
        .from(tributes)
        .where(and(eq(tributes.id, request.body.tributeId), eq(tributes.gameId, gameId)));
      if (!tribute) return reply.code(404).send({ error: 'not_found' });
      if (!tribute.alive) return reply.code(409).send({ error: 'dead' });
      const given = giveItem(tribute.items, request.body.item);
      if (given.pending && tribute.pendingItem)
        return reply.code(409).send({ error: 'pending_item' });
      const note = request.body.message?.trim();
      await db.transaction(async (tx) => {
        await tx
          .update(tributes)
          .set({ items: given.items, pendingItem: given.pending ?? tribute.pendingItem })
          .where(eq(tributes.id, tribute.id));
        await tx.insert(gameEvents).values({
          gameId,
          tributeId: tribute.id,
          kind: 'sponsor',
          message: `🪂 A sponsor sent you: ${itemByKey(request.body.item)!.name}.${note ? ` “${note}”` : ''}`,
        });
      });
      hub.gameChanged(gameId);
      return reply.code(204).send();
    },
  );

  /**
   * Places a hazard: a circle (`area`) or a whole `district`, exactly one of them. It takes
   * effect after `delayMin`: until then everyone sees where and when. With no warning, tributes
   * inside get one interval to escape before it first hurts.
   */
  app.post<{
    Params: { id: number };
    Body: {
      name: string;
      area?: Circle;
      district?: string;
      damage: number;
      intervalS: number;
      delayMin: number;
      /** How long it lasts once in effect; without it, until cleared. */
      durationMin?: number;
    };
  }>(
    '/games/:id/hazards',
    {
      schema: {
        params: idParams,
        body: {
          type: 'object',
          required: ['name', 'damage', 'intervalS', 'delayMin'],
          additionalProperties: false,
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 60 },
            area: circleSchema,
            district: { type: 'string', minLength: 1, maxLength: 200 },
            damage: { type: 'integer', minimum: 1, maximum: 10 },
            // The server checks this often, so other steps couldn't be kept.
            intervalS: {
              type: 'integer',
              minimum: HAZARD_INTERVAL_S,
              maximum: 3600,
              multipleOf: HAZARD_INTERVAL_S,
            },
            delayMin: { type: 'integer', minimum: 0, maximum: MAX_HAZARD_DELAY_MIN },
            durationMin: { type: 'integer', minimum: 1, maximum: MAX_HAZARD_DURATION_MIN },
          },
        },
      },
    },
    async (request, reply) => {
      const gameId = request.params.id;
      const game = await runningGame(gameId, reply);
      if (!game) return;
      const {
        name,
        area = null,
        district = null,
        damage,
        intervalS,
        delayMin,
        durationMin,
      } = request.body;
      if ((area === null) === (district === null))
        return reply.code(400).send({ error: 'bad_request' });
      if (
        district !== null &&
        !districtNames(game.startZone ?? game.zone, game.districts).includes(district)
      )
        return reply.code(404).send({ error: 'no_district' });
      const startsAt = new Date(Date.now() + delayMin * 60_000);
      const [hazard] = await db
        .insert(gameHazards)
        .values({
          gameId,
          name: name.trim(),
          area,
          district,
          damage,
          intervalS,
          startsAt,
          endsAt: durationMin ? new Date(startsAt.getTime() + durationMin * 60_000) : null,
          started: delayMin === 0,
        })
        .returning();
      if (delayMin === 0) {
        await startGrace(db, gameId, hazard!.id);
        await recordMoment(db, gameId, hazardMoment(hazard!));
      } else {
        const landsAt = startsAt.toISOString();
        await recordMoment(db, gameId, {
          ...hazardMoment(hazard!),
          kind: 'hazard_warning',
          landsAt,
        });
      }
      const near = area && (await nearestBar(gameId, area));
      const hurts = `${damage} HP every ${intervalText(intervalS)} inside it${durationMin ? `, for ${minutes(durationMin)}` : ''}`;
      const where = near ? ` near ${near}` : '';
      const message =
        delayMin === 0
          ? `☣ ${hazard!.name}${district !== null ? ` fills all of ${district}` : where}! It costs ${hurts}.`
          : `☣ ${hazard!.name} will ${district !== null ? `fill all of ${district}` : `strike${where}`} in ${minutes(delayMin)}! It will cost ${hurts}. Get out in time.`;
      await db.insert(gameEvents).values({
        gameId,
        kind: 'hazard',
        message,
      });
      hub.gameChanged(gameId);
      return reply.code(201).send({ id: hazard!.id });
    },
  );

  app.delete<{ Params: { id: number; hazardId: number } }>(
    '/games/:id/hazards/:hazardId',
    {
      schema: {
        params: {
          type: 'object',
          required: ['id', 'hazardId'],
          properties: {
            id: { type: 'integer', minimum: 1 },
            hazardId: { type: 'integer', minimum: 1 },
          },
        },
      },
    },
    async (request, reply) => {
      const gameId = request.params.id;
      const [hazard] = await db
        .delete(gameHazards)
        .where(and(eq(gameHazards.id, request.params.hazardId), eq(gameHazards.gameId, gameId)))
        .returning();
      if (!hazard) return reply.code(404).send({ error: 'not_found' });
      await recordMoment(db, gameId, { kind: 'hazard_end', id: hazard.id });
      await db.insert(gameEvents).values({
        gameId,
        kind: 'hazard',
        message: hazard.started
          ? `The ${hazard.name} has cleared.`
          : `The Gamemakers called off the ${hazard.name}.`,
      });
      hub.gameChanged(gameId);
      return reply.code(204).send();
    },
  );

  /** The game if it's running; otherwise replies 404/409 and returns null. */
  async function runningGame(gameId: number, reply: FastifyReply) {
    const [game] = await db.select().from(games).where(eq(games.id, gameId));
    if (!game) {
      void reply.code(404).send({ error: 'not_found' });
      return null;
    }
    if (game.status !== 'running') {
      void reply.code(409).send({ error: 'not_running' });
      return null;
    }
    return game;
  }

  /** The bar closest to an area's centre, if one is within 150 m: "near <bar>" in news. */
  async function nearestBar(gameId: number, area: Circle): Promise<string | null> {
    const bars = await db.select().from(gameHotspots).where(eq(gameHotspots.gameId, gameId));
    let best: { name: string; d: number } | null = null;
    for (const bar of bars) {
      if (bar.ruined || bar.kind === 'airdrop') continue;
      const d = distanceM(area.center, bar);
      if (d <= 150 && (!best || d < best.d)) best = { name: bar.name, d };
    }
    return best?.name ?? null;
  }
};

/** Every item but fists: what can be given, carried or stocked. */
const GIFT_KEYS = [...STOCK_KEYS];

/** "5 minutes", "1 minute", "30 seconds". */
function minutes(min: number): string {
  if (min < 1) return `${Math.round(min * 60)} seconds`;
  const n = Math.round(min);
  return `${n} minute${n === 1 ? '' : 's'}`;
}

/** "A", "A and B", "A, B and C". */
function listOf(names: string[]): string {
  return names.length <= 1
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}
