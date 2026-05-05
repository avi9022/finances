import { Hono } from 'hono';
import { getPool } from '../lib/db.js';

export const logsRouter = new Hono();

type LogRow = {
  id: string;
  ts: Date;
  level: string;
  message: string;
  run_id: string | null;
  job_id: string | null;
  source: string | null;
  data: object | null;
};

logsRouter.get('/', async (c) => {
  const runIdRaw = c.req.query('runId');
  const jobId = c.req.query('jobId') ?? null;
  const level = c.req.query('level') ?? null;
  const search = c.req.query('search') ?? null;
  const limitRaw = c.req.query('limit');
  const limit = limitRaw ? Math.max(1, Math.min(1000, parseInt(limitRaw, 10) || 200)) : 200;

  const conditions: string[] = [];
  const params: unknown[] = [];
  if (runIdRaw) {
    const runId = parseInt(runIdRaw, 10);
    if (!isNaN(runId)) {
      params.push(runId);
      conditions.push(`run_id = $${params.length}`);
    }
  }
  if (jobId) {
    params.push(jobId);
    conditions.push(`job_id = $${params.length}`);
  }
  if (level) {
    const levels = level.split(',').map((s) => s.trim()).filter(Boolean);
    if (levels.length > 0) {
      params.push(levels);
      conditions.push(`level = ANY($${params.length}::text[])`);
    }
  }
  if (search) {
    params.push(`%${search}%`);
    conditions.push(`message ILIKE $${params.length}`);
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  params.push(limit);

  const pool = getPool();
  const result = await pool.query<LogRow>(
    `SELECT id::text, ts, level, message, run_id::text, job_id::text, source, data
     FROM logs
     ${where}
     ORDER BY ts DESC, id DESC
     LIMIT $${params.length}`,
    params,
  );

  const logs = result.rows.map((r) => ({
    id: r.id,
    ts: r.ts.toISOString(),
    level: r.level,
    message: r.message,
    runId: r.run_id ? parseInt(r.run_id, 10) : null,
    jobId: r.job_id,
    source: r.source,
    data: r.data,
  }));
  return c.json({ logs });
});
