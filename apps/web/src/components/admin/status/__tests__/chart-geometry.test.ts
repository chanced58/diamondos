import type { MetricPoint, MetricSeries } from '@/lib/services/platform-status/types';
import {
  barSlots,
  chartScale,
  isolatedPoints,
  linePath,
  pointsInWindow,
  sampleTimes,
  stackSeries,
  summarize,
} from '../chart-geometry';

const START = '2026-12-24T00:00:00Z';
const END = '2026-12-24T10:00:00Z';

function at(hour: number, value: number | null): MetricPoint {
  return { at: new Date(Date.UTC(2026, 11, 24, hour)).toISOString(), value };
}

function series(points: MetricPoint[], label = 'web-1', unit = ''): MetricSeries {
  return { label, unit, points };
}

function scaleFor(all: MetricSeries[], limit?: number) {
  return chartScale({ series: all, limit, start: START, end: END, width: 100, height: 50 });
}

describe('chartScale', () => {
  it('should start the y axis at 0 and include the limit', () => {
    const scale = scaleFor([series([at(1, 40), at(2, 60)])], 200);
    expect(scale.y(0)).toBe(50);
    expect(scale.yMax).toBe(200);
    expect(scale.y(200)).toBe(0);
  });

  it('should include values above the limit', () => {
    const scale = scaleFor([series([at(1, 250)])], 200);
    expect(scale.yMax).toBeGreaterThanOrEqual(250);
  });

  it('should ignore values outside the window', () => {
    expect(scaleFor([series([at(1, 4), at(30, 9000)])]).yMax).toBe(4);
  });

  it('should round a byte axis to whole binary units', () => {
    const scale = scaleFor([series([at(1, 70 * 1024 * 1024)], 'Size', 'bytes')]);
    expect(scale.yMax).toBe(80 * 1024 * 1024);
  });

  it('should place a time by its real position, dates without a time included', () => {
    const scale = scaleFor([series([at(1, 1)])]);
    expect(scale.x(Date.parse(at(1, 1).at))).toBe(10);
    expect(scale.x(Date.parse('2026-12-24'))).toBe(0);
  });

  it('should stay finite when the window has no length', () => {
    const scale = chartScale({
      series: [series([at(0, 1)])],
      start: START,
      end: START,
      width: 100,
      height: 50,
    });
    expect(linePath([at(0, 1)], scale)).not.toContain('NaN');
  });
});

describe('linePath', () => {
  it('should break the line at a null point', () => {
    const points = [at(1, 1), at(2, null), at(3, 3), at(4, 4)];
    const path = linePath(points, scaleFor([series(points)]));
    expect(path.match(/M/g)).toHaveLength(2);
    expect(path.match(/L/g)).toHaveLength(1);
  });

  it('should give no NaN when every value is zero', () => {
    const points = [at(1, 0), at(2, 0)];
    const path = linePath(points, scaleFor([series(points)]));
    expect(path).not.toContain('NaN');
    expect(path).toBe('M10 50L20 50');
  });

  it('should drop points outside the window and put the rest in time order', () => {
    const points = [at(4, 0), at(-2, 5), at(2, 0), at(20, 5), { at: 'nonsense', value: 1 }];
    expect(linePath(points, scaleFor([series(points)]))).toBe('M20 50L40 50');
  });
});

describe('isolatedPoints', () => {
  it('should return only points with no neighbour to join to', () => {
    const points = [at(1, 1), at(2, null), at(3, 3), at(4, 4)];
    const window = pointsInWindow(points, scaleFor([series(points)]));
    expect(isolatedPoints(window).map((point) => point.value)).toEqual([1]);
  });
});

describe('sampleTimes', () => {
  it('should merge the times of every series, without repeats', () => {
    const all = [series([at(1, 1), at(2, 1)]), series([at(2, 1), at(3, null)])];
    expect(sampleTimes(all, scaleFor(all))).toEqual(
      [at(1, 0), at(2, 0)].map((p) => Date.parse(p.at)),
    );
  });
});

describe('stackSeries', () => {
  it('should add values at one time and treat a missing or null point as nothing', () => {
    const all = [
      series([at(1, 5), at(2, 3)], '200'),
      series([at(1, 2), at(2, null)], '404'),
      series([at(3, 1)], '500'),
    ];
    const totals = stackSeries(all, 'Total');
    expect(totals.points.map((point) => point.value)).toEqual([7, 3, 1]);
  });

  it('should give no points when every value is null', () => {
    expect(stackSeries([series([at(1, null)])], 'Total').points).toEqual([]);
  });
});

describe('barSlots', () => {
  function expectNoOverlap(slots: { x: number; width: number }[]) {
    slots.slice(1).forEach((slot, index) => {
      const previous = slots[index];
      expect(slot.x).toBeGreaterThan(previous.x + previous.width);
    });
  }

  it.each([3, 170])('should fit %i even bars without overlap', (count) => {
    const centers = Array.from({ length: count }, (_, i) => (i * 600) / (count - 1));
    const slots = barSlots(centers, 600);
    expectNoOverlap(slots);
    expect(slots[0].x).toBeGreaterThanOrEqual(0);
    const last = slots[count - 1];
    expect(last.x + last.width).toBeLessThanOrEqual(600);
    slots.forEach((slot) => expect(slot.width).toBeGreaterThan(0));
  });

  it('should not overlap uneven bars, nor shrink them all for one close pair', () => {
    const slots = barSlots([100, 101, 200, 300, 400], 600);
    expectNoOverlap(slots);
    expect(slots[3].width).toBeGreaterThan(10);
  });
});

describe('summarize', () => {
  it('should name the lowest, highest and newest value', () => {
    expect(summarize([at(1, 2), at(2, 8), at(3, 5)], String)).toBe('Lowest 2, highest 8, newest 5');
  });

  it('should skip null points', () => {
    expect(summarize([at(1, 2), at(2, null)], String)).toBe('Lowest 2, highest 2, newest 2');
  });

  it('should say so when there is nothing to summarize', () => {
    expect(summarize([], String)).toBe('No data');
  });
});
