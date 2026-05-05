import { useNavigate, useParams } from 'react-router';
import { StatusBadge } from '../components/StatusBadge.js';
import { useCancelJobs, useRetryJobs, useRun } from '../hooks/useRuns.js';
import { formatRelativeAgo } from '../lib/format.js';

export function RunDetailPage() {
  const { id } = useParams();
  const runId = id ? parseInt(id, 10) : null;
  const navigate = useNavigate();
  const { data: run, isLoading, isError, error } = useRun(runId);
  const retryJobs = useRetryJobs();
  const cancelJobs = useCancelJobs();

  const handleRetry = (jobIds: string[]) => {
    retryJobs.mutate(jobIds);
  };
  const handleCancel = (jobIds: string[]) => {
    cancelJobs.mutate(jobIds);
  };

  if (runId === null || isNaN(runId)) {
    return <div className="p-6 text-sm text-red-700">Invalid run id.</div>;
  }
  if (isLoading) return <div className="p-6 text-sm text-neutral-500">Loading…</div>;
  if (isError) {
    return (
      <div className="p-6 text-sm text-red-700">
        Failed to load run: {error instanceof Error ? error.message : 'unknown'}
      </div>
    );
  }
  if (!run) return <div className="p-6 text-sm text-neutral-500">Run not found.</div>;

  const failedJobs = run.jobs.filter((j) => j.state === 'failed');

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
      <header className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button
            onClick={() => navigate('/runs')}
            className="text-sm text-neutral-600 hover:underline dark:text-neutral-400"
          >
            ← Runs
          </button>
          <h1 className="text-xl font-semibold">Run #{run.id}</h1>
          <StatusBadge state={run.status} />
          <span className="text-xs text-neutral-500">{run.triggeredBy}</span>
          <button
            onClick={() => navigate(`/logs?runId=${run.id}`)}
            className="text-sm text-blue-700 hover:underline dark:text-blue-300"
          >
            View logs
          </button>
        </div>
        {failedJobs.length > 0 && (
          <button
            type="button"
            onClick={() => handleRetry(failedJobs.map((j) => j.id))}
            disabled={retryJobs.isPending}
            className="rounded-md bg-amber-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-amber-500 disabled:opacity-60"
          >
            Retry {failedJobs.length} failed
          </button>
        )}
      </header>

      <div className="rounded-lg border border-neutral-200 bg-white p-3 text-sm dark:border-neutral-800 dark:bg-neutral-900">
        <div className="flex flex-wrap gap-x-6 gap-y-1">
          <span>Started {formatRelativeAgo(run.createdAt)}</span>
          {run.finishedAt && <span>Finished {formatRelativeAgo(run.finishedAt)}</span>}
          <span>{run.succeeded}/{run.total} succeeded</span>
          {run.failed > 0 && <span className="text-red-700 dark:text-red-300">{run.failed} failed</span>}
          {run.pending > 0 && <span className="text-blue-700 dark:text-blue-300">{run.pending} pending</span>}
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border border-neutral-200 dark:border-neutral-800">
        <table className="w-full text-sm">
          <thead className="bg-neutral-50 text-left text-xs uppercase text-neutral-500 dark:bg-neutral-900/60">
            <tr>
              <th className="px-3 py-2">Provider</th>
              <th className="px-3 py-2">State</th>
              <th className="px-3 py-2">Step</th>
              <th className="px-3 py-2">Retries</th>
              <th className="px-3 py-2">Started</th>
              <th className="px-3 py-2">Completed</th>
              <th className="px-3 py-2">Error</th>
              <th className="px-3 py-2"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-200 bg-white dark:divide-neutral-800 dark:bg-neutral-950">
            {run.jobs.map((j) => (
              <tr key={j.id}>
                <td className="px-3 py-2 font-medium">{j.provider}</td>
                <td className="px-3 py-2"><StatusBadge state={j.state} /></td>
                <td className="px-3 py-2">
                  {j.currentStep ? (
                    <div>
                      <div>{j.currentStep}</div>
                      {j.stepUpdatedAt && (
                        <div className="text-xs text-neutral-500">
                          {formatRelativeAgo(j.stepUpdatedAt)}
                        </div>
                      )}
                    </div>
                  ) : (
                    <span className="text-neutral-400">—</span>
                  )}
                </td>
                <td className="px-3 py-2">{j.retryCount}</td>
                <td className="px-3 py-2 text-xs text-neutral-500">
                  {j.startedAt ? formatRelativeAgo(j.startedAt) : '—'}
                </td>
                <td className="px-3 py-2 text-xs text-neutral-500">
                  {j.completedAt ? formatRelativeAgo(j.completedAt) : '—'}
                </td>
                <td className="max-w-xs px-3 py-2 text-xs text-red-700 dark:text-red-300">
                  {j.errorMessage ? (
                    <span title={j.errorMessage} className="line-clamp-2 break-words">
                      {j.errorMessage}
                    </span>
                  ) : '—'}
                </td>
                <td className="space-x-2 px-3 py-2 text-right">
                  {(j.state === 'created' || j.state === 'active' || j.state === 'retry') && (
                    <button
                      type="button"
                      onClick={() => handleCancel([j.id])}
                      disabled={cancelJobs.isPending}
                      className="rounded-md bg-red-600 px-2 py-1 text-xs text-white hover:bg-red-500 disabled:opacity-60"
                    >
                      Cancel
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => navigate(`/logs?jobId=${j.id}`)}
                    className="text-xs text-blue-700 hover:underline dark:text-blue-300"
                  >
                    Logs
                  </button>
                  {j.state === 'failed' && (
                    <button
                      type="button"
                      onClick={() => handleRetry([j.id])}
                      disabled={retryJobs.isPending}
                      className="rounded-md bg-neutral-900 px-2 py-1 text-xs text-white hover:bg-neutral-700 disabled:opacity-60 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-white"
                    >
                      Retry
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
