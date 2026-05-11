import type { ProviderSummary } from '@finances/shared';
import { Link } from 'react-router';
import { formatIls, formatRelativeAgo } from '../lib/format.js';

export function ProviderCard({ provider }: { provider: ProviderSummary }) {
  return (
    <Link
      to={`/providers/${encodeURIComponent(provider.source)}`}
      className="block rounded-lg border border-neutral-200 bg-white p-4 transition hover:border-neutral-400 hover:shadow-sm dark:border-neutral-800 dark:bg-neutral-900 dark:hover:border-neutral-600"
    >
      <div className="flex items-start justify-between">
        <div className="text-sm text-neutral-600 dark:text-neutral-400">{provider.source}</div>
        {provider.accountCount > 1 && (
          <div className="rounded-full bg-neutral-100 px-2 py-0.5 text-[10px] text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
            • {provider.accountCount}
          </div>
        )}
      </div>
      <div className="mt-1 text-2xl font-semibold tabular-nums text-neutral-900 dark:text-neutral-50">
        {formatIls(provider.balance)}
      </div>
      <div className="mt-2 text-xs text-neutral-500">
        {formatRelativeAgo(provider.scrapedAt)}
      </div>
    </Link>
  );
}
