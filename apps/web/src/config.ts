import { useQuery } from '@tanstack/react-query';
import { api } from './api';

export interface ServerConfig {
  /** Test tools: fake player location, drag tributes. Off when hosted. */
  testTools: boolean;
}

export function useServerConfig(): ServerConfig | undefined {
  return useQuery({
    queryKey: ['config'],
    queryFn: () => api<ServerConfig>('/config'),
    staleTime: Infinity,
  }).data;
}
