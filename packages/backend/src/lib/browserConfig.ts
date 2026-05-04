export function shouldShowBrowser(scraperName: string): boolean {
  const raw = process.env.SHOW_BROWSER ?? '';
  if (!raw) return false;
  const wanted = raw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (wanted.includes('all') || wanted.includes('*')) return true;
  return wanted.includes(scraperName.toLowerCase());
}
