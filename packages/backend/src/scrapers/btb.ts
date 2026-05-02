import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { requireEnv } from '../env.js';
import { waitForOtp } from '../lib/otp.js';
import type { Scraper } from '@finances/shared';

const LOGIN_URL = 'https://investors.btbisrael.co.il/login/Initial';
const OTP_TIMEOUT_MS = 5 * 60 * 1_000;
const PROFILE_DIR = path.join(process.cwd(), '.playwright-profiles', 'btb');

export const btbScraper: Scraper = {
  name: 'BTB',
  async run() {
    const nationalId = requireEnv('BTB_ID');

    await mkdir(PROFILE_DIR, { recursive: true });

    // Persistent context preserves reCAPTCHA / device trust between runs.
    const context = await chromium.launchPersistentContext(PROFILE_DIR, {
      headless: false,
      args: ['--disable-blink-features=AutomationControlled'],
      viewport: { width: 1280, height: 800 },
    });

    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
    });

    const page = context.pages()[0] ?? (await context.newPage());

    try {
      await page.goto(LOGIN_URL);
      await page.waitForLoadState('domcontentloaded');

      // The ID input is a Material Design <input type="tel"> with a floating label
      // (no `placeholder` attribute), so target by type — it's the only tel input on the page.
      const idInput = page.locator('input[type="tel"]').first();
      await idInput.waitFor({ state: 'visible', timeout: 15_000 });
      await idInput.pressSequentially(nationalId, { delay: 80 });

      const smsButton = page.getByRole('button', { name: 'שלחו סיסמה ב-SMS' });
      await smsButton.waitFor({ state: 'visible', timeout: 5_000 });

      // Capture cutoff BEFORE the click — the SMS arrives after.
      const otpStartedAt = new Date();
      await smsButton.click();

      console.log('Waiting for OTP from SMS forwarder...');
      const otp = await waitForOtp({
        senderPattern: /BTB|ביטיבי/i,
        bodyPattern: /\b(\d{4,8})\b/,
        since: otpStartedAt,
        timeoutMs: OTP_TIMEOUT_MS,
      });
      console.log('Got OTP, filling form');

      // OTP page: single <input formcontrolname="otpCode" maxlength="6"> + submit button "לביצוע אימות".
      const otpInput = page.locator('input[formcontrolname="otpCode"]');
      await otpInput.waitFor({ state: 'visible', timeout: 15_000 });
      await otpInput.click();
      await otpInput.pressSequentially(otp, { delay: 50 });

      try {
        await page.locator('button', { hasText: 'לביצוע אימות' }).click({ timeout: 3_000 });
      } catch {
        // Form auto-submitted on the last digit — fine.
      }

      await page.waitForURL((url) => !url.pathname.includes('/login/'), {
        timeout: 30_000,
      });
      console.log(`Logged in. Current URL: ${page.url()}`);

      // The dashboard shows the consolidated portfolio total under the label "סכום תיק כולל".
      // Wait for the label to render, then poll the smallest ancestor whose text starts with
      // that label and contains a ₪ amount (smallest = the immediate label+value container).
      await page.getByText('סכום תיק כולל').first().waitFor({ state: 'visible', timeout: 30_000 });

      let balance: number | null = null;
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline) {
        balance = await page.evaluate((): number | null => {
          let best: { length: number; amount: number } | null = null;
          for (const el of Array.from(document.querySelectorAll<HTMLElement>('div, span'))) {
            const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
            if (!text.startsWith('סכום תיק כולל')) continue;
            const matched = text.match(/₪([\d,]+(?:\.\d+)?)/)?.[1];
            if (!matched) continue;
            const amount = parseFloat(matched.replace(/,/g, ''));
            if (isNaN(amount) || amount <= 0) continue;
            if (best === null || text.length < best.length) {
              best = { length: text.length, amount };
            }
          }
          return best === null ? null : best.amount;
        });
        if (balance !== null) break;
        await page.waitForTimeout(500);
      }

      if (balance === null) {
        throw new Error('Could not read BTB portfolio total within 20s');
      }

      return {
        source: 'BTB',
        accounts: [{ accountNumber: 'תיק כולל', balance, currency: 'ILS' }],
      };
    } finally {
      await context.close();
    }
  },
};
