import type { PgBoss } from 'pg-boss';
import { getPool } from './lib/db.js';
import { QUEUE_NAME } from './lib/runs.js';
import { scrapeProviderHandler } from './lib/scrapeProvider.js';

const CLEANUP_QUEUE = 'cleanup-old-runs';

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
