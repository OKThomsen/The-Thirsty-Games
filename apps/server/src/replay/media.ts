import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

export const FPS = 25;
export const WIDTH = 1920;
export const HEIGHT = 1080;
/** Frames waiting for the encoder while the next ones are drawn (8 MB each). */
const WAITING_FRAMES = 3;

/**
 * A few seconds of a video as JPEG frames in `dir`. `fromEnd`: the last seconds (a fight is
 * decided at the end). Returns the frames in order; none when ffmpeg can't read the video.
 */
export async function clipFrames(
  path: string,
  dir: string,
  name: string,
  seconds: number,
  fromEnd: boolean,
): Promise<string[]> {
  const frames = async (seek: string[]) => {
    await run(
      'ffmpeg',
      [
        ...['-y', '-hide_banner', '-loglevel', 'error', ...seek, '-t', String(seconds)],
        ...['-i', path, '-an', '-vf'],
        `fps=${FPS},scale='min(960,iw)':'min(760,ih)':force_original_aspect_ratio=decrease`,
        ...['-q:v', '4', join(dir, `${name}-%04d.jpg`)],
      ],
      { timeout: 120_000 },
    ).catch(() => undefined);
    const files = (await readdir(dir)).filter((f) => f.startsWith(`${name}-`)).sort();
    return files.map((f) => join(dir, f));
  };
  if (fromEnd) {
    const last = await frames(['-sseof', `-${seconds + 1}`]);
    if (last.length > 0) return last;
  }
  return frames([]);
}

/** Any picture ffmpeg can read (HEIC from iPhones, say) as a JPEG. */
export async function toJpeg(path: string, out: string): Promise<string | null> {
  return run('ffmpeg', ['-y', '-loglevel', 'error', '-i', path, '-frames:v', '1', out], {
    timeout: 60_000,
  }).then(
    () => out,
    () => null,
  );
}

/** An ffmpeg that turns raw frames into an MP4 every browser plays. */
export function encoder(out: string) {
  const ffmpeg = spawn(
    'ffmpeg',
    [
      ...['-y', '-hide_banner', '-loglevel', 'error'],
      ...['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${WIDTH}x${HEIGHT}`, '-r', String(FPS)],
      ...['-i', 'pipe:0', '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p'],
      ...['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23'],
      ...['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'],
      ...['-movflags', '+faststart', '-f', 'mp4', out],
    ],
    { stdio: ['pipe', 'ignore', 'pipe'] },
  );
  let errors = '';
  let failed: Error | null = null;
  ffmpeg.stderr.on('data', (data: Buffer) => (errors = (errors + data.toString()).slice(-2000)));
  const closed = new Promise<void>((resolve, reject) => {
    ffmpeg.on('error', (error) => {
      failed = error;
      reject(error);
    });
    ffmpeg.on('close', (code) => {
      if (code === 0) return resolve();
      failed = new Error(`ffmpeg stopped (${code}): ${errors}`);
      reject(failed);
    });
  });
  closed.catch(() => undefined);
  ffmpeg.stdin.on('error', () => undefined);
  return {
    /** Hands over a frame (a copy). Resolves when there's room for more: a few wait in line. */
    write: async (frame: Buffer) => {
      if (failed) throw failed;
      ffmpeg.stdin.write(frame);
      if (ffmpeg.stdin.writableLength > WAITING_FRAMES * frame.length)
        await Promise.race([once(ffmpeg.stdin, 'drain'), closed]);
    },
    finish: () => {
      ffmpeg.stdin.end();
      return closed;
    },
  };
}
