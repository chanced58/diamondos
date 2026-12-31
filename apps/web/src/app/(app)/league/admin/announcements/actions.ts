'use server';

import { revalidatePath } from 'next/cache';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/stateless-client';
import type {
  PromotionDisplay,
  PromotionKind,
  SaveLeagueAnnouncementInput,
  SaveLeagueSponsorAdInput,
} from '@baseball/shared';
import { createServerClient } from '@/lib/supabase/server';
import { setLeaguePromotionDisplay } from '@/lib/services/league-admin/league-promotions';
import {
  deleteLeagueAnnouncement,
  moveLeagueAnnouncement,
  saveLeagueAnnouncement,
} from '@/lib/services/league-admin/league-announcements';
import { deleteLeagueSponsorAd, moveLeagueSponsorAd, saveLeagueSponsorAd } from '@/lib/services/league-admin/league-sponsor-ads';
import type { ServiceResult } from '@/lib/services/result';

// Thin wrappers over lib/services/league-admin/league-announcements,
// league-sponsor-ads and league-promotions, for the league admin page and the
// platform admin league page; each returns an error message or null.

async function run<T>(action: (db: SupabaseClient, userId: string) => Promise<ServiceResult<T>>): Promise<string | null> {
  const auth = createServerClient();
  const {
    data: { user },
  } = await auth.auth.getUser();
  if (!user) return 'Not authenticated — please log in again.';

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const result = await action(db, user.id);
  if (!result.ok) return result.error;

  revalidatePath('/league/admin/announcements');
  revalidatePath('/admin/organizations', 'layout');
  return null;
}

export async function saveLeagueAnnouncementAction(input: SaveLeagueAnnouncementInput): Promise<string | null> {
  return run((db, userId) => saveLeagueAnnouncement(db, userId, input));
}

export async function deleteLeagueAnnouncementAction(leagueId: string, id: string): Promise<string | null> {
  return run((db, userId) => deleteLeagueAnnouncement(db, userId, { leagueId, id }));
}

export async function moveLeagueAnnouncementAction(leagueId: string, id: string, direction: 'up' | 'down'): Promise<string | null> {
  return run((db, userId) => moveLeagueAnnouncement(db, userId, { leagueId, id, direction }));
}

export async function saveLeagueSponsorAdAction(input: SaveLeagueSponsorAdInput): Promise<string | null> {
  return run((db, userId) => saveLeagueSponsorAd(db, userId, input));
}

export async function deleteLeagueSponsorAdAction(leagueId: string, id: string): Promise<string | null> {
  return run((db, userId) => deleteLeagueSponsorAd(db, userId, { leagueId, id }));
}

export async function moveLeagueSponsorAdAction(leagueId: string, id: string, direction: 'up' | 'down'): Promise<string | null> {
  return run((db, userId) => moveLeagueSponsorAd(db, userId, { leagueId, id, direction }));
}

export async function setLeaguePromotionDisplayAction(
  leagueId: string,
  kind: PromotionKind,
  display: PromotionDisplay,
): Promise<string | null> {
  return run((db, userId) => setLeaguePromotionDisplay(db, userId, { leagueId, kind, display }));
}
