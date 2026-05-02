const ILS = new Intl.NumberFormat('he-IL', {
  style: 'currency',
  currency: 'ILS',
  maximumFractionDigits: 0,
});

const RELATIVE = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

export function formatIls(amount: number): string {
  return ILS.format(amount);
}

export function formatRelativeAgo(iso: string): string {
  const past = new Date(iso).getTime();
  const now = Date.now();
  const seconds = Math.round((past - now) / 1000);

  if (Math.abs(seconds) < 60) return RELATIVE.format(seconds, 'second');
  const minutes = Math.round(seconds / 60);
  if (Math.abs(minutes) < 60) return RELATIVE.format(minutes, 'minute');
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return RELATIVE.format(hours, 'hour');
  const days = Math.round(hours / 24);
  return RELATIVE.format(days, 'day');
}
