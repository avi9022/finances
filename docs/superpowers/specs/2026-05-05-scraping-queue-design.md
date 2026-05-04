# Scraping queue & runs dashboard — design

**Status:** Approved 2026-05-05. Implementation pending.

## Goal

Replace the current synchronous "click Refresh, wait 2–5 minutes" flow with a queue-backed system where each provider scrape is a tracked job. Jobs run in parallel (3 at a time), are grouped under a "run", and surface in a new Runs page with live progress, error visibility, and one-click retry. The existing Balances page becomes a pure read view.

This is one cohesive feature; it touches the backend (queue, worker, runs API), the database (`runs` table + pg-boss schema), and the frontend (sidebar nav, two pages, polling). Producer/consumer decoupling falls out for free, and `pg-boss` cron support means the future "monthly auto-refresh" use case is a one-liner.

## Architecture

```
┌────────────┐         ┌──────────────────────────────┐
│  Frontend  │  HTTP   │ Hono server (Node process)   │
│ (React +   │◀───────▶│ ┌──────────────┐             │
│  Router)   │         │ │ API routes   │             │
│            │         │ │ /api/runs    │             │
│ Sidebar:   │         │ │ /api/balances│             │
│  Balances  │         │ └──────┬───────┘             │
│  Runs      │         │        ▼ enqueue             │
│            │         │ ┌──────────────┐             │
│            │         │ │ pg-boss      │             │
│            │         │ │ worker       │  teamSize=3 │
│            │         │ │ (in-process) │             │
│            │         │ └──────┬───────┘             │
└────────────┘         └────────┼─────────────────────┘
                                ▼
                       ┌────────────────┐
                       │  Postgres      │
                       │  - balances    │
                       │  - sms_messages│
                       │  - runs (new)  │
                       │  - pgboss.*    │
                       └────────────────┘
```

**Key choices:**

- **Queue technology: `pg-boss`.** Postgres-backed Node.js queue library. No new infrastructure — uses the existing `DATABASE_URL`. Built-in retries with backoff, scheduling, archival, dead-letter handling. SKIP-LOCKED + LISTEN/NOTIFY under the hood.
- **One Node process** for both the HTTP server and the pg-boss worker. The worker is just `boss.work(...)` registered at startup. If browser-scraper instability ever forces a split, pg-boss decouples them — a one-line move to a separate `pnpm worker` entry point.
- **Single queue name `scrape-provider`** with `teamSize: 3`. Job payload: `{ runId, provider }`. Auto-retry once with ~30s backoff, then final fail.
- **Runs vs jobs:** the `runs` table is ours (one row per click of "New Run"). Jobs live in pg-boss tables. Run status is computed by joining the two — no duplicated state to keep in sync.
- **CLI (`pnpm scrape`)** stays as a queue-bypassing direct path for debugging. The queue is only used by the server.

## Data model

### New table you own

```sql
CREATE TABLE runs (
  id           BIGSERIAL PRIMARY KEY,
  triggered_by TEXT NOT NULL,         -- 'manual' | 'retry' | 'single' | 'cron'
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

That's it. No `status`, `succeeded_count`, `completed_at`. Everything else is derived by joining to `pgboss.job`.

### Tables pg-boss creates (under `pgboss` schema, idempotent on `boss.start()`)

- `pgboss.job` — one row per job: `id` (uuid), `name`, `data` (jsonb, holds `{runId, provider}`), `state` (`created` / `active` / `retry` / `completed` / `failed` / `cancelled`), `output` (jsonb, return value or error info), `created_on`, `started_on`, `completed_on`, `retry_count`, ...
- `pgboss.archive` — `completed`/`failed` rows move here after the retention window.
- A few internal tables (versions, schedules) — ignore.

### Computing run state

```sql
SELECT
  r.id, r.triggered_by, r.created_at,
  COUNT(*)                                            AS total,
  COUNT(*) FILTER (WHERE j.state = 'completed')       AS succeeded,
  COUNT(*) FILTER (WHERE j.state = 'failed')          AS failed,
  COUNT(*) FILTER (WHERE j.state IN ('created','active','retry')) AS pending,
  MAX(j.completed_on)                                 AS finished_at
