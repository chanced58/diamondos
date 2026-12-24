import { renderToStaticMarkup } from 'react-dom/server';
import type { PlatformStatus } from '@/lib/services/platform-status/load-platform-status';
import type { RenderStatus } from '@/lib/services/platform-status/load-render-status';
import { StatusView } from '../StatusView';
import {
  daySeries,
  failed,
  NOT_CONNECTED,
  ok,
  platformStatus,
  REFUSED,
  refusedStatus,
  renderStatus,
} from './status-fixtures';

const UNREAD = "This couldn't be read from Render.";
const MB = 1024 * 1024;

function html(overrides: Partial<PlatformStatus> = {}): string {
  return renderToStaticMarkup(<StatusView status={platformStatus(overrides)} />)
    .replaceAll('&#x27;', "'")
    .replaceAll('&quot;', '"');
}

function withRender(overrides: Partial<RenderStatus>): string {
  return html({ render: { connected: true, status: renderStatus(overrides) } });
}

function count(text: string, part: string): number {
  return text.split(part).length - 1;
}

/** One tile's markup, found by its label. */
function tile(text: string, label: string): string {
  const found = text.split('data-tile').find((part) => part.includes(`>${label}<`));
  if (!found) throw new Error(`No tile ${label}`);
  return found;
}

