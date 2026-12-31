'use server';

import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/stateless-client';
import type { PromotionDisplay, SaveTeamSponsorAdInput } from '@baseball/shared';
import { createServerClient } from '@/lib/supabase/server';
import {
  deleteTeamSponsorAd,
  moveTeamSponsorAd,
  saveTeamSponsorAd,
  setTeamSponsorDisplay,
} from '@/lib/services/teams/team-sponsors';
import type { TeamSponsorOwner } from '@/lib/services/promotions/owner';
import type { ServiceResult } from '@/lib/services/result';

// Thin wrappers over lib/services/teams/team-sponsors for the pages that manage
// a team's sponsors; each returns an error message or null. The manager
// refreshes the page itself.

async function run<T>(action: (db: SupabaseClient, userId: string) => Promise<ServiceResult<T>>): Promise<string | null> {
  const auth = createServerClient();
  const {
    data: { user },
  } = await auth.auth.getUser();
  if (!user) return 'Not authenticated — please log in again.';

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const result = await action(db, user.id);
  return result.ok ? null : result.error;
}

export async function saveTeamSponsorAdAction(input: SaveTeamSponsorAdInput): Promise<string | null> {
  return run((db, userId) => saveTeamSponsorAd(db, userId, input));
}

export async function deleteTeamSponsorAdAction(owner: TeamSponsorOwner, id: string): Promise<string | null> {
  return run((db, userId) => deleteTeamSponsorAd(db, userId, { ownerKind: owner.kind, ownerId: owner.id, id }));
}

export async function moveTeamSponsorAdAction(
  owner: TeamSponsorOwner,
  id: string,
  direction: 'up' | 'down',
): Promise<string | null> {
  return run((db, userId) => moveTeamSponsorAd(db, userId, { ownerKind: owner.kind, ownerId: owner.id, id, direction }));
}

export async function setTeamSponsorDisplayAction(owner: TeamSponsorOwner, display: PromotionDisplay): Promise<string | null> {
  return run((db, userId) => setTeamSponsorDisplay(db, userId, { ownerKind: owner.kind, ownerId: owner.id, display }));
}
