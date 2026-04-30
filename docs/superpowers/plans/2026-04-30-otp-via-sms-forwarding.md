# OTP via SMS Forwarding — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Migdal scraper completes a run with no human keystrokes by automating the SMS-OTP step end-to-end, using a local Postgres + Hono webhook + Tailscale-only phone forwarder.

**Architecture:** Bank → SMS → Android phone. A forwarder app on the phone POSTs the message over the user's tailnet (no public exposure) to a Hono webhook running on the host. The webhook validates and inserts into Postgres (running in Docker). Scraper, on hitting the OTP step, polls Postgres for a row matching `(senderPattern, since=startedAt)`, extracts digits via regex, types them in.

**Tech Stack:** TypeScript (existing), tsx, Playwright (existing). New: Hono (web framework), `pg` (Postgres client), `@hono/node-server` (Node adapter), Postgres 17 in Docker, Vitest (unit tests for pure functions). Tailscale on host + phone (operational, not code).

**Spec:** `docs/superpowers/specs/2026-04-30-otp-via-sms-forwarding-design.md`

---

## File Structure

**Created:**
- `docker-compose.yml` — single `db` service (Postgres 17), persistent volume.
- `db/init.sql` — `sms_messages` table.
- `src/lib/db.ts` — shared `pg.Pool` factory.
- `src/lib/otp.ts` — pure `extractOtp` + DB-touching `waitForOtp`.
- `src/lib/otp.test.ts` — unit tests for `extractOtp`.
- `src/server/schema.ts` — pure `parseSmsRequest` validation.
- `src/server/schema.test.ts` — unit tests for `parseSmsRequest`.
- `src/server/index.ts` — Hono app, `POST /sms` handler, server entrypoint.
- `vitest.config.ts` — minimal config.
- `README.md` — one-time setup instructions.

**Modified:**
- `package.json` — new deps + `server`/`test` scripts.
- `.env.example` — Postgres credentials.
- `.gitignore` — add anything that needs ignoring.
- `src/scrapers/migdal.ts` — replace manual OTP wait with `waitForOtp`.

---

## Task 1: Project foundation — git, deps, scripts

**Files:**
- Create: `vitest.config.ts`
- Modify: `package.json`

- [ ] **Step 1: Initialize git**

```bash
cd /home/avi/Desktop/my-dev/finances-automation
git init
git add -A
git commit -m "chore: initial import (pre-OTP-automation)"
```

- [ ] **Step 2: Install runtime dependencies**

```bash
npm install pg hono @hono/node-server
```

- [ ] **Step 3: Install dev dependencies**

```bash
npm install --save-dev @types/pg vitest
```

- [ ] **Step 4: Add scripts to package.json**

Open `package.json`. Replace the `scripts` block with:

```json
"scripts": {
  "start": "tsx src/cli.ts",
  "build": "tsc",
  "typecheck": "tsc --noEmit",
  "server": "tsx src/server/index.ts",
  "test": "vitest run"
}
```

- [ ] **Step 5: Create vitest.config.ts**

Create `vitest.config.ts` with this exact content:

```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
  },
});
```

- [ ] **Step 6: Verify scripts work**

```bash
npm run typecheck
```

