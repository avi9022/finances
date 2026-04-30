# OTP automation via SMS forwarding — MVP design

**Status:** Approved 2026-04-30. Implementation pending.

## Goal

Let one scraper complete a run with zero keyboard input by automating the SMS-OTP step. Today the scrapers pause on the OTP page and wait for a human to type the code. After this change, the code arrives via SMS, gets forwarded to a local webhook, lands in Postgres, and the scraper polls for and types it automatically.

This is the smallest end-to-end slice that proves the approach. Broader concerns (cross-platform packaging, containerized scrapers, scheduling, history/UI) are explicitly deferred — see "Out of scope" below.

## Architecture

```
[bank → SMS]
   ↓ (cellular)
[user's Android phone]
   ├── SMS Forwarder app, filter on sender allowlist
   ↓ POST over Tailscale (private tailnet, not public)
[webhook server on this machine, port 8080]
   ↓ INSERT
[Postgres in Docker, port 5432]
   ↑ SELECT (polled)
[running scraper]
   ↓ types code into form
[bank login completes]
```

The phone and the host machine are both members of the user's Tailscale tailnet. The webhook URL `http://<machine-name>:8080/sms` is reachable only from devices in the tailnet — no public-internet exposure, no Funnel, no shared secret.

## Components

### 1. Postgres (Docker)

- `docker-compose.yml` at repo root, single `db` service running `postgres:17`
- Bind to `127.0.0.1:5432`
- Volume mount `./db/init.sql` into `/docker-entrypoint-initdb.d/init.sql` so schema runs on first start
- Volume `pgdata:/var/lib/postgresql/data` for persistence across container restarts
- Credentials read from `.env`: `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`

### 2. Webhook server (host process)

- `src/server/index.ts`, Hono framework, runs via `tsx src/server/index.ts`
- Listens on `0.0.0.0:8080`
- Single route: `POST /sms`

**The body schema is ours to define.** The forwarder app on the phone is a generic tool whose outgoing body template is configurable; at setup time we configure it to produce JSON in the shape below. We are not building a forwarder.

Server expects:
```json
{
  "sender": "Migdal",
  "body": "קוד הזיהוי החד-פעמי שלך הוא 123456",
  "received_at": 1714476731000
}
```

- `sender` — string, the SMS sender as the forwarder reports it
- `body` — string, the SMS text
- `received_at` — number (epoch milliseconds) OR ISO 8601 string. Both accepted. Most Android forwarder apps expose timestamps as epoch ms placeholders, so we don't fight them.

Validation:
- All three fields must be present and the right type
- `sender` must match an allowlist (initially: `Hapoalim`, `Leumi`, `Migdal`, `Menora`, `Meitav`, `BTB`); pattern matched case-insensitively, also Hebrew variants where the bank uses them
- `received_at` must parse to a real timestamp (reject NaN / invalid)

On success: insert into `sms_messages`, return `200 OK` with `{ "id": <row_id> }`.
On validation failure: return `400` with a JSON error.

The full request body is also stored in the `raw_payload` JSONB column for debugging — useful when a forwarder sends an unexpected shape and we need to figure out why our parser rejected it.

The forwarder app's body template is configured at setup time to produce this JSON. Exact placeholder syntax is forwarder-specific (`%from%` vs `{sender}` vs `$from`, etc.) and is settled when we pick a forwarder app — not in this design doc.

### 3. Schema (`db/init.sql`)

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

No indexes yet — at expected volume (~240 rows/year) Postgres will sequential-scan faster than using an index. Add them later if and when the table grows enough to actually matter.

No `balances` table yet — added when we start writing scraper results.

### 4. `waitForOtp` helper

`src/lib/otp.ts`:

```ts
export type WaitForOtpOptions = {
  senderPattern: RegExp;     // matches the SMS `sender` field
  bodyPattern: RegExp;       // capture group 1 = the OTP digits
  since: Date;               // cutoff: only consider SMS received after this
  timeoutMs?: number;        // default 90_000
  pollIntervalMs?: number;   // default 1_000
};

export async function waitForOtp(opts: WaitForOtpOptions): Promise<string>;
```

Implementation:
- Reuses a shared `pg` `Pool` (one per scraper process)
- Polls every `pollIntervalMs`:
  ```sql
  SELECT body FROM sms_messages
  WHERE sender ~* $1 AND received_at > $2
  ORDER BY received_at ASC
  LIMIT 1
  ```
- When a row is found, runs `bodyPattern` against `body`, returns capture group 1
- If no match within `timeoutMs`, throws `OtpTimeoutError` with sender pattern in message

