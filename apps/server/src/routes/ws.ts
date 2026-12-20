import type { FastifyPluginAsync } from 'fastify';
import type { LiveHub } from '../live.js';

/**
 * One WebSocket per open page. The server only pushes; the page refetches or moves markers.
 * Gamemasters hear everything, approved players their own game and position. Others are refused.
 */
export const wsRoutes: FastifyPluginAsync<{ hub: LiveHub }> = async (app, { hub }) => {
  app.get('/ws', { websocket: true }, (socket, request) => {
    if (request.gamemaster) {
      hub.add(socket, { kind: 'gamemaster' });
    } else if (request.user?.status === 'active') {
      hub.add(socket, { kind: 'user', userId: request.user.id });
    } else {
      socket.close(4401, 'unauthorized');
      return;
    }
    // Keeps proxies and phones from dropping an idle connection.
    const ping = setInterval(() => socket.ping(), 25_000);
    socket.on('close', () => clearInterval(ping));
  });
};
