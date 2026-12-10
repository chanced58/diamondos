import type { SupabaseClient } from '@supabase/supabase-js';
import { HANDLE_REGEX } from '@baseball/shared';
import { normalizePlayerHandle } from './player-handle';

export type CreateProfileResult = { error: string } | { ok: true };

const HANDLE_RULE = 'Handle must be 3–32 characters using lowercase letters, numbers, hyphen, or underscore.';

/**
 * A Player Pro user without a recruiting profile (a rostered player covered by
 * their team's, league's or organization's plan) creates one: private, with the
 * handle they chose. Self-signup players get theirs from /auth/callback.
 * `actorUserId` is who creates it (the player, or a linked parent), stored as
 * `updated_by`; the caller has already authorized them.
 */
export async function createRecruitingProfile(
  db: SupabaseClient,
  userId: string,
  rawHandle: string,
  isPro: boolean,
  actorUserId: string = userId,
): Promise<CreateProfileResult> {
  if (!isPro) return { error: 'Creating a recruiting profile requires Player Pro.' };

  const handle = normalizePlayerHandle(rawHandle);
  if (!HANDLE_REGEX.test(handle)) return { error: HANDLE_RULE };

  const { data: existing, error: readError } = await db
    .from('player_profiles')
    .select('user_id')
    .eq('user_id', userId)
    .maybeSingle();
  if (readError) {
    console.error(`[player-profile] existing profile read failed user=${userId}:`, readError.message);
    return { error: 'Could not create your profile. Please try again.' };
  }
  if (existing) return { error: 'You already have a profile.' };

  const { error } = await db
    .from('player_profiles')
    .insert({ user_id: userId, handle, visibility: 'private', is_public: false, updated_by: actorUserId });
  if (!error) return { ok: true };
  // player_profiles_handle_unique is on lower(handle), so any case collides.
  if (error.code === '23505') return { error: 'That handle is already taken.' };
  console.error(`[player-profile] create failed user=${userId} handle=${handle}:`, error.message);
  return { error: 'Could not create your profile. Please try again.' };
}
