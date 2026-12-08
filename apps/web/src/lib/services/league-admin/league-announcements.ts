import type { SupabaseClient } from '@supabase/supabase-js';
import { MAX_LEAGUE_ANNOUNCEMENTS, saveLeagueAnnouncementInputSchema } from '@baseball/shared';
import { authorizePromotionWrite, deletePromotionItem, leagueOwner, movePromotionItem } from './league-promotions';
import { saveAnnouncementItem } from '../promotions/promotion-core';
import { invalidInput, type ServiceResult } from '../result';

/** League announcements on the league home: create or edit, delete, reorder. */

const NOT_FOUND = 'Announcement not found.';

export async function saveLeagueAnnouncement(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ id: string }>> {
  const parsed = saveLeagueAnnouncementInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, ...input } = parsed.data;

  const access = await authorizePromotionWrite(db, actorUserId, leagueId);
  if (!access.ok) return access;
  return saveAnnouncementItem(db, actorUserId, leagueOwner(leagueId), input, MAX_LEAGUE_ANNOUNCEMENTS);
}

export function deleteLeagueAnnouncement(db: SupabaseClient, actorUserId: string, rawInput: unknown): Promise<ServiceResult<{ id: string }>> {
  return deletePromotionItem(db, actorUserId, rawInput, 'announcements', NOT_FOUND);
}

export function moveLeagueAnnouncement(db: SupabaseClient, actorUserId: string, rawInput: unknown): Promise<ServiceResult<{ id: string }>> {
  return movePromotionItem(db, actorUserId, rawInput, 'announcements', NOT_FOUND);
}
