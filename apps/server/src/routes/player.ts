import {
  itemByKey,
  slotOf,
  TRACKER,
  RADIO,
  MINE,
  SPYCAM,
  SCANNER,
  AIRSTRIKE_DAMAGE,
  startingWeapon,
  weaponChoices,
  takeItem,
  validDice,
  withoutItem,
  type Side,
} from '@thirsty/core';
import { and, asc, count, desc, eq, isNull, ne, sql } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { requireActiveUser } from '../auth/plugin.js';
import { avatarUrl, removeAvatar, replaceAvatar } from '../avatars.js';
import type { Database } from '../db/client.js';
import {
  airstrikes,
  gameBattles,
  gameEvents,
  gameCaches,
  gameHotspots,
  gamePhotos,
  battleVideos,
  tributes,
  users,
} from '../db/schema.js';
import { contentType, mediaName, saveUpload } from '../media.js';
import {
  allChunksThere,
  chunksDir,
  MAX_CHUNK_BYTES,
  MAX_CHUNKS,
  queueProcessing,
  RECORDING_TYPES,
} from '../games/battleVideos.js';
import { photoNeededAt, photosNeeded } from '../games/photos.js';
import {
  act,
  challenge,
  finishLooting,
  myBattle,
  openBattleOf,
  type BattleAction,
} from '../games/battles.js';
import {
  atBar,
  barCheck,
  cachesNear,
  freshPosition,
  leaveItems,
  lockGame,
  nearCache,
} from '../games/places.js';
import { myTrade, proposeTrade, tradeAct, type TradeAction } from '../games/trades.js';
import { bumpStats, trackMovement } from '../games/stats.js';
import {
  currentTributeOf,
  districtOf,
  hazardsOf,
  latestFallen,
  newsFor,
  positionOf,
} from '../games/state.js';
import type { LiveHub } from '../live.js';
import { recordMoment } from '../games/moments.js';
import { trackedBy, watchersOf } from '../games/tracker.js';
import {
  announcedAirstrikes,
  plantAt,
  setOffMine,
  spottedBy,
  spycamViewers,
} from '../games/strikes.js';

const hotspotBody = {
  type: 'object',
  required: ['hotspotId'],
  additionalProperties: false,
  properties: { hotspotId: { type: 'integer', minimum: 1 } },
} as const;

const itemBody = {
  type: 'object',
  required: ['item'],
  additionalProperties: false,
  properties: { item: { type: 'string', minLength: 1, maxLength: 40 } },
} as const;

/**
 * A player's own view and actions. Everything here acts on the logged-in user's own tribute
 * only: there is no tribute id in these routes to tamper with.
 */
/** Phone photos are downscaled on the phone first: 25 MB is plenty. */
const MAX_PHOTO_BYTES = 25 * 1024 ** 2;
/** Phone videos are sent as recorded: a few minutes of 4K fit. */
const MAX_VIDEO_BYTES = 500 * 1024 ** 2;
const MEDIA_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'video/x-matroska': 'mkv',
  'video/3gpp': '3gp',
};

