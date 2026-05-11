import type { PgBoss } from 'pg-boss';
import { getPool } from './lib/db.js';
import { Logger } from './lib/logger.js';
import { createRun, QUEUE_NAME } from './lib/runs.js';
import { allScrapers } from './lib/runScrapers.js';
import { scrapeProviderHandler } from './lib/scrapeProvider.js';

const CLEANUP_QUEUE = 'cleanup-old-runs';
const DAILY_SCRAPE_QUEUE = 'daily-scrape';

const scheduleLog = new Logger({ source: 'schedule' });

export async function registerWorker(boss: PgBoss): Promise<void> {
  try {
    await boss.createQueue(QUEUE_NAME, {
      retryLimit: 1,
      retryBackoff: true,
      retryDelay: 30,
      expireInSeconds: 600,
      deleteAfterSeconds: 30 * 24 * 3600,
    });
  } catch (e) {
    if (!String(e).includes('already exists')) throw e;
  }

  await boss.work<{ runId: number; provider: string }>(
    QUEUE_NAME,
    { batchSize: 1, localConcurrency: 3, pollingIntervalSeconds: 1 },
    scrapeProviderHandler,
  );
}

export async function scheduleCleanup(boss: PgBoss): Promise<void> {
  try {
    await boss.createQueue(CLEANUP_QUEUE);
  } catch (e) {
    if (!String(e).includes('already exists')) throw e;
  }
  await boss.schedule(CLEANUP_QUEUE, '0 3 * * *');
  await boss.work(CLEANUP_QUEUE, async () => {
    const pool = getPool();
    await pool.query(`DELETE FROM runs WHERE created_at < NOW() - INTERVAL '40 days'`);
    await pool.query(
      `DELETE FROM job_progress WHERE NOT EXISTS (SELECT 1 FROM pgboss.job j WHERE j.id = job_progress.job_id)`,
    );
    return { deleted: true };
  });
}

export async function scheduleDailyScrape(boss: PgBoss): Promise<void> {
  const cron = process.env.DAILY_SCRAPE_CRON ?? '0 7 * * *';
  const tz = process.env.DAILY_SCRAPE_TZ ?? 'Asia/Jerusalem';

  try {
    await boss.createQueue(DAILY_SCRAPE_QUEUE);
  } catch (e) {
    if (!String(e).includes('already exists')) throw e;
  }
  await boss.schedule(DAILY_SCRAPE_QUEUE, cron, undefined, { tz });
  await boss.work(DAILY_SCRAPE_QUEUE, async () => {
    const providers = allScrapers.map((s) => s.name);
    const runId = await createRun({ providers, triggeredBy: 'cron' });
    await scheduleLog.info(`triggered daily scrape run #${runId}`, { providers });
    return { runId, providers };
  });
  await scheduleLog.info(`daily scrape scheduled`, { cron, tz });
}
