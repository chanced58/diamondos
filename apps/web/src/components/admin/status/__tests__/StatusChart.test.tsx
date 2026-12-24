import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { MetricPoint } from '@/lib/services/platform-status/types';
import { StatusChart } from '../StatusChart';

type Props = ComponentProps<typeof StatusChart>;

function at(hour: number, value: number | null): MetricPoint {
  return { at: new Date(Date.UTC(2026, 11, 24, hour)).toISOString(), value };
}

const DATA = [at(1, 2), at(2, 8), at(3, 5)];

function render(props: Partial<Props> = {}): string {
  return renderToStaticMarkup(
    <StatusChart
      title="Memory"
      kind="line"
      start="2026-12-24T00:00:00Z"
      end="2026-12-24T10:00:00Z"
      series={[{ label: 'web-1', unit: '', points: DATA }]}
      format={(value) => `${value} u`}
      {...props}
    />,
  );
}

function attribute(tag: string, name: string): number {
  return Number(tag.match(new RegExp(` ${name}="([^"]*)"`))?.[1]);
}

/** Each bar's color, top and height, in drawing order: the stack grows upwards. */
function barBoxes(html: string) {
  return (html.match(/<rect data-bar[^>]*>/g) ?? []).map((tag) => ({
    fill: tag.match(/fill-\w+-\d+/)?.[0],
    y: attribute(tag, 'y'),
    height: attribute(tag, 'height'),
  }));
}

/** Text a reader sees: no tags, no svg contents. */
function visibleText(html: string): string {
  return html.replace(/<svg[\s\S]*?<\/svg>/g, ' ').replace(/<[^>]+>/g, ' ');
}

