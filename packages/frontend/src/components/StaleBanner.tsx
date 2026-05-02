import { formatRelativeAgo } from '../lib/format.js';

const STALE_THRESHOLD_MS = 24 * 60 * 60 * 1000;

export function StaleBanner({ asOf }: { asOf: string }) {
  const ageMs = Date.now() - new Date(asOf).getTime();
  if (ageMs < STALE_THRESHOLD_MS) return null;

  return (
    <div className="rounded-md border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200">
      ⚠ Data is from {formatRelativeAgo(asOf)} — run <code className="text-amber-950 dark:text-amber-100">pnpm scrape</code> to refresh.
    </div>
  );
}
