import { useEffect, useMemo, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useMonthlyHistory } from '../hooks/useMonthlyHistory.js';
import { formatIls } from '../lib/format.js';

const PALETTE = [
  '#3b82f6',
  '#10b981',
  '#f59e0b',
  '#ef4444',
  '#8b5cf6',
  '#06b6d4',
  '#ec4899',
  '#84cc16',
  '#f97316',
  '#64748b',
];

const STORAGE_KEY = 'overview-chart-hidden';
const TOTAL_KEY = '__total';
const TOTAL_LABEL = 'Total';

function loadHidden(): Set<string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return new Set();
    return new Set(arr.filter((x): x is string => typeof x === 'string'));
  } catch {
    return new Set();
  }
}

function saveHidden(hidden: Set<string>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...hidden]));
  } catch {
    /* ignore */
  }
}

function shortMonth(month: string, includeYear = true): string {
  const [y, m] = month.split('-');
  const d = new Date(Number(y), Number(m) - 1, 1);
  return d.toLocaleDateString('en-GB', {
    month: 'short',
    ...(includeYear ? { year: '2-digit' } : {}),
  });
}

function compactIls(n: number): string {
  if (Math.abs(n) >= 1_000_000) return `₪${(n / 1_000_000).toFixed(1)}M`;
  if (Math.abs(n) >= 1_000) return `₪${Math.round(n / 1000)}k`;
  return `₪${Math.round(n)}`;
}

type TooltipPayloadItem = {
  name?: string;
  value?: number | string;
  color?: string;
  payload?: Record<string, unknown>;
};

function ChartTooltip({
  active,
  payload,
  colorBySource,
}: {
  active?: boolean;
  payload?: TooltipPayloadItem[];
  colorBySource: Map<string, string>;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const month = payload[0]?.payload?.month as string | undefined;
  const totalItem = payload.find((p) => p.name === TOTAL_LABEL && typeof p.value === 'number');
  const seriesItems = [...payload]
    .filter((p) => p.name !== TOTAL_LABEL && typeof p.value === 'number')
    .sort((a, b) => Number(b.value ?? 0) - Number(a.value ?? 0));

  return (
    <div className="rounded-lg border border-neutral-200 bg-white/95 px-3 py-2 text-xs shadow-lg backdrop-blur dark:border-neutral-700 dark:bg-neutral-900/95">
      <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
        {month ? shortMonth(month) : ''}
      </div>
      <div className="space-y-0.5">
        {seriesItems.map((item) => (
          <div key={item.name} className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: colorBySource.get(item.name ?? '') ?? item.color }}
              />
              <span className="text-neutral-700 dark:text-neutral-300">{item.name}</span>
            </div>
            <span className="tabular-nums font-medium text-neutral-900 dark:text-neutral-100">
              {formatIls(Number(item.value))}
            </span>
          </div>
        ))}
      </div>
      {totalItem && (
        <div className="mt-1.5 flex items-center justify-between gap-4 border-t border-neutral-200 pt-1.5 dark:border-neutral-700">
          <div className="flex items-center gap-2">
            <span className="h-0.5 w-3 bg-neutral-900 dark:bg-neutral-100" />
            <span className="text-[10px] font-semibold uppercase tracking-wider text-neutral-700 dark:text-neutral-300">
              Total
            </span>
          </div>
          <span className="tabular-nums font-semibold text-neutral-900 dark:text-neutral-100">
            {formatIls(Number(totalItem.value))}
          </span>
        </div>
      )}
    </div>
  );
}

