# Dashboard main view — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a read-only Tailscale-only dashboard at `https://<machine>.<tailnet>/` showing total net worth and per-provider balance cards, sourced from a new `balances` table populated by the existing scrapers.

**Architecture:** Convert the project to a pnpm + Turborepo monorepo with three packages: `@finances/shared` (types), `@finances/backend` (the existing TS code), `@finances/frontend` (new React app). Backend gains a `GET /api/balances` route and serves the built frontend's static files at `/`. Database schema gains an append-only `balances` table.

**Tech Stack:** Existing — TypeScript, Hono, pg, Postgres, vitest. New — pnpm workspaces, Turborepo, React 19, Vite, TanStack Query, axios, Tailwind CSS.

**Spec:** `docs/superpowers/specs/2026-05-03-dashboard-main-view-design.md`

---

## File structure (after this plan)

```
finances-automation/
├── package.json                          ← workspace root
├── pnpm-workspace.yaml                   ← lists "packages/*"
├── turbo.json                            ← pipelines
├── tsconfig.base.json                    ← shared TS config
├── docker-compose.yml                    ← unchanged
├── db/init.sql                           ← + balances table
├── README.md                             ← unchanged for now
├── packages/
│   ├── shared/
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── src/
│   │       ├── index.ts                  ← re-exports
│   │       ├── scrape.ts                 ← AccountBalance, ScrapeResult, Scraper (moved)
│   │       └── balances.ts               ← ProviderSummary, BalancesResponse (new)
│   ├── backend/
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   ├── vitest.config.ts
│   │   └── src/                          ← all current src/ moves here
│   │       ├── cli.ts                    ← + balances insertion
│   │       ├── env.ts
│   │       ├── lib/db.ts
│   │       ├── lib/otp.ts
│   │       ├── lib/otp.test.ts
│   │       ├── lib/balances.ts           ← NEW: insertBalances, queryLatestBalances
│   │       ├── lib/balances.test.ts      ← NEW
│   │       ├── server/index.ts           ← + GET /api/balances + serveStatic
│   │       ├── server/schema.ts
│   │       ├── server/schema.test.ts
│   │       └── scrapers/                 ← all current scrapers (types.ts deleted)
│   └── frontend/
│       ├── package.json
│       ├── tsconfig.json
│       ├── vite.config.ts
│       ├── postcss.config.js
│       ├── tailwind.config.js
│       ├── index.html
│       └── src/
│           ├── main.tsx
│           ├── App.tsx
│           ├── index.css                 ← Tailwind directives
│           ├── lib/api.ts
│           ├── hooks/useBalances.ts
│           ├── lib/format.ts             ← currency + relative-time formatting
│           ├── pages/MainView.tsx
│           └── components/
│               ├── TotalCard.tsx
│               ├── StaleBanner.tsx
│               ├── ProviderGrid.tsx
│               ├── ProviderCard.tsx
│               └── Skeleton.tsx
```

---

## Task 1: Monorepo bootstrap (no code movement yet)

**Files:**
- Create: `pnpm-workspace.yaml`
- Create: `turbo.json`
- Create: `tsconfig.base.json`
- Create: `packages/shared/package.json`
- Create: `packages/shared/tsconfig.json`
- Create: `packages/shared/src/index.ts`
- Create: `packages/backend/package.json`
- Create: `packages/backend/tsconfig.json`
- Create: `packages/frontend/package.json` (placeholder)
- Modify: `package.json` (root: convert to workspace root)

- [ ] **Step 1: Install pnpm globally if missing**

```bash
which pnpm || npm i -g pnpm
pnpm --version
```

Expected: prints `9.x.x` or higher.

- [ ] **Step 2: Create `pnpm-workspace.yaml`**

```yaml
packages:
  - "packages/*"
```

- [ ] **Step 3: Create `turbo.json`**

```json
{
  "$schema": "https://turbo.build/schema.json",
  "tasks": {
    "build": {
      "dependsOn": ["^build"],
      "outputs": ["dist/**"]
    },
    "dev": {
      "cache": false,
      "persistent": true
    },
    "test": {
      "dependsOn": ["^build"],
      "cache": false
    },
    "typecheck": {
      "dependsOn": ["^build"],
      "cache": false
    }
  }
}
```

- [ ] **Step 4: Create `tsconfig.base.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "lib": ["ES2022", "DOM"],
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "resolveJsonModule": true,
    "sourceMap": true,
    "forceConsistentCasingInFileNames": true,
    "declaration": true
  }
}
```

- [ ] **Step 5: Replace root `package.json`**

Read current `package.json` for reference, then write:

```json
{
  "name": "finances-automation",
  "version": "0.1.0",
  "private": true,
  "description": "Automate monthly balance updates from Israeli financial sources",
  "scripts": {
    "build": "turbo run build",
    "dev": "turbo run dev",
    "test": "turbo run test",
    "typecheck": "turbo run typecheck",
    "scrape": "pnpm --filter @finances/backend run scrape",
    "server": "pnpm --filter @finances/backend run server"
  },
  "devDependencies": {
    "turbo": "^2.0.0",
    "typescript": "^5.6.0"
  },
  "packageManager": "pnpm@9.0.0"
}
```

- [ ] **Step 6: Create `packages/shared/package.json`**

