import type { RunDetail, RunSummary, TriggeredBy } from '@finances/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import axios from 'axios';
import { api } from '../lib/api.js';

type StartRunInput = {
  providers?: string[];
  triggeredBy?: TriggeredBy;
};

type StartRunSuccess = { ok: true; runId: number };
type StartRunConflict = {
  ok: false;
  reason: 'conflict';
  runId: number;
  conflictingProviders: string[];
};
type StartRunResult = StartRunSuccess | StartRunConflict;

export function useRunsList() {
  return useQuery({
    queryKey: ['runs'],
    queryFn: async (): Promise<RunSummary[]> => {
      const res = await api.get<{ runs: RunSummary[] }>('/runs');
      return res.data.runs;
    },
    refetchInterval: (query) =>
      (query.state.data ?? []).some((r) => r.status === 'running') ? 2_000 : 15_000,
  });
}

export function useRun(id: number | null) {
  return useQuery({
    queryKey: ['run', id],
    enabled: id !== null,
    queryFn: async (): Promise<RunDetail> => {
      const res = await api.get<{ run: RunDetail }>(`/runs/${id}`);
      return res.data.run;
    },
    refetchInterval: (query) =>
      query.state.data?.status === 'running' ? 1_000 : false,
  });
}

export function useRetryJobs() {
  const qc = useQueryClient();
  return useMutation<void, Error, string[]>({
    mutationFn: async (jobIds) => {
      await api.post('/jobs/retry', { jobIds });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['runs'] });
      qc.invalidateQueries({ queryKey: ['run'] });
    },
  });
}

export function useCancelJobs() {
  const qc = useQueryClient();
  return useMutation<void, Error, string[]>({
    mutationFn: async (jobIds) => {
      await api.post('/jobs/cancel', { jobIds });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['runs'] });
      qc.invalidateQueries({ queryKey: ['run'] });
    },
  });
}

export function useStartRun() {
  const qc = useQueryClient();
  return useMutation<StartRunResult, Error, StartRunInput>({
    mutationFn: async (input): Promise<StartRunResult> => {
      try {
        const res = await api.post<{ runId: number }>('/runs', input, {
          timeout: 30_000,
        });
        return { ok: true, runId: res.data.runId };
      } catch (e) {
        if (
          axios.isAxiosError(e) &&
          e.response?.status === 409 &&
          typeof e.response.data?.runId === 'number'
        ) {
          const conflictingProviders: string[] = Array.isArray(
            e.response.data?.conflictingProviders,
          )
            ? e.response.data.conflictingProviders
            : [];
          return {
            ok: false,
            reason: 'conflict',
            runId: e.response.data.runId,
            conflictingProviders,
          };
        }
        throw e;
      }
    },
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: ['runs'] });
      if (result.ok) {
        qc.invalidateQueries({ queryKey: ['run', result.runId] });
      }
    },
  });
}
