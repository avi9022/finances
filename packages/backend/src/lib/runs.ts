import type { JobSummary, RunDetail, RunSummary, TriggeredBy } from '@finances/shared';
import { getPool } from './db.js';
import { getBoss } from './queue.js';

export const QUEUE_NAME = 'scrape-provider';

export type CreateRunInput = {
  providers: string[];
  triggeredBy: TriggeredBy;
};

export async function createRun(input: CreateRunInput): Promise<number> {
  const pool = getPool();
  const result = await pool.query<{ id: string }>(
    `INSERT INTO runs (triggered_by) VALUES ($1) RETURNING id::text`,
    [input.triggeredBy],
  );
  const runId = parseInt(result.rows[0]!.id, 10);

  const boss = getBoss();
  for (const provider of input.providers) {
    await boss.send(QUEUE_NAME, { runId, provider });
  }
  return runId;
}

export type InFlightProvider = { provider: string; runId: number };

export async function getInFlightProviders(providers: string[]): Promise<InFlightProvider[]> {
  if (providers.length === 0) return [];
  const pool = getPool();
  const result = await pool.query<{ provider: string; run_id: string }>(
    `SELECT j.data->>'provider' AS provider,
            (j.data->>'runId')::bigint::text AS run_id
     FROM pgboss.job j
     WHERE j.name = $1
       AND j.state IN ('created', 'active', 'retry')
       AND j.data->>'provider' = ANY($2::text[])`,
    [QUEUE_NAME, providers],
  );
  return result.rows.map((r) => ({
    provider: r.provider,
    runId: parseInt(r.run_id, 10),
  }));
}

type RunRow = {
  id: string;
  triggered_by: string;
  created_at: Date;
  finished_at: Date | null;
  total: number;
  succeeded: number;
  failed: number;
  pending: number;
};

const RUN_AGG_SELECT = `
  SELECT
    r.id::text, r.triggered_by, r.created_at,
    COUNT(j.id)::int                                                     AS total,
    COUNT(*) FILTER (WHERE j.state = 'completed')::int                   AS succeeded,
    COUNT(*) FILTER (WHERE j.state = 'failed')::int                      AS failed,
    COUNT(*) FILTER (WHERE j.state IN ('created','active','retry'))::int AS pending,
    MAX(j.completed_on)                                                  AS finished_at
  FROM runs r
  LEFT JOIN pgboss.job j
    ON j.name = $1 AND (j.data->>'runId')::bigint = r.id
`;

function rowToSummary(row: RunRow): RunSummary {
  return {
    id: parseInt(row.id, 10),
    triggeredBy: row.triggered_by as RunSummary['triggeredBy'],
    createdAt: row.created_at.toISOString(),
    finishedAt: row.finished_at?.toISOString() ?? null,
    status: row.pending === 0 && row.total > 0 ? 'complete' : 'running',
    total: row.total,
    succeeded: row.succeeded,
    failed: row.failed,
    pending: row.pending,
  };
}

export async function listRuns(limit = 50): Promise<RunSummary[]> {
  const pool = getPool();
  const result = await pool.query<RunRow>(
    `${RUN_AGG_SELECT}
     GROUP BY r.id
     ORDER BY r.created_at DESC
     LIMIT $2`,
    [QUEUE_NAME, limit],
  );
  return result.rows.map(rowToSummary);
}

export async function getRun(id: number): Promise<RunDetail | null> {
  const pool = getPool();
  const aggResult = await pool.query<RunRow>(
    `${RUN_AGG_SELECT}
     WHERE r.id = $2
     GROUP BY r.id`,
    [QUEUE_NAME, id],
  );
  if (aggResult.rows.length === 0) return null;
  const summary = rowToSummary(aggResult.rows[0]!);

  const jobsResult = await pool.query<{
    id: string;
    state: JobSummary['state'];
    retry_count: number;
    started_on: Date | null;
    completed_on: Date | null;
    output: { message?: string } | null;
    data: { provider: string };
    step: string | null;
    step_updated_at: Date | null;
  }>(
    `SELECT j.id::text, j.state, j.retry_count, j.started_on, j.completed_on,
            j.output, j.data, p.step, p.updated_at AS step_updated_at
     FROM pgboss.job j
     LEFT JOIN job_progress p ON p.job_id = j.id
     WHERE j.name = $1 AND (j.data->>'runId')::bigint = $2
     ORDER BY j.data->>'provider'`,
    [QUEUE_NAME, id],
  );

  const jobs: JobSummary[] = jobsResult.rows.map((row) => ({
    id: row.id,
    provider: row.data.provider,
    state: row.state,
    retryCount: row.retry_count ?? 0,
    startedAt: row.started_on?.toISOString() ?? null,
    completedAt: row.completed_on?.toISOString() ?? null,
    errorMessage: row.output?.message ?? null,
    currentStep: row.step,
    stepUpdatedAt: row.step_updated_at?.toISOString() ?? null,
  }));

  return { ...summary, jobs };
}
