import { and, eq, isNotNull, sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import { fork, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Database } from '../db/client.js';
import { games, type RecapDraft } from '../db/schema.js';
import type { LiveHub } from '../live.js';
import { mediaName } from '../media.js';
import { collectReplay, type ReplayJob } from './data.js';
import type { WorkerMessage } from './worker.js';

interface Context {
  db: Database;
  hub: LiveHub;
  log: FastifyBaseLogger;
  recapsDir: string;
  photosDir: string;
}

/** A video that takes longer than this is stuck. */
const TIMEOUT_MS = 3 * 60 * 60_000;
const SAVE_EVERY_MS = 1500;

/** The videos being rendered, by game: stopped when the gamemaster cancels. */
const running = new Map<number, ChildProcess>();
/** Rendering uses all the processor it can get: one at a time. */
let queue: Promise<void> = Promise.resolve();

/** Stops the rendering of a game's video, if any. */
export const stopReplay = (gameId: number) => running.get(gameId)?.kill('SIGKILL');

export function stopAllReplays() {
  for (const child of running.values()) child.kill('SIGKILL');
}

/** Changes the draft, unless it was cancelled (or replaced) in the meantime. */
async function saveDraft({ db, hub }: Context, gameId: number, draft: RecapDraft) {
  const [row] = await db
    .update(games)
    .set({ recapDraft: draft })
    .where(and(eq(games.id, gameId), sql`${games.recapDraft}->>'id' = ${draft.id}`))
    .returning({ id: games.id });
  if (row) hub.gameChanged(gameId);
  return row !== undefined;
}

/** Puts a finished game's recap video in the queue. */
export async function startReplay(context: Context, gameId: number) {
  const { db, hub, log } = context;
  const draft: RecapDraft = {
    id: randomBytes(6).toString('hex'),
    status: 'queued',
    progress: 0,
    startedAt: new Date().toISOString(),
  };
  await db.update(games).set({ recapDraft: draft }).where(eq(games.id, gameId));
  hub.gameChanged(gameId);
  queue = queue.then(() =>
    make(context, gameId, draft).catch(async (error: unknown) => {
      log.error({ err: error, gameId }, 'making the recap video failed');
      await saveDraft(context, gameId, { ...draft, status: 'failed' }).catch(() => undefined);
    }),
  );
}

async function make(context: Context, gameId: number, draft: RecapDraft) {
  const { db, photosDir, recapsDir } = context;
  if (!(await saveDraft(context, gameId, { ...draft, status: 'rendering' }))) return;
  const [game] = await db.select().from(games).where(eq(games.id, gameId));
  if (!game?.startedAt || !game.finishedAt) throw new Error('The game is not finished');
  await mkdir(recapsDir, { recursive: true });
  const file = mediaName(`game-${gameId}-${MADE}`, 'mp4');
  const partial = join(recapsDir, `${file}.part`);
  // Made here rather than by the worker, so it's cleaned up when that is stopped.
  const temp = await mkdtemp(join(tmpdir(), TEMP));
  try {
    const job = await collectReplay(db, game, photosDir, partial, temp);
    let saved = 0;
    const durationS = await render(gameId, job, (progress) => {
      if (Date.now() - saved < SAVE_EVERY_MS) return;
      saved = Date.now();
      void saveDraft(context, gameId, { ...draft, status: 'rendering', progress })
        // Cancelled just before the rendering started: stop it now.
        .then((wanted) => wanted || stopReplay(gameId))
        .catch(() => undefined);
    });
    if (durationS === null) return;
    const { size } = await stat(partial);
    await rename(partial, join(recapsDir, file));
    const ready = { ...draft, status: 'ready' as const, progress: 1, file, size, durationS };
    if (!(await saveDraft(context, gameId, ready)))
      await rm(join(recapsDir, file), { force: true });
  } finally {
    await rm(partial, { force: true });
    await rm(temp, { recursive: true, force: true });
  }
}

/** Runs the worker. Resolves with the video's length, or null when it was stopped. */
function render(gameId: number, job: ReplayJob, onProgress: (done: number) => void) {
  // Next to this file: worker.js once built, worker.ts in development (tsx).
  const ext = import.meta.url.endsWith('.ts') ? 'ts' : 'js';
  return new Promise<number | null>((resolve, reject) => {
    // It opens files from strangers' phones: it doesn't need the database's password for that.
    const { DATABASE_URL: _, ...env } = process.env;
    const child = fork(fileURLToPath(new URL(`./worker.${ext}`, import.meta.url)), {
      env,
      timeout: TIMEOUT_MS,
      killSignal: 'SIGKILL',
    });
    running.set(gameId, child);
    const started = Date.now();
    let result: number | null = null;
    let error: string | null = null;
    child.on('message', (message: WorkerMessage) => {
      if ('progress' in message) onProgress(message.progress);
      else if ('durationS' in message) result = message.durationS;
      else error = message.error;
    });
    child.on('error', reject);
    child.on('close', (code, signal) => {
      running.delete(gameId);
      if (error) reject(new Error(error));
      else if (result !== null) resolve(result);
      else if (signal && Date.now() - started < TIMEOUT_MS && child.killed) resolve(null);
      else reject(new Error(`The renderer stopped (${signal ?? code})`));
    });
    child.send(job);
  });
}

/** Names of the files and folders only this module makes. */
const MADE = 'made';
const TEMP = 'thirsty-recap-';

/**
 * After a restart nothing is being rendered: videos that were are marked as failed, and what they
 * left behind is deleted.
 */
export async function failInterruptedReplays(db: Database, recapsDir: string) {
  for (const file of await readdir(recapsDir).catch(() => []))
    if (file.includes(`-${MADE}-`) && file.endsWith('.mp4.part'))
      await rm(join(recapsDir, file), { force: true });
  for (const dir of await readdir(tmpdir()).catch(() => []))
    if (dir.startsWith(TEMP)) await rm(join(tmpdir(), dir), { recursive: true, force: true });
  await db
    .update(games)
    .set({ recapDraft: sql`jsonb_set(${games.recapDraft}, '{status}', '"failed"')` })
    .where(
      and(
        isNotNull(games.recapDraft),
        sql`${games.recapDraft}->>'status' in ('queued', 'rendering')`,
      ),
    );
}
