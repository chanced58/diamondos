import type { SupabaseClient } from '@supabase/supabase-js';
import { MAX_LEAGUE_ANNOUNCEMENTS, promotionWindow, saveLeagueAnnouncementInputSchema } from '@baseball/shared';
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

/** League announcements on the league home: create or edit, delete, reorder. */

const TABLE = 'league_announcements';
const NOT_FOUND = 'Announcement not found.';

export async function saveLeagueAnnouncement(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ id: string }>> {
  const parsed = saveLeagueAnnouncementInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const input = parsed.data;
  const { leagueId } = input;

  const access = await authorizePromotionWrite(db, actorUserId, leagueId);
  if (!access.ok) return access;
  if (input.imagePath && !ownsMediaPath(leagueId, 'announcements', input.imagePath)) {
    return serviceError('invalid', "That photo doesn't belong to this league.");
  }

  const { endsAt } = promotionWindow({ startsOn: null, endsOn: input.endsOn, timeZone: input.timeZone });
  const fields = {
    title: input.title,
    body: input.body,
    image_path: input.imagePath,
    link_url: input.linkUrl,
    ends_at: endsAt,
    time_zone: input.timeZone,
  };

  if (input.id) {
    const existing = await readOwnItem(db, TABLE, leagueId, input.id);
    if ('error' in existing) return promotionFailed('saveLeagueAnnouncement', leagueId, actorUserId, existing.error);
    if (!existing.row) return serviceError('not_found', NOT_FOUND);
    const { error } = await db.from(TABLE).update(fields).eq('id', input.id).eq('league_id', leagueId);
    if (error) return promotionFailed('saveLeagueAnnouncement', leagueId, actorUserId, error);
    const oldPhoto = existing.row.image_path;
    if (oldPhoto && oldPhoto !== input.imagePath) await removeLeagueMedia(db, [oldPhoto], { leagueId, actorUserId });
    return serviceOk({ id: input.id });
  }

  const read = await readOrderedItems(db, TABLE, leagueId);
  if ('error' in read) return promotionFailed('saveLeagueAnnouncement', leagueId, actorUserId, read.error);
  if (read.rows.length >= MAX_LEAGUE_ANNOUNCEMENTS) {
    return serviceError('conflict', `A league can have at most ${MAX_LEAGUE_ANNOUNCEMENTS} announcements. Delete one first.`);
  }
  const sortOrder = read.rows.reduce((max, row) => Math.max(max, row.sort_order + 1), 0);
  const { data, error } = await db
    .from(TABLE)
    .insert({ ...fields, league_id: leagueId, sort_order: sortOrder, created_by: actorUserId })
    .select('id')
    .single();
  if (error || !data) return promotionFailed('saveLeagueAnnouncement', leagueId, actorUserId, error);
  return serviceOk({ id: (data as { id: string }).id });
}

export function deleteLeagueAnnouncement(db: SupabaseClient, actorUserId: string, rawInput: unknown): Promise<ServiceResult<{ id: string }>> {
  return deletePromotionItem(db, actorUserId, rawInput, TABLE, NOT_FOUND);
}

export function moveLeagueAnnouncement(db: SupabaseClient, actorUserId: string, rawInput: unknown): Promise<ServiceResult<{ id: string }>> {
  return movePromotionItem(db, actorUserId, rawInput, TABLE, NOT_FOUND);
}
