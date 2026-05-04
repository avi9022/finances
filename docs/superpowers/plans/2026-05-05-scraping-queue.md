# Scraping queue & runs dashboard — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the synchronous "click Refresh, wait 2–5 min" flow with a `pg-boss`-backed queue. Each provider scrape becomes a tracked job; jobs run 3 at a time; jobs are grouped under "runs"; a new Runs page lets you see live progress, errors, and retry failures.

**Architecture:** A `runs` table (1 row per click of New Run) joined to `pgboss.job` for state. One Node process hosts both the Hono server and an in-process pg-boss worker. The frontend gains React Router with a sidebar layout, splitting the existing single page into `BalancesPage` and `RunsListPage`/`RunDetailPage`.

**Tech Stack:** Existing — TypeScript, Hono, pg, Postgres, vitest, React 19, TanStack Query, axios, Tailwind. New — `pg-boss`, `react-router`.

**Spec:** `docs/superpowers/specs/2026-05-05-scraping-queue-design.md`

**Project conventions:**
- No code comments. Don't add `//`, `/* */`, or JSDoc. (Saved memory.)
- Imports between local files use `.js` extensions even for `.ts` source.
- Real-DB integration tests in vitest are the project pattern (see `lib/balances.test.ts`).

---

## File structure (after this plan)

```
packages/
├── shared/src/
│   ├── index.ts                                ← re-export new run types
│   └── runs.ts                                 ← NEW: RunStatus, JobState, RunSummary, JobSummary, RunDetail
├── backend/src/
│   ├── lib/
│   │   ├── queue.ts                            ← NEW: pg-boss singleton (start/stop/get)
│   │   ├── runs.ts                             ← NEW: createRun, getRun, listRuns, hasIncompleteRun
│   │   ├── runs.test.ts                        ← NEW
│   │   ├── scrapeProvider.ts                   ← NEW: worker handler
│   │   └── runScrapers.ts                      ← keep allScrapers; delete other helpers
│   ├── worker.ts                               ← NEW: registerWorker(boss), scheduleCleanup(boss)
│   └── server/
│       ├── index.ts                            ← bootstrap pg-boss + worker; mount runs router; remove /api/scrape
│       └── runs.ts                             ← NEW: Hono router for /api/runs
└── frontend/src/
    ├── App.tsx                                 ← BrowserRouter + routes
    ├── components/
    │   ├── Layout.tsx                          ← NEW
    │   ├── Sidebar.tsx                         ← NEW
    │   └── StatusBadge.tsx                     ← NEW
    ├── hooks/
    │   └── useRuns.ts                          ← NEW: useRunsList, useRun, useStartRun
    └── pages/
        ├── BalancesPage.tsx                    ← renamed from MainView.tsx; RefreshButton removed
        ├── RunsListPage.tsx                    ← NEW
        └── RunDetailPage.tsx                   ← NEW

DELETED:
- packages/frontend/src/components/RefreshButton.tsx
- packages/frontend/src/hooks/useScrape.ts
- packages/frontend/src/pages/MainView.tsx (renamed)
```

---

## Task 1: Dependencies, DB migration, shared types

**Files:**
- Modify: `packages/backend/package.json` (add `pg-boss`)
- Modify: `packages/frontend/package.json` (add `react-router`)
- Modify: `db/init.sql` (append `runs` table)
- Create: `packages/shared/src/runs.ts`
- Modify: `packages/shared/src/index.ts`

- [ ] **Step 1: Add pg-boss to backend**

```bash
cd packages/backend && pnpm add pg-boss && cd ../..
```

Expected: `pg-boss` appears under `dependencies` in `packages/backend/package.json`.

- [ ] **Step 2: Add react-router to frontend**

```bash
cd packages/frontend && pnpm add react-router && cd ../..
```

Expected: `react-router` appears under `dependencies` in `packages/frontend/package.json`.

- [ ] **Step 3: Append `runs` table to `db/init.sql`**

Append to the end of `db/init.sql`:

```sql
CREATE TABLE IF NOT EXISTS runs (
  id           BIGSERIAL PRIMARY KEY,
  triggered_by TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

- [ ] **Step 4: Apply the migration to the running DB**

The existing pgdata volume already has `init.sql` baked in, so it won't re-run. Apply manually:

```bash
docker compose exec -T db psql -U finances -d finances <<'SQL'
CREATE TABLE IF NOT EXISTS runs (
  id           BIGSERIAL PRIMARY KEY,
  triggered_by TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
SQL
```

Expected: `CREATE TABLE` (or no output if already existed). Verify: `docker compose exec db psql -U finances -d finances -c '\d runs'` lists the three columns.

- [ ] **Step 5: Create shared run types**

Create `packages/shared/src/runs.ts`:

```ts
export type RunStatus = 'running' | 'complete';
export type JobState = 'created' | 'active' | 'retry' | 'completed' | 'failed' | 'cancelled';
export type TriggeredBy = 'manual' | 'retry' | 'single' | 'cron';

export type RunSummary = {
  id: number;
  triggeredBy: TriggeredBy;
  createdAt: string;
  finishedAt: string | null;
  status: RunStatus;
  total: number;
  succeeded: number;
  failed: number;
  pending: number;
};

export type JobSummary = {
  id: string;
  provider: string;
  state: JobState;
  retryCount: number;
  startedAt: string | null;
  completedAt: string | null;
  errorMessage: string | null;
};

export type RunDetail = RunSummary & { jobs: JobSummary[] };
```

- [ ] **Step 6: Re-export from shared/src/index.ts**

Append to `packages/shared/src/index.ts`:

```ts
export type {
  RunStatus,
  JobState,
  TriggeredBy,
  RunSummary,
  JobSummary,
  RunDetail,
} from './runs.js';
```

- [ ] **Step 7: Verify typecheck**

```bash
pnpm -r exec tsc --noEmit
```

Expected: exit 0, no errors.

- [ ] **Step 8: Commit**

```bash
git add packages/backend/package.json packages/frontend/package.json pnpm-lock.yaml \
        db/init.sql packages/shared/src/runs.ts packages/shared/src/index.ts
git commit -m "feat(queue): add pg-boss + react-router deps, runs table, shared types"
```

---

## Task 2: pg-boss singleton (`lib/queue.ts`)

**Files:**
- Create: `packages/backend/src/lib/queue.ts`

- [ ] **Step 1: Implement the singleton**

Create `packages/backend/src/lib/queue.ts`:

```ts
import PgBoss from 'pg-boss';
import { requireEnv } from '../env.js';

let boss: PgBoss | null = null;

export function getBoss(): PgBoss {
  if (!boss) throw new Error('pg-boss not started; call startBoss() first');
  return boss;
}

export async function startBoss(): Promise<PgBoss> {
  if (boss) return boss;
  const instance = new PgBoss({
    connectionString: requireEnv('DATABASE_URL'),
    archiveCompletedAfterSeconds: 30 * 24 * 3600,
  });
  await instance.start();
  boss = instance;
  return instance;
}

export async function stopBoss(): Promise<void> {
  if (!boss) return;
  await boss.stop({ graceful: true, timeout: 30_000 });
  boss = null;
}
```

- [ ] **Step 2: Smoke-test startBoss creates the schema**

Run a quick one-off check (no permanent test file — pg-boss schema creation is exercised by Task 3's tests):

```bash
docker compose exec db psql -U finances -d finances -c '\dn' | grep -E 'pgboss' || echo 'pgboss schema not yet created (will be on first startBoss)'
```

This is informational. The schema appears on first `startBoss()` — tested in the next task.

- [ ] **Step 3: Verify typecheck**

```bash
pnpm --filter @finances/backend exec tsc --noEmit
```

Expected: exit 0.

- [ ] **Step 4: Commit**

```bash
git add packages/backend/src/lib/queue.ts
git commit -m "feat(queue): add pg-boss singleton lifecycle helpers"
```

---

## Task 3: Runs library (`lib/runs.ts`) — TDD

**Files:**
- Create: `packages/backend/src/lib/runs.ts`
- Create: `packages/backend/src/lib/runs.test.ts`

- [ ] **Step 1: Write the failing test file**

Create `packages/backend/src/lib/runs.test.ts`:

```ts
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closePool, getPool } from './db.js';
import { startBoss, stopBoss } from './queue.js';
import { createRun, getRun, hasIncompleteRun, listRuns, QUEUE_NAME } from './runs.js';