describe('StatusChart', () => {
  it.each([
    ['no series', []],
    ['no points', [{ label: 'a', unit: '', points: [] }]],
    ['only points outside the window', [{ label: 'a', unit: '', points: [at(40, 3)] }]],
  ])('should say there is no data, with no svg, for %s', (_name, series) => {
    const html = render({ series });
    expect(html).toContain('No data for this period');
    expect(html).not.toContain('<svg');
  });

  it('should count bars that are all null as no data and use emptyText', () => {
    const html = render({
      kind: 'bar',
      series: [{ label: 'a', unit: '', points: [at(1, null), at(2, null)] }],
      emptyText: 'Collecting since today',
    });
    expect(html).toContain('Collecting since today');
    expect(html).not.toContain('No data for this period');
    expect(html).not.toContain('<svg');
  });

  it('should name the chart with its title and summary', () => {
    const html = render();
    expect(html).toMatch(
      /<svg[^>]*role="img"[^>]*aria-label="Memory[^"]*Lowest 2 u, highest 8 u, newest 5 u/,
    );
  });

  it('should leave out the marker list when asked, keeping the marks', () => {
    const markers = [
      { at: '2026-12-24T02:00:00Z', label: 'Out of memory', kind: 'failure' as const },
    ];
    expect(visibleText(render({ markers }))).toContain('Out of memory');
    const html = render({ markers, listMarkers: false });
    expect(visibleText(html)).not.toContain('Out of memory');
    expect(html).toContain('data-marker="failure"');
  });

  it('should show a failure marker as text, not only as color', () => {
    const html = render({
      markers: [
        { at: at(2, 0).at, label: 'Out of memory', kind: 'failure' },
        { at: at(2, 0).at, label: 'Deploy live', kind: 'deploy' },
        { at: at(50, 0).at, label: 'Next week', kind: 'deploy' },
      ],
    });
    expect(visibleText(html)).toContain('Out of memory');
    expect(visibleText(html)).toContain('Deploy live');
    expect(html.match(/data-marker=/g)).toHaveLength(2);
    expect(html).not.toContain('Next week');
  });

  it('should draw a dot for a single point', () => {
    const html = render({ series: [{ label: 'a', unit: '', points: [at(1, 2)] }] });
    expect(html).toContain('data-dot');
    expect(html).not.toContain('NaN');
  });

  it('should give hover values in UTC', () => {
    expect(render()).toContain('<title>Dec 24, 02:00 UTC: 8 u</title>');
  });

  it('should label the limit and draw it dashed', () => {
    const html = render({ limit: { value: 20, label: 'Limit' } });
    expect(visibleText(html)).toContain('Limit 20 u');
    expect(html).toMatch(/data-limit[^>]*stroke-dasharray/);
  });

  it('should show a legend only for two or more series', () => {
    expect(render()).not.toContain('data-legend');
    const html = render({
      series: [
        { label: 'web-1', unit: '', points: DATA },
        { label: 'web-2', unit: '', points: DATA },
      ],
    });
    expect(html).toContain('data-legend');
    expect(visibleText(html)).toContain('web-2');
  });

  it('should give up to 20 lines a different color and dash pair', () => {
    const series = Array.from({ length: 20 }, (_, i) => ({
      label: `web-${i}`,
      unit: '',
      points: DATA,
    }));
    const lines = render({ series }).match(/<path data-line[^>]*>/g) ?? [];
    const styles = lines.map(
      (line) => `${line.match(/stroke-\w+-600/)?.[0]} ${line.match(/dasharray="([^"]*)"/)?.[1]}`,
    );
    expect(new Set(styles).size).toBe(20);
  });

  it('should stack bars, with a status of 500 or more in red', () => {
    const html = render({
      kind: 'bar',
      series: [
        { label: '200', unit: '', points: [at(1, 100)] },
        { label: '404', unit: '', points: [at(1, 50)] },
        { label: '503', unit: '', points: [at(1, 1)] },
      ],
    });
    const bars = html.match(/<rect data-bar[^>]*>/g) ?? [];
    expect(bars).toHaveLength(3);
    expect(bars.filter((bar) => bar.includes('fill-red-600'))).toHaveLength(1);
    expect(html).toContain('highest 151 u');
    expect(html).toContain('503: 1 u');
  });

  it('should name errors in text when they are the only series', () => {
    const only = (labels: string[]) =>
      visibleText(
        render({
          kind: 'bar',
          series: labels.map((label) => ({ label, unit: '', points: [at(1, 2)] })),
        }),
      );
    expect(only(['500'])).toContain('500: Lowest');
    expect(only(['500', '503'])).toContain('500, 503');
  });

  it('should fold extra bar series into a named Other, never an error', () => {
    const labels = ['200', '301', '302', '304', '404', '500'];
    const html = render({
      kind: 'bar',
      series: labels.map((label, i) => ({ label, unit: '', points: [at(1, 100 - i)] })),
    });
    expect(visibleText(html)).toContain('Other (304, 404)');
    expect(html.match(/fill-red-600"/g)?.length).toBeGreaterThan(0);
    expect(html).toContain('404: 96 u');
  });

  it('should stack each segment on the one below, with a 1 pixel gap', () => {
    const html = render({
      kind: 'bar',
      series: [
        { label: '200', unit: '', points: [at(1, 100)] },
        { label: '404', unit: '', points: [at(1, 50)] },
      ],
    });
    const [lower, upper] = barBoxes(html);
    // The axis tops out at 150, so 100 and 50 take two thirds and one third of 140 pixels.
    expect(lower.y).toBeCloseTo(140 - 280 / 3 + 1);
    expect(lower.height).toBeCloseTo(280 / 3 - 1);
    expect(upper.y).toBeCloseTo(1);
    expect(upper.height).toBeCloseTo(140 / 3 - 1);
  });

  it('should draw a tiny error count at least 2 pixels high', () => {
    const html = render({
      kind: 'bar',
      series: [
        { label: '200', unit: '', points: [at(1, 10000)] },
        { label: '500', unit: '', points: [at(1, 1)] },
      ],
    });
    const [error] = barBoxes(html);
    expect(error).toEqual({ fill: 'fill-red-600', y: 138, height: 2 });
  });

  it('should place a marker by its time', () => {
    const html = render({ markers: [{ at: at(2, 0).at, label: 'Deploy', kind: 'deploy' }] });
    // Hour 2 of 10: a fifth of the 600-unit drawing, and of the row under it.
    expect(html).toContain('d="M120 0V140"');
    expect(html).toContain('left:20%');
  });

  it.each([NaN, Infinity])('should ignore a limit of %s', (value) => {
    const html = render({ limit: { value, label: 'Limit' } });
    expect(html).toBe(render());
  });

  it('should give a line the newer value when two points share a time', () => {
    const html = render({ series: [{ label: 'a', unit: '', points: [at(1, 2), at(1, 7)] }] });
    expect(html).toContain('<title>Dec 24, 01:00 UTC: 7 u</title>');
  });

  it('should add up bars that share a time', () => {
    const html = render({
      kind: 'bar',
      series: [{ label: 'a', unit: '', points: [at(1, 2), at(1, 7)] }],
    });
    expect(html).toContain('<title>Dec 24, 01:00 UTC: 9 u</title>');
  });

  it('should add the limit value to a label that only mentions it', () => {
    const html = render({ limit: { value: 20, label: 'Above 20 u is over' } });
    expect(visibleText(html)).toContain('Above 20 u is over 20 u');
  });

  it('should not repeat a value the limit label ends with', () => {
    const html = render({ limit: { value: 20, label: 'Limit 20 u' } });
    expect(visibleText(html)).not.toContain('20 u 20 u');
  });

  it('should back the limit label so it reads over the data', () => {
    const html = render({ limit: { value: 20, label: 'Limit' } });
    expect(html).toMatch(/<span class="[^"]*\bbg-white\b[^"]*"[^>]*>Limit 20 u/);
  });

  it('should draw the Other series in gray-500', () => {
    const html = render({
      kind: 'bar',
      series: ['200', '301', '302', '304'].map((label, i) => ({
        label,
        unit: '',
        points: [at(1, 100 - i)],
      })),
    });
    expect(barBoxes(html).map((bar) => bar.fill)).toContain('fill-gray-500');
  });

  it('should accept daily dates', () => {
    const html = render({
      kind: 'bar',
      start: '2026-12-01',
      end: '2026-12-24',
      series: [{ label: 'a', unit: '', points: [{ at: '2026-12-24', value: 3 }] }],
    });
    expect(html).toContain('<title>Dec 24: 3 u</title>');
  });
});
