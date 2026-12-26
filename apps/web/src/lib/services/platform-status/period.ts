import type { StatusPeriod } from './types';

const HOUR_SECONDS = 3600;

const PERIODS: Record<StatusPeriod, { seconds: number; resolutionSeconds: number }> = {
  '1h': { seconds: HOUR_SECONDS, resolutionSeconds: 60 },
  '24h': { seconds: 24 * HOUR_SECONDS, resolutionSeconds: 900 },
  '7d': { seconds: 7 * 24 * HOUR_SECONDS, resolutionSeconds: 3600 },
};

export type PeriodWindow = ReturnType<typeof periodWindow>;

/** The `?period=` value; anything else reads as 24h. */
export function parsePeriod(value: string | string[] | undefined): StatusPeriod {
  const first = Array.isArray(value) ? value[0] : value;
  return first === '1h' || first === '7d' ? first : '24h';
}

export function periodWindow(period: StatusPeriod, now: Date) {
  const { seconds, resolutionSeconds } = PERIODS[period];
  return {
    start: new Date(now.getTime() - seconds * 1000).toISOString(),
    end: now.toISOString(),
    resolutionSeconds,
  };
}
