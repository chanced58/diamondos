import type { SupabaseClient } from '@supabase/supabase-js';
import { MAX_LEAGUE_SPONSOR_ADS, promotionWindow, saveLeagueSponsorAdInputSchema } from '@baseball/shared';
import {
  authorizePromotionWrite,
  deletePromotionItem,
  movePromotionItem,
  ownsMediaPath,
  promotionFailed,
  readOrderedItems,
  readOwnItem,
  removeLeagueMedia,
} from './league-promotions';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';

/** Sponsor ads on the league home: create or edit, delete, reorder. */

const TABLE = 'league_sponsor_ads';
const NOT_FOUND = 'Sponsor ad not found.';

export async function saveLeagueSponsorAd(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ id: string }>> {
  const parsed = saveLeagueSponsorAdInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const input = parsed.data;
  const { leagueId } = input;

  const access = await authorizePromotionWrite(db, actorUserId, leagueId);
  if (!access.ok) return access;
  if (!ownsMediaPath(leagueId, 'sponsorAds', input.imagePath)) {
    return serviceError('invalid', "That photo doesn't belong to this league.");
  }

  const { startsAt, endsAt } = promotionWindow({ startsOn: input.startsOn, endsOn: input.endsOn, timeZone: input.timeZone });
  const fields = {
    sponsor_name: input.sponsorName,
    image_path: input.imagePath,
    link_url: input.linkUrl,
    starts_at: startsAt,
    ends_at: endsAt,
    time_zone: input.timeZone,
  };

  if (input.id) {
    const existing = await readOwnItem(db, TABLE, leagueId, input.id);
    if ('error' in existing) return promotionFailed('saveLeagueSponsorAd', leagueId, actorUserId, existing.error);
    if (!existing.row) return serviceError('not_found', NOT_FOUND);
    const { error } = await db.from(TABLE).update(fields).eq('id', input.id).eq('league_id', leagueId);
    if (error) return promotionFailed('saveLeagueSponsorAd', leagueId, actorUserId, error);
    const oldPhoto = existing.row.image_path;
    if (oldPhoto && oldPhoto !== input.imagePath) await removeLeagueMedia(db, [oldPhoto], { leagueId, actorUserId });
    return serviceOk({ id: input.id });
  }

  const read = await readOrderedItems(db, TABLE, leagueId);
  if ('error' in read) return promotionFailed('saveLeagueSponsorAd', leagueId, actorUserId, read.error);
  if (read.rows.length >= MAX_LEAGUE_SPONSOR_ADS) {
    return serviceError('conflict', `A league can have at most ${MAX_LEAGUE_SPONSOR_ADS} sponsor ads. Delete one first.`);
  }
  const sortOrder = read.rows.reduce((max, row) => Math.max(max, row.sort_order + 1), 0);
  const { data, error } = await db
    .from(TABLE)
    .insert({ ...fields, league_id: leagueId, sort_order: sortOrder, created_by: actorUserId })
    .select('id')
    .single();
  if (error || !data) return promotionFailed('saveLeagueSponsorAd', leagueId, actorUserId, error);
  return serviceOk({ id: (data as { id: string }).id });
}

export function deleteLeagueSponsorAd(db: SupabaseClient, actorUserId: string, rawInput: unknown): Promise<ServiceResult<{ id: string }>> {
  return deletePromotionItem(db, actorUserId, rawInput, TABLE, NOT_FOUND);
}

export function moveLeagueSponsorAd(db: SupabaseClient, actorUserId: string, rawInput: unknown): Promise<ServiceResult<{ id: string }>> {
  return movePromotionItem(db, actorUserId, rawInput, TABLE, NOT_FOUND);
}