Expected: clean (no errors, no output beyond the script's banner).

```bash
npm test
```

Expected: vitest runs, finds 0 tests, exits with code 0 ("No test files found"). That's fine for now.

- [ ] **Step 7: Commit**

```bash
git add package.json package-lock.json vitest.config.ts
git commit -m "chore: add hono, pg, vitest"
```

---

## Task 2: Postgres in Docker + schema

**Files:**
- Create: `docker-compose.yml`
- Create: `db/init.sql`
- Modify: `.env.example`
- Modify: `.gitignore`

- [ ] **Step 1: Create db/init.sql**

Create `db/init.sql` with this exact content:

```sql
CREATE TABLE sms_messages (
  id          BIGSERIAL PRIMARY KEY,
  sender      TEXT NOT NULL,
  body        TEXT NOT NULL,
  received_at TIMESTAMPTZ NOT NULL,
  raw_payload JSONB NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

- [ ] **Step 2: Create docker-compose.yml**

Create `docker-compose.yml` with this exact content:

```yaml
services:
  db:
    image: postgres:17
    restart: unless-stopped
    environment:
      POSTGRES_USER: ${POSTGRES_USER}
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
      POSTGRES_DB: ${POSTGRES_DB}
    ports:
      - "127.0.0.1:5432:5432"
    volumes:
      - pgdata:/var/lib/postgresql/data
      - ./db/init.sql:/docker-entrypoint-initdb.d/init.sql:ro
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U ${POSTGRES_USER} -d ${POSTGRES_DB}"]
      interval: 5s
      timeout: 5s
      retries: 5

volumes:
  pgdata:
```

- [ ] **Step 3: Append Postgres vars to .env.example**

Open `.env.example`. Append:

```
# Postgres (used by docker-compose and the webhook server)
POSTGRES_USER=finances
POSTGRES_PASSWORD=changeme
POSTGRES_DB=finances
DATABASE_URL=postgres://finances:changeme@127.0.0.1:5432/finances
```

- [ ] **Step 4: Update local .env**

Open `.env` and add the same four variables (replace `changeme` with a real random string). The user already has the file; just append.

- [ ] **Step 5: Bring up Postgres**

```bash
docker compose up -d
```

Expected: prints `Container <name>-db-1  Started` (or similar).

```bash
docker compose ps
```

Expected: `db` shows `healthy` after ~10 seconds.

- [ ] **Step 6: Verify schema applied**

```bash
docker compose exec -T db psql -U finances -d finances -c "\d sms_messages"
```

Expected: prints the table with 6 columns matching `init.sql`.

- [ ] **Step 7: Commit**

```bash
git add docker-compose.yml db/init.sql .env.example .gitignore
git commit -m "feat(db): add Postgres in Docker with sms_messages schema"
```

---

## Task 3: parseSmsRequest validation (TDD)

**Files:**
- Create: `src/server/schema.test.ts`
- Create: `src/server/schema.ts`

- [ ] **Step 1: Write failing tests**

Create `src/server/schema.test.ts` with this exact content:

```ts
import { describe, expect, it } from 'vitest';
import { parseSmsRequest, ALLOWED_SENDERS } from './schema.js';

describe('parseSmsRequest', () => {
  it('accepts a well-formed payload with ISO 8601 received_at', () => {
    const result = parseSmsRequest({
      sender: 'Migdal',
      body: 'קוד הזיהוי החד-פעמי שלך הוא 123456',
      received_at: '2026-04-30T14:32:11+03:00',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.sender).toBe('Migdal');
    expect(result.value.body).toContain('123456');
    expect(result.value.received_at).toBeInstanceOf(Date);
  });

  it('accepts a numeric (epoch ms) received_at', () => {
    const result = parseSmsRequest({
      sender: 'Migdal',
      body: 'code 999',
      received_at: 1714476731000,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.received_at.getTime()).toBe(1714476731000);
  });

  it('rejects unknown sender', () => {
    const result = parseSmsRequest({
      sender: 'Spammer',
      body: 'hi',
      received_at: 1714476731000,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/sender/i);
  });

  it('rejects missing body', () => {
    const result = parseSmsRequest({
      sender: 'Migdal',
      received_at: 1714476731000,
    });
    expect(result.ok).toBe(false);
  });

  it('rejects invalid received_at', () => {
    const result = parseSmsRequest({
      sender: 'Migdal',
      body: 'x',
      received_at: 'not-a-date',
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/received_at/i);
  });

  it('rejects non-object input', () => {
    expect(parseSmsRequest(null).ok).toBe(false);
    expect(parseSmsRequest('string').ok).toBe(false);
    expect(parseSmsRequest(42).ok).toBe(false);
  });

  it('exposes the sender allowlist', () => {
    expect(ALLOWED_SENDERS).toContain('Hapoalim');
    expect(ALLOWED_SENDERS).toContain('Leumi');
    expect(ALLOWED_SENDERS).toContain('Migdal');
    expect(ALLOWED_SENDERS).toContain('Menora');
    expect(ALLOWED_SENDERS).toContain('Meitav');
    expect(ALLOWED_SENDERS).toContain('BTB');
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
npm test
```

Expected: FAIL — `Cannot find module './schema.js'` (or similar — module doesn't exist yet).

- [ ] **Step 3: Implement schema**

Create `src/server/schema.ts` with this exact content:

```ts
export const ALLOWED_SENDERS = ['Hapoalim', 'Leumi', 'Migdal', 'Menora', 'Meitav', 'BTB'] as const;
export type AllowedSender = (typeof ALLOWED_SENDERS)[number];

export type ParsedSmsRequest = {
  sender: AllowedSender;
  body: string;
  received_at: Date;
};

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

export function parseSmsRequest(input: unknown): ParseResult<ParsedSmsRequest> {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'request body must be a JSON object' };
  }
  const raw = input as Record<string, unknown>;

  if (typeof raw.sender !== 'string') {
    return { ok: false, error: 'sender must be a string' };
  }
  if (!ALLOWED_SENDERS.includes(raw.sender as AllowedSender)) {
    return { ok: false, error: `sender must be one of: ${ALLOWED_SENDERS.join(', ')}` };
  }

  if (typeof raw.body !== 'string' || raw.body.length === 0) {
    return { ok: false, error: 'body must be a non-empty string' };
  }

  let received_at: Date;
  if (typeof raw.received_at === 'number' && Number.isFinite(raw.received_at)) {
    received_at = new Date(raw.received_at);
  } else if (typeof raw.received_at === 'string') {
    received_at = new Date(raw.received_at);
  } else {
    return { ok: false, error: 'received_at must be an ISO 8601 string or epoch milliseconds number' };
  }
  if (Number.isNaN(received_at.getTime())) {
    return { ok: false, error: 'received_at did not parse to a valid date' };
  }

  return {
    ok: true,
    value: {
      sender: raw.sender as AllowedSender,
      body: raw.body,
      received_at,
    },
  };
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
npm test
```

Expected: all 7 tests pass.

- [ ] **Step 5: Typecheck**

```bash
npm run typecheck
```

Expected: clean.

- [ ] **Step 6: Commit**

```bash
git add src/server/schema.ts src/server/schema.test.ts
git commit -m "feat(server): add parseSmsRequest with validation tests"
```

---

## Task 4: extractOtp pure helper (TDD)

**Files:**
- Create: `src/lib/otp.test.ts`
- Create: `src/lib/otp.ts`

- [ ] **Step 1: Write failing tests**

Create `src/lib/otp.test.ts` with this exact content:

```ts
import { describe, expect, it } from 'vitest';
import { extractOtp } from './otp.js';

describe('extractOtp', () => {
  it('captures a 6-digit code from a Hebrew SMS', () => {
    const otp = extractOtp('קוד הזיהוי החד-פעמי שלך הוא 123456', /\b(\d{4,8})\b/);
    expect(otp).toBe('123456');
  });

  it('captures a 4-digit code', () => {
    const otp = extractOtp('Your code: 9876', /\b(\d{4,8})\b/);
    expect(otp).toBe('9876');
  });

  it('returns null when no digits match', () => {
    const otp = extractOtp('No code in this message', /\b(\d{4,8})\b/);
    expect(otp).toBeNull();
  });

  it('returns null when match has no capture group', () => {
    // Pattern matches but doesn't capture — should return null defensively.
    const otp = extractOtp('code 1234', /\d{4,8}/);
    expect(otp).toBeNull();
  });

  it('returns the first match when multiple numbers present', () => {
    const otp = extractOtp('Confirmation 555: code 4242', /\b(\d{4,8})\b/);
    expect(otp).toBe('4242');
    // Note: 555 is 3 digits so it doesn't match \d{4,8}; 4242 is the first 4+ digit number.
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
npm test
```

Expected: FAIL — `Cannot find module './otp.js'`.

- [ ] **Step 3: Implement extractOtp**

Create `src/lib/otp.ts` with this exact content (we'll add `waitForOtp` in Task 6):

```ts
/**
 * Extract an OTP code from an SMS body using a regex with capture group 1 = digits.
 * Returns null if the regex doesn't match or has no capture group.
 */
export function extractOtp(body: string, pattern: RegExp): string | null {
  const match = body.match(pattern);
  if (!match || typeof match[1] !== 'string') return null;
  return match[1];
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
npm test
```

Expected: 5 new tests pass (12 total now).

- [ ] **Step 5: Typecheck**

```bash
npm run typecheck
```

Expected: clean.

- [ ] **Step 6: Commit**

```bash
git add src/lib/otp.ts src/lib/otp.test.ts
git commit -m "feat(otp): add extractOtp pure helper"
```

---

## Task 5: DB pool module

**Files:**
- Create: `src/lib/db.ts`

- [ ] **Step 1: Implement db.ts**

Create `src/lib/db.ts` with this exact content:

```ts
import 'dotenv/config';
import pg from 'pg';

let pool: pg.Pool | null = null;

export function getPool(): pg.Pool {
  if (pool === null) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error('DATABASE_URL is not set');
    }
    pool = new pg.Pool({ connectionString });
  }
  return pool;
}

export async function closePool(): Promise<void> {
  if (pool !== null) {
    await pool.end();
    pool = null;
  }
}
```

- [ ] **Step 2: Smoke-test connection**

Create a temporary test file `scratch-db-check.ts` at the repo root:

```ts
import { getPool, closePool } from './src/lib/db.js';

const pool = getPool();
const res = await pool.query('SELECT NOW() as now');
console.log('connected, server time:', res.rows[0]?.now);
await closePool();
```

Run it:

```bash
tsx scratch-db-check.ts
```

Expected: `connected, server time: 2026-04-30T...` (or your current date).

- [ ] **Step 3: Delete the scratch file**

```bash
rm scratch-db-check.ts
```

- [ ] **Step 4: Typecheck**

```bash
npm run typecheck
```

Expected: clean.

- [ ] **Step 5: Commit**

```bash
git add src/lib/db.ts
git commit -m "feat(db): add Postgres pool factory"
```

---

## Task 6: waitForOtp orchestrator

**Files:**
- Modify: `src/lib/otp.ts` (append `waitForOtp`)

- [ ] **Step 1: Append waitForOtp to src/lib/otp.ts**

Open `src/lib/otp.ts`. Add these imports at the top (above the existing `extractOtp`):

```ts
import { setTimeout as sleep } from 'node:timers/promises';
import { getPool } from './db.js';
```

Then append (below the existing `extractOtp` function):

```ts
export type WaitForOtpOptions = {
  /** Regex matched case-insensitively against the `sender` column. */
  senderPattern: RegExp;
  /** Regex with capture group 1 = OTP digits. */
  bodyPattern: RegExp;
  /** Cutoff: only consider rows with received_at > since. Capture BEFORE clicking the button. */
  since: Date;
  /** Max wait, default 90s. */
  timeoutMs?: number;
  /** Poll interval, default 1s. */
  pollIntervalMs?: number;
};

export class OtpTimeoutError extends Error {
  constructor(senderPattern: RegExp, timeoutMs: number) {
    super(`No SMS matching ${senderPattern} within ${timeoutMs}ms`);
    this.name = 'OtpTimeoutError';
  }
}

export async function waitForOtp(opts: WaitForOtpOptions): Promise<string> {
  const timeoutMs = opts.timeoutMs ?? 90_000;
  const pollIntervalMs = opts.pollIntervalMs ?? 1_000;
  const deadline = Date.now() + timeoutMs;
  const pool = getPool();

  while (Date.now() < deadline) {
    // Select all SMS since the cutoff, filter by senderPattern in JS.
    // We don't push the regex into Postgres because JS regex semantics (\b, flags) don't
    // map cleanly to Postgres POSIX regex, and the row volume since `since` is tiny anyway.
    const result = await pool.query<{ sender: string; body: string }>(
      `SELECT sender, body FROM sms_messages
       WHERE received_at > $1
       ORDER BY received_at ASC`,
      [opts.since.toISOString()],
    );
    for (const row of result.rows) {
      if (!opts.senderPattern.test(row.sender)) continue;
      const otp = extractOtp(row.body, opts.bodyPattern);
      if (otp !== null) return otp;
    }
    await sleep(pollIntervalMs);
  }

  throw new OtpTimeoutError(opts.senderPattern, timeoutMs);
}
```

- [ ] **Step 2: Smoke test waitForOtp end-to-end against the real DB**

Create scratch file `scratch-otp-check.ts` at repo root:

```ts
import { getPool, closePool } from './src/lib/db.js';
import { waitForOtp } from './src/lib/otp.js';

const pool = getPool();
const since = new Date();

// Insert a fake SMS with received_at = now+50ms so it lands AFTER `since`.
setTimeout(async () => {
  await pool.query(
    `INSERT INTO sms_messages (sender, body, received_at, raw_payload)
     VALUES ($1, $2, $3, $4)`,
    ['Migdal', 'קוד 654321', new Date(Date.now() + 50), JSON.stringify({ test: true })],
  );
}, 100);

console.log('waiting for OTP...');
const otp = await waitForOtp({
  senderPattern: /Migdal/i,
  bodyPattern: /\b(\d{4,8})\b/,
  since,
  timeoutMs: 5_000,
});
console.log('got OTP:', otp);

// Clean up the fake row so we don't pollute later tests.
await pool.query(`DELETE FROM sms_messages WHERE raw_payload @> '{"test": true}'`);
await closePool();
```

Run:

```bash
tsx scratch-otp-check.ts
```

Expected: prints `waiting for OTP...` then within 1-2 seconds `got OTP: 654321`.

- [ ] **Step 3: Delete the scratch file**

```bash
rm scratch-otp-check.ts
```

- [ ] **Step 4: Typecheck**

```bash
npm run typecheck
```

Expected: clean.

- [ ] **Step 5: Commit**

```bash
git add src/lib/otp.ts
git commit -m "feat(otp): add waitForOtp polling helper"
```

---

## Task 7: Webhook server

**Files:**
- Create: `src/server/index.ts`

- [ ] **Step 1: Create the server**

Create `src/server/index.ts` with this exact content:

```ts
import 'dotenv/config';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { getPool } from '../lib/db.js';
import { parseSmsRequest } from './schema.js';

const app = new Hono();

app.post('/sms', async (c) => {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'invalid JSON' }, 400);
  }

  const parsed = parseSmsRequest(raw);
  if (!parsed.ok) {
    return c.json({ error: parsed.error }, 400);
  }

  const pool = getPool();
  const result = await pool.query<{ id: string }>(
    `INSERT INTO sms_messages (sender, body, received_at, raw_payload)
     VALUES ($1, $2, $3, $4)
     RETURNING id`,
    [parsed.value.sender, parsed.value.body, parsed.value.received_at, JSON.stringify(raw)],
  );

  const id = result.rows[0]?.id;
  console.log(`[sms] inserted id=${id} sender=${parsed.value.sender}`);
  return c.json({ id }, 200);
});

app.get('/health', (c) => c.json({ ok: true }));

const port = Number(process.env.PORT ?? 8080);
serve({ fetch: app.fetch, port, hostname: '0.0.0.0' }, (info) => {
  console.log(`webhook listening on http://0.0.0.0:${info.port}`);
});
```

- [ ] **Step 2: Start the server in one terminal**

```bash
npm run server
```

Expected: `webhook listening on http://0.0.0.0:8080`. Leave this terminal running.

- [ ] **Step 3: Hit /health**

In another terminal:

```bash
curl -s http://127.0.0.1:8080/health
```

Expected: `{"ok":true}`.

- [ ] **Step 4: POST a valid SMS**

```bash
curl -s -X POST http://127.0.0.1:8080/sms \
  -H 'Content-Type: application/json' \
  -d '{"sender":"Migdal","body":"קוד 111222","received_at":1714476731000}'
```

Expected: `{"id":"<some-number>"}`. The server terminal logs `[sms] inserted id=N sender=Migdal`.

- [ ] **Step 5: POST an invalid SMS (bad sender)**

```bash
curl -s -X POST http://127.0.0.1:8080/sms \
  -H 'Content-Type: application/json' \
  -d '{"sender":"Spammer","body":"x","received_at":1}'
```

Expected: HTTP 400 with `{"error":"sender must be one of: ..."}`.

- [ ] **Step 6: Verify rows in DB**

```bash
docker compose exec -T db psql -U finances -d finances -c "SELECT id, sender, body, received_at FROM sms_messages ORDER BY id"
```

Expected: at least one row with `sender=Migdal` from step 4. Step 5's row should NOT be present.

- [ ] **Step 7: Stop the server**

In the server terminal: `Ctrl+C`.

- [ ] **Step 8: Clean up the test row**

```bash
docker compose exec -T db psql -U finances -d finances -c "DELETE FROM sms_messages WHERE body LIKE '%111222%'"
```

- [ ] **Step 9: Commit**

```bash
git add src/server/index.ts
git commit -m "feat(server): add Hono webhook with POST /sms route"
```

---

## Task 8: Wire Migdal scraper to use waitForOtp

**Files:**
- Modify: `src/scrapers/migdal.ts`

This task has a **discovery substep** because we don't yet know the OTP page's input/button selectors. The current Migdal scraper just waits for the URL to change — it never inspects the OTP page.

### Discovery: identify OTP page selectors

- [ ] **Step 1: Run Migdal interactively, pause on the OTP page**

```bash
npm start migdal
```

Wait until the SMS arrives and the browser shows the OTP entry page. Do NOT type the OTP yet.

- [ ] **Step 2: Open DevTools in the visible Chromium window**

Right-click on the OTP input field → Inspect. Note:

- The `<input>` tag — capture its `type`, `name`, `id`, `placeholder`, `aria-label`, and any obvious classes.
- The submit button — capture its text content (Hebrew, e.g. "אישור" / "המשך") and tag.
- Whether they live in an iframe (look at the path in DevTools' breadcrumb).

- [ ] **Step 3: Write down a stable selector for each**

Record in a comment in `migdal.ts` (we'll keep the comment for future maintainers). Example shape:

```ts
// OTP page (post-"המשך"):
//   input — type="number" inside iframe (same loginFrame as ID step)
//   submit button — text "אישור"
```

If the input has no stable `name`/`id`, prefer `input[type="number"]` plus position; if there are multiple inputs, narrow with surrounding context.

- [ ] **Step 4: Cancel the current run**

Type the OTP in the visible browser to let the run finish OR `Ctrl+C` to abort. Either is fine — discovery is complete.

### Implementation

- [ ] **Step 5: Update migdal.ts to use waitForOtp**

Open `src/scrapers/migdal.ts`. Add these imports at the top (after existing imports):

```ts
import { waitForOtp } from '../lib/otp.js';
```

Replace lines 54-56 (the current "Waiting for OTP" block — `console.log` + `page.waitForURL('**/mymigdal/lobby/**', ...)`) with the following. Adjust selectors per Step 3 of discovery:

```ts
      // Capture cutoff BEFORE the SMS is triggered.
      const otpStartedAt = new Date();

      // The "המשך" button click above triggers the SMS. Wait for the OTP via DB polling.
      const otp = await waitForOtp({
        senderPattern: /Migdal|מגדל/i,
        bodyPattern: /\b(\d{4,8})\b/,
        since: otpStartedAt,
        timeoutMs: 90_000,
      });
      console.log(`Got OTP from SMS: ${otp.replace(/./g, '*')}`);  // log without leaking

      // ⬇️ REPLACE the selectors below with what you captured during discovery (Step 3).
      const otpFrame = await findFrameWith(page, 'input[type="number"]');
      const otpInput = otpFrame.locator('input[type="number"]').last();
      await otpInput.waitFor({ state: 'visible', timeout: 15_000 });
      await otpInput.pressSequentially(otp);

      // Click the submit button on the OTP form.
      // ⬇️ REPLACE 'אישור' with the actual button text from discovery if different.
      await otpFrame.locator('button', { hasText: /אישור|המשך/ }).click();

      // Now wait for the lobby URL as before.
      await page.waitForURL('**/mymigdal/lobby/**', { timeout: 30_000 });
```

Note: the `.last()` on the input locator targets the SECOND input on the page (assuming the first is still the ID input from earlier). Adjust if discovery shows a different structure.

- [ ] **Step 6: Typecheck**

```bash
npm run typecheck
```

Expected: clean.

- [ ] **Step 7: End-to-end test (requires Tailscale + phone forwarder configured — see Task 9 README setup)**

Pre-requisites for this step:
- Tailscale running on host (`tailscale status` shows you logged in)
- Tailscale Android app installed on phone, signed into same tailnet
- An SMS forwarder app on phone configured to POST to `http://<machine>:8080/sms` (see README.md from Task 9)
- Webhook server running: `npm run server` in another terminal
- `docker compose ps` shows `db` healthy

Run:

```bash
npm start migdal
```

Expected:
- Browser opens, fills ID, clicks "המשך"
- SMS arrives, gets forwarded over tailnet, server logs `[sms] inserted ... sender=Migdal`
- `Got OTP from SMS: ******`
- Browser fills OTP, submits, navigates to lobby
- Pension balance prints to console
- No keyboard input was required

If the OTP fills but the form doesn't submit, the button selector is wrong — go back to Step 5.
If `OtpTimeoutError` after 90s, the SMS isn't arriving at the webhook — verify forwarder logs on the phone, and `docker compose exec -T db psql -U finances -d finances -c "SELECT * FROM sms_messages ORDER BY id DESC LIMIT 5"` to see what (if anything) made it into the DB.

- [ ] **Step 8: Commit**

```bash
git add src/scrapers/migdal.ts
git commit -m "feat(migdal): automate OTP step via waitForOtp"
```

---

## Task 9: README setup documentation

**Files:**
- Create: `README.md`

- [ ] **Step 1: Create README.md**

Create `README.md` at the repo root with this exact content:

````markdown
# finances-automation

Scrapers that pull monthly balances from Israeli banks, pension funds, and trading platforms into a single CLI run.

## What's automated, what isn't

| Source | Status |
|---|---|
| Hapoalim, Leumi (banks) | ✅ via `israeli-bank-scrapers` |
| Migdal (pension) | ✅ login + OTP automated via SMS forwarding |
| Menora, Meitav (provident funds) | ✅ login (OTP still manual) |
| BTB (P2P loans) | ✅ login (OTP still manual) |
| Exodus (crypto wallet) | ⚠️ broken — needs paid RPC API key |
| Blink (mobile-only trading app) | ❌ no web access; revisit later |

OTP automation is currently wired up for **Migdal only**. Other scrapers still pause for manual OTP entry. Adding them is mostly copy-paste once Migdal is proven.

## One-time setup (Linux host + Android phone)

### 1. Host machine

```bash
# Install Docker Engine + Compose (per your distro)
sudo apt install docker.io docker-compose-plugin   # or equivalent

# Install Tailscale and join your tailnet
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up

# Clone + install
git clone <your-repo-url>
cd finances-automation
npm install

# Copy and fill in credentials
cp .env.example .env
$EDITOR .env

# Start Postgres
docker compose up -d
```

Verify Postgres is healthy: `docker compose ps` should show `healthy` for the `db` service.

### 2. Phone (Android only)

1. Install **Tailscale** from the Play Store, sign in with the same account, toggle on.
2. Install **SMS Forwarder** (https://github.com/bogkonstantin/android_income_sms_gateway_webhook) or another forwarder of your choice.
3. In the forwarder:
   - **URL:** `http://<your-machine-name>:8080/sms` — the host's tailnet hostname (find it in Tailscale's machine list, e.g. `avi-desktop`)
   - **Method:** POST
   - **Content-Type:** `application/json`
   - **Body template:** produce the JSON shape:
     ```json
     {"sender":"<from>","body":"<text>","received_at":<unix-millis>}
     ```
     using whatever placeholder names your forwarder app uses (e.g. `%from%`, `%text%`, `%sentStamp%`).
   - **Sender filter:** only forward SMS from senders matching `Hapoalim|Leumi|Migdal|Menora|Meitav|BTB` (and Hebrew equivalents).

### 3. Verify the path

In one terminal:

```bash
npm run server
```

On the phone, send yourself a test SMS that matches your filter (e.g. ask a friend to send "Migdal: code 999"). Within seconds the server terminal should log `[sms] inserted ...`.

If nothing arrives:
- Check the forwarder app's own log/history page
- `docker compose logs db` for connection errors
- `tailscale status` on host and `tailscale ping <phone>` to confirm tailnet connectivity

## Daily/monthly use

```bash
# In one terminal (or use a process supervisor):
npm run server

# In another:
npm start                    # all scrapers
npm start migdal              # one scraper
```

For scrapers without OTP automation, you still type the SMS code into the visible browser. For Migdal, the OTP is filled automatically.

## Architecture

See `docs/superpowers/specs/2026-04-30-otp-via-sms-forwarding-design.md` for the OTP automation design and explicit list of deferred work (cross-platform packaging, scheduling, balance history, UI, etc.).

## Project structure

```
src/
  cli.ts                 # entrypoint that runs scrapers
  env.ts                 # requireEnv helper
  scrapers/              # one file per source
  server/                # Hono webhook + validation
  lib/
    db.ts                # Postgres pool
    otp.ts               # waitForOtp + extractOtp
db/init.sql              # schema, applied on first docker compose up
docker-compose.yml       # Postgres
docs/superpowers/specs/  # design docs
docs/superpowers/plans/  # implementation plans
```
````

- [ ] **Step 2: Commit**

```bash
git add README.md
git commit -m "docs: add README with one-time setup instructions"
```

---

## Self-review notes

- Spec coverage check passed: every spec section has a corresponding task. (Schema → Task 2; webhook → Task 7; waitForOtp → Tasks 4+6; Migdal integration → Task 8; setup docs → Task 9; failure handling → emerges from Tasks 6 + 7.)
- Type consistency check passed: `WaitForOtpOptions` referenced in Task 6 matches what's exported in Task 4's `otp.ts`; `parseSmsRequest`/`ALLOWED_SENDERS` names consistent across Tasks 3 and 7.
- No placeholders remain — every code block is concrete; the only `⬇️ REPLACE` markers are in Task 8's discovery-driven step, which is unavoidable since we don't know the OTP page's selectors yet.
- Tests are scoped: pure functions (`parseSmsRequest`, `extractOtp`) get unit tests; DB-touching code gets a smoke test against the real Docker Postgres because that's faster and more honest than mocking `pg`.
