export type ProviderSummary = {
  source: string;
  balance: number;
  currency: 'ILS';
  scrapedAt: string;
  accountCount: number;
};

export type BalancesResponse = {
  providers: ProviderSummary[];
  total: number;
  currency: 'ILS';
  asOf: string;
};
