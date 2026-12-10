'use server';

import { revalidatePath } from 'next/cache';
import { previewTierFeatureRemoval, setTierFeature } from '@/lib/services/plan-features/plan-matrix';
import type { ServiceResult } from '@/lib/services/result';
import { platformAdminSession } from '../platform-admin-page';

/** Add a feature to a tier or take it off (`{ tier, feature, included }`). */
export async function setTierFeatureAction(input: unknown): Promise<ServiceResult<{ changed: boolean }>> {
  const { db, userId } = await platformAdminSession();
  const result = await setTierFeature(db, userId, input);
  if (result.ok && result.data.changed) revalidatePath('/admin/plans');
  return result;
}

/** How many customers lose a feature if it comes off a tier (`{ tier, feature }`). */
export async function previewTierFeatureRemovalAction(
  input: unknown,
): Promise<ServiceResult<{ affected: number; graceDays: number | null }>> {
  const { db, userId } = await platformAdminSession();
  return previewTierFeatureRemoval(db, userId, input);
}
