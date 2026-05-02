import type { BalancesResponse } from '@finances/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';

export function useBalances() {
  return useQuery({
    queryKey: ['balances'],
    queryFn: async (): Promise<BalancesResponse> => {
      const res = await api.get<BalancesResponse>('/balances');
      return res.data;
    },
  });
}
