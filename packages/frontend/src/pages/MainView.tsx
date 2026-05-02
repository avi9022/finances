import { useEffect, useState } from 'react';
import { ProviderGrid } from '../components/ProviderGrid.js';
import { SkeletonGrid } from '../components/Skeleton.js';
import { StaleBanner } from '../components/StaleBanner.js';
import { ThemeToggle } from '../components/ThemeToggle.js';
import { TotalCard } from '../components/TotalCard.js';
import { useBalances } from '../hooks/useBalances.js';
import { useTheme } from '../hooks/useTheme.js';
import { formatRelativeAgo } from '../lib/format.js';

export function MainView() {
  const { data, isLoading, isError, error, refetch } = useBalances();
  const { theme, toggle } = useTheme();

  // Re-render every 60s so "X ago" labels update for cards already on screen.
  const [, force] = useState(0);
  useEffect(() => {
    const id = setInterval(() => force((n) => n + 1), 60_000);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
      <header className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Finances</h1>
        <div className="flex items-center gap-3">
          <div className="text-xs text-neutral-500">
            {data ? `Last: ${formatRelativeAgo(data.asOf)}` : '—'}
          </div>
          <ThemeToggle theme={theme} onToggle={toggle} />
        </div>
      </header>

      {isError ? (
        <div className="rounded-lg border border-red-300 bg-red-50 p-4 dark:border-red-900 dark:bg-red-950/40">
          <p className="text-sm text-red-900 dark:text-red-200">Failed to load balances.</p>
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
      ) : (
        <>
          <TotalCard total={data?.total ?? 0} />
          {data && <StaleBanner asOf={data.asOf} />}
          {isLoading ? (
            <SkeletonGrid />
          ) : data && data.providers.length === 0 ? (
            <div className="rounded-lg border border-neutral-200 bg-white p-8 text-center text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-400">
              No balances yet. Run <code className="text-neutral-700 dark:text-neutral-200">pnpm scrape</code> from the project root to populate.
            </div>
          ) : (
            data && <ProviderGrid providers={data.providers} />
          )}
        </>
      )}
    </div>
  );
}
