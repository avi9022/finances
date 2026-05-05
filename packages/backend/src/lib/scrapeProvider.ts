import type { Job } from 'pg-boss';
import { insertBalances } from './balances.js';
import { Logger } from './logger.js';
import { reportProgress } from './progress.js';
import { allScrapers } from './runScrapers.js';

export type ScrapeProviderJobData = { runId: number; provider: string };
export type ScrapeProviderResult = { accountCount: number };

export async function scrapeProviderHandler(
  jobs: Job<ScrapeProviderJobData>[],
): Promise<ScrapeProviderResult> {
  const job = jobs[0];
  if (!job) throw new Error('scrapeProviderHandler called with empty batch');
  const { provider, runId } = job.data;
  const log = new Logger({ runId, jobId: job.id, source: provider });

  const scraper = allScrapers.find((s) => s.name === provider);
  if (!scraper) {
    await log.error('unknown provider', { provider });
    throw new Error(`Unknown provider: ${provider}`);
  }

  await log.info('job started');
  await reportProgress(job.id, 'starting');
  try {
    const result = await scraper.run({
      onProgress: async (step) => {
        await reportProgress(job.id, step);
        await log.info(`step: ${step}`);
      },
      log,
      signal: job.signal,
    });
    await reportProgress(job.id, 'saving balances');
    await log.info('saving balances', { accountCount: result.accounts.length });
    await insertBalances(result);
    await reportProgress(job.id, 'done');
    await log.info('job completed', { accountCount: result.accounts.length });
    return { accountCount: result.accounts.length };
  } catch (error) {
    await log.error('job failed', { error });
    throw error;
  }
}