describe('StatusView', () => {
  describe('fully loaded', () => {
    const page = html();

    it('should show the four tiles and the three sections', () => {
      expect(count(page, 'data-tile')).toBe(4);
      const headings = [...page.matchAll(/<h2[^>]*>([^<]*)<\/h2>/g)].map((match) => match[1]);
      expect(headings).toEqual(['Web server', 'Database', 'Jobs']);
      expect(page).toMatch(/<a[^>]*href="\/admin\/errors"[^>]*>View errors/);
    });

    it('should show the deploys and events with readable times and statuses', () => {
      expect(page).toContain('fix(scoring): keep the count after an undo');
      expect(page).toContain('Build failed');
      expect(page).toContain('New commit');
      expect(page).toContain('Exit status 134');
      expect(page).toContain('2026-12-24 03:20:00 UTC');
    });

    it('should mark ended deploys and failures on the charts', () => {
      expect(count(page, 'data-marker="deploy"')).toBe(3);
      expect(count(page, 'data-marker="failure"')).toBe(3);
      expect(page).toContain('Times are under Recent events.');
      // Only each mark's tooltip: the charts don't repeat the events table's list.
      expect(count(page, 'Dec 24, 03:20 UTC: Server failed')).toBe(3);
    });

    it('should draw the memory and CPU limits', () => {
      expect(count(page, 'data-limit')).toBe(2);
      expect(page).toContain('Limit 512 MB');
      expect(page).toContain('Limit 0.5 cpu');
    });

    it('should say what the query figures cover', () => {
      expect(page).toContain('Totals since 2026-02-20');
      expect(page).toContain('1,234,567');
    });

    it('should render query text as text', () => {
      expect(page).not.toContain('<b>');
      expect(count(page, '&lt;b&gt;name&lt;/b&gt;')).toBe(2);
    });

    it('should link each period and mark the chosen one', () => {
      expect(page).toContain('href="/admin/status?period=1h"');
      expect(page).toContain('href="/admin/status?period=7d"');
      const current = page.match(/<a[^>]*aria-current="page"[^>]*>[^<]*/g) ?? [];
      expect(current).toHaveLength(1);
      expect(current[0]).toContain('24 hours');
    });
  });

  describe('tiles', () => {
    it('should show each level as a word', () => {
      const page = html();
      expect(tile(page, 'Web server')).toContain('>Warning<');
      expect(tile(page, 'Memory')).toContain('>OK<');
      expect(tile(page, 'Database')).toContain('>Critical<');

      const unknown = { level: 'unknown' as const, value: '300 MB', detail: 'No limit' };
      const tiles = { ...platformStatus().tiles, memory: unknown };
      expect(tile(html({ tiles }), 'Memory')).toContain('>Unknown<');
    });

    it('should show an unread error count as Unknown and a zero as 0', () => {
      const tiles = platformStatus().tiles;
      const unread = tile(html({ tiles: { ...tiles, errors: { count: null } } }), 'Errors, 24h');
      expect(unread).toContain('>Unknown<');
      const none = tile(html({ tiles: { ...tiles, errors: { count: 0 } } }), 'Errors, 24h');
      expect(none).toContain('>0<');
      expect(none).not.toContain('Unknown');
    });
  });

  describe('Render', () => {
    it('should say once that Render is not connected and keep the database', () => {
      const page = html({ render: { connected: false, message: NOT_CONNECTED } });
      expect(count(page, NOT_CONNECTED)).toBe(1);
      expect(page).toContain('game_events');
      expect(page).not.toContain('No data for this period');
      expect(page).not.toContain('>CPU<');
    });

    it('should show a refused key once', () => {
      const page = html({ render: { connected: true, status: refusedStatus() } });
      expect(count(page, REFUSED)).toBe(1);
      expect(page).not.toContain('>CPU<');
    });

    it('should show a failed CPU read beside a drawn memory chart', () => {
      const page = withRender({ cpu: failed(UNREAD) });
      expect(count(page, UNREAD)).toBe(1);
      expect(page).toContain('aria-label="Memory. ');
      expect(page).not.toContain('aria-label="CPU. ');
    });

    it('should draw the smallest of the newest limits', () => {
      const limits = [
        daySeries('a', 'Bytes', (index) => (index === 95 ? null : index === 94 ? 400 * MB : 100)),
        daySeries('b', 'Bytes', () => 512 * MB),
      ];
      expect(withRender({ memoryLimit: ok(limits) })).toContain('Limit 400 MB');
    });

    it('should show a limit in another unit as text, without a line', () => {
      const page = withRender({ cpuLimit: ok([daySeries('a', 'millicores', () => 500)]) });
      expect(count(page, 'data-limit')).toBe(1);
      expect(page).toContain('Limit: 500 millicores');
    });

    it('should say when a limit could not be read', () => {
      expect(withRender({ cpuLimit: failed(UNREAD) })).toContain(`Limit: ${UNREAD}`);
    });

    it.each([
      ['no series', []],
      ['only empty points', [daySeries('a', 'cpu', () => null)]],
      ['only zeros', [daySeries('a', 'cpu', () => 0)]],
    ])('should call a limit with %s unknown', (_name, limits) => {
      const page = withRender({ cpuLimit: ok(limits) });
      expect(count(page, 'Limit: unknown')).toBe(1);
      expect(count(page, 'data-limit')).toBe(1);
    });

    it('should say when the events were cut short', () => {
      expect(html()).not.toContain('Showing 100 events. There may be more.');
      const events = renderStatus().events;
      if (!events.ok) throw new Error('fixture');
      const page = withRender({ events: ok({ ...events.data, truncated: true }) });
      expect(page).toContain('Showing 100 events. There may be more.');
    });

    it.each(['memoryNow', 'memoryLimitNow'] as const)(
      'should say once why the memory tile is unknown when only %s failed',
      (part) => {
        const page = withRender({ [part]: failed(UNREAD) });
        expect(count(page, UNREAD)).toBe(1);
        expect(page).toContain('Memory right now');
        expect(page).toContain('aria-label="Memory. ');
      },
    );

    it('should not repeat a memory failure the chart already shows', () => {
      const page = withRender({ memory: failed(UNREAD), memoryNow: failed(UNREAD) });
      expect(count(page, UNREAD)).toBe(1);
    });

    it('should say why the last failure is unknown when the events themselves loaded', () => {
      const message = 'There were too many events to check them all for failures.';
      expect(withRender({ lastFailureAt: failed(message) })).toContain(message);
    });

    it('should say there is no data for an empty metric, events and deploys', () => {
      const page = withRender({
        requests: ok([]),
        events: ok({ events: [], truncated: false }),
        deploys: ok([]),
      });
      expect(count(page, 'No data for this period')).toBe(1);
      expect(page).toContain('No events in this period.');
      expect(page).toContain('No deploys.');
    });
  });

  describe('database', () => {
    const { database } = platformStatus();

    it('should say when the trends start with one snapshot', () => {
      const size = [{ at: '2026-12-24', value: 70 * MB }];
      const trends = ok({ since: '2026-12-24', size, transactionsPerDay: [], busyMsPerDay: [] });
      const page = html({ database: { ...database, trends } });
      expect(page).toContain(
        'Collecting since 2026-12-24. The first trend shows after two daily snapshots.',
      );
      expect(page).not.toContain('No data for this period');
    });

    it('should say when there is no snapshot at all', () => {
      const trends = ok({ since: null, size: [], transactionsPerDay: [], busyMsPerDay: [] });
      expect(html({ database: { ...database, trends } })).toContain('No daily snapshots yet.');
    });

    it('should fail the figures and the trends apart from each other', () => {
      const noStatus = html({ database: { ...database, status: failed('No status.') } });
      expect(noStatus).toContain('No status.');
      expect(noStatus).toContain('aria-label="Size. ');
      const noTrends = html({ database: { ...database, trends: failed('No trends.') } });
      expect(noTrends).toContain('No trends.');
      expect(noTrends).toContain('14 of 60');
    });

    it('should say when a query text is hidden and keep its figures', () => {
      if (!database.status.ok) throw new Error('fixture');
      const topQueries = [{ query: null, calls: 4321, meanMs: 2, totalMs: 8642 }];
      const page = html({
        database: { ...database, status: ok({ ...database.status.data, topQueries }) },
      });
      expect(page).toContain('Query text hidden: it may contain values.');
      expect(page).toContain('4,321');
    });

    it('should round the cache hit rate down to one decimal', () => {
      if (!database.status.ok) throw new Error('fixture');
      const status = ok({ ...database.status.data, cacheHitPct: 99.96 });
      const page = html({ database: { ...database, status } });
      expect(page).toMatch(/Cache hits<\/dt><dd[^>]*>99\.9%/);
    });

    it('should show unknown figures as Unknown', () => {
      if (!database.status.ok) throw new Error('fixture');
      const status = ok({ ...database.status.data, cacheHitPct: null, queriesSince: null });
      const page = html({ database: { ...database, status } });
      expect(page).toMatch(/Cache hits<\/dt><dd[^>]*>Unknown/);
      expect(page).toContain('Totals since an unknown date');
    });
  });
});
