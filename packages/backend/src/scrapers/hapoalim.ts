import { CompanyTypes, createScraper } from 'israeli-bank-scrapers';
import { requireEnv } from '../env.js';
import type { Scraper } from '@finances/shared';

export const hapoalimScraper: Scraper = {
  name: 'Hapoalim',
  async run() {
    const credentials = {
      userCode: requireEnv('HAPOALIM_USER_CODE'),
      password: requireEnv('HAPOALIM_PASSWORD'),
    };

    const oneMonthAgo = new Date();
    oneMonthAgo.setMonth(oneMonthAgo.getMonth() - 1);

    const scraper = createScraper({
      companyId: CompanyTypes.hapoalim,
      startDate: oneMonthAgo,
      combineInstallments: false,
      showBrowser: true,
      timeout: 180000, // 3 minutes — enough time to receive and enter OTP
    });

    const result = await scraper.scrape(credentials);

    if (!result.success) {
      throw new Error(
        `Hapoalim scrape failed: ${result.errorType ?? 'unknown'} ${result.errorMessage ?? ''}`,
      );
    }

    const accounts = (result.accounts ?? []).map((a) => ({
      accountNumber: a.accountNumber,
      balance: a.balance ?? 0,
      currency: 'ILS',
    }));

    return { source: 'Hapoalim', accounts };
  },
};
