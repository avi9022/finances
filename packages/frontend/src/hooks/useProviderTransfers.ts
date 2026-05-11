import type { ProviderTransfersResponse } from '@finances/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';

export function useProviderTransfers(source: string) {
  return useQuery({
    queryKey: ['provider-transfers', source],
    queryFn: async (): Promise<ProviderTransfersResponse> => {
      const res = await api.get<ProviderTransfersResponse>(
        `/providers/${encodeURIComponent(source)}/transfers`,
      );
      return res.data;
    },
    enabled: source.length > 0,
  });
}
