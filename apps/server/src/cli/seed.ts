// Fills a local database with dummy data for trying the app. Not for production.
//
//   npm run seed -w @thirsty/server               (dev server)
//   docker compose exec app node apps/server/dist/cli/seed.js
//   … add `remove` to delete everything it made, or `new-game <username …>` to finish the
//   running demo game and start a new one with those real players in it too.
//
// Makes dummy player accounts (usernames start with "dummy_", all with DUMMY_PASSWORD below, one
// still waiting for approval), a demo arena around Flakhaven, and a running demo game with the
// approved dummies placed around the centre: some hurt, two dead and announced, one dead but not
// announced yet, one not seen for a while.
// Running it again changes nothing that already exists.

import {
  DEFAULT_HOTSPOT_RADIUS_M,
  ITEMS,
  ODENSE,
  rollItems,
  STARTING_HP,
  type Hotspot,
} from '@thirsty/core';
import { and, eq, like, ne, notLike, sql } from 'drizzle-orm';
import { hashPassword } from '../auth/password.js';
import { config } from '../config.js';
import { createDb, runMigrations } from '../db/client.js';
import { arenas, gameHotspots, games, tributes, users } from '../db/schema.js';

/** The password of every dummy account. Local test data only. */
const DUMMY_PASSWORD = 'tribute123';
const PREFIX = 'dummy_';
/** LIKE pattern for the prefix; the underscore is escaped, as LIKE reads _ as any character. */
const DUMMY_PATTERN = 'dummy\\_%';
const ARENA_NAME = 'Demo – Odense C';
const GAME_NAME = 'Demo Games';
const DEMO_GAME_PATTERN = 'Demo Games%';

const NAMES = [
  'Mikkel',
  'Freja',
  'Anna',
  'Jonas',
  'Sofie',
  'Mads',
  'Ida',
  'Emil',
  'Laura',
  'Oliver',
  'Clara',
  'Magnus',
];
/** The last name stays pending, so there's someone to approve. */
const PENDING = 'Magnus';

/** Demo bars at made-up spots around the centre (not real bars). */
const DEMO_BARS: [string, number, number][] = [
  ['Demo bar North', 0.0035, 0.0005],
  ['Demo bar East', 0.0004, 0.0065],
  ['Demo bar South', -0.0038, 0.0012],
  ['Demo bar West', 0.0006, -0.0068],
  ['Demo bar Harbour', 0.0072, 0.0035],
];

/** Same numbers every run, so the demo looks the same. */
function random(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

const { db, pool } = createDb(config.databaseUrl);

async function seed() {
  const passwordHash = await hashPassword(DUMMY_PASSWORD);
  for (const name of NAMES) {
    const username = `${PREFIX}${name.toLowerCase()}`;
    const [existing] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.username, username));
    if (existing) continue;
    await db.insert(users).values({
      username,
      displayName: name,
      passwordHash,
      status: name === PENDING ? 'pending' : 'active',
    });
  }
  console.log(`Dummy players: ${NAMES.length} (${PENDING} waiting for approval)`);

  let [arena] = await db.select().from(arenas).where(eq(arenas.name, ARENA_NAME));
  if (!arena) {
    const hotspots: Hotspot[] = DEMO_BARS.map(([name, dLat, dLng]) => ({
      name,
      position: { lat: ODENSE.lat + dLat, lng: ODENSE.lng + dLng },
      radiusM: DEFAULT_HOTSPOT_RADIUS_M,
    }));
    [arena] = await db
      .insert(arenas)
      .values({
        name: ARENA_NAME,
        zone: { center: ODENSE, radiusM: 1100 },
        cornucopia: ODENSE,
        hotspots,
      })
      .returning();
  }
  console.log(`Arena: ${ARENA_NAME}`);

  const [existingGame] = await db
    .select({ id: games.id })
    .from(games)
    .where(like(games.name, DEMO_GAME_PATTERN));
  if (existingGame) {
    console.log(`Game: ${GAME_NAME} (already there)`);
    return;
  }
  await createDemoGame(GAME_NAME, arena!, []);
}

/**
 * A running demo game with every approved dummy, plus the real players named (by username).
 * Two dummies are dead and announced, one is dead but not announced yet, so "Announce the
 * fallen" has someone to show.
 */
