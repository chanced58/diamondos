'use server';

import { revalidatePath } from 'next/cache';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/stateless-client';
import type { SaveAwardWinnerInput, SaveLeagueAwardInput, SetLeagueChampionInput } from '@baseball/shared';
import { createServerClient } from '@/lib/supabase/server';
import { deleteLeagueAward, moveLeagueAward, saveLeagueAward } from '@/lib/services/league-admin/league-awards';
import {
  addAwardSeason,
  clearLeagueChampion,
  removeAwardSeason,
  removeAwardWinner,
  saveAwardWinner,
  setLeagueChampion,
} from '@/lib/services/league-admin/league-award-winners';
import type { ServiceResult } from '@/lib/services/result';

// Thin wrappers over lib/services/league-admin/league-awards and
// league-award-winners, for League Admin → Awards and the platform admin league
// page; each returns an error message or null.

async function run<T>(action: (db: SupabaseClient, userId: string) => Promise<ServiceResult<T>>): Promise<string | null> {
  const auth = createServerClient();
  const {
    data: { user },
  } = await auth.auth.getUser();
  if (!user) return 'Not authenticated — please log in again.';

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const result = await action(db, user.id);
  if (!result.ok) return result.error;

  revalidatePath('/league/admin/awards');
  revalidatePath('/admin/organizations', 'layout');
  return null;
}

export async function saveLeagueAwardAction(input: SaveLeagueAwardInput): Promise<string | null> {
  return run((db, userId) => saveLeagueAward(db, userId, input));
}

export async function deleteLeagueAwardAction(leagueId: string, id: string): Promise<string | null> {
  return run((db, userId) => deleteLeagueAward(db, userId, { leagueId, id }));
}

export async function moveLeagueAwardAction(leagueId: string, id: string, direction: 'up' | 'down'): Promise<string | null> {
  return run((db, userId) => moveLeagueAward(db, userId, { leagueId, id, direction }));
}

export async function setLeagueChampionAction(input: SetLeagueChampionInput): Promise<string | null> {
  return run((db, userId) => setLeagueChampion(db, userId, input));
}

export async function clearLeagueChampionAction(
  leagueId: string,
  season: string,
  expectedUpdatedAt: string,
): Promise<string | null> {
  return run((db, userId) => clearLeagueChampion(db, userId, { leagueId, season, expectedUpdatedAt }));
}

export async function saveAwardWinnerAction(input: SaveAwardWinnerInput): Promise<string | null> {
  return run((db, userId) => saveAwardWinner(db, userId, input));
}

export async function removeAwardWinnerAction(leagueId: string, id: string, expectedUpdatedAt: string): Promise<string | null> {
  return run((db, userId) => removeAwardWinner(db, userId, { leagueId, id, expectedUpdatedAt }));
}

export async function addAwardSeasonAction(leagueId: string, season: string): Promise<string | null> {
  return run((db, userId) => addAwardSeason(db, userId, { leagueId, season }));
}

export async function removeAwardSeasonAction(leagueId: string, season: string): Promise<string | null> {
  return run((db, userId) => removeAwardSeason(db, userId, { leagueId, season }));
}
