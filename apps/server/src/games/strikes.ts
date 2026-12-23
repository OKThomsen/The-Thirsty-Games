import { MINE_DAMAGE, type LatLng } from '@thirsty/core';
import { and, asc, eq, inArray, lte, sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { airstrikes, gameEvents, gameHotspots, games, tributes, users } from '../db/schema.js';
import { avatarUrl } from '../avatars.js';
import type { LiveHub } from '../live.js';
import { recordMoment } from './moments.js';
import { atBar, freshPosition, lockGame, type Db, type Tx } from './places.js';
import { positionOf } from './state.js';
import { bumpStats } from './stats.js';

type Place = typeof gameHotspots.$inferSelect;
type Tribute = typeof tributes.$inferSelect;

/**
 * Blows up a place: tributes standing there (fresh position) lose `damage` HP, its items, mines
 * and spycams are destroyed, and it becomes "Ruin of …". Deaths stay secret until announced.
 */
export async function explodePlace(
  tx: Tx,
  gameId: number,
  place: Place,
  damage: number,
  now: Date,
  how: { cause: 'explosion' | 'airstrike'; news: string; hurt: (lost: number) => string },
) {
  const alive = await tx
    .select()
    .from(tributes)
    .where(and(eq(tributes.gameId, gameId), eq(tributes.alive, true)));
  const victims = alive.filter((t) => {
    const spot = freshPosition(t, now.getTime());
    return spot !== null && atBar(spot, place);
  });
  let killed = 0;
  for (const t of victims) {
    const hp = Math.max(0, t.hp - damage);
    if (hp === 0) killed++;
    await tx
      .update(tributes)
      .set({
        hp,
        stats: bumpStats({ hazardDamage: t.hp - hp }),
        ...(hp === 0
          ? { alive: false, diedAt: now, death: { cause: how.cause, detail: place.name } }
          : {}),
      })
      .where(eq(tributes.id, t.id));
  }
  if (victims.length > 0) {
    await tx.insert(gameEvents).values(
      victims.map((t) => ({
        gameId,
        tributeId: t.id,
        kind: 'damage' as const,
        message: how.hurt(Math.min(damage, t.hp)),
      })),
    );
  }
  await tx
    .update(gameHotspots)
    .set({
      ruined: true,
      name: `Ruin of ${place.name}`,
      stock: [],
      mines: [],
      spycams: [],
      restockedAt: null,
    })
    .where(eq(gameHotspots.id, place.id));
  await tx.insert(gameEvents).values({
    gameId,
    kind: how.cause === 'airstrike' ? 'airstrike' : 'explosion',
    message: how.news,
  });
  return { hit: victims.length, killed };
}

/** Lands one scheduled airstrike (inside a transaction holding the game lock). */
export async function landAirstrike(tx: Tx, strike: typeof airstrikes.$inferSelect, now: Date) {
  const [place] = await tx.select().from(gameHotspots).where(eq(gameHotspots.id, strike.hotspotId));
  await tx.update(airstrikes).set({ status: 'landed' }).where(eq(airstrikes.id, strike.id));
  if (!place || place.ruined) return null;
  const { id: hotspotId, lat, lng, radiusM } = place;
  await recordMoment(tx, strike.gameId, { kind: 'airstrike', hotspotId, lat, lng, radiusM }, now);
  return explodePlace(tx, strike.gameId, place, strike.damage, now, {
    cause: 'airstrike',
    news: `✈ An airstrike flattened ${place.name}!`,
    hurt: (lost) => `✈ The airstrike on ${place.name} hit you! You lost ${lost} HP.`,
  });
}

/** Lands every airstrike whose time has come, in running games. Run by the penalty timer. */
export async function landDueAirstrikes(db: Database, hub: LiveHub, now = new Date()) {
  const due = await db
    .select({ strike: airstrikes })
    .from(airstrikes)
    .innerJoin(games, eq(games.id, airstrikes.gameId))
    .where(
      and(
        eq(airstrikes.status, 'scheduled'),
        lte(airstrikes.landsAt, now),
        eq(games.status, 'running'),
      ),
    );
  for (const { strike } of due) {
    const landed = await db.transaction(async (tx) => {
      await lockGame(tx, strike.gameId);
      const [still] = await tx
        .select()
        .from(airstrikes)
        .where(and(eq(airstrikes.id, strike.id), eq(airstrikes.status, 'scheduled')));
      if (!still) return false;
      await landAirstrike(tx, still, now);
      return true;
    });
    if (landed) hub.gameChanged(strike.gameId);
  }
}

/** Requested and scheduled airstrikes, for the gamemaster. */
export async function airstrikesOf(db: Db, gameId: number) {
  return db
    .select({
      id: airstrikes.id,
      hotspotId: airstrikes.hotspotId,
      requestedBy: airstrikes.requestedBy,
      status: airstrikes.status,
      damage: airstrikes.damage,
      announced: airstrikes.announced,
      landsAt: airstrikes.landsAt,
      createdAt: airstrikes.createdAt,
    })
    .from(airstrikes)
    .where(
      and(eq(airstrikes.gameId, gameId), inArray(airstrikes.status, ['requested', 'scheduled'])),
    )
    .orderBy(asc(airstrikes.createdAt));
}

/** Airstrikes players were told about: the target and when it lands. */
export async function announcedAirstrikes(db: Db, gameId: number) {
  const rows = await db
    .select({ hotspotId: airstrikes.hotspotId, landsAt: airstrikes.landsAt })
    .from(airstrikes)
    .where(
      and(
        eq(airstrikes.gameId, gameId),
        eq(airstrikes.status, 'scheduled'),
        eq(airstrikes.announced, true),
      ),
    );
  return rows.map((r) => ({ hotspotId: r.hotspotId, landsAt: r.landsAt!.toISOString() }));
}

/**
 * A tribute touched the loot at this bar: if a mine lies there, the oldest goes off and hurts them
 * (the planter too). Its planter hears about it. Returns the HP lost, or 0 without a mine.
 */
export async function setOffMine(tx: Tx, tribute: Tribute, bar: Place, now: Date) {
  const [mine, ...rest] = bar.mines;
  if (!mine) return 0;
  await tx.update(gameHotspots).set({ mines: rest }).where(eq(gameHotspots.id, bar.id));
  const [fresh] = await tx.select().from(tributes).where(eq(tributes.id, tribute.id));
  if (!fresh?.alive) return 0;
  const hp = Math.max(0, fresh.hp - MINE_DAMAGE);
  const lost = fresh.hp - hp;
  await tx
    .update(tributes)
    .set({
      hp,
      stats: bumpStats({ hazardDamage: lost }),
      ...(hp === 0
        ? { alive: false, diedAt: now, death: { cause: 'mine' as const, detail: bar.name } }
        : {}),
    })
    .where(eq(tributes.id, fresh.id));
  await tx.insert(gameEvents).values({
    gameId: bar.gameId,
    tributeId: fresh.id,
    kind: 'mine',
    message: `💣 A mine went off at ${bar.name}! You lost ${lost} HP.`,
  });
  if (mine.tributeId !== fresh.id) {
    await tx.insert(gameEvents).values({
      gameId: bar.gameId,
      tributeId: mine.tributeId,
      kind: 'mine',
      message: `💣 Your mine at ${bar.name} went off.`,
    });
  }
  return lost;
}

/** Adds a mine or spycam to a place (the planter must be standing there). */
export async function plantAt(
  tx: Tx,
  bar: Place,
  what: 'mines' | 'spycams',
  tributeId: number,
  now: Date,
) {
  const planted = JSON.stringify([{ tributeId, at: now.toISOString() }]);
  await tx
    .update(gameHotspots)
    .set({ [what]: sql`${gameHotspots[what]} || ${planted}::jsonb` })
    .where(eq(gameHotspots.id, bar.id));
}

/** The places where this tribute has a spycam (not blown up). */
async function myCamPlaces(db: Db, gameId: number, tributeId: number) {
  const places = await db
    .select()
    .from(gameHotspots)
    .where(
      and(
        eq(gameHotspots.gameId, gameId),
        eq(gameHotspots.ruined, false),
        sql`${gameHotspots.spycams} @> ${JSON.stringify([{ tributeId }])}::jsonb`,
      ),
    );
  return places;
}

/**
 * What a tribute's spycams see: every other tribute whose fresh position is at one of those
 * places, with where they are. Never whether they're alive (the fallen stop sending positions,
 * so they drop out once their position goes stale).
 */
export async function spottedBy(db: Db, gameId: number, tribute: Tribute, now = Date.now()) {
  if (!tribute.alive) return [];
  const places = await myCamPlaces(db, gameId, tribute.id);
  if (places.length === 0) return [];
  const others = await db
    .select({ t: tributes, name: users.displayName, avatar: users.avatar })
    .from(tributes)
    .innerJoin(users, eq(users.id, tributes.userId))
    .where(eq(tributes.gameId, gameId));
  const seen = [];
  for (const { t, name, avatar } of others) {
    if (t.id === tribute.id) continue;
    const spot = freshPosition(t, now);
    const place = spot && places.find((p) => atBar(spot, p));
    if (!place) continue;
    seen.push({
      id: t.id,
      name,
      avatar: avatarUrl(t.userId, avatar),
      hotspotId: place.id,
      position: positionOf(t)!,
    });
  }
  return seen;
}

/**
 * The users whose spycams cover any of these spots (a tribute's old and new position): their
 * view changes when that tribute moves, arrives or leaves.
 */
export async function spycamViewers(
  db: Db,
  gameId: number,
  tributeId: number,
  spots: (LatLng & { accuracyM?: number | null })[],
) {
  const places = await db
    .select()
    .from(gameHotspots)
    .where(
      and(
        eq(gameHotspots.gameId, gameId),
        eq(gameHotspots.ruined, false),
        sql`jsonb_array_length(${gameHotspots.spycams}) > 0`,
      ),
    );
  const owners = new Set<number>();
  for (const p of places) {
    if (!spots.some((s) => atBar(s, p))) continue;
    for (const cam of p.spycams) if (cam.tributeId !== tributeId) owners.add(cam.tributeId);
  }
  if (owners.size === 0) return [];
  const rows = await db
    .select({ userId: tributes.userId })
    .from(tributes)
    .where(and(inArray(tributes.id, [...owners]), eq(tributes.alive, true)));
  return rows.map((r) => r.userId);
}
