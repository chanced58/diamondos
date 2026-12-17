import type { SupabaseClient } from '@supabase/supabase-js';
import {
  Feature,
  MAX_TEAM_SPONSOR_ADS,
  moveTeamSponsorAdInputSchema,
  saveTeamSponsorAdInputSchema,
  setTeamSponsorDisplayInputSchema,
  teamSponsorItemInputSchema,
  teamSponsorsInputSchema,
  type PromotionDisplay,
} from '@baseball/shared';
import { loadFeaturesWithTier } from '@/lib/features/effective-features';
import { leaguePromotionsAllowed } from '@/lib/league-home/promotions';
import { reportError } from '@/lib/errors/report-error';
import { isPlatformAdmin } from '@/lib/auth/platform-admin-landing';
import { authorizeLeagueStaff } from '../league-admin/authorize';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import type { TeamSponsorOwner } from '../promotions/owner';
import {
  deletePromotionRow,
  movePromotionRow,
  promotionFailed,
  readOwnItem,
  readPromotionsAdminView,
  saveSponsorAdItem,
  writePromotionDisplay,
  type PromotionsAdminView,
} from '../promotions/promotion-core';

/**
 * A team's sponsor ads (see TeamSponsor in CLAUDE.md): shown on the team's page
 * on its league's site. An app team's coaches and the admins of a league it is
 * an active member of manage them; a league-owned team's are managed by its
 * league's admins. Platform admins manage any. Sponsors need the team's
 * Custom branding or a league plan with league management, and a team in a
 * league.
 */

export const TEAM_SPONSORS_PLAN_REQUIRED = "This team's plan doesn't include sponsors.";
export const TEAM_SPONSORS_NO_LEAGUE =
  "Sponsors show on your team's page on your league's site. They're available once your team is in a league.";
const NOT_A_WRITER = "Only the team's coaches and league admins can manage its sponsors.";
const SPONSOR_AD_NOT_FOUND = 'Sponsor ad not found.';
const TEAM_NOT_FOUND = 'Team not found.';
const COACH_ROLES = ['head_coach', 'assistant_coach', 'athletic_director'];

export type TeamSponsorsAdminView = PromotionsAdminView & { noLeague: boolean };

/** Reports a failed read with its cause to the ErrorLog, then answers the generic failure. */
function readFailed<T = never>(step: string, owner: TeamSponsorOwner, actorUserId: string, error: unknown): ServiceResult<T> {
  reportError('team.sponsors', error, { userId: actorUserId || undefined, details: { ownerKind: owner.kind, ownerId: owner.id, step } });
  return promotionFailed(step, owner, actorUserId, error);
}

/** The leagues a team's page is shown in: an app team's active memberships, a league-owned team's own league. */
async function readOwnerLeagues(
  db: SupabaseClient,
  actorUserId: string,
  owner: TeamSponsorOwner,
): Promise<ServiceResult<{ leagueIds: string[] }>> {
  if (owner.kind === 'team') {
    const team = await db.from('teams').select('id').eq('id', owner.id).maybeSingle();
    if (team.error) return readFailed('read team', owner, actorUserId, team.error);
    if (!team.data) return serviceError('not_found', TEAM_NOT_FOUND);
    const { data, error } = await db.from('league_members').select('league_id').eq('team_id', owner.id).eq('is_active', true);
    if (error) return readFailed('read team leagues', owner, actorUserId, error);
    const leagueIds = [...new Set(((data ?? []) as { league_id: string }[]).map((row) => row.league_id))];
    return serviceOk({ leagueIds });
  }
  const { data, error } = await db
    .from('opponent_teams')
    .select('league_id, linked_team_id, is_historical')
    .eq('id', owner.id)
    .maybeSingle();
  if (error) return readFailed('read league-owned team', owner, actorUserId, error);
  const row = data as { league_id: string | null; linked_team_id: string | null; is_historical: boolean | null } | null;
  if (!row || !row.league_id || row.linked_team_id || row.is_historical) return serviceError('not_found', TEAM_NOT_FOUND);
  return serviceOk({ leagueIds: [row.league_id] });
}

