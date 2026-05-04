export type AccountBalance = {
  accountNumber: string;
  balance: number;
  currency: string;
};

export type ScrapeResult = {
  source: string;
  accounts: AccountBalance[];
};

export type ProgressReporter = (step: string) => void | Promise<void>;

export type Scraper = {
  name: string;
  run: (onProgress?: ProgressReporter) => Promise<ScrapeResult>;
};
