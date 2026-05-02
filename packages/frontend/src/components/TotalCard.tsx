import { formatIls } from '../lib/format.js';

export function TotalCard({ total }: { total: number }) {
  return (
    <div className="rounded-xl border border-neutral-800 bg-gradient-to-br from-blue-950/40 to-neutral-900 p-8 text-center">
      <div className="text-xs uppercase tracking-widest text-neutral-400">Net worth</div>
      <div className="mt-2 text-4xl font-bold text-neutral-50 tabular-nums">
        {formatIls(total)}
      </div>
    </div>
  );
}
