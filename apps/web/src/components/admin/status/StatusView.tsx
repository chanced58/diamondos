import type { JSX } from 'react';
import Link from 'next/link';
import type { PlatformStatus } from '@/lib/services/platform-status/load-platform-status';
import { periodWindow } from '@/lib/services/platform-status/period';
import type { StatusPeriod } from '@/lib/services/platform-status/types';
import { JobsTable } from '../JobsTable';
import { DatabasePanel } from './DatabasePanel';
import { RenderPanel } from './RenderPanel';
import { StatusTiles } from './StatusTiles';

const PERIODS: { period: StatusPeriod; label: string }[] = [
  { period: '1h', label: '1 hour' },
  { period: '24h', label: '24 hours' },
  { period: '7d', label: '7 days' },
];

function PeriodSwitch({ current }: { current: StatusPeriod }): JSX.Element {
  return (
    <nav
      aria-label="Period"
      className="inline-flex overflow-hidden rounded-lg border border-gray-300 bg-white text-sm"
    >
      {PERIODS.map(({ period, label }) => (
        <Link
          key={period}
          href={`/admin/status?period=${period}`}
          prefetch={false}
          aria-current={period === current ? 'page' : undefined}
          className={`px-3 py-2 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500 ${
            period === current ? 'bg-brand-700 text-white' : 'text-gray-700 hover:bg-gray-50'
          }`}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

/** Everything under the status page's title, drawn on the server. */
export function StatusView({ status }: { status: PlatformStatus }): JSX.Element {
  return (
    <div className="space-y-8">
      <div className="space-y-4">
        <PeriodSwitch current={status.period} />
        <StatusTiles tiles={status.tiles} />
      </div>
      <RenderPanel
        render={status.render}
        window={periodWindow(status.period, new Date(status.checkedAt))}
      />
      <DatabasePanel database={status.database} checkedAt={status.checkedAt} />
      <section>
        <JobsTable jobs={status.jobs} />
      </section>
    </div>
  );
}
