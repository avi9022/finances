export function SkeletonCard() {
  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-4 animate-pulse dark:border-neutral-800 dark:bg-neutral-900">
      <div className="h-3 w-1/2 rounded bg-neutral-200 dark:bg-neutral-800 mb-3" />
      <div className="h-7 w-3/4 rounded bg-neutral-200 dark:bg-neutral-800 mb-2" />
      <div className="h-3 w-1/3 rounded bg-neutral-200 dark:bg-neutral-800" />
    </div>
  );
}

export function SkeletonGrid() {
  return (
    <div
      className="grid gap-3"
      style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))' }}
    >
      {Array.from({ length: 6 }).map((_, i) => (
        <SkeletonCard key={i} />
      ))}
    </div>
  );
}