describe('lib/runs', () => {
  beforeAll(async () => {
    await startBoss();
  });

  afterAll(async () => {
    await stopBoss();
    await closePool();
  });

  beforeEach(async () => {
    const pool = getPool();
    await pool.query(`DELETE FROM pgboss.job WHERE name = $1`, [QUEUE_NAME]);
    await pool.query(`TRUNCATE runs RESTART IDENTITY CASCADE`);
  });

  it('createRun inserts a runs row and one pgboss job per provider', async () => {
    const id = await createRun({ providers: ['Hapoalim', 'BTB'], triggeredBy: 'manual' });

    const pool = getPool();
    const runs = await pool.query<{ id: string; triggered_by: string }>(
      `SELECT id::text, triggered_by FROM runs`,
    );
    expect(runs.rows).toHaveLength(1);
    expect(parseInt(runs.rows[0]!.id, 10)).toBe(id);
    expect(runs.rows[0]!.triggered_by).toBe('manual');

    const jobs = await pool.query<{ data: { runId: number; provider: string } }>(
      `SELECT data FROM pgboss.job WHERE name = $1 ORDER BY data->>'provider'`,
      [QUEUE_NAME],
    );
    expect(jobs.rows).toHaveLength(2);
    expect(jobs.rows.map((r) => r.data.provider)).toEqual(['BTB', 'Hapoalim']);
    expect(jobs.rows.every((r) => r.data.runId === id)).toBe(true);
  });

  it('getRun aggregates job states into total/succeeded/failed/pending', async () => {
    const id = await createRun({
      providers: ['BTB', 'Menora', 'Hapoalim'],
      triggeredBy: 'manual',
    });

    const pool = getPool();
    await pool.query(
      `UPDATE pgboss.job SET state = 'completed', completed_on = NOW()
       WHERE name = $1 AND data->>'runId' = $2 AND data->>'provider' = 'BTB'`,
      [QUEUE_NAME, String(id)],
    );
    await pool.query(
      `UPDATE pgboss.job SET state = 'failed', output = $3
       WHERE name = $1 AND data->>'runId' = $2 AND data->>'provider' = 'Menora'`,
      [QUEUE_NAME, String(id), JSON.stringify({ message: 'CAPTCHA failed' })],
    );

    const run = await getRun(id);
    expect(run).not.toBeNull();
    expect(run!.total).toBe(3);
    expect(run!.succeeded).toBe(1);
    expect(run!.failed).toBe(1);
    expect(run!.pending).toBe(1);
    expect(run!.status).toBe('running');
    expect(run!.jobs).toHaveLength(3);

    const menora = run!.jobs.find((j) => j.provider === 'Menora')!;
    expect(menora.state).toBe('failed');
    expect(menora.errorMessage).toBe('CAPTCHA failed');
  });

  it('getRun reports complete when all jobs settled', async () => {
    const id = await createRun({ providers: ['BTB'], triggeredBy: 'manual' });
    const pool = getPool();
    await pool.query(
      `UPDATE pgboss.job SET state = 'completed', completed_on = NOW()
       WHERE name = $1 AND data->>'runId' = $2`,
      [QUEUE_NAME, String(id)],
    );
    const run = await getRun(id);
    expect(run!.status).toBe('complete');
    expect(run!.pending).toBe(0);
  });

  it('getRun returns null for unknown id', async () => {
    expect(await getRun(99999)).toBeNull();
  });

  it('listRuns returns newest-first summaries', async () => {
    const a = await createRun({ providers: ['BTB'], triggeredBy: 'manual' });
    const b = await createRun({ providers: ['Hapoalim'], triggeredBy: 'retry' });

    const list = await listRuns(10);
    expect(list.map((r) => r.id)).toEqual([b, a]);
    expect(list[0]!.triggeredBy).toBe('retry');
  });

  it('hasIncompleteRun returns the in-progress run id, then null when done', async () => {
    const id = await createRun({ providers: ['BTB'], triggeredBy: 'manual' });
    expect(await hasIncompleteRun()).toEqual({ runId: id });

    const pool = getPool();
    await pool.query(
      `UPDATE pgboss.job SET state = 'completed', completed_on = NOW()
       WHERE name = $1 AND data->>'runId' = $2`,
      [QUEUE_NAME, String(id)],
    );
    expect(await hasIncompleteRun()).toBeNull();
  });
});
```

- [ ] **Step 2: Run tests to confirm they fail**

```bash
pnpm --filter @finances/backend test -- src/lib/runs.test.ts
```

Expected: failures with `Cannot find module './runs.js'` (the implementation doesn't exist yet).

- [ ] **Step 3: Inspect actual pg-boss column names before implementing**

pg-boss column names are lowercased Postgres identifiers; some have underscores, some don't. Confirm before writing SQL:

```bash
docker compose exec db psql -U finances -d finances -c '\d pgboss.job'
```

Expected columns we use: `id` (uuid), `name` (text), `data` (jsonb), `state` (text), `retrycount` (int), `started_on` (timestamptz), `completed_on` (timestamptz), `output` (jsonb). If the actual column names differ in your pg-boss version (e.g. `retry_count` instead of `retrycount`), adjust the SQL in Step 4 to match.

- [ ] **Step 4: Implement `lib/runs.ts`**

Create `packages/backend/src/lib/runs.ts`:

```ts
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

