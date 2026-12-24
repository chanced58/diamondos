/** "2026-12-24 14:02:10 UTC", or a dash for no time. */
export function formatUtcTimestamp(iso: string | null): string {
  if (!iso) return '—';
  return `${new Date(iso).toISOString().replace('T', ' ').slice(0, 19)} UTC`;
}
