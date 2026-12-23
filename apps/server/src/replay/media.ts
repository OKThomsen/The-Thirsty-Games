import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { open, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { Cut } from '@thirsty/core';

const run = promisify(execFile);

export const FPS = 25;
export const WIDTH = 1920;
export const HEIGHT = 1080;
/** Frames waiting for the encoder while the next ones are drawn (8 MB each). */
const WAITING_FRAMES = 3;

/** Sound in the video: 16-bit stereo. */
const RATE = 48_000;
const SAMPLE_BYTES = 4;

/** Seconds of video in a file; 0 when there's none that ffmpeg can read. */
export async function videoLength(path: string): Promise<number> {
  const ask = async (entries: string) => {
    const { stdout } = await run(
      'ffprobe',
      [
        ...['-v', 'error', '-select_streams', 'v:0', '-show_entries', entries],
        ...['-of', 'csv=p=0', path],
      ],
      { timeout: 120_000, maxBuffer: 64 * 1024 * 1024 },
    ).catch(() => ({ stdout: '' }));
    return stdout
      .split(/[\r\n,]+/)
      .map(Number)
      .filter((n) => Number.isFinite(n) && n > 0);
  };
  const [stream] = await ask('stream=duration');
  // Recordings made in a browser (WebM) don't say: the time of the last frame does.
  return stream ?? (await ask('packet=pts_time')).reduce((a, b) => Math.max(a, b), 0);
}

/**
 * Parts of a video, one after the other: JPEG frames in `dir` (exactly as many as the parts last)
 * and their sound, null when it has none. No frames when ffmpeg can't read the video.
 */
export async function clip(
  path: string,
  dir: string,
  name: string,
  cuts: Cut[],
): Promise<{ frames: string[]; sound: Buffer | null }> {
  const parts = await Promise.all(
    cuts.map(async (cut, i) => {
      const part = ['-ss', cut.from.toFixed(3), '-t', cut.s.toFixed(3), '-i', path];
      const prefix = `${name}-${i}-`;
      const quiet = ['-y', '-hide_banner', '-loglevel', 'error'];
      const pictures = run(
        'ffmpeg',
        [
          ...[...quiet, ...part, '-an', '-vf'],
          `fps=${FPS},scale='min(1280,iw)':'min(860,ih)':force_original_aspect_ratio=decrease`,
          ...['-q:v', '4', join(dir, `${prefix}%04d.jpg`)],
        ],
        { timeout: 180_000 },
      ).catch(() => undefined);
      // Phones record at very different volumes: evened out. Short fades, so cuts don't click.
      const out = Math.min(0.3, cut.s / 4);
      const sound = run(
        'ffmpeg',
        [
          ...[...quiet, ...part, '-vn', '-map', '0:a:0', '-af'],
          [
            `aresample=${RATE}:async=1:first_pts=0`,
            'loudnorm=I=-16:TP=-1.5:LRA=11',
            `aresample=${RATE}`,
            'afade=t=in:d=0.15',
            `afade=t=out:st=${(cut.s - out).toFixed(3)}:d=${out.toFixed(3)}`,
          ].join(','),
          ...['-ac', '2', '-f', 's16le', 'pipe:1'],
        ],
        { timeout: 180_000, encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 },
      ).then(
        ({ stdout }) => stdout,
        () => null,
      );
      const [, heard] = await Promise.all([pictures, sound]);
      const files = (await readdir(dir)).filter((f) => f.startsWith(prefix)).sort();
      // A frame too few or too many would put everything after it out of step with the sound.
      const wanted = Math.max(1, Math.round(cut.s * FPS));
      const frames = Array.from({ length: files.length > 0 ? wanted : 0 }, (_, f) =>
        join(dir, files[Math.min(f, files.length - 1)]!),
      );
      const bytes = Math.round((frames.length / FPS) * RATE) * SAMPLE_BYTES;
      const pcm = Buffer.alloc(bytes);
      heard?.copy(pcm);
      return { frames, pcm, silent: !heard || heard.length === 0 };
    }),
  );
  return {
    frames: parts.flatMap((p) => p.frames),
    sound: parts.every((p) => p.silent) ? null : Buffer.concat(parts.map((p) => p.pcm)),
  };
}

/** The sound of the whole video: silence, with the clips' own sound where they play. */
export async function soundtrack(path: string) {
  const file = await open(path, 'w');
  return {
    add: (sound: Buffer, atS: number) =>
      file.write(sound, 0, sound.length, Math.round(atS * RATE) * SAMPLE_BYTES),
    /** Puts it under the finished picture. */
    finish: async (video: string, seconds: number, out: string) => {
      await file.truncate(Math.round(seconds * RATE) * SAMPLE_BYTES);
      await file.close();
      await run(
        'ffmpeg',
        [
          ...['-y', '-hide_banner', '-loglevel', 'error', '-i', video],
          ...['-f', 's16le', '-ar', String(RATE), '-ch_layout', 'stereo', '-i', path],
          ...['-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k'],
          ...['-movflags', '+faststart', '-f', 'mp4', out],
        ],
        { timeout: 10 * 60_000 },
      );
      await rm(video, { force: true });
      await rm(path, { force: true });
    },
  };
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

/** An ffmpeg that turns raw frames into an MP4 every browser plays (without sound: soundtrack). */
export function encoder(out: string) {
  const ffmpeg = spawn(
    'ffmpeg',
    [
      ...['-y', '-hide_banner', '-loglevel', 'error'],
      ...['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${WIDTH}x${HEIGHT}`, '-r', String(FPS)],
      ...['-i', 'pipe:0', '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p'],
      ...['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23'],
      ...['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'],
      ...['-f', 'mp4', out],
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