async function isTeamCoach(db: SupabaseClient, actorUserId: string, teamId: string): Promise<ServiceResult<boolean>> {
  const { data, error } = await db
    .from('team_members')
    .select('role')
    .eq('team_id', teamId)
    .eq('user_id', actorUserId)
    .eq('is_active', true)
    .maybeSingle();
  if (error) return promotionFailed('read team membership', { kind: 'team', id: teamId }, actorUserId, error);
  const role = (data as { role?: string } | null)?.role;
  return serviceOk(role !== undefined && COACH_ROLES.includes(role));
}

/** Coach of the app team, admin of one of the leagues the team is in, or platform admin. */
async function isSponsorWriter(
  db: SupabaseClient,
  actorUserId: string,
  owner: TeamSponsorOwner,
  leagueIds: string[],
): Promise<ServiceResult<boolean>> {
  if (owner.kind === 'team') {
    const coach = await isTeamCoach(db, actorUserId, owner.id);
    if (!coach.ok || coach.data) return coach;
  }
  for (const leagueId of leagueIds) {
    const access = await authorizeLeagueStaff(db, actorUserId, leagueId, { requireAdmin: true });
    if (access.ok) return serviceOk(true);
    if (access.code === 'failed') return access;
  }
  return serviceOk(await isPlatformAdmin(db, actorUserId));
}

/** An app team's own Custom branding (a failed lookup leaves tier null and doesn't count), or any of its leagues' league management. */
async function planIncludesSponsors(db: SupabaseClient, owner: TeamSponsorOwner, leagueIds: string[]): Promise<boolean> {
  if (owner.kind === 'team') {
    const resolved = (await loadFeaturesWithTier(db, 'team', [owner.id])).get(owner.id);
    if (resolved && resolved.tier !== null && resolved.features.has(Feature.CUSTOM_BRANDING)) return true;
  }
  for (const leagueId of leagueIds) {
    if (await leaguePromotionsAllowed(db, leagueId)) return true;
  }
  return false;
}

/** Whether the team's plan includes sponsors, and whether an app team is in no league (a league-owned team never is). */
export async function teamSponsorsAllowed(
  db: SupabaseClient,
  owner: TeamSponsorOwner,
): Promise<{ allowed: boolean; noLeague: boolean }> {
  const leagues = await readOwnerLeagues(db, '', owner);
  // A failed read was reported where it happened; a missing team is an expected answer.
  if (!leagues.ok) return { allowed: false, noLeague: false };
  const { leagueIds } = leagues.data;
  const noLeague = owner.kind === 'team' && leagueIds.length === 0;
  return { allowed: !noLeague && (await planIncludesSponsors(db, owner, leagueIds)), noLeague };
}

async function authorizeWriter(
  db: SupabaseClient,
  actorUserId: string,
  owner: TeamSponsorOwner,
): Promise<ServiceResult<{ leagueIds: string[]; noLeague: boolean }>> {
  const leagues = await readOwnerLeagues(db, actorUserId, owner);
  if (!leagues.ok) return leagues;
  const { leagueIds } = leagues.data;
  const writer = await isSponsorWriter(db, actorUserId, owner, leagueIds);
  if (!writer.ok) return writer;
  if (!writer.data) return serviceError('forbidden', NOT_A_WRITER);
  return serviceOk({ leagueIds, noLeague: owner.kind === 'team' && leagueIds.length === 0 });
}

/** The team's coaches, admins of its leagues and platform admins: what the admin page needs to list sponsors. */
export async function authorizeTeamSponsorRead(
  db: SupabaseClient,
  actorUserId: string,
  owner: TeamSponsorOwner,
): Promise<ServiceResult<{ owner: TeamSponsorOwner }>> {
  const access = await authorizeWriter(db, actorUserId, owner);
  if (!access.ok) return access;
  return serviceOk({ owner });
}

