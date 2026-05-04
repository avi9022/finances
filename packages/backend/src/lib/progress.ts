import { getPool } from './db.js';

export async function reportProgress(jobId: string, step: string): Promise<void> {
  const pool = getPool();
  await pool.query(
    `INSERT INTO job_progress (job_id, step, updated_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (job_id) DO UPDATE SET step = $2, updated_at = NOW()`,
    [jobId, step],
  );
}
