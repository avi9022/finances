import type { MonthlyHistoryResponse } from '@finances/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';

export function useMonthlyHistory() {
  return useQuery({
    queryKey: ['monthly-history'],
    queryFn: async (): Promise<MonthlyHistoryResponse> => {
      const res = await api.get<MonthlyHistoryResponse>('/history/monthly');
      return res.data;
    },
  });
}
