/** Shapes shared by the platform status loader and page. Client-safe. */

export type StatusPeriod = '1h' | '24h' | '7d';
export type StatusLevel = 'ok' | 'warning' | 'critical' | 'unknown';

export interface StatusTile {
  level: StatusLevel;
  value: string;
  detail: string;
}

export interface MetricPoint {
  at: string;
  value: number | null;
}

export interface MetricSeries {
  label: string;
  unit: string;
  points: MetricPoint[];
}

/** A section that loaded, or why it didn't. */
export type Section<T> = { ok: true; data: T } | { ok: false; message: string };

export interface DatabaseSnapshot {
  capturedOn: string;
  capturedAt: string;
  sizeBytes: number;
  transactions: number;
  activeMs: number;
  statsReset: string | null;
}

export interface DatabaseTrends {
  since: string | null;
  size: MetricPoint[];
  transactionsPerDay: MetricPoint[];
  busyMsPerDay: MetricPoint[];
}
