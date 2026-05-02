import type { BalancesResponse, ScrapeResult } from '@finances/shared';
import { getPool } from './db.js';

export async function insertBalances(result: ScrapeResult): Promise<void> {
  if (result.accounts.length === 0) return;
  const pool = getPool();
  const values: string[] = [];
  const params: unknown[] = [];
  for (const acc of result.accounts) {
    const i = params.length;
    values.push(`($${i + 1}, $${i + 2}, $${i + 3}, $${i + 4})`);
    params.push(result.source, acc.accountNumber, acc.balance, acc.currency);
  }
  await pool.query(
    `INSERT INTO balances (source, account_number, balance, currency)
     VALUES ${values.join(', ')}`,
    params,
  );
}

type LatestRow = {
  source: string;
  currency: string;
  scraped_at: Date;
  balance: string;
  account_count: string;
};

export async function queryLatestBalances(): Promise<BalancesResponse> {
  const pool = getPool();
  const { rows } = await pool.query<LatestRow>(
    `SELECT source, currency,
            MAX(scraped_at) AS scraped_at,
            SUM(balance) AS balance,
            COUNT(*) AS account_count
     FROM (
       SELECT DISTINCT ON (source, account_number) *
       FROM balances
       ORDER BY source, account_number, scraped_at DESC
     ) latest_per_account
     GROUP BY source, currency
     ORDER BY balance DESC`,
  );

  const providers = rows.map((r) => ({
    source: r.source,
    balance: parseFloat(r.balance),
    currency: 'ILS' as const,
    scrapedAt: r.scraped_at.toISOString(),
    accountCount: parseInt(r.account_count, 10),
  }));

  const total = providers.reduce((sum, p) => sum + p.balance, 0);
  const asOf =
    providers.length === 0
      ? new Date(0).toISOString()
      : providers.map((p) => p.scrapedAt).sort()[0]!;

  return { providers, total, currency: 'ILS', asOf };
}
