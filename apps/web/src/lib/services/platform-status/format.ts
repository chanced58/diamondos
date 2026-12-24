const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];

/** At most `decimals` places, without trailing zeros. */
function trimmed(value: number, decimals: number): string {
  return String(Number(value.toFixed(decimals)));
}

export function formatBytes(bytes: number): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${trimmed(value, 1)} ${BYTE_UNITS[unit]}`;
}

export function formatDuration(ms: number): string {
  if (ms < 10) return `${trimmed(ms, 2)} ms`;
  if (ms < 1000) return `${trimmed(ms, 0)} ms`;
  if (ms < 60_000) return `${trimmed(ms / 1000, 1)} s`;
  if (ms < 3_600_000) return `${trimmed(ms / 60_000, 1)} min`;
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
