import type {
  BalancesResponse,
  MonthlyHistoryResponse,
  ProviderHistoryPoint,
  ProviderHistoryResponse,
  ProviderTransfersResponse,
  ScrapeResult,
} from '@finances/shared';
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
    `SELECT b.source, b.currency,
            MAX(b.scraped_at) AS scraped_at,
            SUM(b.balance) AS balance,
            COUNT(*) AS account_count
     FROM balances b
     INNER JOIN (
       SELECT source, MAX(scraped_at) AS latest
       FROM balances
       GROUP BY source
     ) m ON b.source = m.source AND b.scraped_at = m.latest
     GROUP BY b.source, b.currency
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

type HistoryRow = {
  scraped_at: Date;
  account_number: string;
  balance: string;
};

export async function queryProviderHistory(
  source: string,
): Promise<ProviderHistoryResponse> {
  const pool = getPool();
  const { rows } = await pool.query<HistoryRow>(
    `SELECT scraped_at, account_number, balance
     FROM balances
     WHERE source = $1
     ORDER BY scraped_at ASC, account_number ASC`,
    [source],
  );

  const byTime = new Map<string, ProviderHistoryPoint>();
  for (const r of rows) {
    const key = r.scraped_at.toISOString();
    let point = byTime.get(key);
    if (!point) {
      point = { scrapedAt: key, total: 0, accounts: [] };
      byTime.set(key, point);
    }
    const balance = parseFloat(r.balance);
    point.accounts.push({ accountNumber: r.account_number, balance });
    point.total += balance;
  }

  return {
    source,
    currency: 'ILS',
    points: Array.from(byTime.values()),
  };
}

type TransferRow = {
  occurred_at: string;
  account_number: string;
  amount: string;
};

export async function queryProviderTransfers(
  source: string,
): Promise<ProviderTransfersResponse> {
  const pool = getPool();
  const { rows } = await pool.query<TransferRow>(
    `SELECT to_char(occurred_at, 'YYYY-MM-DD') AS occurred_at,
            account_number, amount
     FROM investment_transfers
     WHERE source = $1
     ORDER BY occurred_at ASC, id ASC`,
    [source],
  );

  let totalDeposited = 0;
  const transfers = rows.map((r) => {
    const amount = parseFloat(r.amount);
    totalDeposited += amount;
    return {
      occurredAt: r.occurred_at,
      accountNumber: r.account_number,
      amount,
    };
  });

  return {
    source,
    currency: 'ILS',
    transfers,
    totalDeposited,
  };
}

type MonthlyRow = {
  source: string;
  month: string;
  balance: string;
};

export async function queryMonthlyHistory(): Promise<MonthlyHistoryResponse> {
  const pool = getPool();
  const { rows } = await pool.query<MonthlyRow>(
    `WITH latest_per_source_month AS (
       SELECT source,
              date_trunc('month', scraped_at) AS bucket,
              MAX(scraped_at) AS latest
       FROM balances
       GROUP BY source, date_trunc('month', scraped_at)
     )
     SELECT l.source,
            to_char(l.bucket, 'YYYY-MM') AS month,
            SUM(b.balance) AS balance
     FROM latest_per_source_month l
     JOIN balances b ON b.source = l.source AND b.scraped_at = l.latest
     GROUP BY l.source, l.bucket
     ORDER BY l.source, l.bucket`,
  );

  const bySource = new Map<string, { source: string; points: { month: string; balance: number }[] }>();
  for (const r of rows) {
    let series = bySource.get(r.source);
    if (!series) {
      series = { source: r.source, points: [] };
      bySource.set(r.source, series);
    }
    series.points.push({ month: r.month, balance: parseFloat(r.balance) });
  }

  return { series: Array.from(bySource.values()) };
}
