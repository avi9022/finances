import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium, type BrowserContext, type Frame } from 'playwright';
import { requireEnv } from '../env.js';
import { shouldShowBrowser } from '../lib/browserConfig.js';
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
      void 0;
    }
  }
  return page.mainFrame();
}

export const menoraScraper: Scraper = {
  name: 'Menora',
  async run(ctx) {
    const onProgress = ctx?.onProgress;
    const log = ctx?.log;
    const signal = ctx?.signal;
    const nationalId = requireEnv('MENORA_ID');
    const phone = requireEnv('MENORA_PHONE');

    await mkdir(PROFILE_DIR, { recursive: true });

    const context = await chromium.launchPersistentContext(PROFILE_DIR, {
      headless: !shouldShowBrowser('Menora'),
      args: ['--disable-blink-features=AutomationControlled'],
      viewport: { width: 1280, height: 800 },
    });

    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
    });

    const page = context.pages()[0] ?? (await context.newPage());

    try {
      await onProgress?.('opening login page');
      await page.goto(LOGIN_URL);
      await page.waitForLoadState('domcontentloaded');

      await onProgress?.('filling login form');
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

      const otpStartedAt = new Date();
      await submitButton.click();

      await log?.info('waiting for OTP from SMS forwarder');
      await onProgress?.('waiting for OTP SMS');
      const otp = await waitForOtp({
        senderPattern: /Menora|מנורה/i,
        bodyPattern: /\b(\d{4,8})\b/,
        since: otpStartedAt,
        timeoutMs: OTP_TIMEOUT_MS,
        signal,
      });
      await log?.info('got OTP, submitting');
      await onProgress?.('submitting OTP');

      const otpFrame = await findFrameWith(context, 'input#otp-input-1');
      const firstOtp = otpFrame.locator('input#otp-input-1');
      await firstOtp.waitFor({ state: 'visible', timeout: 15_000 });
      await firstOtp.click();
      await firstOtp.pressSequentially(otp, { delay: 50 });

      try {
        await otpFrame.locator('button[data-mnr-bo="send-code-btn"]').click({ timeout: 3_000 });
      } catch {
        void 0;
      }

      await page.waitForURL((url) => !url.href.includes('customer-login'), {
        timeout: 30_000,
      });

      await onProgress?.('reading balance');
      await page.locator('[data-mnr-bo="-title-text"]').first().waitFor({ state: 'visible', timeout: 30_000 });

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
        await log?.error('balance not found', { candidateValues: candidates });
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
