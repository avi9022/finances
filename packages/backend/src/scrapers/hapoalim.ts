import { CompanyTypes, createScraper } from 'israeli-bank-scrapers';
import { requireEnv } from '../env.js';
import { shouldShowBrowser } from '../lib/browserConfig.js';
import type { Scraper } from '@finances/shared';

export const hapoalimScraper: Scraper = {
  name: 'Hapoalim',
  async run(ctx) {
    const onProgress = ctx?.onProgress;
    const log = ctx?.log;
    void log;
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
      showBrowser: shouldShowBrowser('Hapoalim'),
      timeout: 180000,
    });

    await onProgress?.('logging in');
    const result = await scraper.scrape(credentials);
    await onProgress?.('reading accounts');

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
