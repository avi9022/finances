import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { closePool, getPool } from './db.js';
import { insertBalances, queryLatestBalances } from './balances.js';

describe('balances', () => {
  beforeEach(async () => {
    const pool = getPool();
    await pool.query('TRUNCATE balances');
  });

  afterAll(async () => {
    await closePool();
  });

  it('insertBalances writes one row per account', async () => {
    await insertBalances({
      source: 'Hapoalim',
      accounts: [
        { accountNumber: '12-634', balance: 5306.03, currency: 'ILS' },
        { accountNumber: '12-635', balance: 100.00, currency: 'ILS' },
      ],
    });
    const pool = getPool();
    const { rows } = await pool.query(
      'SELECT source, account_number, balance FROM balances ORDER BY account_number',
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ source: 'Hapoalim', account_number: '12-634' });
    expect(parseFloat(rows[0].balance)).toBe(5306.03);
  });

  it('queryLatestBalances aggregates accounts per source', async () => {
    const oldDate = new Date('2026-01-01T00:00:00Z').toISOString();
    const pool = getPool();
    await pool.query(
      `INSERT INTO balances (source, account_number, balance, currency, scraped_at) VALUES
         ('Exodus', 'BTC', 1000, 'ILS', $1),
         ('Exodus', 'ETH', 2000, 'ILS', $1),
         ('Exodus', 'USDT', 3000, 'ILS', $1)`,
      [oldDate],
    );
    await insertBalances({
      source: 'Exodus',
      accounts: [
        { accountNumber: 'BTC', balance: 5000, currency: 'ILS' },
        { accountNumber: 'ETH', balance: 8000, currency: 'ILS' },
        { accountNumber: 'USDT', balance: 16000, currency: 'ILS' },
      ],
    });
    await insertBalances({
      source: 'Hapoalim',
      accounts: [{ accountNumber: '12-634', balance: 5300, currency: 'ILS' }],
    });

    const result = await queryLatestBalances();
    expect(result.providers).toHaveLength(2);

    const exodus = result.providers.find((p) => p.source === 'Exodus');
    expect(exodus?.balance).toBe(29000);
    expect(exodus?.accountCount).toBe(3);

    const hapoalim = result.providers.find((p) => p.source === 'Hapoalim');
    expect(hapoalim?.balance).toBe(5300);
    expect(hapoalim?.accountCount).toBe(1);

    expect(result.total).toBe(34300);
    expect(result.providers[0]?.source).toBe('Exodus');
    expect(result.currency).toBe('ILS');
  });

  it('queryLatestBalances returns empty result when no rows', async () => {
    const result = await queryLatestBalances();
    expect(result.providers).toEqual([]);
    expect(result.total).toBe(0);
    expect(result.asOf).toBe(new Date(0).toISOString());
  });
});
