import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './api';

export type Session =
  | { role: 'gamemaster'; username: string }
  | {
      role: 'player';
      username: string;
      displayName: string;
      status: 'pending' | 'active';
      avatar: string | null;
    };

export const sessionKey = ['session'];

/** Who is logged in: null for nobody, undefined while loading. */
export function useSession(): Session | null | undefined {
  const { data } = useQuery({
    queryKey: sessionKey,
    queryFn: async () => {
      try {
        return await api<Session>('/auth/me');
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
      }
    },
    staleTime: 60_000,
  });
  return data;
}

/** After logging in, out or signing up: forget everything loaded as the previous person. */
function useResetSession() {
  const queryClient = useQueryClient();
  return () => {
    queryClient.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== 'session' });
    return queryClient.invalidateQueries({ queryKey: sessionKey });
  };
}

export function useLogin() {
  const reset = useResetSession();
  return useMutation({
    mutationFn: (body: { username: string; password: string }) =>
      api<{ role: 'gamemaster' | 'player' }>('/auth/login', { method: 'POST', body }),
    onSuccess: reset,
  });
}

export function useSignup() {
  const reset = useResetSession();
  return useMutation({
    mutationFn: (body: { username: string; displayName: string; password: string }) =>
      api<{ role: 'player' }>('/auth/signup', { method: 'POST', body }),
    onSuccess: reset,
  });
}

export function useLogout() {
  const reset = useResetSession();
  return useMutation({
    mutationFn: () => api<void>('/auth/logout', { method: 'POST' }),
    onSuccess: reset,
  });
}
