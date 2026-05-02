# Dashboard main view — design

**Status:** Approved 2026-05-03. Implementation pending.

## Goal

A single page that lists every provider where you have money, sorted by amount, plus a total at the top. Read-only — pulls from a new `balances` table populated by the existing scrapers. Reachable only over your Tailscale tailnet, via the same host that runs the webhook.

This is the smallest end-to-end slice that gives you a "current situation, at a glance" view. Refresh-from-UI, history charts, per-account drill-down, and trend deltas are explicitly deferred.

## Architecture: pnpm + Turborepo monorepo

The project converts to a monorepo with three packages. All current code under `src/` moves to `packages/backend/src/`.

```
finances-automation/
├── package.json              ← root workspace; only dev deps (turbo, etc.)
├── pnpm-workspace.yaml       ← lists "packages/*"
├── turbo.json                ← pipelines: dev, build, typecheck, test
├── tsconfig.base.json        ← shared TS config
├── docker-compose.yml        ← stays at root
├── db/init.sql
├── packages/
│   ├── shared/               ← @finances/shared
│   │   └── src/
│   │       ├── index.ts
│   │       ├── balances.ts   ← BalancesResponse, ProviderSummary
│   │       └── scrape.ts     ← ScrapeResult, AccountBalance (moved from src/scrapers/types.ts)
│   ├── backend/              ← @finances/backend (existing code)
│   │   └── src/
│   │       ├── cli.ts
│   │       ├── env.ts
│   │       ├── lib/          db.ts, otp.ts
│   │       ├── server/       index.ts (Hono), schema.ts
│   │       └── scrapers/     all current scrapers
│   └── frontend/             ← @finances/frontend (new)
│       └── src/
│           ├── main.tsx
│           ├── App.tsx
│           ├── lib/api.ts
│           ├── hooks/useBalances.ts
│           ├── pages/MainView.tsx
│           └── components/...
└── docs/                     ← stays at root
```

### Build / dev / use commands

- **`pnpm dev`** (development) — Turbo runs backend's webhook server (`tsx watch`) + frontend's Vite dev server in parallel. Vite proxies `/api/*` to `http://localhost:8080`. Hot reload on the frontend.
- **`pnpm build`** — typechecks everything, builds frontend to `packages/frontend/dist`.
- **`pnpm scrape [name]`** — existing CLI, runs scrapers, inserts into `balances`.
- **`pnpm test`** — vitest across packages.
- **Day-to-day usage:** `pnpm build` once, then run the backend with `pnpm --filter backend run server`. Hono serves the built frontend's static files at `/`, the API at `/api/*`. One process, one port (8080), one Tailscale URL.

## Data model: the `balances` table

Added to `db/init.sql` alongside the existing `sms_messages` table. Append-only — every scrape run inserts new rows; we never UPDATE or DELETE.

```sql
CREATE TABLE balances (
  id              BIGSERIAL PRIMARY KEY,
  source          TEXT NOT NULL,                  -- "Hapoalim", "Exodus", ...
  account_number  TEXT NOT NULL,                  -- "12-634-588364", "BTC (0.0226)", ...
  balance         NUMERIC(14, 2) NOT NULL,
  currency        TEXT NOT NULL,                  -- "ILS" for v1; reserved for future multi-currency
  scraped_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_balances_source_scraped ON balances (source, scraped_at DESC);
```

**Why append-only:** keeps the path to "C: hybrid + trends" trivial — when we want history charts, the data is already there.

**Where inserts happen:** `packages/backend/src/cli.ts` gets a small change. After each `scraper.run()` succeeds, the CLI inserts one row per account into `balances`. The scraper code itself doesn't change.

## Backend API

One endpoint serves the main view:

```
GET /api/balances
```

Returns:

```ts
type BalancesResponse = {
  providers: ProviderSummary[];   // sorted by balance desc
  total: number;                  // sum of provider.balance
  currency: 'ILS';
  asOf: string;                   // ISO 8601 — OLDEST scrapedAt across providers
};

type ProviderSummary = {
  source: string;          // "Hapoalim"
  balance: number;         // sum of accounts for this source, in ILS
  currency: 'ILS';
  scrapedAt: string;       // ISO 8601, most recent scrape for THIS source
  accountCount: number;    // 1 for most providers, 3 for Exodus
};
```

`asOf` is the conservative timestamp — *the data is at least this old*. If Hapoalim was scraped 2h ago and Migdal 5min ago, `asOf` is 2h ago. The frontend uses it for the stale-data warning.

### Implementation

Single SQL query. Inner DISTINCT-ON gets the latest row per `(source, account_number)`; outer aggregates per source:

```sql
SELECT source, currency,
       MAX(scraped_at) AS scraped_at,
       SUM(balance) AS balance,
       COUNT(*) AS account_count
FROM (
  SELECT DISTINCT ON (source, account_number) *
  FROM balances
  ORDER BY source, account_number, scraped_at DESC
) latest_per_account
GROUP BY source, currency
ORDER BY balance DESC;
```

Hono handler in `packages/backend/src/server/index.ts` adds `GET /api/balances` next to the existing `POST /sms`, `POST /blink-balance`, etc.