```json
{
  "name": "@finances/shared",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "main": "./src/index.ts",
  "types": "./src/index.ts",
  "exports": {
    ".": "./src/index.ts"
  },
  "scripts": {
    "typecheck": "tsc --noEmit"
  }
}
```

- [ ] **Step 7: Create `packages/shared/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "rootDir": "src",
    "outDir": "dist"
  },
  "include": ["src/**/*"]
}
```

- [ ] **Step 8: Create `packages/shared/src/index.ts`**

```ts
export {};
```

(Placeholder. Real exports come in Task 3.)

- [ ] **Step 9: Create `packages/backend/package.json`** — placeholder, real deps come in Task 2

```json
{
  "name": "@finances/backend",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "typecheck": "tsc --noEmit",
    "test": "vitest run"
  }
}
```

- [ ] **Step 10: Create `packages/backend/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "outDir": "dist",
    "rootDir": "src"
  },
  "include": ["src/**/*"]
}
```

- [ ] **Step 11: Create `packages/frontend/package.json`** — placeholder, real deps come in Task 7

```json
{
  "name": "@finances/frontend",
  "version": "0.1.0",
  "private": true,
  "type": "module"
}
```

- [ ] **Step 12: Install (creates pnpm-lock.yaml + node_modules)**

```bash
pnpm install
```

Expected: success, no errors. New file `pnpm-lock.yaml` created. `package-lock.json` should be removed (no longer used) — `rm package-lock.json node_modules -rf` first if pnpm complains.

- [ ] **Step 13: Verify Turbo can list tasks**

```bash
pnpm exec turbo run typecheck --dry
```

Expected: lists 0 packages with `typecheck` (since shared/backend tsconfigs reference src that doesn't exist yet — that's fine for dry run). No fatal error.

- [ ] **Step 14: Commit**

```bash
git rm package-lock.json
git add -A
git -c user.email=avi@local -c user.name=Avi commit -m "chore: bootstrap pnpm + turborepo monorepo"
```

---

## Task 2: Migrate backend code into the monorepo

**Files:**
- Move: `src/*` → `packages/backend/src/*`
- Move: `vitest.config.ts` → `packages/backend/vitest.config.ts`
- Move: `tsconfig.json` content into `packages/backend/tsconfig.json` (replace placeholder)
- Modify: `packages/backend/package.json` (add deps + scripts)

- [ ] **Step 1: Move source files**

```bash
mkdir -p packages/backend
git mv src packages/backend/src
git mv vitest.config.ts packages/backend/vitest.config.ts
git rm tsconfig.json
```

- [ ] **Step 2: Replace `packages/backend/tsconfig.json`** (write over the placeholder from Task 1)

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "outDir": "dist",
    "rootDir": "src"
  },
  "include": ["src/**/*"]
}
```

- [ ] **Step 3: Replace `packages/backend/package.json`**

```json
{
  "name": "@finances/backend",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "build": "tsc",
    "dev": "tsx watch src/server/index.ts",
    "server": "tsx src/server/index.ts",
    "scrape": "tsx src/cli.ts",
    "typecheck": "tsc --noEmit",
    "test": "vitest run"
  },
  "dependencies": {
    "@finances/shared": "workspace:*",
    "@hono/node-server": "^2.0.0",
    "dotenv": "^16.4.5",
    "hono": "^4.12.15",
    "israeli-bank-scrapers": "^6.7.4",
    "pg": "^8.20.0",
    "playwright": "^1.59.1"
  },
  "devDependencies": {
    "@types/node": "^22.10.0",
    "@types/pg": "^8.20.0",
    "tsx": "^4.19.0",
    "typescript": "^5.6.0",
    "vitest": "^4.1.5"
  }
}
```

- [ ] **Step 4: Remove root-level deps that moved**

Edit root `package.json`. Confirm it now only has:
```json
{
  "devDependencies": {
    "turbo": "^2.0.0",
    "typescript": "^5.6.0"
  }
}
```

- [ ] **Step 5: Reinstall**

```bash
rm -rf node_modules
pnpm install
```

Expected: clean install. Backend's deps installed at `packages/backend/node_modules/`.

- [ ] **Step 6: Update relative imports if any broke**

The TS files use relative imports (`'./env.js'`, `'../lib/db.js'`) — those still work because the relative tree shape is unchanged. Verify by running typecheck:

```bash
pnpm typecheck
```

Expected: no TS errors.

- [ ] **Step 7: Run tests**

```bash
pnpm test
```

Expected: 14 tests pass (extractOtp + parseSmsRequest tests, same as before).

- [ ] **Step 8: Smoke-test the CLI**

```bash
pnpm scrape exodus
```

Expected: scraper still runs and prints crypto balances (assuming Exodus' RPCs are up).

- [ ] **Step 9: Smoke-test the webhook server starts**

In one terminal:
```bash
pnpm server
```
Expected: `webhook listening on http://0.0.0.0:8080`. `Ctrl-C` after confirming.

- [ ] **Step 10: Commit**

```bash
git add -A
git -c user.email=avi@local -c user.name=Avi commit -m "chore: move backend code to packages/backend"
```

---

## Task 3: Extract shared types package