export const playerRoutes: FastifyPluginAsync<{
  db: Database;
  hub: LiveHub;
  photosDir: string;
}> = async (app, { db, hub, photosDir }) => {
  app.addHook('preHandler', requireActiveUser);
  // Photos and videos arrive as the raw request body, streamed to disk.
  app.addContentTypeParser(/^(image|video)\//, (_request, _payload, done) => done(null));

  /** The tribute and game of the logged-in player, or a reply saying why not. */
  const current = async (
    userId: number,
    reply: FastifyReply,
    { alive = true, running = true } = {},
  ) => {
    const row = await currentTributeOf(db, userId);
    if (!row) {
      void reply.code(409).send({ error: 'not_in_a_game' });
      return null;
    }
    if (running && row.game.status !== 'running') {
      void reply.code(409).send({ error: 'not_running' });
      return null;
    }
    if (alive && !row.tribute.alive) {
      void reply.code(409).send({ error: 'dead' });
      return null;
    }
    return row;
  };

  /** The player's current game, or `{ game: null }` when they aren't in one. */
  app.get('/me/game', async (request) => {
    const row = await currentTributeOf(db, request.user!.id);
    if (!row) return { game: null };
    const { game, tribute } = row;
    const hotspots = await db
      .select()
      .from(gameHotspots)
      .where(eq(gameHotspots.gameId, game.id))
      .orderBy(asc(gameHotspots.name));
    // The photos this tribute has taken, newest first, and where one must be taken (again).
    const myPhotos = await db
      .select({ id: gamePhotos.id, hotspotId: gamePhotos.hotspotId, type: gamePhotos.type })
      .from(gamePhotos)
      .where(eq(gamePhotos.tributeId, tribute.id))
      .orderBy(desc(gamePhotos.id));
    const needed = await photosNeeded(db, tribute);
    const others = await db
      .select({
        id: tributes.id,
        userId: tributes.userId,
        name: users.displayName,
        avatar: users.avatar,
        // Public once announced: the tracker can't pick them.
        fallen: sql<boolean>`${tributes.deathAnnouncedAt} is not null`,
      })
      .from(tributes)
      .innerJoin(users, eq(users.id, tributes.userId))
      .where(and(eq(tributes.gameId, game.id), ne(tributes.id, tribute.id)))
      .orderBy(asc(users.displayName));
    // Other tributes stay secret: only how many there are, and how many haven't been announced
    // as fallen. Deaths count only once the gamemaster announces them.
    const [counts] = await db
      .select({
        total: count(),
        remaining: sql`count(*) filter (where ${tributes.deathAnnouncedAt} is null)`.mapWith(
          Number,
        ),
      })
      .from(tributes)
      .where(eq(tributes.gameId, game.id));
    return {
      game: {
        id: game.id,
        name: game.name,
        status: game.status,
        testMode: game.testMode,
        zone: game.zone,
        zoneShrink: game.zoneShrink,
        districts: game.districts,
        startZone: game.startZone ?? game.zone,
        cornucopia: game.cornucopia,
        // What lies at a place shows only to those standing there once their photo unlocked it.
        // Near a bar (by their last position) they learn only whether anything lies there; a
        // point of interest says nothing of items, only its task, and that only to those
        // standing there until they have done it (done).
        // Mines and spycams stay hidden, except the ones this tribute planted or (mines) scanned:
        // those show on their map until they go off, like hearing the blast from afar.
        hotspots: hotspots.map(({ gameId: _, stock, mines, spycams, emptiedAt: _e, ...h }) => {
          const known = mines.filter(
            (m) => m.tributeId === tribute.id || m.seenBy?.includes(tribute.id),
          );
          const mine = spycams.filter((c) => c.tributeId === tribute.id);
          const spot = freshPosition(tribute);
          const here = spot !== null && atBar(spot, h);
          const done =
            !h.ruined && myPhotos.some((p) => p.hotspotId === h.id) && !needed.includes(h.id);
          const unlocked = here && done;
          return {
            ...h,
            task: h.kind === 'poi' && here && !done ? h.task : null,
            done,
            ...(unlocked ? { stock } : {}),
            ...(h.kind !== 'poi' && here && !unlocked ? { hasItems: stock.length > 0 } : {}),
            ...(known.length > 0 ? { mines: known.map((m) => ({ at: m.at })) } : {}),
            ...(mine.length > 0 ? { spycams: mine.map((c) => ({ at: c.at })) } : {}),
          };
        }),
        hazards: await hazardsOf(db, game.id),
        total: counts?.total ?? 0,
        remaining: counts?.remaining ?? 0,
        latestFallen: await latestFallen(db, game.id),
        news: await newsFor(db, game.id, tribute.id),
        // Names and pictures only, to pick an opponent: who is alive stays secret.
        tributes: others.map(({ userId, avatar, ...t }) => ({
          ...t,
          avatar: avatarUrl(userId, avatar),
        })),
        // Only the caches right around the player: the rest of the ground stays unknown.
        caches: game.status === 'running' ? await cachesNear(db, game.id, tribute) : [],
      },
      battle: await myBattle(db, game.id, tribute),
      trade: await myTrade(db, game.id, tribute.id),
      // The photos this tribute has taken, newest first.
      photos: myPhotos,
      // Where a photo is asked for before the loot opens.
      photoNeeded: needed,
      // Who they follow with a tracker, and where that tribute was last seen.
      tracked: await trackedBy(db, tribute),
      // Who their spycams see right now.
      spotted: await spottedBy(db, game.id, tribute),
      // Where they planted mines and spycams that are still there.
      planted: {
        mines: hotspots
          .filter((h) => !h.ruined && h.mines.some((m) => m.tributeId === tribute.id))
          .map((h) => h.id),
        spycams: hotspots
          .filter((h) => !h.ruined && h.spycams.some((c) => c.tributeId === tribute.id))
          .map((h) => h.id),
      },
      // Airstrikes everyone was told about: the target and when it lands.
      airstrikes: await announcedAirstrikes(db, game.id),
      me: {
        id: tribute.id,
        hp: tribute.hp,
        maxHp: tribute.maxHp,
        alive: tribute.alive,
        items: tribute.items,
        pendingItem: tribute.pendingItem,
        position: positionOf(tribute),
        // The weapon they start battles with (their pick if still carried).
        primaryWeapon: startingWeapon(tribute.items, tribute.primaryWeapon),
      },
    };
  });

  /** The phone's own GPS while the app is open. */
  app.post<{ Body: { lat: number; lng: number; accuracyM?: number } }>(
    '/me/position',
    {
      schema: {
        body: {
          type: 'object',
          required: ['lat', 'lng'],
          additionalProperties: false,
          properties: {
            lat: { type: 'number', minimum: -90, maximum: 90 },
            lng: { type: 'number', minimum: -180, maximum: 180 },
            accuracyM: { type: 'number', minimum: 0 },
          },
        },
      },
    },
    async (request, reply) => {
      const row = await current(request.user!.id, reply, { alive: false, running: false });
      if (!row) return;
      const { tribute, game } = row;
      // The fallen stay where they fell: their phone's positions are ignored.
      if (!tribute.alive) return reply.code(204).send();
      const seenAt = new Date();
      const { lat, lng } = request.body;
      const accuracyM = request.body.accuracyM ?? null;
      const before = positionOf(tribute);
      // Which places they stand at, before and after: their own view of those changes.
      const places = await db
        .select({
          id: gameHotspots.id,
          lat: gameHotspots.lat,
          lng: gameHotspots.lng,
          radiusM: gameHotspots.radiusM,
          kind: gameHotspots.kind,
          landed: gameHotspots.landed,
        })
        .from(gameHotspots)
        .where(eq(gameHotspots.gameId, game.id));
      const whereabouts = (spot: Parameters<typeof atBar>[0] | null) =>
        places
          .filter((h) => spot !== null && atBar(spot, h))
          .map((h) => h.id)
          .join(',');
      const placesBefore = whereabouts(freshPosition(tribute));
      await db
        .update(tributes)
        .set({
          lastLat: lat,
          lastLng: lng,
          lastAccuracyM: accuracyM,
          lastSource: 'browser',
          lastSeenAt: seenAt,
        })
        .where(eq(tributes.id, tribute.id));
      if (game.status === 'running') {
        await trackMovement(db, tribute, { lat, lng, accuracyM });
      }
      hub.position(
        {
          type: 'position',
          gameId: game.id,
          tributeId: tribute.id,
          userId: tribute.userId,
          lat,
          lng,
          accuracyM,
          battery: tribute.lastBattery,
          source: 'browser',
          seenAt: seenAt.toISOString(),
        },
        await watchersOf(db, tribute.id),
      );
      // Arrived at a place or left one: what they may see of it changed.
      if (whereabouts({ lat, lng, accuracyM }) !== placesBefore)
        hub.refresh(game.id, [tribute.userId]);
      // Spycams that saw them before or see them now: their owners' view changes.
      hub.refresh(
        game.id,
        await spycamViewers(db, game.id, tribute.id, [
          { lat, lng, accuracyM },
          ...(before ? [before] : []),
        ]),
      );
      return reply.code(204).send();
    },
  );

  /**
   * Starts following another tribute with the tracker the player carries. One target at a time:
   * a new one only once the current one is announced fallen. Only tributes not announced fallen
   * can be picked (whether they're really alive stays secret).
   */
  app.post<{ Body: { tributeId: number } }>(
    '/me/track',
    {
      schema: {
        body: {
          type: 'object',
          required: ['tributeId'],
          additionalProperties: false,
          properties: { tributeId: { type: 'integer', minimum: 1 } },
        },
      },
    },
    async (request, reply) => {
      const row = await current(request.user!.id, reply);
      if (!row) return;
      const { tribute, game } = row;
      if (!tribute.items.includes(TRACKER)) return reply.code(400).send({ error: 'not_carried' });
      if (await trackedBy(db, tribute)) return reply.code(409).send({ error: 'already_tracking' });
      if (request.body.tributeId === tribute.id) return reply.code(400).send({ error: 'yourself' });
      const [target] = await db
        .select({ id: tributes.id })
        .from(tributes)
        .where(
          and(
            eq(tributes.id, request.body.tributeId),
            eq(tributes.gameId, game.id),
            isNull(tributes.deathAnnouncedAt),
          ),
        );
      if (!target) return reply.code(409).send({ error: 'not_trackable' });
      await db
        .update(tributes)
        .set({ trackerTargetId: target.id })
        .where(eq(tributes.id, tribute.id));
      await recordMoment(db, game.id, {
        kind: 'track',
        tributeId: tribute.id,
        targetId: target.id,
      });
      hub.gameChanged(game.id);
      return reply.code(204).send();
    },
  );

  /**
   * Picks the primary weapon: the one the player starts every battle with and must use in its
   * first round. A carried weapon or fists; not while in a battle.
   */
  app.post<{ Body: { weapon: string } }>(
    '/me/primary',
    {
      schema: {
        body: {
          type: 'object',
          required: ['weapon'],
          additionalProperties: false,
          properties: { weapon: { type: 'string', minLength: 1, maxLength: 40 } },
        },
      },
    },
    async (request, reply) => {
      const row = await current(request.user!.id, reply, { running: false });
      if (!row) return;
      const { tribute, game } = row;
      if (!weaponChoices(tribute.items).includes(request.body.weapon))
        return reply.code(400).send({ error: 'not_carried' });
      if (await openBattleOf(db, tribute.id)) return reply.code(409).send({ error: 'in_battle' });
      await db
        .update(tributes)
        .set({ primaryWeapon: request.body.weapon })
        .where(eq(tributes.id, tribute.id));
      hub.gameChanged(game.id);
      return reply.code(204).send();
    },
  );

  /**
   * Calls in an airstrike on a place with the radio the player carries (it's used up). The
   * gamemaster decides whether it comes, and when.
   */
  app.post<{ Body: { hotspotId: number } }>(
    '/me/radio',
    { schema: { body: hotspotBody } },
    async (request, reply) => {
      const row = await current(request.user!.id, reply);
      if (!row) return;
      const { tribute, game } = row;
      const items = withoutItem(tribute.items, RADIO);
      if (!items) return reply.code(400).send({ error: 'not_carried' });
      const [place] = await db
        .select()
        .from(gameHotspots)
        .where(and(eq(gameHotspots.id, request.body.hotspotId), eq(gameHotspots.gameId, game.id)));
      if (!place) return reply.code(404).send({ error: 'not_found' });
      if (place.ruined) return reply.code(409).send({ error: 'ruined' });
      // A radio calls strikes on bars only; the Gamemakers can hit any place.
      if (place.kind !== 'bar') return reply.code(409).send({ error: 'not_a_bar' });
      await db.transaction(async (tx) => {
        await tx.update(tributes).set({ items }).where(eq(tributes.id, tribute.id));
        await tx.insert(airstrikes).values({
          gameId: game.id,
          hotspotId: place.id,
          requestedBy: tribute.id,
          status: 'requested',
          damage: AIRSTRIKE_DAMAGE,
        });
        await tx.insert(gameEvents).values({
          gameId: game.id,
          tributeId: tribute.id,
          kind: 'airstrike',
          message: `📻 You called in an airstrike on ${place.name}. The Gamemakers will decide.`,
        });
      });
      hub.gameChanged(game.id);
      return reply.code(204).send();
    },
  );

  /**
   * Scans the bar or point of interest the player is standing at with their scanner (used up):
   * tells how many mines are planted there. The player's own news keeps the result.
   */
  app.post<{ Body: { hotspotId: number } }>(
    '/me/scan',
    { schema: { body: hotspotBody } },
    async (request, reply) => {
      const row = await current(request.user!.id, reply);
      if (!row) return;
      const { game } = row;
      const result = await db.transaction(async (tx) => {
        await lockGame(tx, game.id);
        const [tribute] = await tx.select().from(tributes).where(eq(tributes.id, row.tribute.id));
        const items = tribute && withoutItem(tribute.items, SCANNER);
        if (!tribute || !items) return { error: 'not_carried' } as const;
        const [bar] = await tx
          .select()
          .from(gameHotspots)
          .where(
            and(eq(gameHotspots.id, request.body.hotspotId), eq(gameHotspots.gameId, game.id)),
          );
        if (!bar) return { error: 'not_found' } as const;
        const where = barCheck(tribute, bar);
        if (where) return { error: where } as const;
        const mines = bar.mines.length;
        await tx.update(tributes).set({ items }).where(eq(tributes.id, tribute.id));
        // They know about these mines now: shown on their map until one goes off.
        if (mines > 0) {
          await tx
            .update(gameHotspots)
            .set({
              mines: bar.mines.map((m) => ({
                ...m,
                seenBy: [...new Set([...(m.seenBy ?? []), tribute.id])],
              })),
            })
            .where(eq(gameHotspots.id, bar.id));
        }
        await tx.insert(gameEvents).values({
          gameId: game.id,
          tributeId: tribute.id,
          kind: 'scanner',
          message:
            mines === 0
              ? `🔍 You scanned ${bar.name}: no mines.`
              : `🔍 You scanned ${bar.name}: ${mines === 1 ? 'a mine is' : `${mines} mines are`} planted here! Touching the loot sets ${mines === 1 ? 'it' : 'one'} off.`,
        });
        return { mines, place: bar.name };
      });
      if ('error' in result) return reply.code(409).send(result);
      hub.gameChanged(game.id);
      return result;
    },
  );

  /**
   * Plants a mine or a spycam at the bar or point of interest the player is standing at (the item
   * is used up).
   */
  app.post<{ Body: { hotspotId: number; item: 'mine' | 'spycam' } }>(
    '/me/plant',
    {
      schema: {
        body: {
          type: 'object',
          required: ['hotspotId', 'item'],
          additionalProperties: false,
          properties: {
            hotspotId: { type: 'integer', minimum: 1 },
            item: { type: 'string', enum: [MINE, SPYCAM] },
          },
        },
      },
    },
    async (request, reply) => {
      const row = await current(request.user!.id, reply);
      if (!row) return;
      const { game } = row;
      const { hotspotId, item } = request.body;
      const result = await db.transaction(async (tx) => {
        await lockGame(tx, game.id);
        const [tribute] = await tx.select().from(tributes).where(eq(tributes.id, row.tribute.id));
        const items = tribute && withoutItem(tribute.items, item);
        if (!tribute || !items) return { error: 'not_carried' } as const;
        const [bar] = await tx
          .select()
          .from(gameHotspots)
          .where(and(eq(gameHotspots.id, hotspotId), eq(gameHotspots.gameId, game.id)));
        if (!bar) return { error: 'not_found' } as const;
        const where = barCheck(tribute, bar);
        if (where) return { error: where } as const;
        if (bar.kind === 'airdrop') return { error: 'not_a_bar' } as const;
        const now = new Date();
        await tx.update(tributes).set({ items }).where(eq(tributes.id, tribute.id));
        await plantAt(tx, bar, item === MINE ? 'mines' : 'spycams', tribute.id, now);
        await tx.insert(gameEvents).values({
          gameId: game.id,
          tributeId: tribute.id,
          kind: item === MINE ? 'mine' : 'spycam',
          message:
            item === MINE
              ? `💣 You planted a mine at ${bar.name}. The next one to touch the loot there gets hurt – you too.`
              : `📹 You planted a spycam at ${bar.name}. You see everyone who comes there.`,
        });
        return { ok: true } as const;
      });
      if ('error' in result) return reply.code(409).send(result);
      hub.gameChanged(game.id);
      return reply.code(204).send();
    },
  );

  /**
   * Takes an item from a bar the tribute is at, a cache they're next to, or the fallen they just
   * defeated. With no room, `swap` names a carried item of the same kind to leave there instead.
   */
  app.post<{
    Body: { hotspotId?: number; cacheId?: number; battleId?: number; item: string; swap?: string };
  }>(
    '/me/take',
    {
      schema: {
        body: {
          type: 'object',
          required: ['item'],
          minProperties: 2,
          maxProperties: 3,
          additionalProperties: false,
          properties: {
            hotspotId: { type: 'integer', minimum: 1 },
            cacheId: { type: 'integer', minimum: 1 },
            battleId: { type: 'integer', minimum: 1 },
            item: { type: 'string', minLength: 1, maxLength: 40 },
            swap: { type: 'string', minLength: 1, maxLength: 40 },
          },
        },
      },
    },
    async (request, reply) => {
      const row = await current(request.user!.id, reply);
      if (!row) return;
      const { game } = row;
      const { hotspotId, cacheId, battleId, item, swap } = request.body;
      if ([hotspotId, cacheId, battleId].filter((id) => id !== undefined).length !== 1) {
        return reply.code(400).send({ error: 'bad_request' });
      }
      const result = await db.transaction(async (tx) => {
        // One at a time per game, so two tributes can't grab the same item.
        await lockGame(tx, game.id);
        const [tribute] = await tx.select().from(tributes).where(eq(tributes.id, row.tribute.id));
        if (!tribute) return { error: 'not_found' } as const;

        /** The pile to take from, and how to write it back. */
        let pile: string[];
        /** The bar whose loot is touched: a mine there goes off. */
        let touched: typeof gameHotspots.$inferSelect | null = null;
        let save: (items: string[]) => Promise<unknown>;
        if (hotspotId !== undefined) {
          const [bar] = await tx
            .select()
            .from(gameHotspots)
            .where(and(eq(gameHotspots.id, hotspotId), eq(gameHotspots.gameId, game.id)));
          if (!bar) return { error: 'not_found' } as const;
          const where = barCheck(tribute, bar);
          if (where) return { error: where } as const;
          // Bars (a drink in hand) and points of interest open after a photo.
          if (await photoNeededAt(tx, tribute, bar)) return { error: 'photo_first' } as const;
          pile = bar.stock;
          touched = bar;
          save = (stock) =>
            tx
              .update(gameHotspots)
              .set({
                stock,
                // An empty airdrop disappears a little later (moveAirdrops).
                emptiedAt: bar.kind === 'airdrop' && stock.length === 0 ? new Date() : null,
              })
              .where(eq(gameHotspots.id, bar.id));
        } else if (cacheId !== undefined) {
          const [cache] = await tx
            .select()
            .from(gameCaches)
            .where(and(eq(gameCaches.id, cacheId), eq(gameCaches.gameId, game.id)));
          if (!cache) return { error: 'gone' } as const;
          const position = freshPosition(tribute);
          if (!position) return { error: 'no_position' } as const;
          if (!nearCache(position, cache)) return { error: 'too_far' } as const;
          pile = cache.items;
          // An emptied cache disappears.
          save = (items) =>
            items.length === 0
              ? tx.delete(gameCaches).where(eq(gameCaches.id, cache.id))
              : tx.update(gameCaches).set({ items }).where(eq(gameCaches.id, cache.id));
        } else {
          const [battle] = await tx
            .select()
            .from(gameBattles)
            .where(and(eq(gameBattles.id, battleId!), eq(gameBattles.gameId, game.id)));
          const mySide = battle?.attackerId === tribute.id ? 'attacker' : 'defender';
          if (!battle?.spoils || battle.winner !== mySide) return { error: 'gone' } as const;
          pile = battle.spoils;
          save = (spoils) =>
            tx
              .update(gameBattles)
              .set({ spoils: spoils.length > 0 ? spoils : null })
              .where(eq(gameBattles.id, battle.id));
        }

        const rest = withoutItem(pile, item);
        if (!rest) return { error: 'gone' } as const;
        const items = takeItem(tribute.items, item, swap);
        if (!items) return { error: swap ? 'bad_swap' : 'inventory_full' } as const;
        await save(swap ? [...rest, swap] : rest);
        await tx
          .update(tributes)
          .set({ items, stats: bumpStats({ itemsTaken: 1 }) })
          .where(eq(tributes.id, tribute.id));
        const mine = touched ? await setOffMine(tx, tribute, touched, new Date()) : 0;
        return { items, mine };
      });
      if ('error' in result) return reply.code(409).send(result);
      hub.gameChanged(game.id);
      return result;
    },
  );

  /**
   * Decides on a sponsor's gift that didn't fit: `{ drop: <item> }` gives up a carried item of the
   * same kind for it, `{ drop: null }` leaves the gift.
   */
  app.post<{ Body: { drop: string | null } }>(
    '/me/pending',
    {
      schema: {
        body: {
          type: 'object',
          required: ['drop'],
          additionalProperties: false,
          properties: { drop: { type: ['string', 'null'], maxLength: 40 } },
        },
      },
    },
    async (request, reply) => {
      const row = await current(request.user!.id, reply, { running: false });
      if (!row) return;
      const { tribute, game } = row;
      if (!tribute.pendingItem) return reply.code(409).send({ error: 'nothing_pending' });
      let items = tribute.items;
      if (request.body.drop !== null) {
        const taken = takeItem(items, tribute.pendingItem, request.body.drop);
        if (!taken) return reply.code(400).send({ error: 'bad_swap' });
        items = taken;
      }
      await db
        .update(tributes)
        .set({ items, pendingItem: null })
        .where(eq(tributes.id, tribute.id));
      hub.gameChanged(game.id);
      return reply.code(204).send();
    },
  );

  /** The player's own profile picture (the raw image as the body): their marker on the maps. */
  app.put('/me/avatar', (request, reply) =>
    replaceAvatar(db, hub, photosDir, request.user!.id, request, reply),
  );

  app.delete('/me/avatar', (request, reply) =>
    removeAvatar(db, hub, photosDir, request.user!.id, reply),
  );

  /**
   * A photo or video (the raw file as the body), tagged with the district the tribute is in. At
   * the bar or point of interest the tribute is at (with its id), it unlocks the items lying
   * there; without one it can be taken anywhere. Every photo is kept.
   */
  async function sharePhoto(
    request: FastifyRequest,
    reply: FastifyReply,
    hotspotId: number | null,
  ) {
    const row = await current(request.user!.id, reply);
    if (!row) return;
    const { tribute, game } = row;
    let place: typeof gameHotspots.$inferSelect | null = null;
    if (hotspotId !== null) {
      const [found] = await db
        .select()
        .from(gameHotspots)
        .where(and(eq(gameHotspots.id, hotspotId), eq(gameHotspots.gameId, game.id)));
      if (!found) return reply.code(404).send({ error: 'not_found' });
      const where = barCheck(tribute, found);
      if (where) return reply.code(409).send({ error: where });
      place = found;
    }
    const type = contentType(request);
    const ext = MEDIA_EXTENSIONS[type];
    if (!ext) return reply.code(415).send({ error: 'unsupported_photo' });
    const video = type.startsWith('video/');
    const file = mediaName(
      `game-${game.id}-${place ? `place-${place.id}` : 'free'}-tribute-${tribute.id}`,
      ext,
    );
    const size = await saveUpload(
      request.raw,
      photosDir,
      file,
      video ? MAX_VIDEO_BYTES : MAX_PHOTO_BYTES,
    );
    if (size === 'too_large') return reply.code(413).send({ error: 'too_large' });
    if (size === 'empty') return reply.code(400).send({ error: 'empty' });
    const district = districtOf(game, tribute);
    // An emptied airdrop can disappear during a slow upload: the photo is kept without a place.
    if (place?.kind === 'airdrop') {
      const [still] = await db
        .select({ id: gameHotspots.id })
        .from(gameHotspots)
        .where(eq(gameHotspots.id, place.id));
      if (!still) place = null;
    }
    const [photo] = await db
      .insert(gamePhotos)
      .values({
        gameId: game.id,
        hotspotId: place?.id ?? null,
        tributeId: tribute.id,
        district,
        file,
        type,
        size,
      })
      .returning({ id: gamePhotos.id });
    hub.gameChanged(game.id);
    return { id: photo!.id, district };
  }

  app.put<{ Params: { hotspotId: number } }>(
    '/me/photos/:hotspotId',
    {
      schema: {
        params: {
          type: 'object',
          required: ['hotspotId'],
          properties: { hotspotId: { type: 'integer', minimum: 1 } },
        },
      },
    },
    (request, reply) => sharePhoto(request, reply, request.params.hotspotId),
  );

  app.put('/me/photos', (request, reply) => sharePhoto(request, reply, null));

  /** Starts filming the player's open battle: chunks follow while recording. */
  app.post<{ Body: { type: string } }>(
    '/me/battle/videos',
    {
      schema: {
        body: {
          type: 'object',
          required: ['type'],
          additionalProperties: false,
          properties: { type: { type: 'string', maxLength: 100 } },
        },
      },
    },
    async (request, reply) => {
      const row = await currentTributeOf(db, request.user!.id);
      if (!row) return reply.code(409).send({ error: 'no_game' });
      const battle = await openBattleOf(db, row.tribute.id);
      if (!battle) return reply.code(409).send({ error: 'no_battle' });
      // "video/webm;codecs=vp8,opus" → video/webm
      const sourceType = request.body.type.split(';')[0]!.trim().toLowerCase();
      if (!RECORDING_TYPES[sourceType]) return reply.code(415).send({ error: 'unsupported_video' });
      const [video] = await db
        .insert(battleVideos)
        .values({
          gameId: row.game.id,
          battleId: battle.id,
          tributeId: row.tribute.id,
          district: districtOf(row.game, row.tribute),
          sourceType,
        })
        .returning({ id: battleVideos.id });
      return reply.code(201).send({ id: video!.id });
    },
  );

  /** The player's own recording, while it's still coming in. */
  async function ownRecording(userId: number, videoId: number) {
    const [row] = await db
      .select({ video: battleVideos })
      .from(battleVideos)
      .innerJoin(tributes, eq(tributes.id, battleVideos.tributeId))
      .where(and(eq(battleVideos.id, videoId), eq(tributes.userId, userId)));
    return row?.video ?? null;
  }

  /**
   * One chunk of a recording (the raw bytes as the body). Sending the same chunk again replaces
   * it, so a retry after a dropped connection is harmless. Works after the battle (or game) ended.
   */
  app.put<{ Params: { id: number; index: number } }>(
    '/me/battle-videos/:id/chunks/:index',
    {
      schema: {
        params: {
          type: 'object',
          required: ['id', 'index'],
          properties: {
            id: { type: 'integer', minimum: 1 },
            index: { type: 'integer', minimum: 0, maximum: MAX_CHUNKS - 1 },
          },
        },
      },
    },
    async (request, reply) => {
      const video = await ownRecording(request.user!.id, request.params.id);
      if (!video) return reply.code(404).send({ error: 'not_found' });
      if (video.status !== 'recording') return reply.code(409).send({ error: 'finished' });
      const { index } = request.params;
      const size = await saveUpload(
        request.raw,
        chunksDir(photosDir, video.id),
        String(index),
        MAX_CHUNK_BYTES,
      );
      if (size === 'too_large') return reply.code(413).send({ error: 'too_large' });
      if (size === 'empty') return reply.code(400).send({ error: 'empty' });
      await db
        .update(battleVideos)
        .set({ chunks: sql`greatest(${battleVideos.chunks}, ${index + 1})` })
        .where(eq(battleVideos.id, video.id));
      return reply.code(204).send();
    },
  );

  /** The recording is complete with `chunks` chunks: join and convert it. */
  app.post<{ Params: { id: number }; Body: { chunks: number } }>(
    '/me/battle-videos/:id/finish',
    {
      schema: {
        params: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'integer', minimum: 1 } },
        },
        body: {
          type: 'object',
          required: ['chunks'],
          additionalProperties: false,
          properties: { chunks: { type: 'integer', minimum: 1, maximum: MAX_CHUNKS } },
        },
      },
    },
    async (request, reply) => {
      const video = await ownRecording(request.user!.id, request.params.id);
      if (!video) return reply.code(404).send({ error: 'not_found' });
      // Finished already: a retried finish is fine.
      if (video.status !== 'recording') return reply.code(204).send();
      const { chunks } = request.body;
      if (!(await allChunksThere(photosDir, video.id, chunks))) {
        return reply.code(409).send({ error: 'missing_chunks' });
      }
      await db
        .update(battleVideos)
        .set({ status: 'processing', chunks })
        .where(eq(battleVideos.id, video.id));
      queueProcessing(db, hub, photosDir, video.id, request.log);
      hub.gameChanged(video.gameId);
      return reply.code(204).send();
    },
  );

  /** Uses a healing supply. */
  app.post<{ Body: { item: string } }>(
    '/me/use',
    { schema: { body: itemBody } },
    async (request, reply) => {
      const row = await current(request.user!.id, reply);
      if (!row) return;
      const { tribute, game } = row;
      const item = itemByKey(request.body.item);
      const items = withoutItem(tribute.items, request.body.item);
      if (!item || !items) return reply.code(400).send({ error: 'not_carried' });
      if (item.kind !== 'supply' || item.heal <= 0)
        return reply.code(400).send({ error: 'not_usable' });
      // No patching up mid-fight.
      if ((await openBattleOf(db, tribute.id))?.status === 'active')
        return reply.code(409).send({ error: 'in_battle' });
      const hp = Math.min(tribute.maxHp, tribute.hp + item.heal);
      await db
        .update(tributes)
        .set({ items, hp, stats: bumpStats({ healed: hp - tribute.hp }) })
        .where(eq(tributes.id, tribute.id));
      hub.gameChanged(game.id);
      return { hp };
    },
  );

  /**
   * Drops an item where the tribute stands: at a bar it joins the bar's stock, elsewhere it's left
   * in a cache on the ground (for a teammate, say). With no fresh position, or outside a running
   * game, it's gone. Returns where it went.
   */
  app.post<{ Body: { item: string } }>(
    '/me/drop',
    { schema: { body: itemBody } },
    async (request, reply) => {
      const row = await current(request.user!.id, reply, { running: false });
      if (!row) return;
      const { game } = row;
      const result = await db.transaction(async (tx) => {
        await lockGame(tx, game.id);
        const [tribute] = await tx.select().from(tributes).where(eq(tributes.id, row.tribute.id));
        const items = tribute && withoutItem(tribute.items, request.body.item);
        if (!tribute || !items) return null;
        await tx.update(tributes).set({ items }).where(eq(tributes.id, tribute.id));
        const spot = game.status === 'running' ? freshPosition(tribute) : null;
        const left: { bar?: string; barId?: number; cache?: number } =
          (spot && (await leaveItems(tx, game.id, [request.body.item], spot))) || {};
        // Leaving something at a bar touches its loot: a mine there goes off.
        let mine = 0;
        if (left.barId !== undefined) {
          const [bar] = await tx.select().from(gameHotspots).where(eq(gameHotspots.id, left.barId));
          if (bar) mine = await setOffMine(tx, tribute, bar, new Date());
        }
        return { ...left, mine };
      });
      if (!result) return reply.code(400).send({ error: 'not_carried' });
      hub.gameChanged(game.id);
      return {
        leftAt: result.bar ?? null,
        mine: result.mine,
        cache: result.cache !== undefined,
        slot: slotOf(request.body.item),
      };
    },
  );

  /** Challenges another tribute to a battle. No distance check: they accept on their phone. */
  app.post<{ Body: { tributeId: number } }>(
    '/me/battle',
    {
      schema: {
        body: {
          type: 'object',
          required: ['tributeId'],
          additionalProperties: false,
          properties: { tributeId: { type: 'integer', minimum: 1 } },
        },
      },
    },
    async (request, reply) => {
      const row = await current(request.user!.id, reply);
      if (!row) return;
      const result = await challenge(db, row.game.id, row.tribute.id, request.body.tributeId);
      if (typeof result === 'string') return reply.code(409).send({ error: result });
      hub.gameChanged(row.game.id);
      return reply.code(201).send({ id: result.id });
    },
  );

  /** Acts in the player's own battle: accept, cancel, pick a weapon, strike or flee. */
  app.post<{
    Body: {
      action: 'accept' | 'cancel' | 'weapon' | 'ready' | 'strike' | 'flee';
      side?: Side;
      weapon?: string;
      dice?: number[];
      step?: number;
    };
  }>(
    '/me/battle/act',
    {
      schema: {
        body: {
          type: 'object',
          required: ['action'],
          additionalProperties: false,
          properties: {
            action: {
              type: 'string',
              enum: ['accept', 'cancel', 'weapon', 'ready', 'strike', 'flee'],
            },
            weapon: { type: 'string', minLength: 1, maxLength: 40 },
            side: { type: 'string', enum: ['attacker', 'defender'] },
            dice: {
              type: 'array',
              minItems: 2,
              maxItems: 2,
              items: { type: 'integer', minimum: 1, maximum: 6 },
            },
            step: { type: 'integer', minimum: 0 },
          },
        },
      },
    },
    async (request, reply) => {
      const row = await current(request.user!.id, reply);
      if (!row) return;
      const battle = await openBattleOf(db, row.tribute.id);
      if (!battle) return reply.code(409).send({ error: 'no_battle' });
      const { action, weapon, dice, step } = request.body;
      const side = battle.attackerId === row.tribute.id ? 'attacker' : 'defender';
      let input: BattleAction;
      if (action === 'weapon') {
        if (!weapon) return reply.code(400).send({ error: 'bad_request' });
        // Without a side: the player's own weapon.
        input = { kind: 'weapon', side: request.body.side ?? side, weapon };
      } else if (action === 'ready') {
        // Without a side: the player confirms their own weapon.
        input = { kind: 'ready', side: request.body.side ?? side };
      } else if (action === 'strike' || action === 'flee') {
        if (!dice || !validDice(dice) || step === undefined)
          return reply.code(400).send({ error: 'bad_dice' });
        input = { kind: action, dice, step };
      } else {
        input = { kind: action };
      }
      const result = await act(db, battle.id, side, input);
      if (typeof result === 'string') return reply.code(409).send({ error: result });
      hub.gameChanged(row.game.id);
      return reply.code(204).send();
    },
  );
  /** The winner is done looting the fallen: the rest is left where the fight was. */
  app.post('/me/battle/loot-done', async (request, reply) => {
    const row = await current(request.user!.id, reply);
    if (!row) return;
    const battle = await myBattle(db, row.game.id, row.tribute);
    if (!battle?.spoils) return reply.code(409).send({ error: 'gone' });
    const where = await finishLooting(db, battle.id);
    hub.gameChanged(row.game.id);
    return {
      leftAt: where && 'bar' in where ? where.bar : null,
      cache: !!where && 'cache' in where,
    };
  });

  /** Opens a trade with another tribute. */
  app.post<{ Body: { tributeId: number } }>(
    '/me/trade',
    {
      schema: {
        body: {
          type: 'object',
          required: ['tributeId'],
          additionalProperties: false,
          properties: { tributeId: { type: 'integer', minimum: 1 } },
        },
      },
    },
    async (request, reply) => {
      const row = await current(request.user!.id, reply);
      if (!row) return;
      const result = await proposeTrade(db, row.game.id, row.tribute.id, request.body.tributeId);
      if (typeof result === 'string') return reply.code(409).send({ error: result });
      hub.gameChanged(row.game.id);
      return reply.code(201).send({ id: result.id });
    },
  );

  const itemList = {
    type: 'array',
    maxItems: 6,
    items: { type: 'string', minLength: 1, maxLength: 40 },
  };

  /** The player's move in their trade: put items on the table, confirm, or cancel. */
  app.post<{
    Body: {
      action: 'offer' | 'confirm' | 'cancel';
      items?: string[];
      mine?: string[];
      theirs?: string[];
    };
  }>(
    '/me/trade/act',
    {
      schema: {
        body: {
          type: 'object',
          required: ['action'],
          additionalProperties: false,
          properties: {
            action: { type: 'string', enum: ['offer', 'confirm', 'cancel'] },
            items: itemList,
            mine: itemList,
            theirs: itemList,
          },
        },
      },
    },
    async (request, reply) => {
      // Cancelling works whatever happened; trading needs a living tribute in a running game.
      const cancel = request.body.action === 'cancel';
      const row = await current(request.user!.id, reply, { alive: !cancel, running: !cancel });
      if (!row) return;
      const { action, items, mine, theirs } = request.body;
      let input: TradeAction;
      if (action === 'offer') {
        if (!items) return reply.code(400).send({ error: 'bad_request' });
        input = { kind: 'offer', items };
      } else if (action === 'confirm') {
        if (!mine || !theirs) return reply.code(400).send({ error: 'bad_request' });
        input = { kind: 'confirm', mine, theirs };
      } else {
        input = { kind: 'cancel' };
      }
      const result = await tradeAct(db, row.tribute.id, input);
      if (typeof result === 'string') return reply.code(409).send({ error: result });
      hub.gameChanged(row.game.id);
      return { status: result.status };
    },
  );
};
