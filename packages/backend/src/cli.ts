import './env.js';
import { insertBalances } from './lib/balances.js';
import { closePool } from './lib/db.js';
import { allScrapers } from './lib/runScrapers.js';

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
