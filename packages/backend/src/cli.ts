import './env.js';
import { insertBalances } from './lib/balances.js';
import { closePool } from './lib/db.js';
import { blinkScraper } from './scrapers/blink.js';
import { btbScraper } from './scrapers/btb.js';
import { exodusScraper } from './scrapers/exodus.js';
import { hapoalimScraper } from './scrapers/hapoalim.js';
import { leumiScraper } from './scrapers/leumi.js';
import { meitavScraper } from './scrapers/meitav.js';
import { menoraScraper } from './scrapers/menora.js';
import { migdalScraper } from './scrapers/migdal.js';
import type { Scraper } from '@finances/shared';

const allScrapers: Scraper[] = [
  hapoalimScraper,
  leumiScraper,
  exodusScraper,
  migdalScraper,
  menoraScraper,
  meitavScraper,
  btbScraper,
  blinkScraper,
];

const filter = process.argv.slice(2).map((a) => a.toLowerCase());
const scrapers = filter.length
  ? allScrapers.filter((s) => filter.includes(s.name.toLowerCase()))
  : allScrapers;

if (filter.length && scrapers.length === 0) {
  console.error(`No scrapers found matching: ${filter.join(', ')}`);
  console.error(`Available: ${allScrapers.map((s) => s.name.toLowerCase()).join(', ')}`);
  process.exit(1);
}

const formatter = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS' });

for (const scraper of scrapers) {
  console.log(`\n=== ${scraper.name} ===`);
  try {
    const result = await scraper.run();
    for (const account of result.accounts) {
      console.log(`  ${account.accountNumber}: ${formatter.format(account.balance)}`);
    }
    await insertBalances(result);
  } catch (error) {
    console.error(`  FAILED: ${error instanceof Error ? error.message : error}`);
  }
}

await closePool();