**Files:**
- Create: `packages/shared/src/scrape.ts` (content from `packages/backend/src/scrapers/types.ts`)
- Create: `packages/shared/src/balances.ts` (new types)
- Modify: `packages/shared/src/index.ts` (re-export both)
- Modify: `packages/backend/src/scrapers/*.ts` (import from `@finances/shared` instead of `./types.js`)
- Delete: `packages/backend/src/scrapers/types.ts`

- [ ] **Step 1: Create `packages/shared/src/scrape.ts`** — copy content from existing `packages/backend/src/scrapers/types.ts`

```ts
export type AccountBalance = {
  accountNumber: string;
  balance: number;
  currency: string;
};

export type ScrapeResult = {
  source: string;
  accounts: AccountBalance[];
};

export type Scraper = {
  name: string;
  run: () => Promise<ScrapeResult>;
};
```

- [ ] **Step 2: Create `packages/shared/src/balances.ts`** — new types for the dashboard API

```ts
export type ProviderSummary = {
  source: string;
  balance: number;
  currency: 'ILS';
  scrapedAt: string;
  accountCount: number;
};

export type BalancesResponse = {
  providers: ProviderSummary[];
  total: number;
  currency: 'ILS';
  asOf: string;
};
```

- [ ] **Step 3: Replace `packages/shared/src/index.ts`**

```ts
export type { AccountBalance, ScrapeResult, Scraper } from './scrape.js';
export type { ProviderSummary, BalancesResponse } from './balances.js';
```

- [ ] **Step 4: Update each scraper file's import**

For each of these files: `packages/backend/src/scrapers/btb.ts`, `blink.ts`, `exodus.ts`, `hapoalim.ts`, `leumi.ts`, `meitav.ts`, `menora.ts`, `migdal.ts`:

Change:
```ts
import type { Scraper } from './types.js';
```
to:
```ts
import type { Scraper } from '@finances/shared';
```

- [ ] **Step 5: Update `packages/backend/src/cli.ts`**

Change:
```ts
import type { Scraper } from './scrapers/types.js';
```
to:
```ts
import type { Scraper } from '@finances/shared';
```

- [ ] **Step 6: Delete the old types file**

```bash
git rm packages/backend/src/scrapers/types.ts
```

- [ ] **Step 7: Typecheck & test**

```bash
pnpm typecheck
pnpm test
```

Expected: clean. 14 tests pass.

- [ ] **Step 8: Commit**

```bash
git add -A
git -c user.email=avi@local -c user.name=Avi commit -m "refactor: extract shared types into @finances/shared"
```

---

## Task 4: Add `balances` table

**Files:**
- Modify: `db/init.sql` (append the table definition)

- [ ] **Step 1: Append to `db/init.sql`**

```sql

CREATE TABLE balances (
  id              BIGSERIAL PRIMARY KEY,
  source          TEXT NOT NULL,
  account_number  TEXT NOT NULL,
  balance         NUMERIC(14, 2) NOT NULL,
  currency        TEXT NOT NULL,
  scraped_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_balances_source_scraped ON balances (source, scraped_at DESC);
```

- [ ] **Step 2: Reset the database volume so the new schema is applied**

```bash
docker compose down -v
docker compose up -d
sleep 8
docker compose ps
```

Expected: `db` shows `healthy`.

- [ ] **Step 3: Verify the new table exists**

```bash
docker compose exec -T db psql -U finances -d finances -c "\d balances"
```

Expected: prints the table with 6 columns + the `idx_balances_source_scraped` index.

- [ ] **Step 4: Commit**

```bash
git add db/init.sql
git -c user.email=avi@local -c user.name=Avi commit -m "feat(db): add balances table for dashboard"
```

---

## Task 5: Backend balances helpers (TDD)

**Files:**
- Create: `packages/backend/src/lib/balances.ts`
- Create: `packages/backend/src/lib/balances.test.ts`

We add two helpers: `insertBalances` (used by CLI to write rows) and `queryLatestBalances` (used by the API to read).

- [ ] **Step 1: Write failing tests**

Create `packages/backend/src/lib/balances.test.ts`:

```ts
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closePool, getPool } from './db.js';
import { insertBalances, queryLatestBalances } from './balances.js';

describe('balances', () => {
  beforeEach(async () => {
    const pool = getPool();
    await pool.query('TRUNCATE balances');
  });

  afterEach(async () => {
    await closePool();
  });

  it('insertBalances writes one row per account', async () => {
    await insertBalances({
      source: 'Hapoalim',
      accounts: [
        { accountNumber: '12-634', balance: 5306.03, currency: 'ILS' },
        { accountNumber: '12-635', balance: 100.00, currency: 'ILS' },
      ],
    });
    const pool = getPool();
    const { rows } = await pool.query('SELECT source, account_number, balance FROM balances ORDER BY account_number');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ source: 'Hapoalim', account_number: '12-634' });
    expect(parseFloat(rows[0].balance)).toBe(5306.03);
  });

  it('queryLatestBalances aggregates accounts per source', async () => {
    // Two scrapes for Exodus (3 accounts each); only the latest counts
    const oldDate = new Date('2026-01-01T00:00:00Z').toISOString();
    const pool = getPool();
    await pool.query(
      `INSERT INTO balances (source, account_number, balance, currency, scraped_at) VALUES
         ('Exodus', 'BTC', 1000, 'ILS', $1),
         ('Exodus', 'ETH', 2000, 'ILS', $1),
         ('Exodus', 'USDT', 3000, 'ILS', $1)`,
      [oldDate],
    );
    await insertBalances({
      source: 'Exodus',
      accounts: [
        { accountNumber: 'BTC', balance: 5000, currency: 'ILS' },
        { accountNumber: 'ETH', balance: 8000, currency: 'ILS' },
        { accountNumber: 'USDT', balance: 16000, currency: 'ILS' },
      ],
    });
    await insertBalances({
      source: 'Hapoalim',
      accounts: [{ accountNumber: '12-634', balance: 5300, currency: 'ILS' }],
    });

    const result = await queryLatestBalances();
    expect(result.providers).toHaveLength(2);

    const exodus = result.providers.find((p) => p.source === 'Exodus');
    expect(exodus?.balance).toBe(29000); // 5000 + 8000 + 16000
    expect(exodus?.accountCount).toBe(3);

    const hapoalim = result.providers.find((p) => p.source === 'Hapoalim');
    expect(hapoalim?.balance).toBe(5300);
    expect(hapoalim?.accountCount).toBe(1);

    expect(result.total).toBe(34300);
    expect(result.providers[0].source).toBe('Exodus'); // sorted by balance desc
    expect(result.currency).toBe('ILS');
  });

  it('queryLatestBalances returns empty result when no rows', async () => {
    const result = await queryLatestBalances();
    expect(result.providers).toEqual([]);
    expect(result.total).toBe(0);
    expect(result.asOf).toBe(new Date(0).toISOString());
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
pnpm --filter @finances/backend test balances
```

Expected: FAIL — `Cannot find module './balances.js'`.

- [ ] **Step 3: Implement `packages/backend/src/lib/balances.ts`**

```ts
import type { BalancesResponse, ScrapeResult } from '@finances/shared';
import { getPool } from './db.js';

export async function insertBalances(result: ScrapeResult): Promise<void> {
  if (result.accounts.length === 0) return;
  const pool = getPool();
  const values: string[] = [];
  const params: unknown[] = [];
  for (const acc of result.accounts) {
    const i = params.length;
    values.push(`($${i + 1}, $${i + 2}, $${i + 3}, $${i + 4})`);
    params.push(result.source, acc.accountNumber, acc.balance, acc.currency);
  }
  await pool.query(
    `INSERT INTO balances (source, account_number, balance, currency)
     VALUES ${values.join(', ')}`,
    params,
  );
}

type LatestRow = {
  source: string;
  currency: string;
  scraped_at: Date;
  balance: string;
  account_count: string;
};

export async function queryLatestBalances(): Promise<BalancesResponse> {
  const pool = getPool();
  const { rows } = await pool.query<LatestRow>(
    `SELECT source, currency,
            MAX(scraped_at) AS scraped_at,
            SUM(balance) AS balance,
            COUNT(*) AS account_count
     FROM (
       SELECT DISTINCT ON (source, account_number) *
       FROM balances
       ORDER BY source, account_number, scraped_at DESC
     ) latest_per_account
     GROUP BY source, currency
     ORDER BY balance DESC`,
  );

  const providers = rows.map((r) => ({
    source: r.source,
    balance: parseFloat(r.balance),
    currency: 'ILS' as const,
    scrapedAt: r.scraped_at.toISOString(),
    accountCount: parseInt(r.account_count, 10),
  }));

  const total = providers.reduce((sum, p) => sum + p.balance, 0);
  const asOf =
    providers.length === 0
      ? new Date(0).toISOString()
      : providers
          .map((p) => p.scrapedAt)
          .sort()[0]!; // oldest = lexicographically smallest ISO 8601 string

  return { providers, total, currency: 'ILS', asOf };
}
```

- [ ] **Step 4: Run tests**

```bash
pnpm --filter @finances/backend test balances
```

Expected: 3 tests pass.

- [ ] **Step 5: Run full test suite**

```bash
pnpm test
```

Expected: all tests pass (was 14, now 17).

- [ ] **Step 6: Commit**

```bash
git add -A
git -c user.email=avi@local -c user.name=Avi commit -m "feat(backend): add balances helpers (insert + queryLatest)"
```

---

## Task 6: CLI inserts balances after each scraper run

**Files:**
- Modify: `packages/backend/src/cli.ts`

- [ ] **Step 1: Read current cli.ts**

Confirm the loop structure:
```ts
for (const scraper of scrapers) {
  console.log(`\n=== ${scraper.name} ===`);
  try {
    const result = await scraper.run();
    for (const account of result.accounts) {
      console.log(`  ${account.accountNumber}: ${formatter.format(account.balance)}`);
    }
  } catch (error) {
    console.error(`  FAILED: ${error instanceof Error ? error.message : error}`);
  }
}
```

- [ ] **Step 2: Modify cli.ts to insert after success**

Add the import at the top with the other imports:
```ts
import { closePool } from './lib/db.js';
import { insertBalances } from './lib/balances.js';
```

Replace the loop body so each successful scrape inserts:
```ts
for (const scraper of scrapers) {
  console.log(`\n=== ${scraper.name} ===`);
  try {
    const result = await scraper.run();
    for (const account of result.accounts) {
      console.log(`  ${account.accountNumber}: ${formatter.format(account.balance)}`);
    }
    await insertBalances(result);
  } catch (error) {
    console.error(`  FAILED: ${error instanceof Error ? error.message : error}`);
  }
}

await closePool();
```

