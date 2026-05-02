import type { ProviderSummary } from '@finances/shared';
import { formatIls, formatRelativeAgo } from '../lib/format.js';

export function ProviderCard({ provider }: { provider: ProviderSummary }) {
  return (
    <div className="rounded-lg border border-neutral-800 bg-neutral-900 p-4 transition hover:border-neutral-700">
      <div className="flex items-start justify-between">
        <div className="text-sm text-neutral-400">{provider.source}</div>
        {provider.accountCount > 1 && (
          <div className="rounded-full bg-neutral-800 px-2 py-0.5 text-[10px] text-neutral-300">
            • {provider.accountCount}
          </div>
        )}
      </div>
      <div className="mt-1 text-2xl font-semibold text-neutral-50 tabular-nums">
        {formatIls(provider.balance)}
      </div>
      <div className="mt-2 text-xs text-neutral-500">
        {formatRelativeAgo(provider.scrapedAt)}
      </div>
    </div>
  );
}
