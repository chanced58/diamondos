import type { JSX } from 'react';
import { Metadata } from 'next';
import { AdminBreadcrumbs } from '@/components/admin/AdminBreadcrumbs';
import { loadPlanMatrix } from '@/lib/services/plan-features/plan-matrix';
import { pageData, platformAdminSession } from '../platform-admin-page';
import { PlanMatrix } from './PlanMatrix';

export const metadata: Metadata = { title: 'Plans & features — Platform Admin' };
export const dynamic = 'force-dynamic';

export default async function PlatformAdminPlansPage(): Promise<JSX.Element> {
  const { db, userId } = await platformAdminSession();
  const matrix = pageData(await loadPlanMatrix(db, userId), 'plans');

  return (
    <div className="p-8 max-w-5xl">
      <AdminBreadcrumbs items={[{ label: 'Plans & features' }]} />
      <h1 className="text-2xl font-bold text-gray-900 mb-1">Plans &amp; features</h1>
      <p className="text-gray-500 mb-8">Which features each plan tier includes. Changes apply at once.</p>
      <PlanMatrix matrix={matrix} />
    </div>
  );
}
