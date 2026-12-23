import { constants, setPriority } from 'node:os';
import type { ReplayJob } from './data.js';
import { renderReplay } from './render.js';

/**
 * Renders one recap video in a process of its own: drawing thousands of frames would keep the
 * server from answering. Low priority, so a game being played goes first.
 */
export type WorkerMessage = { progress: number } | { durationS: number } | { error: string };

const send = (message: WorkerMessage) =>
  new Promise<void>((resolve) => process.send!(message, () => resolve()));

process.once('message', (job: ReplayJob) => {
  try {
    setPriority(constants.priority.PRIORITY_LOW);
  } catch {
    // Not allowed here: then at normal priority.
  }
  renderReplay(job, (progress) => void send({ progress }))
    .then((durationS) => send({ durationS }))
    .catch((error: unknown) =>
      send({ error: error instanceof Error ? (error.stack ?? error.message) : String(error) }),
    )
    .finally(() => process.exit(0));
});
// The server stopped: so does this.
process.on('disconnect', () => process.exit(1));