The cutoff `since` is captured **before** the scraper clicks "send OTP" so even an SMS that arrives before the first poll iteration is matched.

### 5. Scraper integration (Migdal as the pilot)

Replace the current "wait for human to type OTP" pattern (typically a `page.waitForURL`) with:

```ts
const startedAt = new Date();
await sendOtpButton.click();

const otp = await waitForOtp({
  senderPattern: /Migdal|מגדל/i,
  bodyPattern: /\b(\d{4,8})\b/,
  since: startedAt,
});

await otpInput.fill(otp);
await submitButton.click();
await page.waitForURL(...);
```

The exact selectors and sender/body patterns are per-scraper and discovered during implementation by capturing a real SMS once and inspecting it.

## Data flow (end-to-end)

1. Cron-equivalent (manual `npm start migdal` for MVP) starts the scraper.
2. Scraper logs in, fills ID, clicks "שלח קוד SMS". Records `startedAt`.
3. Bank sends SMS to user's phone within seconds.
4. Phone's SMS Forwarder app filters by sender allowlist, POSTs to `http://<machine>.<tailnet>:8080/sms`.
5. Webhook validates and inserts into `sms_messages`.
6. Scraper's `waitForOtp` poll loop finds the row, extracts digits, returns.
7. Scraper types digits into OTP input, submits, continues with balance extraction as today.

Total time from "send OTP" click to "OTP typed in form": typically 5-15 seconds, dominated by SMS delivery latency.

## Failure handling

| Condition | Behavior |
|---|---|
| No SMS within 90s | `waitForOtp` throws `OtpTimeoutError("no SMS matching <pattern> in 90s")`. The CLI's existing per-scraper try/catch logs the error and moves on. |
| Webhook server down | Phone's forwarder app retries with backoff. If retries exhaust, the SMS is lost; scraper times out; user re-runs. |
| Multiple matching SMS | `LIMIT 1 ORDER BY received_at ASC` returns the earliest, which is the one we just triggered. Stale OTPs from before `startedAt` are filtered by the cutoff. |
| Postgres down | `waitForOtp` errors immediately; scraper logs and moves on. |
| Tailscale disconnected on phone | Forwarder POST fails; same as "webhook down". |

## Required environment variables

Added to `.env.example`:

```
POSTGRES_USER=finances
POSTGRES_PASSWORD=<random>
POSTGRES_DB=finances
DATABASE_URL=postgres://finances:<random>@127.0.0.1:5432/finances
```

## One-time manual setup (Linux host + Android phone)

Documented in `README.md` as a numbered list:

1. Install Docker (Engine + Compose) on the host
2. Install Tailscale on the host: `curl -fsSL https://tailscale.com/install.sh | sh && sudo tailscale up`
3. Install the Tailscale Android app on the phone, sign in with the same account
4. Install an SMS Forwarder app on the phone (recommend [SMS Forwarder](https://github.com/bogkonstantin/android_income_sms_gateway_webhook))
5. In the forwarder app:
   - Set webhook URL to `http://<machine-name>:8080/sms`
   - Set HTTP method to POST, content-type `application/json`
   - Configure the JSON body template to produce the schema documented under "Webhook server" above (`sender`, `body`, `received_at`). The exact placeholder names depend on the app you picked — check that app's docs.
   - Set sender filter or body filter to only forward SMS from the financial-services allowlist
6. Copy `.env.example` to `.env` and fill credentials
7. `docker compose up -d`
8. `npm install` (if not done)
9. `tsx src/server/index.ts` (in a long-running terminal or `nohup`/tmux for now — proper service supervision is deferred)
10. Test: `npm start migdal` — should complete without keyboard input

## Out of scope (deferred)

These are recognized future concerns. Don't implement them as part of this slice; revisit when each becomes a real bottleneck.

| Concern | When to revisit |
|---|---|
| Cross-platform (Windows) packaging | When user actually moves to the Windows machine |
| Containerizing the webhook server | When manually starting `tsx` becomes annoying |
| Containerizing the scrapers | When user wants the scrapers to run on a different host |
| Scheduling (cron / systemd / node-cron) | When the manual flow is trusted enough to automate |
| `balances` table and history | When user wants to view trends or build the UI |
| UI / web dashboard | After history is being collected |
| Playwright browser-server sharing | If/when the project splits into per-scraper containers |
| VNC for first-run setup on a new machine | When user actually sets up on a second machine and finds X11/profiles painful |
| Setup automation script | When the manual setup steps stop fitting in a short README |
| Auth on the webhook | If we ever expose the server outside the tailnet |
| SMS retention / cleanup policy | When `sms_messages` row count actually grows uncomfortably |
