import type { ProviderSummary } from '@finances/shared';
import { ProviderCard } from './ProviderCard.js';

export function ProviderGrid({ providers }: { providers: ProviderSummary[] }) {
  return (
    <div
      className="grid gap-3"
      style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))' }}
    >
      {providers.map((p) => (
        <ProviderCard key={p.source} provider={p} />
      ))}
    </div>
  );
}
