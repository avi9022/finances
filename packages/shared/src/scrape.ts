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

export type ScraperLogger = {
  debug: (message: string, data?: object) => void | Promise<void>;
  info: (message: string, data?: object) => void | Promise<void>;
  warn: (message: string, data?: object) => void | Promise<void>;
  error: (message: string, data?: object) => void | Promise<void>;
};

export type ScraperContext = {
  onProgress?: ProgressReporter;
  log?: ScraperLogger;
  signal?: AbortSignal;
};

export type Scraper = {
  name: string;
  run: (ctx?: ScraperContext) => Promise<ScrapeResult>;
};