/** The same people as the read, for a team in a league whose plan includes sponsors. */
export async function authorizeTeamSponsorWrite(
  db: SupabaseClient,
  actorUserId: string,
  owner: TeamSponsorOwner,
): Promise<ServiceResult<{ owner: TeamSponsorOwner }>> {
  const access = await authorizeWriter(db, actorUserId, owner);
  if (!access.ok) return access;
  if (access.data.noLeague) return serviceError('conflict', TEAM_SPONSORS_NO_LEAGUE);
  if (!(await planIncludesSponsors(db, owner, access.data.leagueIds))) {
    return serviceError('forbidden', TEAM_SPONSORS_PLAN_REQUIRED);
  }
  return serviceOk({ owner });
}

function ownerOf(input: { ownerKind: 'team' | 'opponent_team'; ownerId: string }): TeamSponsorOwner {
  return { kind: input.ownerKind, id: input.ownerId };
}

/** The team's sponsor ads and display choice for the admin page, ended ones included. */
export async function loadTeamSponsorsAdmin(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<TeamSponsorsAdminView>> {
  const parsed = teamSponsorsInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const owner = ownerOf(parsed.data);

  const access = await authorizeWriter(db, actorUserId, owner);
  if (!access.ok) return access;
  const { leagueIds, noLeague } = access.data;

  const [allowed, read] = await Promise.all([
    noLeague ? Promise.resolve(false) : planIncludesSponsors(db, owner, leagueIds),
    readPromotionsAdminView(db, owner),
  ]);
  if ('error' in read) return promotionFailed('loadTeamSponsorsAdmin', owner, actorUserId, read.error);
  return serviceOk({ allowed, noLeague, ...read.view });
}

export async function saveTeamSponsorAd(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ id: string }>> {
  const parsed = saveTeamSponsorAdInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { ownerKind, ownerId, ...input } = parsed.data;
  const owner = ownerOf({ ownerKind, ownerId });

  const access = await authorizeTeamSponsorWrite(db, actorUserId, owner);
  if (!access.ok) return access;
  return saveSponsorAdItem(db, actorUserId, owner, input, MAX_TEAM_SPONSOR_ADS);
}

export async function deleteTeamSponsorAd(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ id: string }>> {
  const parsed = teamSponsorItemInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const owner = ownerOf(parsed.data);

  const access = await authorizeTeamSponsorWrite(db, actorUserId, owner);
  if (!access.ok) return access;
  return deletePromotionRow(db, actorUserId, owner, 'sponsorAds', parsed.data.id, SPONSOR_AD_NOT_FOUND);
}

export async function moveTeamSponsorAd(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ id: string }>> {
  const parsed = moveTeamSponsorAdInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { id, direction } = parsed.data;
  const owner = ownerOf(parsed.data);

  const access = await authorizeTeamSponsorWrite(db, actorUserId, owner);
  if (!access.ok) return access;

  // Another team's ad id is not this team's: refuse it before the move runs.
  const existing = await readOwnItem(db, owner, 'sponsorAds', id);
  if ('error' in existing) return promotionFailed('move team_sponsor_ads', owner, actorUserId, existing.error);
  if (!existing.row) return serviceError('not_found', SPONSOR_AD_NOT_FOUND);
  return movePromotionRow(db, actorUserId, owner, 'sponsorAds', id, direction, SPONSOR_AD_NOT_FOUND);
}

export async function setTeamSponsorDisplay(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ display: PromotionDisplay }>> {
  const parsed = setTeamSponsorDisplayInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const owner = ownerOf(parsed.data);

  const access = await authorizeTeamSponsorWrite(db, actorUserId, owner);
  if (!access.ok) return access;
  const written = await writePromotionDisplay(db, actorUserId, owner, 'sponsorAds', parsed.data.display);
  if (!written.ok) return written;
  return serviceOk({ display: written.data.display });
}
