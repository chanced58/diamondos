import type { JSX } from 'react';
import type { Metadata } from 'next';
import { StatusView } from '@/components/admin/status/StatusView';
import { formatUtcTimestamp } from '@/lib/format-utc-timestamp';
import { loadPlatformStatus } from '@/lib/services/platform-status/load-platform-status';
import { pageData, platformAdminSession } from '../platform-admin-page';
import { RefreshButton } from './RefreshButton';

export const metadata: Metadata = { title: 'Status — Platform Admin' };
export const dynamic = 'force-dynamic';

export default async function StatusPage({
  searchParams,
}: {
  searchParams: { period?: string | string[] };
}): Promise<JSX.Element> {
  const { db, userId } = await platformAdminSession();
  const result = await loadPlatformStatus(db, userId, { period: searchParams.period });
  const status = pageData(result, 'the status page');

  return (
    <div className="max-w-6xl p-4 sm:p-8">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-gray-900">Status</h1>
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-gray-500">Checked {formatUtcTimestamp(status.checkedAt)}</p>
          <RefreshButton />
        </div>
      </div>
      <StatusView status={status} />
    </div>
  );
}
