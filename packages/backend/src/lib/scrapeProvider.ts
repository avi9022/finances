import type { Job } from 'pg-boss';
import { insertBalances } from './balances.js';
import { allScrapers } from './runScrapers.js';

export type ScrapeProviderJobData = { runId: number; provider: string };
export type ScrapeProviderResult = { accountCount: number };

export async function scrapeProviderHandler(
  jobs: Job<ScrapeProviderJobData>[],
): Promise<ScrapeProviderResult> {
  const job = jobs[0];
  if (!job) throw new Error('scrapeProviderHandler called with empty batch');
  const { provider } = job.data;
  const scraper = allScrapers.find((s) => s.name === provider);
  if (!scraper) throw new Error(`Unknown provider: ${provider}`);
  const result = await scraper.run();
  await insertBalances(result);
  return { accountCount: result.accounts.length };
}
