import type { InvestmentTransfer, ProviderHistoryPoint } from '@finances/shared';
import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useProviderHistory } from '../hooks/useProviderHistory.js';
import { useProviderTransfers } from '../hooks/useProviderTransfers.js';
import { formatIls, formatRelativeAgo } from '../lib/format.js';

type RangeKey = '1M' | '3M' | '6M' | '1Y' | 'All';
type Mode = 'total' | 'per-account';

const RANGE_DAYS: Record<RangeKey, number | null> = {
  '1M': 30,
  '3M': 90,
  '6M': 180,
  '1Y': 365,
  All: null,
};

const RANGES: RangeKey[] = ['1M', '3M', '6M', '1Y', 'All'];

const ACCOUNT_COLORS = ['#2563eb', '#16a34a', '#dc2626', '#ca8a04', '#9333ea', '#0891b2'];

function filterByRange(points: ProviderHistoryPoint[], range: RangeKey): ProviderHistoryPoint[] {
  const days = RANGE_DAYS[range];
  if (days === null) return points;
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  return points.filter((p) => new Date(p.scrapedAt).getTime() >= cutoff);
}

function shortDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' });
}

function fullDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function dayDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function cumulativeDepositAt(scrapedAt: string, sortedTransfers: InvestmentTransfer[]): number {
  const ts = new Date(scrapedAt).getTime();
  let sum = 0;
  for (const t of sortedTransfers) {
    if (new Date(t.occurredAt).getTime() <= ts) sum += t.amount;
    else break;
  }
  return sum;
}

