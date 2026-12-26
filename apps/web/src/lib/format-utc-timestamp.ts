/** "2026-12-24 14:02:10 UTC", or a dash for no time or one that can't be read. */
export function formatUtcTimestamp(iso: string | null): string {
  const time = iso ? new Date(iso) : null;
  if (!time || Number.isNaN(time.getTime())) return '—';
  return `${time.toISOString().replace('T', ' ').slice(0, 19)} UTC`;
}
