import './env.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closePool, getPool } from './lib/db.js';

const HEBREW_MONTHS: Record<string, number> = {
  'ינואר': 1,
  'פברואר': 2,
  'מרץ': 3,
  'אפריל': 4,
  'מאי': 5,
  'יוני': 6,
  'יולי': 7,
  'אוגוסט': 8,
  'ספטמבר': 9,
  'אוקטובר': 10,
  'נובמבר': 11,
  'דצמבר': 12,
};

type Mapping = { source: string; accountNumber: string };

const PROVIDER_MAP: Record<string, Mapping | null> = {
  'הפועלים': { source: 'Hapoalim', accountNumber: '12-634-588364' },
  'לאומי': { source: 'Leumi', accountNumber: '934-118376_23' },
  'פפר': null,
  'Stocks': { source: 'Blink', accountNumber: 'USD' },
  'BTB': { source: 'BTB', accountNumber: 'תיק כולל' },
  'פנסיה': { source: 'Migdal', accountNumber: 'Pension' },
  'Menora - keren': { source: 'Menora', accountNumber: 'השתלמות' },
  'Crypto': { source: 'Exodus', accountNumber: 'Total' },
  'קרן השתלמות - מיטב דש': { source: 'Meitav', accountNumber: 'סה"כ חיסכון' },
  'סה"כ': null,
  'סה"כ לא כולל פנסיה': null,
  'נזיל': null,
};

type Point = {
  source: string;
  accountNumber: string;
  balance: number;
  scrapedAt: Date;
};

function parseHebrewMonth(header: string): { year: number; month: number } | null {
  const match = header.trim().match(/^(\S+)\s+(\d{2})$/);
  if (!match) return null;
  const month = HEBREW_MONTHS[match[1]!];
  if (!month) return null;
  return { year: 2000 + parseInt(match[2]!, 10), month };
}

function endOfMonthUtc(year: number, month: number): Date {
  return new Date(Date.UTC(year, month, 0, 12, 0, 0));
}

function parseAmount(raw: string): number | null {
  const cleaned = raw.replace(/[",₪]/g, '').trim();
  if (cleaned === '') return null;
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : null;
}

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

async function parseFile(filePath: string): Promise<Point[]> {
  const text = await fs.readFile(filePath, 'utf8');
  const lines = text.split(/\r?\n/);
  if (lines.length === 0) return [];

  const header = parseCsvLine(lines[0]!);
  const monthCols: { col: number; date: Date }[] = [];
  for (let i = 1; i < header.length; i++) {
    const ym = parseHebrewMonth(header[i]!);
    if (!ym) continue;
    monthCols.push({ col: i, date: endOfMonthUtc(ym.year, ym.month) });
  }

  const points: Point[] = [];
  for (let r = 1; r < lines.length; r++) {
    const cells = parseCsvLine(lines[r]!);
    const name = (cells[0] ?? '').trim();
    if (!name) break;
    if (!(name in PROVIDER_MAP)) {
      console.warn(`[import] unmapped row, skipping: ${name}`);
      continue;
    }
    const provider = PROVIDER_MAP[name];
    if (!provider) continue;

    for (const { col, date } of monthCols) {
      const amount = parseAmount(cells[col] ?? '');
      if (amount === null) continue;
      points.push({
        source: provider.source,
        accountNumber: provider.accountNumber,
        balance: amount,
        scrapedAt: date,
      });
    }
  }
  return points;
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const here = path.dirname(fileURLToPath(import.meta.url));
  const docsDir = path.resolve(here, '../../../docs');
  const files = [
    'google-sheets-data-2024.csv',
    'google-sheets-data-2025.csv',
    'google-sheets-data-2026.csv',
  ];

  const merged = new Map<string, Point>();
  for (const f of files) {
    const filePath = path.join(docsDir, f);
    const points = await parseFile(filePath);
    console.log(`[import] ${f}: parsed ${points.length} points`);
    for (const p of points) {
      const key = `${p.source}|${p.accountNumber}|${p.scrapedAt.toISOString()}`;
      merged.set(key, p);
    }
  }

  const all = Array.from(merged.values()).sort(
    (a, b) =>
      a.source.localeCompare(b.source) ||
      a.scrapedAt.getTime() - b.scrapedAt.getTime(),
  );
  console.log(`[import] merged: ${all.length} unique points`);

  const counts = new Map<string, number>();
  for (const p of all) counts.set(p.source, (counts.get(p.source) ?? 0) + 1);
  for (const [s, n] of [...counts.entries()].sort()) {
    console.log(`  ${s.padEnd(10)} ${n} points`);
  }

  if (dryRun) {
    console.log('[import] dry run, no DB writes');
    return;
  }
  if (all.length === 0) return;

  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const sources = [...new Set(all.map((p) => p.source))];
    for (const src of sources) {
      const accounts = [...new Set(all.filter((p) => p.source === src).map((p) => p.accountNumber))];
      const dates = all.filter((p) => p.source === src).map((p) => p.scrapedAt);
      const minDate = new Date(Math.min(...dates.map((d) => d.getTime())));
      const maxDate = new Date(Math.max(...dates.map((d) => d.getTime())));
      const result = await client.query(
        `DELETE FROM balances
         WHERE source = $1
           AND account_number = ANY($2::text[])
           AND scraped_at BETWEEN $3 AND $4`,
        [src, accounts, minDate, maxDate],
      );
      console.log(`[import] cleared ${result.rowCount} existing rows for ${src}`);
    }

    const values: string[] = [];
    const params: unknown[] = [];
    for (const p of all) {
      const i = params.length;
      values.push(`($${i + 1}, $${i + 2}, $${i + 3}, $${i + 4}, $${i + 5})`);
      params.push(p.source, p.accountNumber, p.balance, 'ILS', p.scrapedAt);
    }
    await client.query(
      `INSERT INTO balances (source, account_number, balance, currency, scraped_at)
       VALUES ${values.join(', ')}`,
      params,
    );

    await client.query('COMMIT');
    console.log(`[import] inserted ${all.length} rows`);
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
