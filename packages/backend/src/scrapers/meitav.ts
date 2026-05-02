import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { requireEnv } from '../env.js';
import { waitForOtp } from '../lib/otp.js';
import type { Scraper } from '@finances/shared';

const LOGIN_URL = 'https://customers.meitav.co.il/v2/login/loginAmit';
const OTP_TIMEOUT_MS = 5 * 60 * 1_000;
const PROFILE_DIR = path.join(process.cwd(), '.playwright-profiles', 'meitav');

const PHONE_PREFIXES = ['050', '051', '052', '053', '054', '055', '057', '058'];

export const meitavScraper: Scraper = {
  name: 'Meitav',
  async run() {
    const nationalId = requireEnv('MEITAV_ID');

    let phone = requireEnv('MEITAV_PHONE').replace(/\D/g, '');
    if (phone.startsWith('972')) phone = '0' + phone.slice(3);
    const prefix = PHONE_PREFIXES.find((p) => phone.startsWith(p));
    if (!prefix) {
      throw new Error(`MEITAV_PHONE must start with one of: ${PHONE_PREFIXES.join(', ')}`);
    }
    const phoneRest = phone.slice(prefix.length);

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

      // Fill ID
      const idInput = page.getByPlaceholder('*מספר תעודת זהות');
      await idInput.waitFor({ state: 'visible', timeout: 15_000 });
      await idInput.pressSequentially(nationalId, { delay: 80 });

      // Select phone prefix dropdown
      await page.locator('select').first().selectOption(prefix);

      // Fill phone number (without prefix)
      const phoneInput = page.getByPlaceholder('*מספר טלפון');
      await phoneInput.pressSequentially(phoneRest, { delay: 80 });

      // Submit
      const submitButton = page.getByRole('button', { name: 'אישור' });
      await submitButton.waitFor({ state: 'visible', timeout: 5_000 });

      // Capture cutoff BEFORE the click — SMS arrives after.
      const otpStartedAt = new Date();
      await submitButton.click();

      console.log('Waiting for OTP from SMS forwarder...');
      const otp = await waitForOtp({
        senderPattern: /Meitav|מיטב/i,
        bodyPattern: /\b(\d{4,8})\b/,
        since: otpStartedAt,
        timeoutMs: OTP_TIMEOUT_MS,
      });
      console.log('Got OTP, filling form');

      // OTP page: single <input id="codeDigitsInput" maxlength="6"> + submit button with ng-click="confirmPassword()".
      const otpInput = page.locator('input#codeDigitsInput');
      await otpInput.waitFor({ state: 'visible', timeout: 15_000 });
      await otpInput.click();
      await otpInput.pressSequentially(otp, { delay: 50 });

      // Click the OTP submit button. Playwright waits for it to be enabled (form valid).
      await page.locator('button[ng-click="confirmPassword()"]').click({ timeout: 10_000 });

      await page.waitForURL((url) => !url.pathname.includes('/login/'), {
        timeout: 30_000,
      });

      // The dashboard's total-savings widget has stable class names: .mainInfoItem.totalItem
      // contains a label "סה"כ חיסכון בגמל ופנסיה" and an <input> whose value is the balance.
      // The input starts at ₪0.00 and updates once data loads — poll until populated.
      const totalItem = page.locator('.mainInfoItem.totalItem');
      await totalItem.waitFor({ state: 'visible', timeout: 30_000 });
      const balanceInput = totalItem.locator('input').first();

      let balance: number | null = null;
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline) {
        const raw = await balanceInput.inputValue();
        const amount = parseFloat(raw.replace(/[₪,\s]/g, ''));
        if (!isNaN(amount) && amount > 0) {
          balance = amount;
          break;
        }
        await page.waitForTimeout(500);
      }

      if (balance === null) {
        throw new Error('Could not read non-zero balance from .mainInfoItem.totalItem widget within 20s');
      }

      return {
        source: 'Meitav',
        accounts: [{ accountNumber: 'סה"כ חיסכון', balance, currency: 'ILS' }],
      };
    } finally {
      await context.close();
    }
  },
};
