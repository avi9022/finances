import { chromium, type Frame, type Page } from 'playwright';
import { requireEnv } from '../env.js';
import { shouldShowBrowser } from '../lib/browserConfig.js';
import { waitForOtp } from '../lib/otp.js';
import type { Scraper } from '@finances/shared';

const LOGIN_URL = 'https://my.migdal.co.il/mymigdal/process/login';
const OTP_TIMEOUT_MS = 3 * 60 * 1_000;

async function findFrameWith(page: Page, selector: string): Promise<Frame> {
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

export const migdalScraper: Scraper = {
  name: 'Migdal',
  async run(ctx) {
    const onProgress = ctx?.onProgress;
    const log = ctx?.log;
    const signal = ctx?.signal;
    const nationalId = requireEnv('MIGDAL_ID');
    const browser = await chromium.launch({ headless: !shouldShowBrowser('Migdal') });
    const page = await browser.newPage();

    try {
      await onProgress?.('opening login page');
      await page.goto(LOGIN_URL);
      await page.waitForLoadState('domcontentloaded');

      await onProgress?.('filling login form');
      const loginFrame = await findFrameWith(page, 'input[type="number"]');

      const idInput = loginFrame.locator('input[type="number"]');
      await idInput.waitFor({ state: 'visible', timeout: 15_000 });
      await idInput.pressSequentially(nationalId);

      await loginFrame.waitForFunction(
        (): boolean => {
          const btn = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(
            (b) => b.textContent?.includes('המשך'),
          );
          return btn !== undefined && !btn.disabled;
        },
        undefined,
        { timeout: 10_000 },
      );
      const otpStartedAt = new Date();
      await loginFrame.locator('button', { hasText: 'המשך' }).click();

      await log?.info('waiting for OTP from SMS forwarder');
      await onProgress?.('waiting for OTP SMS');
      const otp = await waitForOtp({
        senderPattern: /Migdal/i,
        bodyPattern: /\b(\d{4,8})\b/,
        since: otpStartedAt,
        timeoutMs: OTP_TIMEOUT_MS,
        signal,
      });
      await log?.info('got OTP, submitting');
      await onProgress?.('submitting OTP');

      const otpFrame = await findFrameWith(page, 'input#otp');
      const firstOtp = otpFrame.locator('input#otp');
      await firstOtp.waitFor({ state: 'visible', timeout: 15_000 });
      await firstOtp.click();
      await firstOtp.pressSequentially(otp, { delay: 50 });

      try {
        await otpFrame.locator('button[type="submit"]').click({ timeout: 3_000 });
      } catch {
        void 0;
      }

      await page.waitForURL('**/mymigdal/lobby/**', { timeout: 30_000 });

      await onProgress?.('navigating to pension');
      const lobbyFrame = await findFrameWith(page, 'text=חסכון פנסיוני');
      await lobbyFrame.locator('text=חסכון פנסיוני').first().click();
      await page.waitForLoadState('networkidle', { timeout: 30_000 });

      await onProgress?.('reading balance');

      const contentFrame = await findFrameWith(page, 'text=₪');
      const balance = await contentFrame.evaluate((): number | null => {
        const allEls = Array.from(document.querySelectorAll<Element>('*')).filter(
          (el) => el.childElementCount === 0,
        );

        const labels = ['יתרה כוללת', 'סך הכל', 'שווי נוכחי', 'סכום צבור', 'יתרה'];
        for (const label of labels) {
          for (const el of allEls.filter((el) => el.textContent?.includes(label))) {
            const container = el.closest('[class]') ?? el.parentElement;
            const text = (container?.textContent ?? '').replace(/,/g, '');
            const match = text.match(/\d+\.?\d*/);
            if (match && parseFloat(match[0] ?? '0') > 1_000) return parseFloat(match[0] ?? '0');
          }
        }

        for (const el of allEls.filter((el) => el.textContent?.includes('₪'))) {
          const amount = parseFloat((el.textContent ?? '').replace(/[,₪\s]/g, ''));
          if (!isNaN(amount) && amount > 1_000) return amount;
        }

        return null;
      });

      if (balance === null) {
        throw new Error('Could not locate pension balance on the page');
      }

      return {
        source: 'Migdal',
        accounts: [{ accountNumber: 'Pension', balance, currency: 'ILS' }],
      };
    } finally {
      await browser.close();
    }
  },
};
