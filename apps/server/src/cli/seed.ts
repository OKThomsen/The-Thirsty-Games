// Fills a local database with dummy data for trying the app. Not for production.
//
//   npm run seed -w @thirsty/server               (dev server)
//   docker compose exec app node apps/server/dist/cli/seed.js
//   … add `remove` to delete everything it made.
//
// Makes dummy player accounts (usernames start with "dummy_", all with DUMMY_PASSWORD below, one
// still waiting for approval), a demo arena around Flakhaven, and a running demo game with the
// approved dummies placed around the centre: some hurt, two dead, one not seen for a while.
// Running it again changes nothing that already exists.

import { DEFAULT_HOTSPOT_RADIUS_M, ITEMS, ODENSE, STARTING_HP, type Hotspot } from '@thirsty/core';
import { eq, like } from 'drizzle-orm';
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

const NAMES = [
  'Mikkel', 'Freja', 'Anna', 'Jonas', 'Sofie', 'Mads',
  'Ida', 'Emil', 'Laura', 'Oliver', 'Clara', 'Magnus',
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
    const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.username, username));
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
      .values({ name: ARENA_NAME, zone: { center: ODENSE, radiusM: 1100 }, cornucopia: ODENSE, hotspots })
      .returning();
  }
  console.log(`Arena: ${ARENA_NAME}`);

  const [existingGame] = await db.select({ id: games.id }).from(games).where(eq(games.name, GAME_NAME));
  if (existingGame) {
    console.log(`Game: ${GAME_NAME} (already there)`);
    return;
  }
  const players = await db.select().from(users).where(like(users.username, DUMMY_PATTERN));
  const rand = random(42);
  const weapons = ITEMS.filter((i) => i.kind === 'weapon' && i.key !== 'fists').map((i) => i.key);
  const supplies = ITEMS.filter((i) => i.kind === 'supply').map((i) => i.key);
  const pick = (keys: string[]) => keys[Math.floor(rand() * keys.length)]!;
  const now = Date.now();

  await db.transaction(async (tx) => {
    const [game] = await tx
      .insert(games)
      .values({
        name: GAME_NAME,
        arenaId: arena!.id,
        status: 'running',
        zone: arena!.zone,
        cornucopia: arena!.cornucopia,
        startedAt: new Date(now - 90 * 60 * 1000),
      })
      .returning({ id: games.id });
    await tx.insert(gameHotspots).values(
      arena!.hotspots.map((h) => ({
        gameId: game!.id,
        name: h.name,
        lat: h.position.lat,
        lng: h.position.lng,
        radiusM: h.radiusM,
        supplies: 1 + Math.floor(rand() * 4),
      })),
    );
    const active = players.filter((p) => p.status === 'active');
    for (const [index, player] of active.entries()) {
      // Within ~900 m of the centre.
      const angle = rand() * 2 * Math.PI;
      const distance = Math.sqrt(rand()) * 0.008;
      const dead = index >= active.length - 2;
      const stale = index === 0;
      const owntracks = index % 2 === 0;
      const items = [
        ...(rand() < 0.8 ? [pick(weapons)] : []),
        ...(rand() < 0.4 ? [pick(weapons)] : []),
        ...(rand() < 0.6 ? [pick(supplies)] : []),
      ];
      await tx.insert(tributes).values({
        gameId: game!.id,
        userId: player.id,
        maxHp: STARTING_HP,
        hp: dead ? 0 : 1 + Math.floor(rand() * STARTING_HP),
        alive: !dead,
        diedAt: dead ? new Date(now - (20 + index) * 60 * 1000) : null,
        items: [...new Set(items)],
        lastLat: ODENSE.lat + Math.sin(angle) * distance,
        lastLng: ODENSE.lng + Math.cos(angle) * distance * 1.75,
        lastAccuracyM: 5 + Math.round(rand() * 40),
        lastBattery: owntracks ? 15 + Math.floor(rand() * 85) : null,
        lastSource: owntracks ? 'owntracks' : 'browser',
        lastSeenAt: new Date(now - (stale ? 12 * 60 : Math.floor(rand() * 90)) * 1000),
      });
    }
  });
  console.log(`Game: ${GAME_NAME} (running, ${players.length - 1} tributes)`);
}

async function remove() {
  await db.delete(games).where(eq(games.name, GAME_NAME));
  await db.delete(arenas).where(eq(arenas.name, ARENA_NAME));
  const removed = await db.delete(users).where(like(users.username, DUMMY_PATTERN)).returning({ id: users.id });
  console.log(`Removed ${GAME_NAME}, ${ARENA_NAME} and ${removed.length} dummy players`);
}

try {
  await runMigrations(db);
  await (process.argv[2] === 'remove' ? remove() : seed());
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
