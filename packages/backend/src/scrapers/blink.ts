import { requireEnv } from '../env.js';
import { OtpTimeoutError, waitForOtp } from '../lib/otp.js';
import type { Scraper } from '@finances/shared';

async function getUsdToIlsRate(): Promise<number> {
  const res = await fetch(
    'https://api.coingecko.com/api/v3/simple/price?ids=tether&vs_currencies=ils',
  );
  if (!res.ok) throw new Error(`CoinGecko fetch failed: ${res.status}`);
  const data = (await res.json()) as { tether?: { ils?: number } };
  const rate = data.tether?.ils;
  if (!rate) throw new Error('Incomplete USD/ILS rate from CoinGecko');
  return rate;
}

const TOTAL_TIMEOUT_MS = 30 * 60 * 1_000;
const PER_ATTEMPT_TIMEOUT_MS = 30_000;

export const blinkScraper: Scraper = {
  name: 'Blink',
  async run(ctx) {
    const onProgress = ctx?.onProgress;
    const log = ctx?.log;
    const signal = ctx?.signal;
    const triggerUrl = requireEnv('BLINK_TRIGGER_URL');

    const startedAt = new Date();
    const deadline = Date.now() + TOTAL_TIMEOUT_MS;
    let attempts = 0;

    while (Date.now() < deadline) {
      attempts++;
      await onProgress?.(`triggering phone macro (attempt ${attempts})`);
      const triggerRes = await fetch(triggerUrl, { method: 'POST' });
      if (!triggerRes.ok) {
        throw new Error(`MacroDroid trigger failed: HTTP ${triggerRes.status}`);
      }
      await log?.info(`triggered Blink macro`, { attempt: attempts });
      await onProgress?.('waiting for phone to send balance');

      try {
        const usdRaw = await waitForOtp({
          senderPattern: /^Blink-Balance$/,
          bodyPattern: /^(\d+(?:\.\d+)?)$/,
          since: startedAt,
          timeoutMs: PER_ATTEMPT_TIMEOUT_MS,
          signal,
        });

        await onProgress?.('converting USD to ILS');
        const usdToIls = await getUsdToIlsRate();
        const ils = parseFloat(usdRaw) * usdToIls;

        return {
          source: 'Blink',
          accounts: [{ accountNumber: `USD (${usdRaw})`, balance: ils, currency: 'ILS' }],
        };
      } catch (e) {
        if (!(e instanceof OtpTimeoutError)) throw e;
        await log?.warn('no balance yet — phone likely locked, re-triggering');
      }
    }

    throw new Error(
      `Blink balance never arrived within ${Math.round(TOTAL_TIMEOUT_MS / 60_000)} minutes — unlock the phone or check MacroDroid logs`,
    );
  },
};
