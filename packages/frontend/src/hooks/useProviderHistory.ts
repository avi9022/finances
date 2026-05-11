import type { ProviderHistoryResponse } from '@finances/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';

export function useProviderHistory(source: string) {
  return useQuery({
    queryKey: ['provider-history', source],
    queryFn: async (): Promise<ProviderHistoryResponse> => {
      const res = await api.get<ProviderHistoryResponse>(
        `/providers/${encodeURIComponent(source)}/history`,
      );
      return res.data;
    },
    enabled: source.length > 0,
  });
}
