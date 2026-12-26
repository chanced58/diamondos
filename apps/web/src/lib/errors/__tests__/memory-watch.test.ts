import { describeSample, evaluateSample, startMemoryWatch, type MemorySample } from '../memory-watch';

const MB = 1024 * 1024;
const sample = (usedMb: number, limitMb = 100): MemorySample => ({
  heapUsed: usedMb * MB,
  heapLimit: limitMb * MB,
  rss: 150 * MB,
  uptimeSec: 3600,
});

describe('evaluateSample', () => {
  it('reports once when usage crosses 80% of the limit', () => {
    expect(evaluateSample(sample(85), true)).toEqual({ report: true, armed: false });
  });

  it('stays quiet while usage stays high after a report', () => {
    expect(evaluateSample(sample(90), false)).toEqual({ report: false, armed: false });
  });

  it('re-arms only after usage falls under 70%', () => {
    expect(evaluateSample(sample(75), false)).toEqual({ report: false, armed: false });
    expect(evaluateSample(sample(60), false)).toEqual({ report: false, armed: true });
  });

  it('stays quiet below the threshold', () => {
    expect(evaluateSample(sample(50), true)).toEqual({ report: false, armed: true });
  });
});

describe('describeSample', () => {
  it('rounds sizes to megabytes', () => {
    expect(describeSample(sample(85))).toEqual({ heapUsedMb: 85, heapLimitMb: 100, rssMb: 150, uptimeSec: 3600 });
  });
});

describe('startMemoryWatch', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('reports one row per climb past the threshold', () => {
    const readings = [sample(50), sample(85), sample(95), sample(60), sample(82)];
    const read = jest.fn(() => readings.shift() ?? sample(50));
    const report = jest.fn();
    const stop = startMemoryWatch(report, 1000, read);

    jest.advanceTimersByTime(5000);
    stop();

    expect(report).toHaveBeenCalledTimes(2);
    expect(report.mock.calls[0][0]).toMatchObject({ heapUsedMb: 85 });
    expect(report.mock.calls[1][0]).toMatchObject({ heapUsedMb: 82 });
  });

  it('never throws when a reading fails', () => {
    const report = jest.fn();
    const stop = startMemoryWatch(report, 1000, () => {
      throw new Error('no stats');
    });
    expect(() => jest.advanceTimersByTime(3000)).not.toThrow();
    stop();
    expect(report).not.toHaveBeenCalled();
  });
});