export function ProviderDetailPage() {
  const params = useParams();
  const navigate = useNavigate();
  const source = params.source ? decodeURIComponent(params.source) : '';
  const { data, isLoading, isError, error, refetch } = useProviderHistory(source);
  const { data: transfersData } = useProviderTransfers(source);

  const [range, setRange] = useState<RangeKey>('All');
  const [mode, setMode] = useState<Mode>('total');

  const filtered = useMemo(() => {
    if (!data) return [];
    return filterByRange(data.points, range);
  }, [data, range]);

  const accountNumbers = useMemo(() => {
    if (!data) return [];
    const set = new Set<string>();
    for (const p of data.points) {
      for (const a of p.accounts) set.add(a.accountNumber);
    }
    return Array.from(set).sort();
  }, [data]);

  const sortedTransfers = useMemo(() => {
    if (!transfersData) return [];
    return [...transfersData.transfers].sort(
      (a, b) => new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime(),
    );
  }, [transfersData]);

  const hasTransfers = sortedTransfers.length > 0;

  const chartData = useMemo(() => {
    return filtered.map((p) => {
      const row: Record<string, number | string> = {
        scrapedAt: p.scrapedAt,
        label: shortDate(p.scrapedAt),
        total: p.total,
      };
      for (const a of p.accounts) row[`acc_${a.accountNumber}`] = a.balance;
      if (hasTransfers) {
        row.deposited = cumulativeDepositAt(p.scrapedAt, sortedTransfers);
      }
      return row;
    });
  }, [filtered, sortedTransfers, hasTransfers]);

  if (isLoading) {
    return <div className="p-6 text-sm text-neutral-500">Loading…</div>;
  }
  if (isError) {
    return (
      <div className="mx-auto max-w-5xl p-6">
        <div className="rounded-lg border border-red-300 bg-red-50 p-4 dark:border-red-900 dark:bg-red-950/40">
          <p className="text-sm text-red-900 dark:text-red-200">Failed to load history.</p>
          <p className="mt-1 text-xs text-red-700/80 dark:text-red-300/80">
            {error instanceof Error ? error.message : 'Unknown error'}
          </p>
          <button
            onClick={() => refetch()}
            className="mt-3 rounded-md bg-red-200 px-3 py-1 text-sm text-red-900 hover:bg-red-300 dark:bg-red-900/60 dark:text-red-100 dark:hover:bg-red-900"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }
  if (!data || data.points.length === 0) {
    return (
      <div className="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
        <button
          onClick={() => navigate('/')}
          className="text-sm text-neutral-600 hover:underline dark:text-neutral-400"
        >
          ← Back to balances
        </button>
        <div className="rounded-lg border border-neutral-200 bg-white p-8 text-center text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-400">
          No data yet for {source}.
        </div>
      </div>
    );
  }

  const latest = data.points[data.points.length - 1]!;
  const tableRows = [...data.points].reverse();

  const totalDeposited = transfersData?.totalDeposited ?? 0;
  const currentValue = latest.total;
  const gain = currentValue - totalDeposited;
  const roiPct = totalDeposited > 0 ? (gain / totalDeposited) * 100 : null;

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
      <div>
        <button
          onClick={() => navigate('/')}
          className="text-sm text-neutral-600 hover:underline dark:text-neutral-400"
        >
          ← Back to balances
        </button>
      </div>

      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{source}</h1>
          <div className="mt-1 text-3xl font-semibold tabular-nums text-neutral-900 dark:text-neutral-50">
            {formatIls(latest.total)}
          </div>
          <div className="text-xs text-neutral-500">{formatRelativeAgo(latest.scrapedAt)}</div>
        </div>
      </header>

      {hasTransfers && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Current" value={formatIls(currentValue)} />
          <Stat label="Deposited" value={formatIls(totalDeposited)} />
          <Stat
            label="Gain"
            value={`${gain >= 0 ? '+' : ''}${formatIls(gain)}`}
            tone={gain > 0 ? 'pos' : gain < 0 ? 'neg' : 'neutral'}
          />
          <Stat
            label="ROI"
            value={roiPct === null ? '—' : `${roiPct >= 0 ? '+' : ''}${roiPct.toFixed(1)}%`}
            tone={roiPct === null ? 'neutral' : roiPct > 0 ? 'pos' : roiPct < 0 ? 'neg' : 'neutral'}
          />
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-neutral-200 bg-white p-3 dark:border-neutral-800 dark:bg-neutral-900">
        <div className="flex gap-1">
          {RANGES.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRange(r)}
              className={
                'rounded-md px-3 py-1 text-xs font-medium transition ' +
                (range === r
                  ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900'
                  : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-300 dark:hover:bg-neutral-700')
              }
            >
              {r}
            </button>
          ))}
        </div>
        {accountNumbers.length > 1 && (
          <div className="flex gap-1">
            <button
              type="button"
              onClick={() => setMode('total')}
              className={
                'rounded-md px-3 py-1 text-xs font-medium transition ' +
                (mode === 'total'
                  ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900'
                  : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-300 dark:hover:bg-neutral-700')
              }
            >
              Total
            </button>
            <button
              type="button"
              onClick={() => setMode('per-account')}
              className={
                'rounded-md px-3 py-1 text-xs font-medium transition ' +
                (mode === 'per-account'
                  ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900'
                  : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-300 dark:hover:bg-neutral-700')
              }
            >
              Per account
            </button>
          </div>
        )}
      </div>

      {chartData.length < 2 ? (
        <div className="rounded-lg border border-neutral-200 bg-white p-6 text-center text-sm text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900">
          Not enough data points to draw a chart in this range.
        </div>
      ) : (
        <div className="rounded-lg border border-neutral-200 bg-white p-3 dark:border-neutral-800 dark:bg-neutral-900">
          <div style={{ width: '100%', height: 320 }}>
            <ResponsiveContainer>
              <LineChart data={chartData} margin={{ top: 10, right: 16, bottom: 4, left: 8 }}>
                <CartesianGrid stroke="#e5e7eb" strokeDasharray="3 3" />
                <XAxis dataKey="label" stroke="#6b7280" fontSize={11} />
                <YAxis
                  stroke="#6b7280"
                  fontSize={11}
                  tickFormatter={(v: number) => formatIls(v)}
                  width={80}
                />
                <Tooltip
                  formatter={(v) => formatIls(typeof v === 'number' ? v : Number(v))}
                  labelFormatter={(_l, items) => {
                    const iso = items?.[0]?.payload?.scrapedAt as string | undefined;
                    return iso ? fullDate(iso) : '';
                  }}
                  contentStyle={{ fontSize: 12 }}
                />
                {mode === 'total' || accountNumbers.length <= 1 ? (
                  <Line
                    type="monotone"
                    dataKey="total"
                    name="Balance"
                    stroke="#2563eb"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                  />
                ) : (
                  accountNumbers.map((acc, i) => (
                    <Line
                      key={acc}
                      type="monotone"
                      dataKey={`acc_${acc}`}
                      name={acc}
                      stroke={ACCOUNT_COLORS[i % ACCOUNT_COLORS.length]}
                      strokeWidth={2}
                      dot={{ r: 3 }}
                      connectNulls
                    />
                  ))
                )}
                {hasTransfers && mode === 'total' && (
                  <Line
                    type="monotone"
                    dataKey="deposited"
                    name="Deposited"
                    stroke="#9ca3af"
                    strokeWidth={2}
                    strokeDasharray="4 3"
                    dot={false}
                  />
                )}
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      <div className="overflow-hidden rounded-lg border border-neutral-200 dark:border-neutral-800">
        <div className="bg-neutral-50 px-3 py-2 text-xs font-semibold uppercase text-neutral-500 dark:bg-neutral-900/60">
          Balances
        </div>
        <table className="w-full text-sm">
          <thead className="bg-neutral-50 text-left text-xs uppercase text-neutral-500 dark:bg-neutral-900/60">
            <tr>
              <th className="px-3 py-2">Date</th>
              <th className="px-3 py-2 text-right">Balance</th>
              <th className="px-3 py-2 text-right">Change</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-200 bg-white dark:divide-neutral-800 dark:bg-neutral-950">
            {tableRows.map((p, idx) => {
              const previous = tableRows[idx + 1];
              const change = previous ? p.total - previous.total : null;
              const changeClass =
                change === null
                  ? 'text-neutral-400'
                  : change > 0
                  ? 'text-green-700 dark:text-green-400'
                  : change < 0
                  ? 'text-red-700 dark:text-red-400'
                  : 'text-neutral-500';
              return (
                <tr key={p.scrapedAt}>
                  <td className="px-3 py-2 text-neutral-700 dark:text-neutral-300">
                    {fullDate(p.scrapedAt)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {formatIls(p.total)}
                  </td>
                  <td className={`px-3 py-2 text-right tabular-nums ${changeClass}`}>
                    {change === null
                      ? '—'
                      : `${change > 0 ? '+' : ''}${formatIls(change)}`}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {hasTransfers && (
        <div className="overflow-hidden rounded-lg border border-neutral-200 dark:border-neutral-800">
          <div className="bg-neutral-50 px-3 py-2 text-xs font-semibold uppercase text-neutral-500 dark:bg-neutral-900/60">
            Transfers — {sortedTransfers.length} deposits, total {formatIls(totalDeposited)}
          </div>
          <table className="w-full text-sm">
            <thead className="bg-neutral-50 text-left text-xs uppercase text-neutral-500 dark:bg-neutral-900/60">
              <tr>
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2 text-right">Amount</th>
                <th className="px-3 py-2 text-right">Cumulative</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200 bg-white dark:divide-neutral-800 dark:bg-neutral-950">
              {[...sortedTransfers].reverse().map((t, idx) => {
                const cumulative = sortedTransfers
                  .slice(0, sortedTransfers.length - idx)
                  .reduce((s, x) => s + x.amount, 0);
                return (
                  <tr key={`${t.occurredAt}-${idx}`}>
                    <td className="px-3 py-2 text-neutral-700 dark:text-neutral-300">
                      {dayDate(t.occurredAt)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-green-700 dark:text-green-400">
                      +{formatIls(t.amount)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-neutral-500">
                      {formatIls(cumulative)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Stat({
  label,
  value,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  tone?: 'pos' | 'neg' | 'neutral';
}) {
  const valueClass =
    tone === 'pos'
      ? 'text-green-700 dark:text-green-400'
      : tone === 'neg'
      ? 'text-red-700 dark:text-red-400'
      : 'text-neutral-900 dark:text-neutral-50';
  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-3 dark:border-neutral-800 dark:bg-neutral-900">
      <div className="text-xs text-neutral-500">{label}</div>
      <div className={`mt-1 text-lg font-semibold tabular-nums ${valueClass}`}>{value}</div>
    </div>
  );
}
