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

const TOTAL_TIMEOUT_MS = 30 * 60 * 1_000; // 30 minutes
const PER_ATTEMPT_TIMEOUT_MS = 30_000; // 30 seconds per re-trigger

export const blinkScraper: Scraper = {
  name: 'Blink',
  async run() {
    const triggerUrl = requireEnv('BLINK_TRIGGER_URL');

    // The MacroDroid macro has a `Keyguard NOT locked` constraint, so the trigger is
    // a no-op when the phone is locked. We retry the trigger every 30 seconds; whenever
    // the phone happens to be unlocked, the next trigger fires the macro and the balance
    // row arrives. Eventual consistency — succeeds on the next unlock window.
    const startedAt = new Date();
    const deadline = Date.now() + TOTAL_TIMEOUT_MS;
    let attempts = 0;

    while (Date.now() < deadline) {
      attempts++;
      const triggerRes = await fetch(triggerUrl, { method: 'POST' });
      if (!triggerRes.ok) {
        throw new Error(`MacroDroid trigger failed: HTTP ${triggerRes.status}`);
      }
      console.log(`Triggered Blink macro (attempt ${attempts}); waiting for balance...`);

      try {
        const usdRaw = await waitForOtp({
          senderPattern: /^Blink-Balance$/,
          bodyPattern: /^(\d+(?:\.\d+)?)$/,
          since: startedAt,
          timeoutMs: PER_ATTEMPT_TIMEOUT_MS,
        });

        const usdToIls = await getUsdToIlsRate();
        const ils = parseFloat(usdRaw) * usdToIls;

        return {
          source: 'Blink',
          accounts: [{ accountNumber: `USD (${usdRaw})`, balance: ils, currency: 'ILS' }],
        };
      } catch (e) {
        if (!(e instanceof OtpTimeoutError)) throw e;
        console.log('No balance yet — phone likely locked. Re-triggering...');
      }
    }

    throw new Error(
      `Blink balance never arrived within ${Math.round(TOTAL_TIMEOUT_MS / 60_000)} minutes — unlock the phone or check MacroDroid logs`,
    );
  },
};