FROM runs r
LEFT JOIN pgboss.job j ON (j.data->>'runId')::bigint = r.id
WHERE r.id = $1
GROUP BY r.id;
```

A run is `complete` when `pending = 0`, otherwise `running`. Wrapped in `lib/runs.ts` so SQL doesn't leak into route handlers.

### Retention

- pg-boss config: `archiveCompletedAfterSeconds: 30 * 24 * 3600` — completed/failed jobs move to `pgboss.archive` after 30 days, then deleted per pg-boss defaults.
- A daily cron via `boss.schedule('cleanup-old-runs', '0 3 * * *', ...)` deletes rows from `runs` whose `created_at < now() - interval '40 days'` (10-day buffer past job archival).

## Backend changes

### New files

| File | Responsibility |
|---|---|
| `packages/backend/src/lib/queue.ts` | pg-boss singleton: `getBoss()`, `startBoss()`, `stopBoss()`. Reads `DATABASE_URL` from env, sets `archiveCompletedAfterSeconds: 30 * 24 * 3600`. |
| `packages/backend/src/lib/runs.ts` | `createRun({ providers, triggeredBy })`, `getRun(id)`, `listRuns(limit)`. `createRun` inserts into `runs`, then `boss.send('scrape-provider', { runId, provider })` for each provider. |
| `packages/backend/src/lib/scrapeProvider.ts` | Worker handler. Looks up the scraper by name in `allScrapers`, calls `.run()`, then `insertBalances(result)`. Throws on failure → pg-boss handles state + retry. Returns `{ accountCount }` for the `output` column. |
| `packages/backend/src/worker.ts` | Registers the handler: `boss.work('scrape-provider', { teamSize: 3, retryLimit: 1, retryBackoff: true, retryDelay: 30, expireInSeconds: 600 }, scrapeProviderHandler)`. Called from server startup. |

### Modified files

- **`packages/backend/src/server/index.ts`** — at boot: `await startBoss(); await registerWorker();` then start the HTTP listener. Routes change as below. Keep `/sms`, `/blink-balance`, `/api/balances`, `/health`. Add SIGTERM handler: `await boss.stop({ graceful: true, timeout: 30000 })`.
- **`packages/backend/src/lib/runScrapers.ts`** — `allScrapers` export stays (worker imports it). Delete `runScrapersOnce`, `isScraping`, `runScrapers` helpers — queue replaces them.
- **`packages/backend/src/cli.ts`** — already uses `allScrapers` directly. No change.

### API surface

| Method | Path | Body | Returns | Notes |
|---|---|---|---|---|
| `POST` | `/api/runs` | `{ providers?: string[], triggeredBy?: 'manual' \| 'retry' \| 'single' }` | `201 { runId }` or `409 { error, runId }` | `providers` defaults to all 8; `triggeredBy` defaults to `'manual'`. Returns `409` if any incomplete run exists, with the in-progress run's id. |
| `GET`  | `/api/runs?limit=50` | — | `{ runs: RunSummary[] }` | Newest first. |
| `GET`  | `/api/runs/:id` | — | `{ run: RunDetail, jobs: JobSummary[] }` | Single aggregated query + per-job rows. |

The old `POST /api/scrape` and `GET /api/scrape/status` endpoints are deleted.

**Retry semantics:** there is no dedicated retry endpoint. Both "retry failed" and "run one provider" are just `POST /api/runs` with the appropriate `providers` array and `triggeredBy: 'retry' | 'single'`. One mechanism, three use-cases.

### Shared types (add to `packages/shared/src`)

```ts
export type RunStatus = 'pending' | 'running' | 'complete';
export type JobState  = 'created' | 'active' | 'retry' | 'completed' | 'failed' | 'cancelled';