export async function hasIncompleteRun(): Promise<{ runId: number } | null> {
  const pool = getPool();
  const result = await pool.query<{ run_id: string }>(
    `SELECT DISTINCT (j.data->>'runId')::bigint::text AS run_id
     FROM pgboss.job j
     WHERE j.name = $1 AND j.state IN ('created', 'active', 'retry')
     ORDER BY run_id DESC
     LIMIT 1`,
    [QUEUE_NAME],
  );
  if (result.rows.length === 0) return null;
  return { runId: parseInt(result.rows[0]!.run_id, 10) };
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
    retrycount: number;
    started_on: Date | null;
    completed_on: Date | null;
    output: { message?: string } | null;
    data: { provider: string };
  }>(
    `SELECT id::text, state, retrycount, started_on, completed_on, output, data
     FROM pgboss.job
     WHERE name = $1 AND (data->>'runId')::bigint = $2
     ORDER BY data->>'provider'`,
    [QUEUE_NAME, id],
  );

  const jobs: JobSummary[] = jobsResult.rows.map((row) => ({
    id: row.id,
    provider: row.data.provider,
    state: row.state,
    retryCount: row.retrycount ?? 0,
    startedAt: row.started_on?.toISOString() ?? null,
    completedAt: row.completed_on?.toISOString() ?? null,
    errorMessage: row.output?.message ?? null,
  }));

  return { ...summary, jobs };
}
```

- [ ] **Step 5: Run tests, fix column-name mismatches if any**

```bash
pnpm --filter @finances/backend test -- src/lib/runs.test.ts
```

Expected: all 6 tests pass. If any test fails due to a column-name mismatch (e.g. `retrycount` vs `retry_count`), update the SQL accordingly.

- [ ] **Step 6: Commit**

```bash
git add packages/backend/src/lib/runs.ts packages/backend/src/lib/runs.test.ts
git commit -m "feat(queue): add createRun/getRun/listRuns/hasIncompleteRun with tests"
```

---

## Task 4: Worker handler & registration

**Files:**
- Create: `packages/backend/src/lib/scrapeProvider.ts`
- Create: `packages/backend/src/worker.ts`
- Modify: `packages/backend/src/lib/runScrapers.ts` (delete unused helpers)

- [ ] **Step 1: Write the worker handler**

Create `packages/backend/src/lib/scrapeProvider.ts`:

```ts
import type { Job } from 'pg-boss';
import { insertBalances } from './balances.js';
import { allScrapers } from './runScrapers.js';

export type ScrapeProviderJobData = { runId: number; provider: string };
export type ScrapeProviderResult = { accountCount: number };

export async function scrapeProviderHandler(
  job: Job<ScrapeProviderJobData>,
): Promise<ScrapeProviderResult> {
  const { provider } = job.data;
  const scraper = allScrapers.find((s) => s.name === provider);
  if (!scraper) throw new Error(`Unknown provider: ${provider}`);
  const result = await scraper.run();
  await insertBalances(result);
  return { accountCount: result.accounts.length };
}
```

- [ ] **Step 2: Write the worker registration**

Create `packages/backend/src/worker.ts`:

```ts
import type PgBoss from 'pg-boss';
import { QUEUE_NAME } from './lib/runs.js';
import { scrapeProviderHandler } from './lib/scrapeProvider.js';

export async function registerWorker(boss: PgBoss): Promise<void> {
  await boss.work(
    QUEUE_NAME,
    {
      teamSize: 3,
      teamConcurrency: 3,
      retryLimit: 1,
      retryBackoff: true,
      retryDelay: 30,
      expireInSeconds: 600,
    },
    scrapeProviderHandler,
  );
}

export async function scheduleCleanup(boss: PgBoss): Promise<void> {
  await boss.schedule('cleanup-old-runs', '0 3 * * *');
  await boss.work('cleanup-old-runs', async () => {
    const { getPool } = await import('./lib/db.js');
    const pool = getPool();
    await pool.query(`DELETE FROM runs WHERE created_at < NOW() - INTERVAL '40 days'`);
    return { deleted: true };
  });
}
```

- [ ] **Step 3: Strip unused exports from `runScrapers.ts`**

Replace `packages/backend/src/lib/runScrapers.ts` with:

```ts
import type { Scraper } from '@finances/shared';
import { blinkScraper } from '../scrapers/blink.js';
import { btbScraper } from '../scrapers/btb.js';
import { exodusScraper } from '../scrapers/exodus.js';
import { hapoalimScraper } from '../scrapers/hapoalim.js';
import { leumiScraper } from '../scrapers/leumi.js';
import { meitavScraper } from '../scrapers/meitav.js';
import { menoraScraper } from '../scrapers/menora.js';
import { migdalScraper } from '../scrapers/migdal.js';

export const allScrapers: Scraper[] = [
  hapoalimScraper,
  leumiScraper,
  exodusScraper,
  migdalScraper,
  menoraScraper,
  meitavScraper,
  btbScraper,
  blinkScraper,
];
```

- [ ] **Step 4: Verify typecheck**

```bash
pnpm --filter @finances/backend exec tsc --noEmit
```

Expected: exit 0. If `cli.ts` errors because it imported deleted helpers, it should still compile because Task 1's audit shows it only uses `allScrapers`.

- [ ] **Step 5: Commit**

```bash
git add packages/backend/src/lib/scrapeProvider.ts packages/backend/src/worker.ts \
        packages/backend/src/lib/runScrapers.ts