async function createDemoGame(
  name: string,
  arena: typeof arenas.$inferSelect,
  extraUsernames: string[],
) {
  const dummies = await db
    .select()
    .from(users)
    .where(and(like(users.username, DUMMY_PATTERN), eq(users.status, 'active')));
  const extras: (typeof users.$inferSelect)[] = [];
  for (const username of extraUsernames) {
    const [user] = await db
      .select()
      .from(users)
      .where(eq(sql`lower(${users.username})`, username.toLowerCase()));
    if (!user) throw new Error(`No player account called "${username}"`);
    if (user.status !== 'active') throw new Error(`"${username}" isn't approved yet`);
    extras.push(user);
  }
  const rand = random(name.length * 7919);
  const weapons = ITEMS.filter((i) => i.kind === 'weapon' && i.key !== 'fists').map((i) => i.key);
  const supplies = ITEMS.filter((i) => i.kind === 'supply').map((i) => i.key);
  const pick = (keys: string[]) => keys[Math.floor(rand() * keys.length)]!;
  const now = Date.now();
  /** Within ~900 m of the centre. */
  const somewhere = () => {
    const angle = rand() * 2 * Math.PI;
    const distance = Math.sqrt(rand()) * 0.008;
    return {
      lat: ODENSE.lat + Math.sin(angle) * distance,
      lng: ODENSE.lng + Math.cos(angle) * distance * 1.75,
    };
  };

  await db.transaction(async (tx) => {
    const [game] = await tx
      .insert(games)
      .values({
        name,
        arenaId: arena.id,
        status: 'running',
        zone: arena.zone,
        cornucopia: arena.cornucopia,
        startedAt: new Date(now - 90 * 60 * 1000),
      })
      .returning({ id: games.id });
    await tx.insert(gameHotspots).values(
      arena.hotspots.map((h) => ({
        gameId: game!.id,
        name: h.name,
        lat: h.position.lat,
        lng: h.position.lng,
        radiusM: h.radiusM,
        stock: rollItems(2 + Math.floor(rand() * 4), rand),
      })),
    );
    for (const [index, player] of dummies.entries()) {
      const announced = index >= dummies.length - 2;
      const dead = announced || index === dummies.length - 3;
      const stale = index === 0;
      const owntracks = index % 2 === 0;
      const items = [
        ...(rand() < 0.8 ? [pick(weapons)] : []),
        ...(rand() < 0.4 ? [pick(weapons)] : []),
        ...(rand() < 0.6 ? [pick(supplies)] : []),
      ];
      const position = somewhere();
      const diedAt = new Date(now - (20 + index) * 60 * 1000);
      await tx.insert(tributes).values({
        gameId: game!.id,
        userId: player.id,
        maxHp: STARTING_HP,
        hp: dead ? 0 : 1 + Math.floor(rand() * STARTING_HP),
        alive: !dead,
        diedAt: dead ? diedAt : null,
        deathAnnouncedAt: announced ? new Date(diedAt.getTime() + 5 * 60 * 1000) : null,
        items: [...new Set(items)],
        lastLat: position.lat,
        lastLng: position.lng,
        lastAccuracyM: 5 + Math.round(rand() * 40),
        lastBattery: owntracks ? 15 + Math.floor(rand() * 85) : null,
        lastSource: owntracks ? 'owntracks' : 'browser',
        lastSeenAt: new Date(now - (stale ? 12 * 60 : Math.floor(rand() * 90)) * 1000),
      });
    }
    for (const player of extras) {
      const position = somewhere();
      await tx.insert(tributes).values({
        gameId: game!.id,
        userId: player.id,
        maxHp: STARTING_HP,
        hp: STARTING_HP,
        items: [pick(weapons), pick(supplies)],
        lastLat: position.lat,
        lastLng: position.lng,
        lastAccuracyM: 8,
        lastSource: 'browser',
        lastSeenAt: new Date(now - 20 * 1000),
      });
    }
  });
  console.log(`Game: ${name} (running, ${dummies.length + extras.length} tributes)`);
}

/**
 * Finishes the demo games still running (a player can be in one unfinished game at a time) and
 * starts a new one with the dummies and the named real players.
 */
async function newGame(extraUsernames: string[]) {
  const [arena] = await db.select().from(arenas).where(eq(arenas.name, ARENA_NAME));
  if (!arena) throw new Error('Run the seed without arguments first');
  for (const username of extraUsernames) {
    const [busy] = await db
      .select({ game: games.name })
      .from(tributes)
      .innerJoin(games, eq(games.id, tributes.gameId))
      .innerJoin(users, eq(users.id, tributes.userId))
      .where(
        and(
          eq(sql`lower(${users.username})`, username.toLowerCase()),
          ne(games.status, 'finished'),
          notLike(games.name, DEMO_GAME_PATTERN),
        ),
      );
    if (busy)
      throw new Error(
        `"${username}" is in "${busy.game}", which isn't a demo game; finish it first`,
      );
  }
  const finished = await db
    .update(games)
    .set({ status: 'finished', finishedAt: new Date() })
    .where(and(like(games.name, DEMO_GAME_PATTERN), ne(games.status, 'finished')))
    .returning({ name: games.name });
  for (const { name } of finished) console.log(`Finished: ${name}`);
  const [{ n } = { n: 0 }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(games)
    .where(like(games.name, DEMO_GAME_PATTERN));
  await createDemoGame(`${GAME_NAME} #${n + 1}`, arena, extraUsernames);
}

async function remove() {
  await db.delete(games).where(like(games.name, DEMO_GAME_PATTERN));
  await db.delete(arenas).where(eq(arenas.name, ARENA_NAME));
  const removed = await db
    .delete(users)
    .where(like(users.username, DUMMY_PATTERN))
    .returning({ id: users.id });
  console.log(`Removed the demo games, ${ARENA_NAME} and ${removed.length} dummy players`);
}

const [command, ...args] = process.argv.slice(2);
try {
  await runMigrations(db);
  if (command === 'remove') await remove();
  else if (command === 'new-game') await newGame(args);
  else if (command === undefined) await seed();
  else throw new Error('Usage: seed [remove | new-game [username ...]]');
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