The shared `BalancesResponse` type lives in `@finances/shared` and is imported by both the backend (return type) and the frontend (axios response type).

## Frontend

### Stack

- **Vite + React 19 + TypeScript** — standard.
- **TanStack Query (React Query)** — data fetching, caching, retry, refetch-on-focus. Future-proofs for more endpoints.
- **axios** — HTTP client. `baseURL: '/api'`. Single instance in `lib/api.ts`.
- **Tailwind CSS** — styling. Kept simple (no UI component library); custom components built from utility classes.

### Module layout

```
packages/frontend/src/
├── main.tsx              ← createRoot + QueryClientProvider
├── App.tsx               ← page composition (just MainView for v1)
├── lib/
│   └── api.ts            ← axios instance, baseURL '/api'
├── hooks/
│   └── useBalances.ts    ← useQuery(['balances'], () => api.get<BalancesResponse>('/balances'))
├── pages/
│   └── MainView.tsx      ← composes the page
└── components/
    ├── TotalCard.tsx     ← top "NET WORTH" hero
    ├── StaleBanner.tsx   ← amber warning when asOf > 24h old
    ├── ProviderGrid.tsx  ← responsive grid container
    ├── ProviderCard.tsx  ← single source card
    └── Skeleton.tsx      ← loading-state placeholder cards
```

### UI states (single matrix)

| State | Trigger | Render |
|---|---|---|
| **Loading** | `isLoading` (initial fetch) | Skeleton cards in the grid layout, total card empty |
| **Success** | `data` resolved | Total card + provider grid; stale banner if `asOf > 24h` |
| **Error** | `isError` | Single error card replacing the grid + a Retry button (`refetch`) |
| **Empty** | `data.providers.length === 0` | Total = ₪0 hero, body text: *"No balances yet. Run `pnpm scrape` from the project root to populate."* |

### Layout (Option A — provider cards)

```
┌─────────────────────────────────────────────────┐
│  Finances                       Last: 2h ago    │  ← header
├─────────────────────────────────────────────────┤
│                                                  │
│         NET WORTH                                │
│         ₪545,432                                 │  ← TotalCard (hero)
│                                                  │
├─────────────────────────────────────────────────┤
│  ⚠ Data is 26 hours old — run a scrape …      │  ← StaleBanner (conditional)
├─────────────────────────────────────────────────┤
│  ┌──────────────┐ ┌──────────────┐              │
│  │ Migdal       │ │ Leumi        │              │
│  │ ₪214,753     │ │ ₪69,186      │              │  ← ProviderGrid:
│  │ 2h ago       │ │ 2h ago       │              │     2 cols ≥768px
│  └──────────────┘ └──────────────┘              │     1 col mobile
│  ┌──────────────┐ ┌──────────────┐              │
│  │ Menora       │ │ Blink        │              │
│  │ ₪68,520      │ │ ₪65,000      │              │
│  └──────────────┘ └──────────────┘              │
│  ┌──────────────┐                                │
│  │ Exodus       │                                │
│  │ ₪30,548  •3  │ ← multi-account count badge    │
│  └──────────────┘                                │
└─────────────────────────────────────────────────┘
```

### Visual rules

- **Theme:** dark by default (no light toggle for v1).
- **Grid:** `grid-template-columns: repeat(auto-fill, minmax(240px, 1fr))`. 2 cols on a typical desktop, 1 col on mobile, scales naturally.
- **Number formatting:** `Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 })` — yields `‏₪545,432‏` (no decimals on the dashboard).
- **"X ago" label:** human-relative via `Intl.RelativeTimeFormat`. Recompute every minute on a `setInterval` so a card on screen for 30 minutes doesn't keep showing "5 minutes ago".
- **Multi-account badge:** small dot + count (`• 3`), only when `accountCount > 1`.
- **Stale banner threshold:** 24 hours.

## What's NOT in this slice (intentional)

| Deferred | Resumes when |
|---|---|
| Refresh button (trigger scrape from UI) | After read-only feels reliable |
| History / trend charts | When ≥ 2 weeks of `balances` rows accumulated |
| Per-account drill-down | When collapsed totals start hiding signal |
| Multi-currency native display | If you ever want a non-ILS-converted view |
| Light theme toggle | When you actually want to switch |
| Per-card delta ("+₪320 since last week") | Needs accumulated history first |
| Auth beyond tailnet | If you ever expose publicly |
| PWA install / mobile-specific gestures | When you pin to a home screen |
| Manual balance entry / corrections | When a scraper bug forces a workaround |

The schema is append-only and the API is structured so each of these is additive — no rewrites required.

## Manual setup (one-time)

For someone cloning this repo on a new machine:

1. Existing setup (Docker, Tailscale, phone forwarder) per `README.md`.
2. **Install pnpm** if missing: `npm i -g pnpm`.
3. `pnpm install` at the repo root.
4. `pnpm build` to produce `packages/frontend/dist`.
5. `pnpm --filter backend run scrape` once to populate `balances`.
6. Start the backend; visit `https://avi-latitude-7430.tailee216e.ts.net/`.

The Tailscale serve config already routes `https://<machine>.<tailnet>/` → `localhost:8080`. The dashboard appears at `/` since the backend serves both static frontend and `/api/*`.
