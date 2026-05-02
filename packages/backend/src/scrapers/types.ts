export type AccountBalance = {
  accountNumber: string;
  balance: number;
  currency: string;
};

export type ScrapeResult = {
  source: string;
  accounts: AccountBalance[];
};

export type Scraper = {
  name: string;
  run: () => Promise<ScrapeResult>;
};