git commit -m "feat(queue): add worker handler, registration, and cleanup cron"
```

---

## Task 5: Runs HTTP router & server bootstrap

**Files:**
- Create: `packages/backend/src/server/runs.ts`
- Modify: `packages/backend/src/server/index.ts`

- [ ] **Step 1: Implement the runs router**

Create `packages/backend/src/server/runs.ts`:

```ts
import { Hono } from 'hono';
import { allScrapers } from '../lib/runScrapers.js';
import { createRun, getRun, hasIncompleteRun, listRuns } from '../lib/runs.js';
import type { TriggeredBy } from '@finances/shared';

const KNOWN_PROVIDERS = new Set(allScrapers.map((s) => s.name));
const TRIGGERED_BY_VALUES: TriggeredBy[] = ['manual', 'retry', 'single', 'cron'];

export const runsRouter = new Hono();

runsRouter.post('/', async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    body = {};
  }
  const raw = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;

  let providers: string[];
  if (raw.providers === undefined) {
    providers = allScrapers.map((s) => s.name);
  } else if (
    Array.isArray(raw.providers) &&
    raw.providers.every((p): p is string => typeof p === 'string')
  ) {
    providers = raw.providers;
  } else {
    return c.json({ error: 'providers must be a string array or omitted' }, 400);
  }
  for (const p of providers) {
    if (!KNOWN_PROVIDERS.has(p)) {
      return c.json({ error: `unknown provider: ${p}` }, 400);
    }
  }
  if (providers.length === 0) {
    return c.json({ error: 'providers must not be empty' }, 400);
  }

  const triggeredByRaw = raw.triggeredBy ?? 'manual';
  if (!TRIGGERED_BY_VALUES.includes(triggeredByRaw as TriggeredBy)) {
    return c.json({ error: `triggeredBy must be one of: ${TRIGGERED_BY_VALUES.join(', ')}` }, 400);
  }
  const triggeredBy = triggeredByRaw as TriggeredBy;

  const incomplete = await hasIncompleteRun();
  if (incomplete) {
    return c.json({ error: 'a run is already in progress', runId: incomplete.runId }, 409);
  }

  const runId = await createRun({ providers, triggeredBy });
  return c.json({ runId }, 201);
});

runsRouter.get('/', async (c) => {
  const limitRaw = c.req.query('limit');
  const limit = limitRaw ? Math.max(1, Math.min(200, parseInt(limitRaw, 10) || 50)) : 50;
  const runs = await listRuns(limit);
  return c.json({ runs });
});

runsRouter.get('/:id', async (c) => {
  const id = parseInt(c.req.param('id'), 10);
  if (isNaN(id)) return c.json({ error: 'invalid id' }, 400);
  const run = await getRun(id);
  if (!run) return c.json({ error: 'run not found' }, 404);
  return c.json({ run });
});
```

- [ ] **Step 2: Wire bootstrap + router into `server/index.ts`**

Replace the contents of `packages/backend/src/server/index.ts` with:

```ts
import '../env.js';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { queryLatestBalances } from '../lib/balances.js';
import { getPool } from '../lib/db.js';
import { startBoss, stopBoss } from '../lib/queue.js';
import { registerWorker, scheduleCleanup } from '../worker.js';
import { runsRouter } from './runs.js';
import { parseSmsRequest } from './schema.js';

const app = new Hono();

app.post('/sms', async (c) => {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    const text = await c.req.text().catch(() => '<unreadable>');
    console.log('[sms] non-JSON body received:', text);
    return c.json({ error: 'invalid JSON' }, 400);
  }

  console.log('[sms] raw payload:', JSON.stringify(raw));

  const parsed = parseSmsRequest(raw);
  if (!parsed.ok) {
    return c.json({ error: parsed.error }, 400);
  }

  const pool = getPool();
  const result = await pool.query<{ id: string }>(
    `INSERT INTO sms_messages (sender, body, raw_payload)
     VALUES ($1, $2, $3)
     RETURNING id`,
    [parsed.value.sender, parsed.value.body, JSON.stringify(raw)],
  );

  const id = result.rows[0]?.id;
  console.log(`[sms] inserted id=${id} sender=${parsed.value.sender}`);
  return c.json({ id }, 200);
});

app.get('/health', (c) => c.json({ ok: true }));

app.get('/api/balances', async (c) => {
  const result = await queryLatestBalances();
  return c.json(result);
});

app.route('/api/runs', runsRouter);

app.post('/blink-balance', async (c) => {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    const text = await c.req.text().catch(() => '<unreadable>');
    console.log(`[blink] invalid JSON body (${text.length} bytes); first 200: ${text.slice(0, 200)}`);
    return c.json({ error: 'invalid JSON' }, 400);
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    console.log(`[blink] body parsed but not an object: ${typeof raw} ${JSON.stringify(raw).slice(0, 100)}`);
    return c.json({ error: 'body must be a JSON object (the screen dictionary)' }, 400);
  }
  const dict = raw as Record<string, unknown>;

  let bestText = '';
  let bestHeight = 0;
  for (const entry of Object.values(dict)) {
    if (entry === null || typeof entry !== 'object') continue;
    const e = entry as Record<string, unknown>;
    const text = typeof e.text === 'string' ? e.text.replace(/[‎‏\s]/g, '') : '';
    if (!text.startsWith('$')) continue;
    const startY = typeof e.startY === 'number' ? e.startY : 0;
    const endY = typeof e.endY === 'number' ? e.endY : 0;
    const height = endY - startY;
    if (height > bestHeight) {
      bestHeight = height;
      bestText = text;
    }
  }

  if (bestText === '') {
    console.log('[blink] no $-prefixed entry found in dict; not stored');
    return c.json({ error: 'no balance-like entry found in screen dict' }, 422);
  }

  const numeric = bestText.replace(/[$,]/g, '');
  const pool = getPool();
  const result = await pool.query<{ id: string }>(
    `INSERT INTO sms_messages (sender, body, raw_payload)
     VALUES ($1, $2, $3)
     RETURNING id`,
    ['Blink-Balance', numeric, JSON.stringify({ extracted: bestText, height: bestHeight })],
  );
  console.log(`[blink] inserted id=${result.rows[0]?.id} balance=${numeric} (height=${bestHeight}px)`);
  return c.json({ id: result.rows[0]?.id, balance: numeric }, 200);
});

