// Manages gamemaster accounts. Sign-up only makes player accounts, so this is the only way to
// create a gamemaster.
//
//   npm run gm -w @thirsty/server -- create <username>
//   npm run gm -w @thirsty/server -- set-password <username>
//   npm run gm -w @thirsty/server -- list
//
// In Docker:  docker compose exec app node apps/server/dist/cli/gm.js create <username>
// The password is asked for without echoing it. For scripts, set GM_PASSWORD instead.

import { eq, sql } from 'drizzle-orm';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { hashPassword } from '../auth/password.js';
import { config } from '../config.js';
import { createDb, runMigrations } from '../db/client.js';
import { gamemasters, gmSessions, users } from '../db/schema.js';

const MIN_PASSWORD_LENGTH = 8;

async function readPassword(): Promise<string> {
  const fromEnv = process.env.GM_PASSWORD;
  if (fromEnv) return fromEnv;
  const ask = async (question: string) => {
    process.stdout.write(question);
    const muted = new Writable({ write: (_chunk, _encoding, done) => done() });
    const rl = createInterface({ input: process.stdin, output: muted, terminal: true });
    const answer = await rl.question('');
    rl.close();
    process.stdout.write('\n');
    return answer;
  };
  const password = await ask('Password: ');
  if ((await ask('Repeat password: ')) !== password) throw new Error('The passwords differ');
  return password;
}

async function validPassword(): Promise<string> {
  const password = await readPassword();
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`Use at least ${MIN_PASSWORD_LENGTH} characters`);
  }
  return password;
}

const [command, username] = process.argv.slice(2);
const { db, pool } = createDb(config.databaseUrl);

try {
  await runMigrations(db);
  switch (command) {
    case 'create': {
      if (!username) throw new Error('Usage: create <username>');
      const [existing] = await db
        .select()
        .from(gamemasters)
        .where(eq(gamemasters.username, username));
      if (existing) throw new Error(`Gamemaster "${username}" already exists`);
      // The login form tries gamemasters first, so a player with this name could no longer log in.
      const [user] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(sql`lower(${users.username})`, username.toLowerCase()));
      if (user) throw new Error(`A player account is already called "${username}"`);
      await db
        .insert(gamemasters)
        .values({ username, passwordHash: await hashPassword(await validPassword()) });
      console.log(`Created gamemaster "${username}"`);
      break;
    }
    case 'set-password': {
      if (!username) throw new Error('Usage: set-password <username>');
      const [gm] = await db.select().from(gamemasters).where(eq(gamemasters.username, username));
      if (!gm) throw new Error(`No gamemaster called "${username}"`);
      const passwordHash = await hashPassword(await validPassword());
      await db.update(gamemasters).set({ passwordHash }).where(eq(gamemasters.id, gm.id));
      await db.delete(gmSessions).where(eq(gmSessions.gamemasterId, gm.id));
      console.log(`Changed the password for "${username}" and signed them out everywhere`);
      break;
    }
    case 'list': {
      const rows = await db.select({ username: gamemasters.username }).from(gamemasters);
      console.log(rows.map((row) => row.username).join('\n') || '(no gamemasters)');
      break;
    }
    default:
      throw new Error('Usage: gm <create|set-password|list> [username]');
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