export type RunSummary = {
  id: number;
  triggeredBy: string;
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

## Frontend changes

### Page structure

```
┌─────────────────────────────────────────────────────────┐
│  ┌──────────┐  ┌────────────────────────────────────┐   │
│  │ Sidebar  │  │  Page content                      │   │
│  │          │  │                                    │   │
│  │ Balances │  │  Renders based on route:           │   │
│  │ Runs     │  │   /         → BalancesPage         │   │
│  │          │  │   /runs     → RunsListPage         │   │
│  │ ─────    │  │   /runs/:id → RunDetailPage        │   │
│  │ ☀/🌙     │  │                                    │   │
│  └──────────┘  └────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────┘
```

### New dependency

`react-router` — routing only.

### New files

- `frontend/src/components/Sidebar.tsx` — links + active highlighting + theme toggle moved here.
- `frontend/src/components/Layout.tsx` — wraps sidebar + `<Outlet />`.
- `frontend/src/pages/RunsListPage.tsx`
  - Header: `New Run` button (runs all 8) + dropdown "Run a single provider…".
  - Card list of recent runs: status badge, started, duration, succeeded/total, progress bar for active runs.
  - Click row → navigate to detail.
- `frontend/src/pages/RunDetailPage.tsx`
  - Top: status badge, started, duration, succeeded/total, `Retry all failed` button (visible if any failures).
  - List of 1–8 jobs: provider, state badge, duration, retry count, expandable error, per-row `Retry` button.
- `frontend/src/components/StatusBadge.tsx` — colored pill for run/job states.
- `frontend/src/hooks/useRuns.ts` — `useRunsList()`, `useRun(id)`, `useStartRun()` (mutation that POSTs and navigates to the new run).

### Modified files

- `App.tsx` — wrap with `<BrowserRouter>` + routes.
- `pages/MainView.tsx` → renamed to `pages/BalancesPage.tsx`. **The existing Refresh button is removed** — the action moves to the Runs page. Keep the timestamp and stale banner. Auto-refetches on window focus (TanStack default), so navigating back from a run shows fresh balances.
- Delete `components/RefreshButton.tsx` and `hooks/useScrape.ts`.

### Polling strategy (TanStack Query `refetchInterval`)

| Surface | Interval when running | Interval when idle |
|---|---|---|
| RunsList | 2s if any listed run has `status='running'` | 15s |
| RunDetail | 1s | stops polling once `status='complete'` |
| Balances | refetchOnWindowFocus only | refetchOnWindowFocus only |

### Trigger flow

1. Click "New Run" → `useStartRun` mutation → `POST /api/runs` → on success, navigate to `/runs/:id`.
2. Detail page mounts, polls every 1s.
3. As jobs flip `created → active → completed/failed`, badges update live.
4. When `pending = 0`, polling stops; success/failure summary remains.
5. User clicks `Retry failed` (creates a new run with the failed providers, `triggeredBy='retry'`) or navigates to Balances.

### 409 handling

If `POST /api/runs` returns `409`, the mutation surface (RunsListPage trigger or RunDetailPage retry button) shows a toast: "A run is already in progress" with a link to the in-progress run.

## Failure handling & edge cases

### Per-job failures

```ts
boss.work('scrape-provider', {
  teamSize: 3,
  retryLimit: 1,
  retryBackoff: true,
  retryDelay: 30,
  expireInSeconds: 600,
}, scrapeProviderHandler);
```

A scraper throws → pg-boss writes `state=retry` → schedules retry in ~30s → if retry throws → `state=failed` (final). Error message captured from the exception, stored in `output->>'message'`. Frontend renders it in the job row.

### Server crashes mid-run

pg-boss re-issues any job stuck in `active` longer than `expireInSeconds` (10 min). Worst case: a job completed successfully but the worker died before pg-boss could mark it complete → it gets re-issued and runs twice. Acceptable here — `insertBalances` just appends rows, so duplicate latest-balance ingests are harmless.

### Concurrent runs

Two runs at the same time can collide (Blink phone, shared `.playwright-profiles/` directories). Mitigation: `POST /api/runs` rejects with `409 Conflict` if any existing run is incomplete (`pending > 0`). Frontend catches the 409 and shows a toast linking to the active run. Simple, prevents the foot-gun, almost never hit in single-user use.

### Bootstrap

- First `boss.start()` after install creates the `pgboss.*` schema (idempotent).
- DB migration for `runs` table: append `CREATE TABLE IF NOT EXISTS runs (...)` to `db/init.sql`. The existing DB volume already exists, so `init.sql` won't re-run automatically — the implementation plan includes a one-off `psql` command to apply the new statement.

### Graceful shutdown

SIGTERM handler awaits `boss.stop({ graceful: true, timeout: 30000 })` — lets in-flight handlers finish for up to 30s, then forces. Prevents stranded `active` jobs.

### Stale runs

A run whose jobs all expired (e.g. server down >10 min) shows `pending > 0` until the worker restarts and pg-boss re-issues the jobs. Acceptable; once the worker is back, they get processed and the run completes.

### Cleanup of orphaned `runs` rows

After 30 days, jobs are archived. After 40 days, the daily `cleanup-old-runs` cron deletes `runs` rows older than 40 days. The 10-day gap means dashboard history matches what's in `pgboss.archive`.

## Out of scope

- **Job cancellation** — pg-boss supports it, but cancelling mid-OTP would leave a stranded Chromium window with leftover state in `.playwright-profiles/`. Defer.
- **Per-scraper retry policies** (e.g. no auto-retry for OTP-driven scrapers) — start with the uniform `retryLimit: 1`. Refine when real failure patterns emerge.
- **Cron-scheduled runs** — `boss.schedule` is available; we'll wire up the monthly/daily auto-refresh in a separate spec once this lands.
- **Multi-process worker split** — pg-boss already decouples; single-process is the right starting point.
- **Per-job logs / browser screenshots on failure** — only the error message is captured. Adding rich failure artifacts is a future enhancement.