app.post('/debug', async (c) => {
  const text = await c.req.text();
  const stamp = new Date().toISOString();
  const entry = `\n=== ${stamp} ===\n${text}\n`;
  console.log(`[debug] received ${text.length} bytes`);
  const fs = await import('node:fs/promises');
  await fs.appendFile('/tmp/finances-debug.log', entry);
  return c.json({ ok: true, bytes: text.length });
});

app.use(
  '/*',
  serveStatic({
    root: '../frontend/dist',
    rewriteRequestPath: (p) => (p === '/' ? '/index.html' : p),
  }),
);

const boss = await startBoss();
await registerWorker(boss);
await scheduleCleanup(boss);

const port = Number(process.env.PORT ?? 8080);
const server = serve({ fetch: app.fetch, port, hostname: '0.0.0.0' }, (info) => {
  console.log(`webhook listening on http://0.0.0.0:${info.port}`);
});

const shutdown = async (signal: string) => {
  console.log(`Received ${signal}, shutting down gracefully...`);
  server.close();
  await stopBoss();
  process.exit(0);
};
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
```

- [ ] **Step 3: Verify typecheck**

```bash
pnpm --filter @finances/backend exec tsc --noEmit
```

Expected: exit 0.

- [ ] **Step 4: Smoke test the server boot + endpoints**

In one terminal:

```bash
pnpm --filter @finances/backend dev
```

Expected stdout includes `webhook listening on http://0.0.0.0:8080`. The pg-boss schema gets created on first boot.

In another terminal:

```bash
curl -sS http://localhost:8080/health
curl -sS http://localhost:8080/api/runs
curl -sS -X POST http://localhost:8080/api/runs -H 'Content-Type: application/json' \
  -d '{"providers": ["NotARealBank"]}'
```

Expected:
- `/health` → `{"ok":true}`
- `/api/runs` → `{"runs":[]}`
- POST with bad provider → 400 with `{"error":"unknown provider: NotARealBank"}`

Stop the dev server with Ctrl-C. Confirm it logs the shutdown message.

- [ ] **Step 5: Commit**

```bash
git add packages/backend/src/server/runs.ts packages/backend/src/server/index.ts
git commit -m "feat(queue): add /api/runs endpoints and pg-boss bootstrap in server"
```

---

## Task 6: Frontend routing scaffold + Layout + Sidebar

**Files:**
- Modify: `packages/frontend/src/App.tsx`
- Modify: `packages/frontend/src/main.tsx` (if needed)
- Create: `packages/frontend/src/components/Layout.tsx`
- Create: `packages/frontend/src/components/Sidebar.tsx`
- Rename: `packages/frontend/src/pages/MainView.tsx` → `packages/frontend/src/pages/BalancesPage.tsx`
- Modify (and rename) the page contents to remove RefreshButton
- Delete: `packages/frontend/src/components/RefreshButton.tsx`
- Delete: `packages/frontend/src/hooks/useScrape.ts`

- [ ] **Step 1: Create Sidebar**

Create `packages/frontend/src/components/Sidebar.tsx`:

```tsx
import { NavLink } from 'react-router';
import { ThemeToggle } from './ThemeToggle.js';
import { useTheme } from '../hooks/useTheme.js';

const linkClass = ({ isActive }: { isActive: boolean }) =>
  `block rounded-md px-3 py-2 text-sm font-medium transition ${
    isActive
      ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900'
      : 'text-neutral-700 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-900'
  }`;

export function Sidebar() {
  const { theme, toggle } = useTheme();
  return (
    <aside className="flex w-48 flex-col border-r border-neutral-200 bg-neutral-50 p-3 dark:border-neutral-800 dark:bg-neutral-950">
      <div className="mb-4 px-2 text-lg font-semibold">Finances</div>
      <nav className="flex flex-1 flex-col gap-1">
        <NavLink to="/" end className={linkClass}>Balances</NavLink>
        <NavLink to="/runs" className={linkClass}>Runs</NavLink>
      </nav>
      <div className="mt-auto flex items-center justify-between border-t border-neutral-200 pt-3 dark:border-neutral-800">
        <span className="text-xs text-neutral-500">Theme</span>
        <ThemeToggle theme={theme} onToggle={toggle} />
      </div>
    </aside>
  );
}
```

- [ ] **Step 2: Create Layout**

Create `packages/frontend/src/components/Layout.tsx`:

```tsx
import { Outlet } from 'react-router';
import { Sidebar } from './Sidebar.js';

export function Layout() {
  return (
    <div className="flex min-h-screen bg-neutral-50 text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100">
      <Sidebar />
      <main className="flex-1 overflow-y-auto">
        <Outlet />
      </main>
    </div>
  );
}
```

- [ ] **Step 3: Rename MainView → BalancesPage and remove RefreshButton**

```bash
git mv packages/frontend/src/pages/MainView.tsx packages/frontend/src/pages/BalancesPage.tsx
```

Replace the contents of `packages/frontend/src/pages/BalancesPage.tsx` with:

