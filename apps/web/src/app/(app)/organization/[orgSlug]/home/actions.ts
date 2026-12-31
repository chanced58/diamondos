'use server';

import { revalidatePath } from 'next/cache';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/stateless-client';
import type {
  PromotionDisplay,
  PromotionKind,
  SaveOrganizationAnnouncementInput,
  SaveOrganizationHomeLayoutInput,
  SaveOrganizationSponsorAdInput,
} from '@baseball/shared';
import { createServerClient } from '@/lib/supabase/server';
import {
  deleteOrganizationAnnouncement,
  deleteOrganizationSponsorAd,
  moveOrganizationAnnouncement,
  moveOrganizationSponsorAd,
  saveOrganizationAnnouncement,
  saveOrganizationSponsorAd,
  setOrganizationPromotionDisplay,
} from '@/lib/services/organizations/organization-promotions';
import { setOrganizationLeagueHidden } from '@/lib/services/organizations/organization-home';
import { saveOrganizationHomeLayout } from '@/lib/services/organizations/organization-home-layout';
import type { ServiceResult } from '@/lib/services/result';

// Thin wrappers over lib/services/organizations/organization-promotions,
// organization-home and organization-home-layout, for the organization Home
// page and the platform admin organization Home tab; each returns an error
// message or null.

async function run<T>(action: (db: SupabaseClient, userId: string) => Promise<ServiceResult<T>>): Promise<string | null> {
  const auth = createServerClient();
  const {
    data: { user },
  } = await auth.auth.getUser();
  if (!user) return 'Not authenticated — please log in again.';

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const result = await action(db, user.id);
  if (!result.ok) return result.error;

  revalidatePath('/organization', 'layout');
  revalidatePath('/o', 'layout');
  revalidatePath('/l', 'layout');
  revalidatePath('/admin/organizations', 'layout');
  return null;
}

export async function saveOrganizationAnnouncementAction(input: SaveOrganizationAnnouncementInput): Promise<string | null> {
  return run((db, userId) => saveOrganizationAnnouncement(db, userId, input));
}

export async function deleteOrganizationAnnouncementAction(organizationId: string, id: string): Promise<string | null> {
  return run((db, userId) => deleteOrganizationAnnouncement(db, userId, { organizationId, id }));
}

export async function moveOrganizationAnnouncementAction(
  organizationId: string,
  id: string,
  direction: 'up' | 'down',
): Promise<string | null> {
  return run((db, userId) => moveOrganizationAnnouncement(db, userId, { organizationId, id, direction }));
}

export async function saveOrganizationSponsorAdAction(input: SaveOrganizationSponsorAdInput): Promise<string | null> {
  return run((db, userId) => saveOrganizationSponsorAd(db, userId, input));
}

export async function deleteOrganizationSponsorAdAction(organizationId: string, id: string): Promise<string | null> {
  return run((db, userId) => deleteOrganizationSponsorAd(db, userId, { organizationId, id }));
}

export async function moveOrganizationSponsorAdAction(
  organizationId: string,
  id: string,
  direction: 'up' | 'down',
): Promise<string | null> {
  return run((db, userId) => moveOrganizationSponsorAd(db, userId, { organizationId, id, direction }));
}

export async function setOrganizationPromotionDisplayAction(
  organizationId: string,
  kind: PromotionKind,
  display: PromotionDisplay,
): Promise<string | null> {
  return run((db, userId) => setOrganizationPromotionDisplay(db, userId, { organizationId, kind, display }));
}

export async function saveOrganizationHomeLayoutAction(input: SaveOrganizationHomeLayoutInput): Promise<string | null> {
  return run((db, userId) => saveOrganizationHomeLayout(db, userId, input));
}

export async function setOrganizationLeagueHiddenAction(organizationId: string, leagueId: string, hidden: boolean): Promise<string | null> {
  return run((db, userId) => setOrganizationLeagueHidden(db, userId, { organizationId, leagueId, hidden }));
}
