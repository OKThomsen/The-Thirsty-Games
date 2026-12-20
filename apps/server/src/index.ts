import { buildApp } from './app.js';
import { config } from './config.js';
import { createDb, runMigrations } from './db/client.js';
import { schedulePenalties } from './games/penalties.js';
import { LiveHub } from './live.js';

const { db, pool } = createDb(config.databaseUrl);
await runMigrations(db);

// Shared with the routes, so open pages hear about damage dealt in the background.
const hub = new LiveHub();
const app = await buildApp({
  db,
  hub,
  webDist: config.webDist,
  secureCookies: config.secureCookies,
  trustProxy: config.trustProxy,
  recapsDir: config.recapsDir,
  photosDir: config.photosDir,
});

// Every 15 s: zone shrinks move along, and damage for being outside the zone or inside a hazard.
const stopPenalties = schedulePenalties(db, hub, app.log);

const shutdown = async () => {
  stopPenalties();
  await app.close();
  await pool.end();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ port: config.port, host: config.host });