```tsx
import { useEffect, useState } from 'react';
import { ProviderGrid } from '../components/ProviderGrid.js';
import { SkeletonGrid } from '../components/Skeleton.js';
import { StaleBanner } from '../components/StaleBanner.js';
import { TotalCard } from '../components/TotalCard.js';
import { useBalances } from '../hooks/useBalances.js';
import { formatRelativeAgo } from '../lib/format.js';

export function BalancesPage() {
  const { data, isLoading, isError, error, refetch } = useBalances();

  const [, force] = useState(0);
  useEffect(() => {
    const id = setInterval(() => force((n) => n + 1), 60_000);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
      <header className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Balances</h1>
        <div className="text-xs text-neutral-500">
          {data ? `Last: ${formatRelativeAgo(data.asOf)}` : '—'}
        </div>
      </header>

      {isError ? (
        <div className="rounded-lg border border-red-300 bg-red-50 p-4 dark:border-red-900 dark:bg-red-950/40">
          <p className="text-sm text-red-900 dark:text-red-200">Failed to load balances.</p>
          <p className="mt-1 text-xs text-red-700/80 dark:text-red-300/80">
            {error instanceof Error ? error.message : 'Unknown error'}
          </p>
          <button
            onClick={() => refetch()}
            className="mt-3 rounded-md bg-red-200 px-3 py-1 text-sm text-red-900 hover:bg-red-300 dark:bg-red-900/60 dark:text-red-100 dark:hover:bg-red-900"
          >
            Retry
          </button>
        </div>
      ) : (
        <>
          <TotalCard total={data?.total ?? 0} />
          {data && <StaleBanner asOf={data.asOf} />}
          {isLoading ? (
            <SkeletonGrid />
          ) : data && data.providers.length === 0 ? (
            <div className="rounded-lg border border-neutral-200 bg-white p-8 text-center text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-400">
              No balances yet. Go to <strong>Runs</strong> and start a new run.
            </div>
          ) : (
            data && <ProviderGrid providers={data.providers} />
          )}
        </>
      )}
    </div>
  );
}
```

- [ ] **Step 4: Delete unused files**

```bash
git rm packages/frontend/src/components/RefreshButton.tsx \
       packages/frontend/src/hooks/useScrape.ts
```

- [ ] **Step 5: Wire BrowserRouter into App**

Replace `packages/frontend/src/App.tsx` with:

```tsx
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { Layout } from './components/Layout.js';
import { BalancesPage } from './pages/BalancesPage.js';
import { RunDetailPage } from './pages/RunDetailPage.js';
import { RunsListPage } from './pages/RunsListPage.js';

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<BalancesPage />} />
          <Route path="runs" element={<RunsListPage />} />
          <Route path="runs/:id" element={<RunDetailPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
```

(`RunsListPage` and `RunDetailPage` will be created in Task 8; the import errors are expected until then.)

- [ ] **Step 6: Add a frontend dev-server fallback for SPA routes**

Modify `packages/frontend/vite.config.ts` to ensure unknown routes serve `index.html` (Vite does this by default for the dev server, but the proxy handling of SPA fallbacks is the default; nothing to change). Confirm by reading the current file:

```bash
cat packages/frontend/vite.config.ts
```

If it does not already include a `historyApiFallback`-like setting, no action needed — Vite's default dev behavior serves `index.html` for unknown paths.

- [ ] **Step 7: Skip Step 8 placeholders for missing pages — do them as the next task**

The frontend will not compile until `RunsListPage.tsx` and `RunDetailPage.tsx` exist (Task 8). Don't run typecheck yet; commit and move on.

- [ ] **Step 8: Commit**

```bash
git add packages/frontend/src/App.tsx packages/frontend/src/components/Layout.tsx \
        packages/frontend/src/components/Sidebar.tsx \
        packages/frontend/src/pages/BalancesPage.tsx
git commit -m "feat(ui): add sidebar layout and router; rename MainView to BalancesPage"
```

---

## Task 7: useRuns hooks + StatusBadge

**Files:**
- Create: `packages/frontend/src/hooks/useRuns.ts`
- Create: `packages/frontend/src/components/StatusBadge.tsx`

- [ ] **Step 1: Implement useRuns hooks**

Create `packages/frontend/src/hooks/useRuns.ts`:

```ts
import type { RunDetail, RunSummary, TriggeredBy } from '@finances/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import axios from 'axios';
import { api } from '../lib/api.js';

type StartRunInput = {
  providers?: string[];
  triggeredBy?: TriggeredBy;
};

type StartRunSuccess = { ok: true; runId: number };
type StartRunConflict = { ok: false; reason: 'conflict'; runId: number };
type StartRunResult = StartRunSuccess | StartRunConflict;

export function useRunsList() {
  return useQuery({
    queryKey: ['runs'],
    queryFn: async (): Promise<RunSummary[]> => {
      const res = await api.get<{ runs: RunSummary[] }>('/runs');
      return res.data.runs;
    },
    refetchInterval: (query) =>
      (query.state.data ?? []).some((r) => r.status === 'running') ? 2_000 : 15_000,
  });
}

export function useRun(id: number | null) {
  return useQuery({
    queryKey: ['run', id],
    enabled: id !== null,
    queryFn: async (): Promise<RunDetail> => {
      const res = await api.get<{ run: RunDetail }>(`/runs/${id}`);
      return res.data.run;
    },
    refetchInterval: (query) =>
      query.state.data?.status === 'running' ? 1_000 : false,
  });
}

export function useStartRun() {
  const qc = useQueryClient();
  return useMutation<StartRunResult, Error, StartRunInput>({
    mutationFn: async (input): Promise<StartRunResult> => {
      try {
        const res = await api.post<{ runId: number }>('/runs', input, {
          timeout: 30_000,
        });
        return { ok: true, runId: res.data.runId };
      } catch (e) {
        if (
          axios.isAxiosError(e) &&
          e.response?.status === 409 &&
          typeof e.response.data?.runId === 'number'
        ) {
          return { ok: false, reason: 'conflict', runId: e.response.data.runId };
        }
        throw e;
      }
    },
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: ['runs'] });
      if (result.ok) {
        qc.invalidateQueries({ queryKey: ['run', result.runId] });
      }
    },
  });
}
```

- [ ] **Step 2: Implement StatusBadge**

Create `packages/frontend/src/components/StatusBadge.tsx`:

```tsx
import type { JobState, RunStatus } from '@finances/shared';

type Props = { state: RunStatus | JobState };

const colors: Record<RunStatus | JobState, string> = {
  running: 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200',
  complete: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200',
  created: 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300',
  active: 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200',
  retry: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200',
  completed: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200',
  failed: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200',
  cancelled: 'bg-neutral-200 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-400',
};

export function StatusBadge({ state }: Props) {
  return (
    <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${colors[state]}`}>
      {state}
    </span>
  );
}
```

- [ ] **Step 3: Commit (won't typecheck yet — pages still missing)**

```bash
git add packages/frontend/src/hooks/useRuns.ts packages/frontend/src/components/StatusBadge.tsx
git commit -m "feat(ui): add useRuns hooks and StatusBadge component"
```

---

## Task 8: RunsListPage

**Files:**
- Create: `packages/frontend/src/pages/RunsListPage.tsx`

- [ ] **Step 1: Implement RunsListPage**

Create `packages/frontend/src/pages/RunsListPage.tsx`:

```tsx
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { StatusBadge } from '../components/StatusBadge.js';
import { useRunsList, useStartRun } from '../hooks/useRuns.js';
import { formatRelativeAgo } from '../lib/format.js';

