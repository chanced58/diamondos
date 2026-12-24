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
