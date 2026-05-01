CREATE TABLE sms_messages (
  id          BIGSERIAL PRIMARY KEY,
  sender      TEXT NOT NULL,
  body        TEXT NOT NULL,
  raw_payload JSONB NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
