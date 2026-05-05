import type { LogEntry } from '@finances/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';

export type LogsFilter = {
  runId?: number | null;
  jobId?: string | null;
  level?: string[] | null;
  search?: string | null;
  limit?: number;
};

export function useLogs(filter: LogsFilter) {
  const params = new URLSearchParams();
  if (filter.runId != null) params.set('runId', String(filter.runId));
  if (filter.jobId) params.set('jobId', filter.jobId);
  if (filter.level && filter.level.length > 0) params.set('level', filter.level.join(','));
  if (filter.search) params.set('search', filter.search);
  if (filter.limit) params.set('limit', String(filter.limit));

  return useQuery({
    queryKey: ['logs', filter],
    queryFn: async (): Promise<LogEntry[]> => {
      const res = await api.get<{ logs: LogEntry[] }>(`/logs?${params.toString()}`);
      return res.data.logs;
    },
    refetchInterval: 3_000,
  });
}
