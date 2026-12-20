import { randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { FastifyReply, FastifyRequest } from 'fastify';

/** A new, unguessable file name. */
export const mediaName = (prefix: string, ext: string) =>
  `${prefix}-${randomBytes(6).toString('hex')}.${ext}`;

/**
 * Streams an upload to `dir/file` (via a .part file, so a broken upload never looks finished).
 * Returns the size, or why it was refused.
 */
export async function saveUpload(
  body: Readable,
  dir: string,
  file: string,
  maxBytes: number,
): Promise<number | 'too_large' | 'empty'> {
  await mkdir(dir, { recursive: true });
  const partial = join(dir, `${file}.part`);
  let size = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      size += chunk.length;
      callback(size > maxBytes ? new Error('too_large') : null, chunk);
    },
  });
  try {
    await pipeline(body, limit, createWriteStream(partial));
  } catch (error) {
    await rm(partial, { force: true });
    if ((error as Error).message === 'too_large') return 'too_large';
    throw error;
  }
  if (size === 0) {
    await rm(partial, { force: true });
    return 'empty';
  }
  await rename(partial, join(dir, file));
  return size;
}

export const removeMedia = (dir: string, file: string) => rm(join(dir, file), { force: true });

/** The content type of an upload, without parameters. */
export const contentType = (request: FastifyRequest) =>
  (request.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();

/** Sends a stored file, honouring Range requests (videos are scrubbed through). */
export async function sendMedia(
  request: FastifyRequest,
  reply: FastifyReply,
  path: string,
  type: string,
  cache = 'private, max-age=3600',
) {
  const total = await stat(path).then(
    (s) => s.size,
    () => null,
  );
  if (total === null) return reply.code(404).send({ error: 'not_found' });
  reply.type(type).header('accept-ranges', 'bytes').header('cache-control', cache);
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range ?? '');
  if (!range || (range[1] === '' && range[2] === '')) {
    reply.header('content-length', total);
    return reply.send(createReadStream(path));
  }
  let start: number;
  let end: number;
  if (range[1] === '') {
    // The last N bytes.
    start = Math.max(0, total - Number(range[2]));
    end = total - 1;
  } else {
    start = Number(range[1]);
    end = range[2] === '' ? total - 1 : Math.min(Number(range[2]), total - 1);
  }
  if (start > end || start >= total) {
    return reply.code(416).header('content-range', `bytes */${total}`).send();
  }
  return reply
    .code(206)
    .header('content-range', `bytes ${start}-${end}/${total}`)
    .header('content-length', end - start + 1)
    .send(createReadStream(path, { start, end }));
}
