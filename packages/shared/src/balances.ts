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

export type ProviderHistoryPoint = {
  scrapedAt: string;
  total: number;
  accounts: { accountNumber: string; balance: number }[];
};

export type ProviderHistoryResponse = {
  source: string;
  currency: 'ILS';
  points: ProviderHistoryPoint[];
};

export type InvestmentTransfer = {
  occurredAt: string;
  accountNumber: string;
  amount: number;
};

export type ProviderTransfersResponse = {
  source: string;
  currency: 'ILS';
  transfers: InvestmentTransfer[];
  totalDeposited: number;
};

export type MonthlyPoint = { month: string; balance: number };

export type MonthlyHistorySeries = {
  source: string;
  points: MonthlyPoint[];
};

export type MonthlyHistoryResponse = {
  series: MonthlyHistorySeries[];
};
