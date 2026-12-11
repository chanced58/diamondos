'use server';

import { revalidatePath } from 'next/cache';
import { setFeatureOverride } from '@/lib/services/plan-features/entity-features';
import type { ServiceResult } from '@/lib/services/result';
import { platformAdminSession } from '../platform-admin-page';

/** Force a feature on or off for one entity, or follow the plan again (`setFeatureOverrideInputSchema`). */
export async function setFeatureOverrideAction(input: unknown): Promise<ServiceResult<{ updatedAt: string | null }>> {
  const { db, userId } = await platformAdminSession();
  const result = await setFeatureOverride(db, userId, input);
  if (result.ok) {
    const { entityType, entityId } = input as { entityType: string; entityId: string };
    revalidatePath(`/admin/features/${entityType}/${entityId}`);
  }
  return result;
}
