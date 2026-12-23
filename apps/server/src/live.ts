import type { WebSocket } from 'ws';

/** Who a WebSocket belongs to: decides which messages it may receive. */
export type Audience = { kind: 'gamemaster' } | { kind: 'user'; userId: number };

/** Sent to browsers. They refetch on `game`, and move a marker on `position`. */
export type LiveMessage =
  | { type: 'game'; gameId: number }
  | { type: 'games' }
  | {
      type: 'position';
      gameId: number;
      tributeId: number;
      userId: number;
      lat: number;
      lng: number;
      accuracyM: number | null;
      battery: number | null;
      source: 'browser' | 'owntracks' | 'test';
      seenAt: string;
    };

interface Client {
  socket: WebSocket;
  audience: Audience;
}

/** Every open WebSocket, and who may hear what. One server process, so memory is enough. */
export class LiveHub {
  private clients = new Set<Client>();

  add(socket: WebSocket, audience: Audience) {
    const client = { socket, audience };
    this.clients.add(client);
    socket.on('close', () => this.clients.delete(client));
  }

  private send(filter: (audience: Audience) => boolean, message: LiveMessage) {
    const data = JSON.stringify(message);
    for (const client of this.clients) {
      if (client.socket.readyState === client.socket.OPEN && filter(client.audience)) {
        client.socket.send(data);
      }
    }
  }

  /** Game state changed: everyone refetches what they're allowed to see. */
  gameChanged(gameId: number) {
    this.send(() => true, { type: 'game', gameId });
  }

  /** Only these users refetch the game (what their spycams see changed). */
  refresh(gameId: number, userIds: number[]) {
    if (userIds.length === 0) return;
    this.send((a) => a.kind === 'user' && userIds.includes(a.userId), { type: 'game', gameId });
  }

  /** The list of games changed (gamemasters only care). */
  gamesChanged() {
    this.send((a) => a.kind === 'gamemaster', { type: 'games' });
  }

  /**
   * Positions go to gamemasters (and /live, which runs as one), to the tribute themself, and to
   * the users tracking them (`watchers`).
   */
  position(message: Extract<LiveMessage, { type: 'position' }>, watchers: number[] = []) {
    this.send(
      (a) =>
        a.kind === 'gamemaster' ||
        (a.kind === 'user' && (a.userId === message.userId || watchers.includes(a.userId))),
      message,
    );
  }
}
