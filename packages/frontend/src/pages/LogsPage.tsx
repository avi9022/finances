import { Fragment, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useLogs } from '../hooks/useLogs.js';

const ALL_LEVELS = ['debug', 'info', 'warn', 'error'] as const;

const levelColor: Record<string, string> = {
  debug: 'text-neutral-500',
  info: 'text-neutral-700 dark:text-neutral-300',
  warn: 'text-amber-700 dark:text-amber-300',
  error: 'text-red-700 dark:text-red-300',
};

export function LogsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const runId = searchParams.get('runId');
  const jobId = searchParams.get('jobId');
  const initialLevel = searchParams.get('level');
  const initialSearch = searchParams.get('search') ?? '';

  const [search, setSearch] = useState(initialSearch);
  const [levels, setLevels] = useState<string[]>(
    initialLevel ? initialLevel.split(',') : ['info', 'warn', 'error'],
  );
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const { data: logs = [], isLoading } = useLogs({
    runId: runId ? parseInt(runId, 10) : null,
    jobId,
    level: levels,
    search: search || null,
    limit: 500,
  });

  const toggleLevel = (lvl: string) => {
    setLevels((prev) => (prev.includes(lvl) ? prev.filter((l) => l !== lvl) : [...prev, lvl]));
  };

  const clearFilters = () => {
    setSearchParams({});
    setSearch('');
    setLevels(['info', 'warn', 'error']);
  };

  const toggleExpand = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4 sm:p-6">
      <header className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Logs</h1>
        <span className="text-xs text-neutral-500">
          {logs.length} {logs.length === 1 ? 'entry' : 'entries'}
        </span>
      </header>

      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-neutral-200 bg-white p-3 dark:border-neutral-800 dark:bg-neutral-900">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search messages…"
          className="flex-1 min-w-[12rem] rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-950"
        />
        <div className="flex items-center gap-2 text-sm">
          {ALL_LEVELS.map((l) => (
            <label key={l} className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={levels.includes(l)}
                onChange={() => toggleLevel(l)}
              />
              <span className={levelColor[l]}>{l}</span>
            </label>
          ))}
        </div>
        {(runId || jobId) && (
          <div className="flex items-center gap-2 rounded-md bg-blue-100 px-2 py-1 text-xs text-blue-800 dark:bg-blue-900/40 dark:text-blue-200">
            {runId && <span>run #{runId}</span>}
            {jobId && <span>job {jobId.slice(0, 8)}</span>}
            <button onClick={clearFilters} className="font-bold hover:underline">×</button>
          </div>
        )}
      </div>

      {isLoading ? (
        <div className="text-sm text-neutral-500">Loading…</div>
      ) : logs.length === 0 ? (
        <div className="rounded-lg border border-neutral-200 bg-white p-8 text-center text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-400">
          No logs match.
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-neutral-200 dark:border-neutral-800">
          <table className="w-full text-xs font-mono">
            <thead className="bg-neutral-50 text-left text-xs uppercase text-neutral-500 dark:bg-neutral-900/60">
              <tr>
                <th className="px-3 py-2">Time</th>
                <th className="px-3 py-2">Level</th>
                <th className="px-3 py-2">Source</th>
                <th className="px-3 py-2">Run/Job</th>
                <th className="px-3 py-2">Message</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200 bg-white dark:divide-neutral-800 dark:bg-neutral-950">
              {logs.map((log) => {
                const isOpen = expanded.has(log.id);
                const ts = new Date(log.ts);
                return (
                  <Fragment key={log.id}>
                    <tr
                      onClick={() => log.data && toggleExpand(log.id)}
                      className={log.data ? 'cursor-pointer hover:bg-neutral-50 dark:hover:bg-neutral-900/50' : ''}
                    >
                      <td className="whitespace-nowrap px-3 py-1.5 text-neutral-500">
                        {ts.toLocaleTimeString()}.{String(ts.getMilliseconds()).padStart(3, '0')}
                      </td>
                      <td className={`whitespace-nowrap px-3 py-1.5 ${levelColor[log.level] ?? ''}`}>
                        {log.level}
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-neutral-500">
                        {log.source ?? '—'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-neutral-500">
                        {log.runId != null && <span>r{log.runId}</span>}
                        {log.runId != null && log.jobId && ' · '}
                        {log.jobId && <span>{log.jobId.slice(0, 8)}</span>}
                        {log.runId == null && !log.jobId && '—'}
                      </td>
                      <td className="px-3 py-1.5">
                        <span>{log.message}</span>
                        {log.data && <span className="ml-2 text-neutral-400">{isOpen ? '▾' : '▸'}</span>}
                      </td>
                    </tr>
                    {isOpen && log.data && (
                      <tr>
                        <td colSpan={5} className="bg-neutral-50 px-3 py-2 dark:bg-neutral-900/40">
                          <pre className="overflow-x-auto whitespace-pre-wrap text-xs text-neutral-700 dark:text-neutral-300">
                            {JSON.stringify(log.data, null, 2)}
                          </pre>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
