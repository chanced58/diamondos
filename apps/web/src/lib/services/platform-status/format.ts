const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];

function rounded(value: number, decimals: number): number {
  return Number(value.toFixed(decimals));
}

/** At most `decimals` places, without trailing zeros. */
function trimmed(value: number, decimals: number): string {
  return String(rounded(value, decimals));
}

export function formatBytes(bytes: number): string {
  let value = bytes;
  let unit = 0;
  // Judged after rounding, so 1023.999 KB reads as 1 MB, not 1024 KB.
  while (rounded(value, 1) >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${trimmed(value, 1)} ${BYTE_UNITS[unit]}`;
}

export function formatDuration(ms: number): string {
  if (ms < 10) return `${trimmed(ms, 2)} ms`;
  // Each unit is judged after rounding, so 999.6 ms reads as 1 s, not 1000 ms.
  if (rounded(ms, 0) < 1000) return `${trimmed(ms, 0)} ms`;
  if (rounded(ms / 1000, 1) < 60) return `${trimmed(ms / 1000, 1)} s`;
  if (rounded(ms / 60_000, 1) < 60) return `${trimmed(ms / 60_000, 1)} min`;
  return `${trimmed(ms / 3_600_000, 1)} h`;
}

const COUNT_FORMAT = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });

/** A count, or half of one on a chart's axis: "1,234", "0.5". */
export function formatCount(value: number): string {
  return COUNT_FORMAT.format(value);
}

export function formatMetric(value: number, unit: string): string {
  if (unit.toLowerCase() === 'bytes') return formatBytes(value);
  return `${trimmed(value, 3)} ${unit}`.trim();
}
