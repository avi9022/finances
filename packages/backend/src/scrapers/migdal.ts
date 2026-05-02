import { chromium, type Frame, type Page } from 'playwright';
import { requireEnv } from '../env.js';
import { waitForOtp } from '../lib/otp.js';
import type { Scraper } from '@finances/shared';

const LOGIN_URL = 'https://my.migdal.co.il/mymigdal/process/login';
const OTP_TIMEOUT_MS = 3 * 60 * 1_000;

// Wix embeds content in nested iframes — find the frame that contains a given selector
async function findFrameWith(page: Page, selector: string): Promise<Frame> {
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

export const migdalScraper: Scraper = {
  name: 'Migdal',
  async run() {
    const nationalId = requireEnv('MIGDAL_ID');
    const browser = await chromium.launch({ headless: false });
    const page = await browser.newPage();

    try {
      await page.goto(LOGIN_URL);
      await page.waitForLoadState('domcontentloaded');

      // Find the frame that actually contains the login form
      const loginFrame = await findFrameWith(page, 'input[type="number"]');

      // Type ID character by character so Wix's event handlers fire and enable the button
      const idInput = loginFrame.locator('input[type="number"]');
      await idInput.waitFor({ state: 'visible', timeout: 15_000 });
      await idInput.pressSequentially(nationalId);

      // Wait for the button to become enabled, then click within the same frame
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
      // Capture cutoff BEFORE the click — the SMS will arrive after.
      const otpStartedAt = new Date();
      await loginFrame.locator('button', { hasText: 'המשך' }).click();

      // OTP arrives via SMS forwarder → webhook → Postgres. Poll for it.
      console.log('Waiting for OTP from SMS forwarder...');
      const otp = await waitForOtp({
        senderPattern: /Migdal/i,
        bodyPattern: /\b(\d{4,8})\b/,
        since: otpStartedAt,
        timeoutMs: OTP_TIMEOUT_MS,
      });
      console.log('Got OTP, filling form');

      // OTP form has 6 single-digit <input>s; first has id="otp", others auto-advance.
      // pressSequentially on the first input lets Angular's per-keystroke focus shift do the work.
      const otpFrame = await findFrameWith(page, 'input#otp');
      const firstOtp = otpFrame.locator('input#otp');
      await firstOtp.waitFor({ state: 'visible', timeout: 15_000 });
      await firstOtp.click();
      await firstOtp.pressSequentially(otp, { delay: 50 });

      // Submit. The form may auto-submit on the 6th digit; the explicit click is a safety net.
      try {
        await otpFrame.locator('button[type="submit"]').click({ timeout: 3_000 });
      } catch {
        // Form auto-submitted on the last digit — fine.
      }

      await page.waitForURL('**/mymigdal/lobby/**', { timeout: 30_000 });

      // Navigate to pension savings
      const lobbyFrame = await findFrameWith(page, 'text=חסכון פנסיוני');
      await lobbyFrame.locator('text=חסכון פנסיוני').first().click();
      await page.waitForLoadState('networkidle', { timeout: 30_000 });

      // Find the frame with content and extract balance
      const contentFrame = await findFrameWith(page, 'text=₪');
      const balance = await contentFrame.evaluate((): number | null => {
        const allEls = Array.from(document.querySelectorAll<Element>('*')).filter(
          (el) => el.childElementCount === 0,
        );

        // Try label-based approach first
        const labels = ['יתרה כוללת', 'סך הכל', 'שווי נוכחי', 'סכום צבור', 'יתרה'];
        for (const label of labels) {
          for (const el of allEls.filter((el) => el.textContent?.includes(label))) {
            const container = el.closest('[class]') ?? el.parentElement;
            const text = (container?.textContent ?? '').replace(/,/g, '');
            const match = text.match(/\d+\.?\d*/);
            if (match && parseFloat(match[0] ?? '0') > 1_000) return parseFloat(match[0] ?? '0');
          }
        }

        // Fall back: parse the first ₪ amount > 1,000 on the page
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
