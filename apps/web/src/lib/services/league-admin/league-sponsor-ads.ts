import type { SupabaseClient } from '@supabase/supabase-js';
import { MAX_LEAGUE_SPONSOR_ADS, saveLeagueSponsorAdInputSchema } from '@baseball/shared';
import { authorizePromotionWrite, deletePromotionItem, leagueOwner, movePromotionItem } from './league-promotions';
import { saveSponsorAdItem } from '../promotions/promotion-core';
import { invalidInput, type ServiceResult } from '../result';

/** Sponsor ads on the league home: create or edit, delete, reorder. */

const NOT_FOUND = 'Sponsor ad not found.';

export async function saveLeagueSponsorAd(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ id: string }>> {
  const parsed = saveLeagueSponsorAdInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, ...input } = parsed.data;

  const access = await authorizePromotionWrite(db, actorUserId, leagueId);
  if (!access.ok) return access;
  return saveSponsorAdItem(db, actorUserId, leagueOwner(leagueId), input, MAX_LEAGUE_SPONSOR_ADS);
}

export function deleteLeagueSponsorAd(db: SupabaseClient, actorUserId: string, rawInput: unknown): Promise<ServiceResult<{ id: string }>> {
  return deletePromotionItem(db, actorUserId, rawInput, 'sponsorAds', NOT_FOUND);
}

export function moveLeagueSponsorAd(db: SupabaseClient, actorUserId: string, rawInput: unknown): Promise<ServiceResult<{ id: string }>> {
  return movePromotionItem(db, actorUserId, rawInput, 'sponsorAds', NOT_FOUND);
}
