import { spawn } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import { access, mkdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { eq, type SQL } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import type { Database } from '../db/client.js';
import { battleVideos } from '../db/schema.js';
import type { LiveHub } from '../live.js';
import { mediaName } from '../media.js';

/** Recording formats phones produce with MediaRecorder. */
export const RECORDING_TYPES: Record<string, string> = {
  'video/webm': 'webm',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/x-matroska': 'mkv',
};
/** One chunk is a few seconds of video. */
export const MAX_CHUNK_BYTES = 64 * 1024 ** 2;
export const MAX_CHUNKS = 2000;

export const battlesDir = (photosDir: string) => join(photosDir, 'battles');
export const chunksDir = (photosDir: string, videoId: number) =>
  join(battlesDir(photosDir), `rec-${videoId}`);

/**
 * Converts a recording to an MP4 every browser plays (H.264 + AAC, at most 1280 px, fast start).
 * Resolves false if ffmpeg is missing or fails.
 */
function toMp4(input: string, output: string, log: FastifyBaseLogger): Promise<boolean> {
  return new Promise((resolve) => {
    const ffmpeg = spawn(
      'ffmpeg',
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        input,
        '-vf',
        "scale='if(gt(iw,ih),min(1280,iw),-2)':'if(gt(iw,ih),-2,min(1280,ih))'",
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '26',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-movflags',
        '+faststart',
        output,
      ],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    );
    let errors = '';
    ffmpeg.stderr.on('data', (data: Buffer) => {
      errors = (errors + data.toString()).slice(-4000);
    });
    ffmpeg.on('error', (error) => {
      log.warn({ err: error }, 'ffmpeg could not start: keeping the recording as it is');
      resolve(false);
    });
    ffmpeg.on('close', (code) => {
      if (code !== 0) log.warn({ code, errors: errors.slice(-2000) }, 'ffmpeg failed');
      resolve(code === 0);
    });
  });
}

/** Joins the chunks, converts the result and marks the video ready. */
async function processVideo(
  db: Database,
  hub: LiveHub,
  photosDir: string,
  videoId: number,
  log: FastifyBaseLogger,
) {
  const [video] = await db.select().from(battleVideos).where(eq(battleVideos.id, videoId));
  if (!video || video.status !== 'processing') return;
  const dir = battlesDir(photosDir);
  await mkdir(dir, { recursive: true });
  const ext = RECORDING_TYPES[video.sourceType] ?? 'webm';
  const source = mediaName(`battle-${video.battleId}-video-${video.id}-source`, ext);
  // MediaRecorder chunks are one continuous stream: joined in order they make the whole file.
  const out = createWriteStream(join(dir, source));
  for (let i = 0; i < video.chunks; i++) {
    await pipeline(createReadStream(join(chunksDir(photosDir, video.id), String(i))), out, {
      end: false,
    });
  }
  await new Promise<void>((resolve, reject) =>
    out.end((error?: Error | null) => (error ? reject(error) : resolve())),
  );
  const mp4 = mediaName(`battle-${video.battleId}-video-${video.id}`, 'mp4');
  const converted = await toMp4(join(dir, source), join(dir, mp4), log);
  // Without ffmpeg (or if it chokes) the recording itself is kept: most browsers still play it.
  const file = converted ? mp4 : source;
  if (converted) await rm(join(dir, source), { force: true });
  else await rm(join(dir, mp4), { force: true });
  const { size } = await stat(join(dir, file));
  await db
    .update(battleVideos)
    .set({
      status: 'ready',
      file,
      type: converted ? 'video/mp4' : video.sourceType,
      size,
      readyAt: new Date(),
    })
    .where(eq(battleVideos.id, video.id));
  await rm(chunksDir(photosDir, video.id), { recursive: true, force: true });
  hub.gameChanged(video.gameId);
}

/** Converting is heavy: one video at a time. */
let queue: Promise<void> = Promise.resolve();

export function queueProcessing(
  db: Database,
  hub: LiveHub,
  photosDir: string,
  videoId: number,
  log: FastifyBaseLogger,
) {
  queue = queue
    .then(() => processVideo(db, hub, photosDir, videoId, log))
    .catch((error: unknown) =>
      log.error({ err: error, videoId }, 'battle video processing failed'),
    );
}

/** After a restart: finishes videos that were being processed. */
export async function resumeProcessing(
  db: Database,
  hub: LiveHub,
  photosDir: string,
  log: FastifyBaseLogger,
) {
  const waiting = await db
    .select({ id: battleVideos.id })
    .from(battleVideos)
    .where(eq(battleVideos.status, 'processing'));
  for (const v of waiting) queueProcessing(db, hub, photosDir, v.id, log);
}

/** Deletes the files of the battle videos matching `where` (before their rows go). */
export async function removeBattleVideoFiles(db: Database, photosDir: string, where: SQL) {
  const rows = await db
    .select({ id: battleVideos.id, file: battleVideos.file })
    .from(battleVideos)
    .where(where);
  for (const v of rows) {
    if (v.file) await rm(join(battlesDir(photosDir), v.file), { force: true });
    await rm(chunksDir(photosDir, v.id), { recursive: true, force: true });
  }
}

/** Whether every chunk 0..count-1 has arrived. */
export async function allChunksThere(photosDir: string, videoId: number, count: number) {
  for (let i = 0; i < count; i++) {
    try {
      await access(join(chunksDir(photosDir, videoId), String(i)));
    } catch {
      return false;
    }
  }
  return true;
}
