import { setTimeout as sleep } from 'node:timers/promises';
import { getPool } from './db.js';

/**
 * Extract an OTP code from an SMS body using a regex with capture group 1 = digits.
 * Returns null if the regex doesn't match or has no capture group.
 */
export function extractOtp(body: string, pattern: RegExp): string | null {
  const match = body.match(pattern);
  if (!match || typeof match[1] !== 'string') return null;
  return match[1];
}

export type WaitForOtpOptions = {
  /** Regex matched against the `sender` column. */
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
    // We compare against `created_at` (when the server inserted the row), not a phone-side
    // timestamp — phone forwarders' timestamp formats vary too much to be worth normalizing.
    const result = await pool.query<{ sender: string; body: string }>(
      `SELECT sender, body FROM sms_messages
       WHERE created_at > $1
       ORDER BY created_at ASC`,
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
