'use server';

import { revalidatePath } from 'next/cache';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';
import {
  createPlayerMerge,
  listMergeCandidates,
  undoPlayerMerge,
  type MergeCandidate,
} from '@/lib/services/league-admin/player-merges';
import type { ServiceResult } from '@/lib/services/result';

/** Combine league players from the player page (league admins; the services authorize). */
async function run<T>(
  action: (db: SupabaseClient, userId: string) => Promise<ServiceResult<T>>,
): Promise<{ error: string } | { data: T }> {
  const auth = createServerClient();
  const {
    data: { user },
  } = await auth.auth.getUser();
  if (!user) return { error: 'Not authenticated — please log in again.' };
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const result = await action(db, user.id);
  return result.ok ? { data: result.data } : { error: result.error };
}

export async function searchMergeCandidatesAction(
  leagueId: string,
  targetPlayerId: string,
  query: string,
): Promise<{ error: string } | { candidates: MergeCandidate[] }> {
  const result = await run((db, userId) => listMergeCandidates(db, userId, { leagueId, targetPlayerId, query }));
  return 'error' in result ? result : { candidates: result.data };
}

export async function createPlayerMergeAction(
  slug: string,
  leagueId: string,
  sourcePlayerId: string,
  targetPlayerId: string,
  seasons: 'all' | string[],
): Promise<{ error: string } | { note: string | null }> {
  const result = await run((db, userId) => createPlayerMerge(db, userId, { leagueId, sourcePlayerId, targetPlayerId, seasons }));
  if ('error' in result) return result;
  revalidatePath(`/l/${slug}`, 'layout');
  return { note: result.data.note };
}

export async function undoPlayerMergeAction(
  slug: string,
  leagueId: string,
  mergeId: string,
): Promise<{ error: string } | { note: string | null }> {
  const result = await run((db, userId) => undoPlayerMerge(db, userId, { leagueId, mergeId }));
  if ('error' in result) return result;
  revalidatePath(`/l/${slug}`, 'layout');
  return { note: result.data.note };
}