- [ ] **Step 3: Smoke-test with a single scraper**

```bash
pnpm scrape exodus
```

Expected: scraper runs, prints balances, exits cleanly (the `closePool` lets node exit).

- [ ] **Step 4: Verify rows landed in the DB**

```bash
docker compose exec -T db psql -U finances -d finances \
  -c "SELECT source, account_number, balance, scraped_at FROM balances ORDER BY id DESC LIMIT 5"
```

Expected: 3 fresh rows for Exodus (BTC/ETH/USDT) with current timestamp.

- [ ] **Step 5: Typecheck**

```bash
pnpm typecheck
```

Expected: clean.

- [ ] **Step 6: Commit**

```bash
git add packages/backend/src/cli.ts
git -c user.email=avi@local -c user.name=Avi commit -m "feat(cli): write balances to DB after each successful scrape"
```

---

## Task 7: Backend `GET /api/balances` route

**Files:**
- Modify: `packages/backend/src/server/index.ts`

- [ ] **Step 1: Add the route**

In `packages/backend/src/server/index.ts`, add the import:
```ts
import { queryLatestBalances } from '../lib/balances.js';
```

And add the new route handler right before the `app.get('/health', ...)` line:
```ts
app.get('/api/balances', async (c) => {
  const result = await queryLatestBalances();
  return c.json(result);
});
```

- [ ] **Step 2: Restart the server**

```bash
fuser -k 8080/tcp 2>/dev/null
sleep 2
pnpm server > /tmp/finances-server.log 2>&1 &
sleep 3
tail -3 /tmp/finances-server.log
```

Expected: `webhook listening on http://0.0.0.0:8080`.

- [ ] **Step 3: Curl the new endpoint**

```bash
curl -s http://127.0.0.1:8080/api/balances | jq
```

Expected: JSON like:
```json
{
  "providers": [{"source": "Exodus", "balance": ..., "currency": "ILS", "scrapedAt": "...", "accountCount": 3}],
  "total": ...,
  "currency": "ILS",
  "asOf": "..."
}
```

- [ ] **Step 4: Stop the dev server**

```bash
fuser -k 8080/tcp
```

- [ ] **Step 5: Typecheck**

```bash
pnpm typecheck
```

Expected: clean.

- [ ] **Step 6: Commit**

```bash
git add packages/backend/src/server/index.ts
git -c user.email=avi@local -c user.name=Avi commit -m "feat(backend): add GET /api/balances route"
```

---

## Task 8: Frontend bootstrap (Vite + React + Tailwind + RQ + axios)

**Files:**
- Create: `packages/frontend/package.json` (replace placeholder)
- Create: `packages/frontend/tsconfig.json`
- Create: `packages/frontend/vite.config.ts`
- Create: `packages/frontend/postcss.config.js`
- Create: `packages/frontend/tailwind.config.js`
- Create: `packages/frontend/index.html`
- Create: `packages/frontend/src/main.tsx`
- Create: `packages/frontend/src/App.tsx` (placeholder)
- Create: `packages/frontend/src/index.css`

- [ ] **Step 1: Replace `packages/frontend/package.json`**

```json
{
  "name": "@finances/frontend",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc -b && vite build",
    "preview": "vite preview",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "@finances/shared": "workspace:*",
    "@tanstack/react-query": "^5.59.0",
    "axios": "^1.7.0",
    "react": "^19.0.0",
    "react-dom": "^19.0.0"
  },
  "devDependencies": {
    "@types/react": "^19.0.0",
    "@types/react-dom": "^19.0.0",
    "@vitejs/plugin-react": "^5.0.0",
    "autoprefixer": "^10.4.20",
    "postcss": "^8.4.49",
    "tailwindcss": "^3.4.0",
    "typescript": "^5.6.0",
    "vite": "^6.0.0"
  }
}
```

- [ ] **Step 2: Install**

```bash
pnpm install
```

Expected: clean install. New deps under `packages/frontend/node_modules/`.

- [ ] **Step 3: Create `packages/frontend/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "jsx": "react-jsx",
    "useDefineForClassFields": true,
    "allowImportingTsExtensions": true,
    "isolatedModules": true,
    "moduleDetection": "force",
    "noEmit": true
  },
  "include": ["src/**/*"]
}
```

- [ ] **Step 4: Create `packages/frontend/vite.config.ts`**

```ts
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:8080',
        changeOrigin: true,
      },
    },
  },
});
```

- [ ] **Step 5: Create `packages/frontend/postcss.config.js`**

```js
export default {
  plugins: {
    tailwindcss: {},
    autoprefixer: {},
  },
};
```

- [ ] **Step 6: Create `packages/frontend/tailwind.config.js`**

```js
/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {},
  },
  plugins: [],
};
```

- [ ] **Step 7: Create `packages/frontend/index.html`**

```html
<!DOCTYPE html>
<html lang="en" class="dark">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Finances</title>
  </head>
  <body class="bg-neutral-950 text-neutral-100 antialiased">
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

- [ ] **Step 8: Create `packages/frontend/src/index.css`**

```css
@tailwind base;
@tailwind components;
@tailwind utilities;

