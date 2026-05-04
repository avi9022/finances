CREATE TABLE sms_messages (
  id          BIGSERIAL PRIMARY KEY,
  sender      TEXT NOT NULL,
  body        TEXT NOT NULL,
  raw_payload JSONB NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE balances (
  id              BIGSERIAL PRIMARY KEY,
  source          TEXT NOT NULL,
  account_number  TEXT NOT NULL,
  balance         NUMERIC(14, 2) NOT NULL,
  currency        TEXT NOT NULL,
  scraped_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_balances_source_scraped ON balances (source, scraped_at DESC);

CREATE TABLE IF NOT EXISTS runs (
  id           BIGSERIAL PRIMARY KEY,
  triggered_by TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS job_progress (
  job_id     UUID PRIMARY KEY,
  step       TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