const PROVIDERS = [
  'Hapoalim', 'Leumi', 'Exodus', 'Migdal', 'Menora', 'Meitav', 'BTB', 'Blink',
] as const;

export function RunsListPage() {
  const navigate = useNavigate();
  const { data: runs = [], isLoading } = useRunsList();
  const startRun = useStartRun();
  const [conflictRunId, setConflictRunId] = useState<number | null>(null);

  const handleStart = async (providers?: string[], triggeredBy: 'manual' | 'single' = 'manual') => {
    setConflictRunId(null);
    const result = await startRun.mutateAsync({ providers, triggeredBy });
    if (result.ok) navigate(`/runs/${result.runId}`);
    else setConflictRunId(result.runId);
  };

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
      <header className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Runs</h1>
        <div className="flex items-center gap-2">
          <select
            disabled={startRun.isPending}
            onChange={(e) => {
              if (e.target.value) {
                handleStart([e.target.value], 'single');
                e.target.value = '';
              }
            }}
            className="rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-900"
          >
            <option value="">Run a single provider…</option>
            {PROVIDERS.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => handleStart()}
            disabled={startRun.isPending}
            className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-60 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-white"
          >
            {startRun.isPending ? 'Starting…' : 'New Run'}
          </button>
        </div>
      </header>

      {conflictRunId !== null && (
        <div className="rounded-md border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200">
          A run is already in progress.{' '}
          <button
            onClick={() => navigate(`/runs/${conflictRunId}`)}
            className="underline hover:no-underline"
          >
            View run #{conflictRunId}
          </button>
        </div>
      )}

      {isLoading ? (
        <div className="text-sm text-neutral-500">Loading…</div>
      ) : runs.length === 0 ? (
        <div className="rounded-lg border border-neutral-200 bg-white p-8 text-center text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-400">
          No runs yet. Click <strong>New Run</strong> to start one.
        </div>
      ) : (
        <div className="space-y-2">
          {runs.map((r) => {
            const progress = r.total > 0 ? (r.succeeded + r.failed) / r.total : 0;
            return (
              <button
                key={r.id}
                onClick={() => navigate(`/runs/${r.id}`)}
                className="block w-full rounded-lg border border-neutral-200 bg-white p-3 text-left transition hover:border-neutral-300 dark:border-neutral-800 dark:bg-neutral-900 dark:hover:border-neutral-700"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-sm text-neutral-500">#{r.id}</span>
                    <StatusBadge state={r.status} />
                    <span className="text-xs text-neutral-500">{r.triggeredBy}</span>
                  </div>
                  <div className="text-xs text-neutral-500">
                    {formatRelativeAgo(r.createdAt)}
                  </div>
                </div>
                <div className="mt-2 flex items-center gap-3 text-sm">
                  <span>{r.succeeded}/{r.total} succeeded</span>
                  {r.failed > 0 && <span className="text-red-700 dark:text-red-300">{r.failed} failed</span>}
                </div>
                {r.status === 'running' && (
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800">
                    <div
                      className="h-full bg-blue-500 transition-all"
                      style={{ width: `${Math.round(progress * 100)}%` }}
                    />
                  </div>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Commit (still doesn't compile until Task 9 — RunDetailPage missing)**

```bash
git add packages/frontend/src/pages/RunsListPage.tsx
git commit -m "feat(ui): add RunsListPage with start/single-provider triggers"
```

---

## Task 9: RunDetailPage with retry

**Files:**
- Create: `packages/frontend/src/pages/RunDetailPage.tsx`

- [ ] **Step 1: Implement RunDetailPage**

Create `packages/frontend/src/pages/RunDetailPage.tsx`:

```tsx
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { StatusBadge } from '../components/StatusBadge.js';
import { useRun, useStartRun } from '../hooks/useRuns.js';
import { formatRelativeAgo } from '../lib/format.js';

export function RunDetailPage() {
  const { id } = useParams();
  const runId = id ? parseInt(id, 10) : null;
  const navigate = useNavigate();
  const { data: run, isLoading, isError, error } = useRun(runId);
  const startRun = useStartRun();
  const [conflictRunId, setConflictRunId] = useState<number | null>(null);

  const startProviders = async (providers: string[]) => {
    setConflictRunId(null);
    const result = await startRun.mutateAsync({
      providers,
      triggeredBy: 'retry',
    });
    if (result.ok) navigate(`/runs/${result.runId}`);
    else setConflictRunId(result.runId);
  };

  if (runId === null || isNaN(runId)) {
    return <div className="p-6 text-sm text-red-700">Invalid run id.</div>;
  }
  if (isLoading) return <div className="p-6 text-sm text-neutral-500">Loading…</div>;
  if (isError) {
    return (
      <div className="p-6 text-sm text-red-700">
        Failed to load run: {error instanceof Error ? error.message : 'unknown'}
      </div>
    );
  }
  if (!run) return <div className="p-6 text-sm text-neutral-500">Run not found.</div>;

  const failedJobs = run.jobs.filter((j) => j.state === 'failed');

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
      <header className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button
            onClick={() => navigate('/runs')}
            className="text-sm text-neutral-600 hover:underline dark:text-neutral-400"
          >
            ← Runs
          </button>
          <h1 className="text-xl font-semibold">Run #{run.id}</h1>
          <StatusBadge state={run.status} />
          <span className="text-xs text-neutral-500">{run.triggeredBy}</span>
        </div>
        {failedJobs.length > 0 && (
          <button
            type="button"
            onClick={() => startProviders(failedJobs.map((j) => j.provider))}
            disabled={startRun.isPending}
            className="rounded-md bg-amber-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-amber-500 disabled:opacity-60"
          >
            Retry {failedJobs.length} failed
          </button>
        )}
      </header>

      <div className="rounded-lg border border-neutral-200 bg-white p-3 text-sm dark:border-neutral-800 dark:bg-neutral-900">
        <div className="flex flex-wrap gap-x-6 gap-y-1">
          <span>Started {formatRelativeAgo(run.createdAt)}</span>
          {run.finishedAt && <span>Finished {formatRelativeAgo(run.finishedAt)}</span>}
          <span>{run.succeeded}/{run.total} succeeded</span>
          {run.failed > 0 && <span className="text-red-700 dark:text-red-300">{run.failed} failed</span>}
          {run.pending > 0 && <span className="text-blue-700 dark:text-blue-300">{run.pending} pending</span>}
        </div>
      </div>

      {conflictRunId !== null && (
        <div className="rounded-md border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200">
          A run is already in progress.{' '}
          <button onClick={() => navigate(`/runs/${conflictRunId}`)} className="underline hover:no-underline">
            View run #{conflictRunId}
          </button>
        </div>
      )}

      <div className="overflow-hidden rounded-lg border border-neutral-200 dark:border-neutral-800">
        <table className="w-full text-sm">
          <thead className="bg-neutral-50 text-left text-xs uppercase text-neutral-500 dark:bg-neutral-900/60">
            <tr>
              <th className="px-3 py-2">Provider</th>
              <th className="px-3 py-2">State</th>
              <th className="px-3 py-2">Retries</th>
              <th className="px-3 py-2">Started</th>
              <th className="px-3 py-2">Completed</th>
              <th className="px-3 py-2">Error</th>
              <th className="px-3 py-2"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-200 bg-white dark:divide-neutral-800 dark:bg-neutral-950">
            {run.jobs.map((j) => (
              <tr key={j.id}>
                <td className="px-3 py-2 font-medium">{j.provider}</td>
                <td className="px-3 py-2"><StatusBadge state={j.state} /></td>
                <td className="px-3 py-2">{j.retryCount}</td>
                <td className="px-3 py-2 text-xs text-neutral-500">
                  {j.startedAt ? formatRelativeAgo(j.startedAt) : '—'}
                </td>
                <td className="px-3 py-2 text-xs text-neutral-500">
                  {j.completedAt ? formatRelativeAgo(j.completedAt) : '—'}
                </td>
                <td className="max-w-xs px-3 py-2 text-xs text-red-700 dark:text-red-300">
                  {j.errorMessage ? (
                    <span title={j.errorMessage} className="line-clamp-2 break-words">
                      {j.errorMessage}
                    </span>
                  ) : '—'}
                </td>
                <td className="px-3 py-2 text-right">
                  {j.state === 'failed' && (
                    <button
                      type="button"
                      onClick={() => startProviders([j.provider])}
                      disabled={startRun.isPending}
                      className="rounded-md bg-neutral-900 px-2 py-1 text-xs text-white hover:bg-neutral-700 disabled:opacity-60 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-white"
                    >
                      Retry
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Verify the frontend typechecks**

```bash
pnpm --filter @finances/frontend exec tsc --noEmit
```

Expected: exit 0.

- [ ] **Step 3: Verify the entire monorepo typechecks**

```bash
pnpm -r exec tsc --noEmit
```

Expected: exit 0.

- [ ] **Step 4: Commit**

```bash
git add packages/frontend/src/pages/RunDetailPage.tsx
git commit -m "feat(ui): add RunDetailPage with live progress and per-job retry"
```

---

## Task 10: End-to-end verification

**Files:** none — this is a manual smoke test.

- [ ] **Step 1: Start everything**

```bash
docker compose up -d db
pnpm --filter @finances/backend dev    # in terminal 1
pnpm --filter @finances/frontend dev   # in terminal 2
```

Expected:
- Backend prints `webhook listening on http://0.0.0.0:8080`.
- Frontend prints a Vite URL like `http://localhost:5173/`.

- [ ] **Step 2: Verify navigation**

Open the Vite URL. The sidebar shows `Balances` and `Runs`. Click between them — both pages render. The theme toggle in the sidebar still works.

- [ ] **Step 3: Trigger a single-provider run**

On the Runs page, pick `Exodus` from the "Run a single provider…" dropdown. Exodus is API-only (no browser, no OTP) so it's the safest end-to-end smoke test.

Expected:
- The mutation completes within ~30 seconds.
- The browser navigates to `/runs/<id>`.
- The job row goes `created → active → completed`.
- Run status flips to `complete`.
- Polling stops (Network tab shows no further `/runs/:id` requests).

- [ ] **Step 4: Verify Balances page reflects the new data**

Navigate back to `Balances`. The Exodus card shows updated values (focus refetch).

- [ ] **Step 5: Test 409 conflict**

Trigger an Exodus run, then immediately click `New Run` (which would enqueue all 8). Expected:
- The `New Run` mutation completes with the conflict result.
- The amber banner appears: "A run is already in progress. View run #N".
- Clicking the link navigates to that run's detail page.

- [ ] **Step 6: Test failure + retry**

Trigger a single-provider run for `Migdal` or another OTP-driven scraper *with no SMS forwarder running*, so it times out.

Expected:
- After ~3 min, the job goes to `state=retry`, then `state=failed`.
- The Run detail page shows the error message in the row.
- A `Retry 1 failed` button appears at the top.
- Clicking `Retry` (per-row or top-level) creates a new run and navigates to it.

- [ ] **Step 7: Optional — observe pgboss tables**

```bash
docker compose exec db psql -U finances -d finances \
  -c "SELECT id, name, state, data->>'provider' AS provider, retrycount, output->>'message' AS err FROM pgboss.job ORDER BY created_on DESC LIMIT 10;"
```

You should see your recent jobs with their final states, retry counts, and error messages.

- [ ] **Step 8: Commit if any tweaks were needed**

If any of the steps above required code adjustments, commit them with appropriate messages. Otherwise this task has no commit.

---

## Self-review checklist (do not skip)

Before marking the plan done, the agent should verify:

- [ ] All scrapers in `allScrapers` have names that match the strings used in the providers dropdown (`PROVIDERS` constant in `RunsListPage.tsx`). If a scraper rename happens, both lists must be updated together.
- [ ] No `console.log`s were added for debugging that should be removed before commit.
- [ ] No code comments were added (project convention).
- [ ] The CLI (`pnpm --filter @finances/backend scrape`) still works as a queue-bypassing direct path. Run `pnpm --filter @finances/backend scrape Exodus` to confirm.
- [ ] `pnpm -r exec tsc --noEmit` exits 0.
- [ ] `pnpm --filter @finances/backend test` exits 0.
