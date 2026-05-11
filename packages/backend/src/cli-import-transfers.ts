import './env.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closePool, getPool } from './lib/db.js';

type Mapping = { source: string; accountNumber: string };

const PROVIDER_MAP: Record<string, Mapping | null> = {
  'BTB': { source: 'BTB', accountNumber: 'תיק כולל' },
  'Menora - keren': { source: 'Menora', accountNumber: 'השתלמות' },
  'Stocks': { source: 'Blink', accountNumber: 'USD' },
  'Crypto': { source: 'Exodus', accountNumber: 'Total' },
};

type Transfer = {
  source: string;
  accountNumber: string;
  amount: number;
  occurredAt: string;
};

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inQuotes) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') {
        inQuotes = false;
      } else {
        cur += c;
      }
    } else if (c === ',') {
      out.push(cur);
      cur = '';
    } else if (c === '"') {
      inQuotes = true;
    } else {
      cur += c;
    }
  }
  out.push(cur);
  return out;
}

function parseDateDmy(raw: string): string | null {
  const m = raw.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  const [, d, mo, y] = m;
  const day = d!.padStart(2, '0');
  const month = mo!.padStart(2, '0');
  return `${y}-${month}-${day}`;
}

function parseAmount(raw: string): number | null {
  const cleaned = raw.replace(/[",₪]/g, '').trim();
  if (cleaned === '') return null;
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : null;
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const here = path.dirname(fileURLToPath(import.meta.url));
  const docsDir = path.resolve(here, '../../../docs');
  const file = path.join(docsDir, 'נתונים פיננסיים - Transfers to investments.csv');

  const text = await fs.readFile(file, 'utf8');
  const lines = text.split(/\r?\n/);
  if (lines.length < 2) {
    console.error('[transfers] empty file');
    process.exit(1);
  }

  const transfers: Transfer[] = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line || !line.trim()) continue;
    const cells = parseCsvLine(line);
    const name = (cells[0] ?? '').trim();
    if (!name) continue;
    const provider = PROVIDER_MAP[name];
    if (!provider) {
      console.warn(`[transfers] unmapped row: ${name} (skipping)`);
      continue;
    }
    const amount = parseAmount(cells[1] ?? '');
    const occurredAt = parseDateDmy(cells[2] ?? '');
    if (amount === null || occurredAt === null) {
      console.warn(`[transfers] invalid row at line ${i + 1}: ${line}`);
      continue;
    }
    transfers.push({
      source: provider.source,
      accountNumber: provider.accountNumber,
      amount,
      occurredAt,
    });
  }

  console.log(`[transfers] parsed ${transfers.length} transfers`);
  const counts = new Map<string, { n: number; total: number }>();
  for (const t of transfers) {
    const c = counts.get(t.source) ?? { n: 0, total: 0 };
    c.n += 1;
    c.total += t.amount;
    counts.set(t.source, c);
  }
  for (const [s, c] of [...counts.entries()].sort()) {
    console.log(`  ${s.padEnd(10)} ${c.n.toString().padStart(3)} transfers,  total ${c.total.toLocaleString()} ILS`);
  }

  if (dryRun) {
    console.log('[transfers] dry run, no DB writes');
    return;
  }

  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const sources = [...new Set(transfers.map((t) => t.source))];
    for (const src of sources) {
      const r = await client.query(
        `DELETE FROM investment_transfers WHERE source = $1`,
        [src],
      );
      console.log(`[transfers] cleared ${r.rowCount} existing rows for ${src}`);
    }

    const values: string[] = [];
    const params: unknown[] = [];
    for (const t of transfers) {
      const i = params.length;
      values.push(`($${i + 1}, $${i + 2}, $${i + 3}, 'ILS', $${i + 4})`);
      params.push(t.source, t.accountNumber, t.amount, t.occurredAt);
    }
    await client.query(
      `INSERT INTO investment_transfers (source, account_number, amount, currency, occurred_at)
       VALUES ${values.join(', ')}`,
      params,
    );

    await client.query('COMMIT');
    console.log(`[transfers] inserted ${transfers.length} rows`);
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }

  await closePool();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