html, body, #root { height: 100%; }
```

- [ ] **Step 9: Create `packages/frontend/src/App.tsx`**

```tsx
export function App() {
  return (
    <div className="p-8">
      <h1 className="text-2xl font-semibold">Finances</h1>
      <p className="text-neutral-400">Dashboard coming online…</p>
    </div>
  );
}
```

- [ ] **Step 10: Create `packages/frontend/src/main.tsx`**

```tsx
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import './index.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: true,
      staleTime: 30_000,
    },
  },
});

const root = document.getElementById('root');
if (!root) throw new Error('No #root in index.html');

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
```

- [ ] **Step 11: Test the dev server**

```bash
pnpm --filter @finances/frontend dev &
sleep 3
curl -s http://localhost:5173/ | head -10
fuser -k 5173/tcp 2>/dev/null
```

Expected: HTML output containing `<title>Finances</title>` and `<div id="root">`.

- [ ] **Step 12: Test the build**

```bash
pnpm --filter @finances/frontend build
ls packages/frontend/dist
```

Expected: `dist/` exists with `index.html`, `assets/...`.

- [ ] **Step 13: Typecheck**

```bash
pnpm typecheck
```

Expected: clean.

- [ ] **Step 14: Commit**

```bash
git add -A
git -c user.email=avi@local -c user.name=Avi commit -m "feat(frontend): bootstrap Vite + React + Tailwind + RQ"
```

---

## Task 9: Frontend data layer (api + useBalances + format helpers)

**Files:**
- Create: `packages/frontend/src/lib/api.ts`
- Create: `packages/frontend/src/lib/format.ts`
- Create: `packages/frontend/src/hooks/useBalances.ts`

- [ ] **Step 1: Create `packages/frontend/src/lib/api.ts`**

```ts
import axios from 'axios';

export const api = axios.create({
  baseURL: '/api',
  timeout: 10_000,
});
```

- [ ] **Step 2: Create `packages/frontend/src/lib/format.ts`**

```ts
const ILS = new Intl.NumberFormat('he-IL', {
  style: 'currency',
  currency: 'ILS',
  maximumFractionDigits: 0,
});

const RELATIVE = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

export function formatIls(amount: number): string {
  return ILS.format(amount);
}

export function formatRelativeAgo(iso: string): string {
  const past = new Date(iso).getTime();
  const now = Date.now();
  const seconds = Math.round((past - now) / 1000);

  if (Math.abs(seconds) < 60) return RELATIVE.format(seconds, 'second');
  const minutes = Math.round(seconds / 60);
  if (Math.abs(minutes) < 60) return RELATIVE.format(minutes, 'minute');
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return RELATIVE.format(hours, 'hour');
  const days = Math.round(hours / 24);
  return RELATIVE.format(days, 'day');
}
```

- [ ] **Step 3: Create `packages/frontend/src/hooks/useBalances.ts`**

```ts
import type { BalancesResponse } from '@finances/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';

export function useBalances() {
  return useQuery({
    queryKey: ['balances'],
    queryFn: async (): Promise<BalancesResponse> => {
      const res = await api.get<BalancesResponse>('/balances');
      return res.data;
    },
  });
}
```

- [ ] **Step 4: Typecheck**

```bash
pnpm typecheck
```

Expected: clean.

- [ ] **Step 5: Commit**

```bash
git add -A
git -c user.email=avi@local -c user.name=Avi commit -m "feat(frontend): add api client, useBalances hook, formatters"
```

---

## Task 10: Frontend stateless components

**Files:**
- Create: `packages/frontend/src/components/Skeleton.tsx`
- Create: `packages/frontend/src/components/TotalCard.tsx`
- Create: `packages/frontend/src/components/StaleBanner.tsx`
- Create: `packages/frontend/src/components/ProviderCard.tsx`
- Create: `packages/frontend/src/components/ProviderGrid.tsx`

These take only props — easy to reason about, easy to render at any state.

- [ ] **Step 1: Create `Skeleton.tsx`**

```tsx
export function SkeletonCard() {
  return (
    <div className="rounded-lg border border-neutral-800 bg-neutral-900 p-4 animate-pulse">
      <div className="h-3 w-1/2 bg-neutral-800 rounded mb-3" />
      <div className="h-7 w-3/4 bg-neutral-800 rounded mb-2" />
      <div className="h-3 w-1/3 bg-neutral-800 rounded" />
    </div>
  );
}

export function SkeletonGrid() {
  return (
    <div
      className="grid gap-3"
      style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))' }}
    >
      {Array.from({ length: 6 }).map((_, i) => (
        <SkeletonCard key={i} />
      ))}
    </div>
  );
}
```

- [ ] **Step 2: Create `TotalCard.tsx`**

```tsx
import { formatIls } from '../lib/format.js';

export function TotalCard({ total }: { total: number }) {
  return (
    <div className="rounded-xl border border-neutral-800 bg-gradient-to-br from-blue-950/40 to-neutral-900 p-8 text-center">
      <div className="text-xs uppercase tracking-widest text-neutral-400">Net worth</div>
      <div className="mt-2 text-4xl font-bold text-neutral-50 tabular-nums">
        {formatIls(total)}
      </div>
    </div>
  );
}
```

- [ ] **Step 3: Create `StaleBanner.tsx`**

```tsx
import { formatRelativeAgo } from '../lib/format.js';

