import { formatUtcTimestamp } from '../format-utc-timestamp';

describe('formatUtcTimestamp', () => {
  it.each([
    ['2026-12-24T14:02:10.123Z', '2026-12-24 14:02:10 UTC'],
    ['2026-12-24T14:02:10+02:00', '2026-12-24 12:02:10 UTC'],
    [null, '—'],
    ['', '—'],
    ['not a date', '—'],
    ['1766585000', '—'],
  ])('should show %j as %s', (iso, text) => {
    expect(formatUtcTimestamp(iso)).toBe(text);
  });
});
