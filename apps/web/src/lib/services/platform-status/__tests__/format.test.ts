import { formatBytes, formatCount, formatDuration, formatMetric } from '../format';

describe('formatBytes', () => {
  it.each([
    [0, '0 B'],
    [1536, '1.5 KB'],
    [73_400_320, '70 MB'],
    [1_610_612_736, '1.5 GB'],
    [1_048_575, '1 MB'],
  ])('shows %d bytes as %s', (bytes, text) => {
    expect(formatBytes(bytes)).toBe(text);
  });
});

describe('formatDuration', () => {
  it.each([
    [0.04, '0.04 ms'],
    [18, '18 ms'],
    [2300, '2.3 s'],
    [90_000, '1.5 min'],
    [5_400_000, '1.5 h'],
    [999.6, '1 s'],
    [59_999, '1 min'],
    [3_599_999, '1 h'],
  ])('shows %d ms as %s', (ms, text) => {
    expect(formatDuration(ms)).toBe(text);
  });
});

describe('formatMetric', () => {
  it('formats bytes as a size', () => {
    expect(formatMetric(73_400_320, 'bytes')).toBe('70 MB');
  });

  it('shows an unknown unit as sent', () => {
    expect(formatMetric(12.5, 'widgets')).toBe('12.5 widgets');
    expect(formatMetric(0.123456, 'cpu')).toBe('0.123 cpu');
    expect(formatMetric(3, '')).toBe('3');
  });
});

describe('formatCount', () => {
  it('separates thousands and keeps at most one decimal', () => {
    expect(formatCount(1_234_567)).toBe('1,234,567');
    expect(formatCount(0.5)).toBe('0.5');
    expect(formatCount(12.34)).toBe('12.3');
  });
});