const STALE_THRESHOLD_MS = 24 * 60 * 60 * 1000;

export function StaleBanner({ asOf }: { asOf: string }) {
  const ageMs = Date.now() - new Date(asOf).getTime();
  if (ageMs < STALE_THRESHOLD_MS) return null;

  return (
    <div className="rounded-md border border-amber-800/60 bg-amber-950/40 px-4 py-2 text-sm text-amber-200">
      ⚠ Data is from {formatRelativeAgo(asOf)} — run <code className="text-amber-100">pnpm scrape</code> to refresh.
    </div>
  );
}
```

- [ ] **Step 4: Create `ProviderCard.tsx`**

```tsx
import type { ProviderSummary } from '@finances/shared';
import { formatIls, formatRelativeAgo } from '../lib/format.js';

export function ProviderCard({ provider }: { provider: ProviderSummary }) {
  return (
    <div className="rounded-lg border border-neutral-800 bg-neutral-900 p-4 transition hover:border-neutral-700">
      <div className="flex items-start justify-between">
        <div className="text-sm text-neutral-400">{provider.source}</div>
        {provider.accountCount > 1 && (
          <div className="rounded-full bg-neutral-800 px-2 py-0.5 text-[10px] text-neutral-300">
            • {provider.accountCount}
          </div>
        )}
      </div>
      <div className="mt-1 text-2xl font-semibold text-neutral-50 tabular-nums">
        {formatIls(provider.balance)}
      </div>
      <div className="mt-2 text-xs text-neutral-500">
        {formatRelativeAgo(provider.scrapedAt)}
      </div>
    </div>
  );
}
```

- [ ] **Step 5: Create `ProviderGrid.tsx`**

```tsx
import type { ProviderSummary } from '@finances/shared';
import { ProviderCard } from './ProviderCard.js';

export function ProviderGrid({ providers }: { providers: ProviderSummary[] }) {
  return (
    <div
      className="grid gap-3"
      style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))' }}
    >
      {providers.map((p) => (
        <ProviderCard key={p.source} provider={p} />
      ))}
    </div>
  );
}
```

- [ ] **Step 6: Typecheck**

```bash
pnpm typecheck
```

Expected: clean.

- [ ] **Step 7: Commit**

```bash
git add -A
git -c user.email=avi@local -c user.name=Avi commit -m "feat(frontend): add stateless dashboard components"
```

---

## Task 11: MainView page + App composition

**Files:**
- Create: `packages/frontend/src/pages/MainView.tsx`
- Modify: `packages/frontend/src/App.tsx` (replace placeholder)

- [ ] **Step 1: Create `MainView.tsx`**

```tsx
import { useEffect, useState } from 'react';
import { ProviderGrid } from '../components/ProviderGrid.js';
import { SkeletonGrid } from '../components/Skeleton.js';
import { StaleBanner } from '../components/StaleBanner.js';
import { TotalCard } from '../components/TotalCard.js';
import { useBalances } from '../hooks/useBalances.js';
import { formatRelativeAgo } from '../lib/format.js';

