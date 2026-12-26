import { parsePeriod, periodWindow } from '../period';

const now = new Date('2026-12-24T14:00:00.000Z');

describe('parsePeriod', () => {
  it('defaults to 24h when missing or unknown', () => {
    expect(parsePeriod(undefined)).toBe('24h');
    expect(parsePeriod('30d')).toBe('24h');
    expect(parsePeriod('toString')).toBe('24h');
    expect(parsePeriod([])).toBe('24h');
  });

  it('reads a known period, taking the first of a repeated one', () => {
    expect(parsePeriod('1h')).toBe('1h');
    expect(parsePeriod('7d')).toBe('7d');
    expect(parsePeriod(['7d', '1h'])).toBe('7d');
  });
});

describe('periodWindow', () => {
  it.each([
    ['1h', '2026-12-24T13:00:00.000Z', 60],
    ['24h', '2026-12-23T14:00:00.000Z', 900],
    ['7d', '2026-12-17T14:00:00.000Z', 3600],
  ] as const)('covers %s up to now at its resolution', (period, start, resolutionSeconds) => {
    expect(periodWindow(period, now)).toEqual({ start, end: now.toISOString(), resolutionSeconds });
  });
});
