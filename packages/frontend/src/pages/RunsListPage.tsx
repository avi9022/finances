import { useState } from 'react';
import { useNavigate } from 'react-router';
import { StatusBadge } from '../components/StatusBadge.js';
import { useRunsList, useStartRun } from '../hooks/useRuns.js';
import { formatRelativeAgo } from '../lib/format.js';

const PROVIDERS = [
  'Hapoalim', 'Leumi', 'Exodus', 'Migdal', 'Menora', 'Meitav', 'BTB', 'Blink',
] as const;

export function RunsListPage() {
  const navigate = useNavigate();
  const { data: runs = [], isLoading } = useRunsList();
  const startRun = useStartRun();
  const [conflict, setConflict] = useState<{ runId: number; providers: string[] } | null>(null);

  const handleStart = async (providers?: string[], triggeredBy: 'manual' | 'single' = 'manual') => {
    setConflict(null);
    const result = await startRun.mutateAsync({ providers, triggeredBy });
    if (result.ok) navigate(`/runs/${result.runId}`);
    else setConflict({ runId: result.runId, providers: result.conflictingProviders });
  };

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
      <header className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Runs</h1>
        <div className="flex items-center gap-2">
          <select
            disabled={startRun.isPending}
            onChange={(e) => {
              if (e.target.value) {
                handleStart([e.target.value], 'single');
                e.target.value = '';
              }
            }}
            className="rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-900"
          >
            <option value="">Run a single provider…</option>
            {PROVIDERS.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => handleStart()}
            disabled={startRun.isPending}
            className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-60 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-white"
          >
            {startRun.isPending ? 'Starting…' : 'New Run'}
          </button>
        </div>
      </header>

      {conflict && (
        <div className="rounded-md border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200">
          Already running: <strong>{conflict.providers.join(', ')}</strong>.{' '}
          <button
            onClick={() => navigate(`/runs/${conflict.runId}`)}
            className="underline hover:no-underline"
          >
            View run #{conflict.runId}
          </button>
        </div>
      )}

      {isLoading ? (
        <div className="text-sm text-neutral-500">Loading…</div>
      ) : runs.length === 0 ? (
        <div className="rounded-lg border border-neutral-200 bg-white p-8 text-center text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-400">
          No runs yet. Click <strong>New Run</strong> to start one.
        </div>
      ) : (
        <div className="space-y-2">
          {runs.map((r) => {
            const progress = r.total > 0 ? (r.succeeded + r.failed) / r.total : 0;
            return (
              <button
                key={r.id}
                onClick={() => navigate(`/runs/${r.id}`)}
                className="block w-full rounded-lg border border-neutral-200 bg-white p-3 text-left transition hover:border-neutral-300 dark:border-neutral-800 dark:bg-neutral-900 dark:hover:border-neutral-700"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-sm text-neutral-500">#{r.id}</span>
                    <StatusBadge state={r.status} />
                    <span className="text-xs text-neutral-500">{r.triggeredBy}</span>
                  </div>
                  <div className="text-xs text-neutral-500">
                    {formatRelativeAgo(r.createdAt)}
                  </div>
                </div>
                <div className="mt-2 flex items-center gap-3 text-sm">
                  <span>{r.succeeded}/{r.total} succeeded</span>
                  {r.failed > 0 && <span className="text-red-700 dark:text-red-300">{r.failed} failed</span>}
                </div>
                {r.status === 'running' && (
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800">
                    <div
                      className="h-full bg-blue-500 transition-all"
                      style={{ width: `${Math.round(progress * 100)}%` }}
                    />
                  </div>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
