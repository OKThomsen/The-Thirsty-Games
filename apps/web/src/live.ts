import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { GameState, MyGame, Position } from './types';

type LiveMessage =
  | { type: 'game'; gameId: number }
  | { type: 'games' }
  | ({ type: 'position'; gameId: number; tributeId: number; userId: number } & Position);

function applyPosition(
  queryClient: QueryClient,
  message: Extract<LiveMessage, { type: 'position' }>,
) {
  const { type: _, gameId, tributeId, userId: __, ...position } = message;
  const update = (state: GameState | undefined) =>
    state && state.id === gameId
      ? {
          ...state,
          tributes: state.tributes.map((t) => (t.id === tributeId ? { ...t, position } : t)),
        }
      : state;
  queryClient.setQueryData<GameState>(['game', gameId], update);
  queryClient.setQueryData<{ game: GameState | null }>(['live'], (data) =>
    data ? { game: update(data.game ?? undefined) ?? null } : data,
  );
  queryClient.setQueryData<MyGame>(['me', 'game'], (data) => {
    if (data?.me && data.me.id === tributeId) return { ...data, me: { ...data.me, position } };
    // The tribute this player follows with a tracker.
    if (data?.tracked && data.tracked.id === tributeId)
      return { ...data, tracked: { ...data.tracked, position } };
    return data;
  });
}

/**
 * Keeps the page current: one WebSocket that tells it what changed. Reconnects on its own
 * (phones drop connections all the time). Only open it when logged in.
 */
export function useLiveUpdates(enabled: boolean) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    let socket: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let closed = false;
    const connect = () => {
      const protocol = location.protocol === 'https:' ? 'wss' : 'ws';
      socket = new WebSocket(`${protocol}://${location.host}/api/ws`);
      socket.onopen = () => {
        // Anything missed while disconnected.
        void queryClient.invalidateQueries({
          predicate: ({ queryKey }) => queryKey[0] !== 'session',
        });
      };
      socket.onmessage = (event) => {
        const message = JSON.parse(event.data as string) as LiveMessage;
        if (message.type === 'position') applyPosition(queryClient, message);
        else if (message.type === 'game') {
          void queryClient.invalidateQueries({ queryKey: ['game', message.gameId] });
          void queryClient.invalidateQueries({ queryKey: ['live'] });
          void queryClient.invalidateQueries({ queryKey: ['me', 'game'] });
          void queryClient.invalidateQueries({ queryKey: ['games'] });
        } else {
          void queryClient.invalidateQueries({ queryKey: ['games'] });
          void queryClient.invalidateQueries({ queryKey: ['users'] });
        }
      };
      socket.onclose = () => {
        if (!closed) retry = setTimeout(connect, 3000);
      };
    };
    connect();
    return () => {
      closed = true;
      clearTimeout(retry);
      socket?.close();
    };
  }, [enabled, queryClient]);
}
