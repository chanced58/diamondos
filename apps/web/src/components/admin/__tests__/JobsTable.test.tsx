import { renderToStaticMarkup } from 'react-dom/server';
import type { JobHealth } from '@/lib/services/errors/load-job-health';
import { JobsTable } from '../JobsTable';

const job: JobHealth = {
  job: 'prune-logs',
  enabled: true,
  lastRunAt: '2026-12-24T09:00:00.000Z',
  lastStatus: 200,
  lastOk: true,
  lastSuccessAt: '2026-12-24T09:00:00.000Z',
  calls24h: 0,
  failures24h: 0,
};

describe('JobsTable', () => {
  it('should show one row per job', () => {
    const jobs = [
      job,
      { ...job, job: 'pitch-count-calculator', enabled: null, calls24h: 12, failures24h: 2 },
      { ...job, job: 'collect-job-runs', enabled: false, lastOk: false, lastStatus: 500 },
    ];
    const html = renderToStaticMarkup(<JobsTable jobs={jobs} />);
    const [, ...rows] = html.split('<tr').slice(1);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain('2026-12-24 09:00:00 UTC');
    expect(rows[0]).toContain('>On<');
    expect(rows[1]).toContain('>Missing<');
    expect(rows[1]).toContain('12 calls, 2 failed in 24h');
    expect(rows[2]).toContain('>Off<');
    expect(rows[2]).toContain('Failed 500');
  });

  it('should say when job health is unavailable', () => {
    const html = renderToStaticMarkup(<JobsTable jobs={[]} />);
    expect(html).toContain('Job health is unavailable.');
    expect(html).not.toContain('<table');
  });
});
