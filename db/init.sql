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

CREATE TABLE investment_transfers (
  id              BIGSERIAL PRIMARY KEY,
  source          TEXT NOT NULL,
  account_number  TEXT NOT NULL,
  amount          NUMERIC(14, 2) NOT NULL,
  currency        TEXT NOT NULL DEFAULT 'ILS',
  occurred_at     DATE NOT NULL,
  note            TEXT
);
CREATE INDEX idx_transfers_source_date ON investment_transfers (source, occurred_at);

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

CREATE TABLE IF NOT EXISTS logs (
  id        BIGSERIAL PRIMARY KEY,
  ts        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  level     TEXT NOT NULL,
  message   TEXT NOT NULL,
  run_id    BIGINT,
  job_id    UUID,
  source    TEXT,
  data      JSONB
);
CREATE INDEX IF NOT EXISTS idx_logs_ts ON logs (ts DESC);
CREATE INDEX IF NOT EXISTS idx_logs_run ON logs (run_id, ts DESC) WHERE run_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_logs_job ON logs (job_id, ts DESC) WHERE job_id IS NOT NULL;
