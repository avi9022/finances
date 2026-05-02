import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium, type BrowserContext, type Frame } from 'playwright';
import { requireEnv } from '../env.js';
import { waitForOtp } from '../lib/otp.js';
import type { Scraper } from '@finances/shared';

const LOGIN_URL = 'https://www.menoramivt.co.il/customer-login/';
const OTP_TIMEOUT_MS = 5 * 60 * 1_000;
const PROFILE_DIR = path.join(process.cwd(), '.playwright-profiles', 'menora');

async function findFrameWith(context: BrowserContext, selector: string): Promise<Frame> {
  const page = context.pages()[0]!;
  for (const frame of page.frames()) {
    try {
      if (await frame.locator(selector).isVisible({ timeout: 1_000 })) {
        return frame;
      }
    } catch {
      // not in this frame, try next
    }
  }
  return page.mainFrame();
}

export const menoraScraper: Scraper = {
  name: 'Menora',
  async run() {
    const nationalId = requireEnv('MENORA_ID');
    const phone = requireEnv('MENORA_PHONE');

    await mkdir(PROFILE_DIR, { recursive: true });

    // Persistent context preserves cookies & device-trust between runs,
    // so CAPTCHA only triggers on the first run.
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

      const loginFrame = await findFrameWith(context, 'input');

      const idInput = loginFrame.locator('input').first();
      await idInput.waitFor({ state: 'visible', timeout: 15_000 });
      await idInput.pressSequentially(nationalId, { delay: 80 });

      const phoneInput = loginFrame.locator('input').nth(1);
      await phoneInput.pressSequentially(phone, { delay: 80 });

      const submitButton = loginFrame
        .locator('button:visible', { hasText: /שלחו לי קוד|קוד בהודעה|שלח קוד/ })
        .first();
      await submitButton.waitFor({ state: 'visible', timeout: 5_000 });

      // Capture cutoff BEFORE the click — SMS arrives after.
      const otpStartedAt = new Date();
      await submitButton.click();

      console.log('Waiting for OTP from SMS forwarder...');
      const otp = await waitForOtp({
        senderPattern: /Menora|מנורה/i,
        bodyPattern: /\b(\d{4,8})\b/,
        since: otpStartedAt,
        timeoutMs: OTP_TIMEOUT_MS,
      });
      console.log('Got OTP, filling form');

      // OTP form has 6 single-digit <input>s; first has id="otp-input-1" with maxlength=6
      // (auto-advance fills the rest).
      const otpFrame = await findFrameWith(context, 'input#otp-input-1');
      const firstOtp = otpFrame.locator('input#otp-input-1');
      await firstOtp.waitFor({ state: 'visible', timeout: 15_000 });
      await firstOtp.click();
      await firstOtp.pressSequentially(otp, { delay: 50 });

      // Submit. Form may auto-submit on the 6th digit.
      try {
        await otpFrame.locator('button[data-mnr-bo="send-code-btn"]').click({ timeout: 3_000 });
      } catch {
        // Auto-submitted on the last digit — fine.
      }

      await page.waitForURL((url) => !url.href.includes('customer-login'), {
        timeout: 30_000,
      });

      // The dashboard is an SPA — wait for the balance widget to render.
      // The balance is shown directly on the dashboard; no further navigation needed.
      await page.locator('[data-mnr-bo="-title-text"]').first().waitFor({ state: 'visible', timeout: 30_000 });

      // tsx/esbuild's keepNames wraps ALL named functions (declarations + const arrows) with
      // __name() — which crashes in the browser context. Only inline anonymous arrows are safe.
      const balance = await page.evaluate((): number | null => {
        for (const el of Array.from(document.querySelectorAll<HTMLElement>('span, div'))) {
          if (el.textContent?.trim() === 'כמה יש לי בקופה') {
            const valueEl = el.closest('.sec-sub-title-wrapper')?.querySelector('[data-mnr-bo="-title-text"]');
            if (valueEl) {
              const amount = parseFloat((valueEl.textContent ?? '').replace(/[₪,\s]/g, ''));
              if (!isNaN(amount) && amount > 100) return amount;
            }
          }
        }
        return null;
      });

      if (balance === null) {
        const candidates = await page.evaluate((): string[] =>
          Array.from(document.querySelectorAll('[data-mnr-bo="-title-text"]'))
            .map((el) => el.textContent?.trim() ?? '')
            .filter(Boolean),
        );
        console.log('Balance not found. data-mnr-bo="-title-text" values on page:', candidates);
        throw new Error('Could not locate קרן השתלמות balance — check console output above');
      }

      return {
        source: 'Menora',
        accounts: [{ accountNumber: 'השתלמות', balance, currency: 'ILS' }],
      };
    } finally {
      await context.close();
    }
  },
};
