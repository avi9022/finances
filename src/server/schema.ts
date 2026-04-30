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
