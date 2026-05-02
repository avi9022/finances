export function SkeletonCard() {
  return (
    <div className="rounded-lg border border-neutral-800 bg-neutral-900 p-4 animate-pulse">
      <div className="h-3 w-1/2 bg-neutral-800 rounded mb-3" />
      <div className="h-7 w-3/4 bg-neutral-800 rounded mb-2" />
      <div className="h-3 w-1/3 bg-neutral-800 rounded" />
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
