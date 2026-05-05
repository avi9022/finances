import { setTimeout as sleep } from 'node:timers/promises';
import { getPool } from './db.js';

export function extractOtp(body: string, pattern: RegExp): string | null {
  const match = body.match(pattern);
  if (!match || typeof match[1] !== 'string') return null;
  return match[1];
}

export type WaitForOtpOptions = {
  senderPattern: RegExp;
  bodyPattern: RegExp;
  since: Date;
  timeoutMs?: number;
  pollIntervalMs?: number;
  signal?: AbortSignal;
};

export class OtpTimeoutError extends Error {
  constructor(senderPattern: RegExp, timeoutMs: number) {
    super(`No SMS matching ${senderPattern} within ${timeoutMs}ms`);
    this.name = 'OtpTimeoutError';
  }
}

export class CancelledError extends Error {
  constructor() {
    super('cancelled');
    this.name = 'CancelledError';
  }
}

export async function waitForOtp(opts: WaitForOtpOptions): Promise<string> {
  const timeoutMs = opts.timeoutMs ?? 90_000;
  const pollIntervalMs = opts.pollIntervalMs ?? 1_000;
  const deadline = Date.now() + timeoutMs;
  const pool = getPool();

  while (Date.now() < deadline) {
    if (opts.signal?.aborted) throw new CancelledError();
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
    try {
      await sleep(pollIntervalMs, undefined, { signal: opts.signal });
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') throw new CancelledError();
      throw e;
    }
  }

  throw new OtpTimeoutError(opts.senderPattern, timeoutMs);
}
