/**
 * Filmed fights go up in chunks of a few seconds while recording. Each chunk is first saved in
 * the phone's IndexedDB, then sent (and deleted locally once the server has it), so a dropped
 * connection or a reload loses nothing: sending resumes when the app is opened again.
 */

const DB_NAME = 'thirsty-fights';
const RETRY_MS = 5000;

interface StoredChunk {
  videoId: number;
  index: number;
  blob: Blob;
}
interface StoredVideo {
  id: number;
  /** How many chunks there are, once recording has stopped. */
  total: number | null;
}

let opening: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('chunks', { keyPath: ['videoId', 'index'] });
      request.result.createObjectStore('videos', { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      opening = null;
      reject(request.error ?? new Error('IndexedDB unavailable'));
    };
  });
  return opening;
}

async function run<T>(
  store: 'chunks' | 'videos',
  mode: IDBTransactionMode,
  action: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const request = action(db.transaction(store, mode).objectStore(store));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB error'));
  });
}

export const addVideo = (id: number) =>
  run('videos', 'readwrite', (s) => s.put({ id, total: null } satisfies StoredVideo));
export const saveChunk = (videoId: number, index: number, blob: Blob) =>
  run('chunks', 'readwrite', (s) => s.put({ videoId, index, blob } satisfies StoredChunk));
export const setTotal = (id: number, total: number) =>
  run('videos', 'readwrite', (s) => s.put({ id, total } satisfies StoredVideo));

/** Chunks still on this phone, for "uploading…" (null: nothing left to send). */
type Listener = (pending: number) => void;
const listeners = new Set<Listener>();
export function onPending(listener: Listener) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
async function announce() {
  const pending = await run('chunks', 'readonly', (s) => s.count());
  for (const l of listeners) l(pending);
}

let pumping = false;
/** A chunk arrived while sending: go round once more. */
let again = false;
let retry: ReturnType<typeof setTimeout> | null = null;

/** Sends whatever is waiting, in order; on trouble, tries again a little later. */
export async function pump(): Promise<void> {
  if (pumping) {
    again = true;
    return;
  }
  pumping = true;
  again = false;
  if (retry) clearTimeout(retry);
  retry = null;
  try {
    const videos = await run<StoredVideo[]>('videos', 'readonly', (s) => s.getAll());
    for (const video of videos) {
      const chunks = (await run<StoredChunk[]>('chunks', 'readonly', (s) => s.getAll()))
        .filter((c) => c.videoId === video.id)
        .sort((a, b) => a.index - b.index);
      for (const chunk of chunks) {
        const response = await fetch(`/api/me/battle-videos/${video.id}/chunks/${chunk.index}`, {
          method: 'PUT',
          headers: { 'Content-Type': chunk.blob.type || 'video/webm' },
          body: chunk.blob,
        });
        // Gone or already finished on the server: nothing more to do for it.
        if (response.status === 404 || response.status === 409) break;
        if (!response.ok) throw new Error(`upload failed: ${response.status}`);
        await run('chunks', 'readwrite', (s) => s.delete([video.id, chunk.index]));
        await announce();
      }
      const left = (await run<StoredChunk[]>('chunks', 'readonly', (s) => s.getAll())).filter(
        (c) => c.videoId === video.id,
      );
      if (video.total === null) continue;
      if (left.length > 0) {
        // The server refused them: drop them rather than retrying forever.
        for (const c of left)
          await run('chunks', 'readwrite', (s) => s.delete([c.videoId, c.index]));
      }
      const response = await fetch(`/api/me/battle-videos/${video.id}/finish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chunks: video.total }),
      });
      if (!response.ok && response.status >= 500) throw new Error('finish failed');
      await run('videos', 'readwrite', (s) => s.delete(video.id));
    }
    await announce();
  } catch {
    retry = setTimeout(() => void pump(), RETRY_MS);
  } finally {
    pumping = false;
  }
  if (again && !retry) void pump();
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => void pump());
}
