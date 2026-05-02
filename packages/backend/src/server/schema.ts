/**
 * Case-insensitive prefix allowlist. The forwarder reports the originating address as it
 * appears on the phone — banks vary: "Migdal", "BTB-Israel", "Menora-Mivt", etc. We accept
 * anything that starts with one of these (case-insensitive) so suffix variants pass without
 * needing an exact-match entry per variant.
 */
export const ALLOWED_SENDER_PREFIXES = [
  'Hapoalim',
  'Leumi',
  'Migdal',
  'Menora',
  'Meitav',
  'BTB',
] as const;

export type ParsedSmsRequest = {
  sender: string;
  body: string;
};

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

function isAllowedSender(sender: string): boolean {
  const lower = sender.toLowerCase();
  return ALLOWED_SENDER_PREFIXES.some((prefix) => lower.startsWith(prefix.toLowerCase()));
}

export function parseSmsRequest(input: unknown): ParseResult<ParsedSmsRequest> {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'request body must be a JSON object' };
  }
  const raw = input as Record<string, unknown>;

  if (typeof raw.sender !== 'string') {
    return { ok: false, error: 'sender must be a string' };
  }
  if (!isAllowedSender(raw.sender)) {
    return {
      ok: false,
      error: `sender must start with one of: ${ALLOWED_SENDER_PREFIXES.join(', ')} (got: ${raw.sender})`,
    };
  }

  if (typeof raw.body !== 'string' || raw.body.length === 0) {
    return { ok: false, error: 'body must be a non-empty string' };
  }

  return {
    ok: true,
    value: {
      sender: raw.sender,
      body: raw.body,
    },
  };
}
