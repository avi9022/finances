import { CompanyTypes, createScraper } from 'israeli-bank-scrapers';
import { requireEnv } from '../env.js';
import { shouldShowBrowser } from '../lib/browserConfig.js';
import type { Scraper } from '@finances/shared';

export const leumiScraper: Scraper = {
  name: 'Leumi',
  async run(ctx) {
    const onProgress = ctx?.onProgress;
    const log = ctx?.log;
    void log;
    const credentials = {
      username: requireEnv('LEUMI_USERNAME'),
      password: requireEnv('LEUMI_PASSWORD'),
    };

    const oneMonthAgo = new Date();
    oneMonthAgo.setMonth(oneMonthAgo.getMonth() - 1);

    const scraper = createScraper({
      companyId: CompanyTypes.leumi,
      startDate: oneMonthAgo,
      combineInstallments: false,
      showBrowser: shouldShowBrowser('Leumi'),
    });

    await onProgress?.('logging in');
    const result = await scraper.scrape(credentials);
    await onProgress?.('reading accounts');

    if (!result.success) {
      throw new Error(
        `Leumi scrape failed: ${result.errorType ?? 'unknown'} ${result.errorMessage ?? ''}`,
      );
    }

    const accounts = (result.accounts ?? []).map((a) => ({
      accountNumber: a.accountNumber,
      balance: a.balance ?? 0,
      currency: 'ILS',
    }));

    return { source: 'Leumi', accounts };
  },
};
