import { formatIls } from '../lib/format.js';

export function TotalCard({ total }: { total: number }) {
  return (
    <div className="rounded-xl border border-neutral-200 bg-gradient-to-br from-blue-50 to-white p-8 text-center dark:border-neutral-800 dark:from-blue-950/40 dark:to-neutral-900">
      <div className="text-xs uppercase tracking-widest text-neutral-500 dark:text-neutral-400">
        Net worth
      </div>
      <div className="mt-2 text-4xl font-bold tabular-nums text-neutral-900 dark:text-neutral-50">
        {formatIls(total)}
      </div>
    </div>
  );
}