export function OverviewChart() {
  const { data, isLoading, isError } = useMonthlyHistory();
  const [hidden, setHidden] = useState<Set<string>>(() => loadHidden());

  useEffect(() => {
    saveHidden(hidden);
  }, [hidden]);

  const sources = useMemo(() => {
    if (!data) return [] as string[];
    return data.series.map((s) => s.source).sort();
  }, [data]);

  const colorBySource = useMemo(() => {
    const map = new Map<string, string>();
    sources.forEach((s, i) => map.set(s, PALETTE[i % PALETTE.length]!));
    return map;
  }, [sources]);

  const chartData = useMemo(() => {
    if (!data) return [];
    const byMonth = new Map<string, Record<string, number | string>>();
    for (const series of data.series) {
      for (const p of series.points) {
        let row = byMonth.get(p.month);
        if (!row) {
          row = { month: p.month, label: shortMonth(p.month) };
          byMonth.set(p.month, row);
        }
        row[series.source] = p.balance;
      }
    }
    const visibleSet = new Set(sources.filter((s) => !hidden.has(s)));
    const showTotal = !hidden.has(TOTAL_KEY) && visibleSet.size > 0;
    const rows = [...byMonth.values()];
    if (showTotal) {
      for (const row of rows) {
        let sum = 0;
        let any = false;
        for (const s of visibleSet) {
          const v = row[s];
          if (typeof v === 'number') {
            sum += v;
            any = true;
          }
        }
        if (any) row[TOTAL_KEY] = sum;
      }
    }
    return rows.sort((a, b) => String(a.month).localeCompare(String(b.month)));
  }, [data, sources, hidden]);

  const xTickIndices = useMemo(() => {
    if (chartData.length === 0) return new Set<number>();
    const target = 8;
    const step = Math.max(1, Math.ceil(chartData.length / target));
    const set = new Set<number>();
    for (let i = 0; i < chartData.length; i += step) set.add(i);
    set.add(chartData.length - 1);
    return set;
  }, [chartData]);

  if (isLoading || isError || !data || data.series.length === 0) {
    return null;
  }

  const toggle = (source: string) => {
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(source)) next.delete(source);
      else next.add(source);
      return next;
    });
  };

  const visibleSources = sources.filter((s) => !hidden.has(s));

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-neutral-500">
          Portfolio over time
        </h2>
        <div className="text-xs text-neutral-400">
          {chartData.length} months · click a series to toggle
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => toggle(TOTAL_KEY)}
          className={
            'group inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold transition ' +
            (!hidden.has(TOTAL_KEY)
              ? 'bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-white'
              : 'bg-transparent text-neutral-400 ring-1 ring-inset ring-neutral-300 hover:bg-neutral-100 dark:text-neutral-500 dark:ring-neutral-700 dark:hover:bg-neutral-800')
          }
        >
          <span
            className={
              'h-2 w-4 rounded-sm transition ' +
              (!hidden.has(TOTAL_KEY)
                ? 'bg-white dark:bg-neutral-900'
                : 'bg-transparent ring-1 ring-inset ring-neutral-400')
            }
          />
          <span className={!hidden.has(TOTAL_KEY) ? '' : 'line-through decoration-1'}>
            {TOTAL_LABEL}
          </span>
        </button>
        <span className="self-center text-neutral-300 dark:text-neutral-700">·</span>
        {sources.map((s) => {
          const isOn = !hidden.has(s);
          const color = colorBySource.get(s) ?? '#888';
          return (
            <button
              key={s}
              type="button"
              onClick={() => toggle(s)}
              className={
                'group inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition ' +
                (isOn
                  ? 'bg-neutral-100 text-neutral-800 hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-100 dark:hover:bg-neutral-700'
                  : 'bg-transparent text-neutral-400 hover:bg-neutral-100 dark:text-neutral-500 dark:hover:bg-neutral-800')
              }
            >
              <span
                className="h-2 w-2 rounded-full transition"
                style={{
                  backgroundColor: isOn ? color : 'transparent',
                  boxShadow: isOn ? 'none' : `inset 0 0 0 1.5px ${color}`,
                }}
              />
              <span className={isOn ? '' : 'line-through decoration-1'}>{s}</span>
            </button>
          );
        })}
      </div>

      <div style={{ width: '100%', height: 360 }}>
        <ResponsiveContainer>
          <LineChart data={chartData} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid
              vertical={false}
              stroke="currentColor"
              strokeDasharray="2 4"
              className="text-neutral-200 dark:text-neutral-800"
            />
            <XAxis
              dataKey="label"
              stroke="currentColor"
              fontSize={11}
              tickLine={false}
              axisLine={false}
              interval={0}
              tick={(props) => {
                const index = props.index ?? 0;
                if (!xTickIndices.has(index)) return <g />;
                const x = typeof props.x === 'number' ? props.x : Number(props.x ?? 0);
                const y = typeof props.y === 'number' ? props.y : Number(props.y ?? 0);
                const value = String(props.payload?.value ?? '');
                return (
                  <text
                    x={x}
                    y={y + 12}
                    textAnchor="middle"
                    className="fill-neutral-400 dark:fill-neutral-500"
                    style={{ fontSize: 11 }}
                  >
                    {value}
                  </text>
                );
              }}
            />
            <YAxis
              stroke="currentColor"
              fontSize={11}
              tickLine={false}
              axisLine={false}
              tickFormatter={compactIls}
              width={48}
              className="fill-neutral-400 dark:fill-neutral-500"
              tick={{ fill: 'currentColor', fontSize: 11 }}
            />
            <Tooltip
              cursor={{
                stroke: 'currentColor',
                strokeWidth: 1,
                strokeDasharray: '3 3',
                className: 'text-neutral-300 dark:text-neutral-600',
              }}
              content={<ChartTooltip colorBySource={colorBySource} />}
            />
            {visibleSources.map((s) => (
              <Line
                key={s}
                type="monotone"
                dataKey={s}
                name={s}
                stroke={colorBySource.get(s)}
                strokeWidth={1.5}
                strokeOpacity={0.7}
                dot={false}
                activeDot={{ r: 4, strokeWidth: 2, stroke: 'white' }}
                connectNulls
                isAnimationActive={false}
              />
            ))}
            {!hidden.has(TOTAL_KEY) && visibleSources.length > 0 && (
              <Line
                type="monotone"
                dataKey={TOTAL_KEY}
                name={TOTAL_LABEL}
                stroke="currentColor"
                className="text-neutral-900 dark:text-neutral-100"
                strokeWidth={2.5}
                dot={false}
                activeDot={{ r: 5, strokeWidth: 2, stroke: 'white' }}
                connectNulls
                isAnimationActive={false}
              />
            )}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}