export function MainView() {
  const { data, isLoading, isError, error, refetch } = useBalances();

  // Re-render every 60s so "X ago" labels update for cards already on screen.
  const [, force] = useState(0);
  useEffect(() => {
    const id = setInterval(() => force((n) => n + 1), 60_000);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
      <header className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Finances</h1>
        <div className="text-xs text-neutral-500">
          {data ? `Last: ${formatRelativeAgo(data.asOf)}` : '—'}
        </div>
      </header>

      {isError ? (
        <div className="rounded-lg border border-red-900 bg-red-950/40 p-4">
          <p className="text-sm text-red-200">Failed to load balances.</p>
          <p className="mt-1 text-xs text-red-300/80">
            {error instanceof Error ? error.message : 'Unknown error'}
          </p>
          <button
            onClick={() => refetch()}
            className="mt-3 rounded-md bg-red-900/60 px-3 py-1 text-sm text-red-100 hover:bg-red-900"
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
            <div className="rounded-lg border border-neutral-800 bg-neutral-900 p-8 text-center text-neutral-400">
              No balances yet. Run <code className="text-neutral-200">pnpm scrape</code> from the project root to populate.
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

- [ ] **Step 2: Replace `packages/frontend/src/App.tsx`**

```tsx
import { MainView } from './pages/MainView.js';

export function App() {
  return <MainView />;
}
```

- [ ] **Step 3: Test the dev server end-to-end**

```bash
pnpm --filter @finances/backend run server > /tmp/finances-server.log 2>&1 &
sleep 3
pnpm --filter @finances/frontend dev > /tmp/finances-frontend.log 2>&1 &
sleep 3
curl -s http://localhost:5173/api/balances
echo ""
curl -s http://localhost:5173/ | grep -E '<title>|root'
```

Expected:
- `/api/balances` → JSON response (Vite proxies to backend)
- `/` → HTML containing `<title>Finances</title>` and `<div id="root">`

- [ ] **Step 4: Open in a browser to visually verify**

Open `http://localhost:5173/` in a browser. Expected to see:
- "Finances" header
- "Net worth" total card with current sum
- Provider cards in a responsive grid

If `balances` is empty (you haven't run scrapers yet), expect the empty state.

- [ ] **Step 5: Stop dev servers**

```bash
fuser -k 5173/tcp 2>/dev/null
fuser -k 8080/tcp 2>/dev/null
```

- [ ] **Step 6: Typecheck**

```bash
pnpm typecheck
```

Expected: clean.

- [ ] **Step 7: Commit**

```bash
git add -A
git -c user.email=avi@local -c user.name=Avi commit -m "feat(frontend): MainView page composing the dashboard"
```

---

## Task 12: Backend serves built frontend at `/`

**Files:**
- Modify: `packages/backend/package.json` (add `@hono/node-server` static helper if not bundled)
- Modify: `packages/backend/src/server/index.ts` (add serveStatic)

- [ ] **Step 1: Confirm `@hono/node-server` already provides `serveStatic`**

It does — version >=2 exports `serveStatic` from `@hono/node-server/serve-static`.

- [ ] **Step 2: Add the static handler** in `packages/backend/src/server/index.ts`, RIGHT BEFORE the existing `app.get('/health', ...)` line:

```ts
import { serveStatic } from '@hono/node-server/serve-static';

// (existing imports above)

// Serve built frontend (if it exists). Run `pnpm --filter @finances/frontend build` first.
const FRONTEND_DIST = '../frontend/dist'; // relative to packages/backend, where tsx runs from
app.use(
  '/*',
  serveStatic({
    root: FRONTEND_DIST,
    rewriteRequestPath: (path) => (path === '/' ? '/index.html' : path),
  }),
);
```

The `serveStatic` middleware needs to be **the last middleware** so it doesn't shadow `/api/*` and `/sms` etc. Hono matches routes in registration order; static middleware on `/*` matches anything not already matched. **Place this AFTER all explicit routes (`/sms`, `/api/balances`, `/blink-balance`, `/health`)** but at the end of the file.

Re-read the file structure: explicit `app.post(...)` and `app.get(...)` routes first, then this static fallback last, then `serve({fetch: app.fetch, ...})`.

- [ ] **Step 3: Build the frontend**

```bash
pnpm --filter @finances/frontend build
ls packages/frontend/dist
```

Expected: `dist/` contains `index.html`, `assets/`.

- [ ] **Step 4: Start the backend (no Vite dev server)**

```bash
fuser -k 8080/tcp 2>/dev/null
pnpm --filter @finances/backend run server > /tmp/finances-server.log 2>&1 &
sleep 3
```

- [ ] **Step 5: Hit `/` and `/api/balances` directly on port 8080**

```bash
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:8080/
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:8080/api/balances
curl -s http://127.0.0.1:8080/ | grep -E '<title>|root'
```

Expected: both 200. The `/` response contains `<title>Finances</title>`.

- [ ] **Step 6: Hit via Tailscale (full URL)**

```bash
curl -s https://avi-latitude-7430.tailee216e.ts.net/ | grep -E '<title>|root'
curl -s https://avi-latitude-7430.tailee216e.ts.net/api/balances | jq '.providers | length'
```

Expected: HTML at `/` and a numeric count at `/api/balances`.

- [ ] **Step 7: Open in a browser**

Visit `https://avi-latitude-7430.tailee216e.ts.net/` from any device on your tailnet (your laptop, your phone). Should see the dashboard with current data.

- [ ] **Step 8: Stop the backend**

```bash
fuser -k 8080/tcp 2>/dev/null
```

- [ ] **Step 9: Typecheck**

```bash
pnpm typecheck
```

Expected: clean.

- [ ] **Step 10: Commit**

```bash
git add -A
git -c user.email=avi@local -c user.name=Avi commit -m "feat(backend): serve built frontend at /"
```

---

## Self-review notes

**Spec coverage:**
- ✅ Monorepo structure (Tasks 1, 2, 3)
- ✅ `balances` table (Task 4)
- ✅ CLI populates table (Task 6)
- ✅ Backend `/api/balances` (Task 7)
- ✅ Frontend stack (Vite + React + RQ + axios + Tailwind) (Task 8)
- ✅ Data layer (api.ts, useBalances) (Task 9)
- ✅ Stateless components per spec layout (Task 10)
- ✅ MainView with all UI states (loading/success/error/empty/stale) (Task 11)
- ✅ Backend serves frontend statics (Task 12)
- ✅ Tailscale URL works end-to-end (Task 12 step 7)

**Type consistency:**
- `BalancesResponse` shape defined in Task 3, matches what backend returns in Task 5, matches what frontend consumes in Task 9.
- `ProviderSummary` fields (`source`, `balance`, `currency`, `scrapedAt`, `accountCount`) used identically across tasks.
- `currency: 'ILS'` literal type works because backend hard-codes it in Task 5's mapping.
- `formatIls` and `formatRelativeAgo` used in Tasks 10 and 11 with consistent signatures from Task 9.

**Placeholder scan:** none. Every code block is concrete; no "TBD", no "implement later".

**Scope:** ambitious but coherent. Each task is self-contained and produces a working state. Could split into "monorepo migration" (Tasks 1-3) and "dashboard feature" (Tasks 4-12) if the engineer prefers two PRs, but the dependencies make sequential execution natural.

**Test coverage:** Task 5 adds 3 integration tests for the balances helpers (the load-bearing query). Existing 14 unit tests preserved through the migration. Frontend tests skipped intentionally for v1 — visual smoke test covers them.
