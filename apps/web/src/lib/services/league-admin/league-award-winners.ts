import type { SupabaseClient } from '@supabase/supabase-js';
import {
  addAwardSeasonInputSchema,
  clearLeagueChampionInputSchema,
  removeAwardSeasonInputSchema,
  removeAwardWinnerInputSchema,
  saveAwardWinnerInputSchema,
  setLeagueChampionInputSchema,
  type AwardTeamRef,
} from '@baseball/shared';
import { STALE_EDIT } from '../promotions/promotion-core';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import {
  AWARDS_ERROR_AREA,
  authorizeAwardsWrite,
  awardWriteFailure,
  isUniqueViolation,
  loadAwardContext,
  teamRefKey,
  type AwardContext,
} from './league-awards';
import { reportError } from '@/lib/errors/report-error';

/**
 * League Admin → Awards writes: the League Champion of a season, winners of
 * the league's own awards, and seasons added for history InningLink has no data
 * for. Each checks the season, team and player against what the league knows
 * and saves the player's and team's names with the winner. See LeagueAward in
 * CLAUDE.md.
 */

const CHAMPION_RACE = "Another admin just entered this season's champion. Reload to see it.";
const UNKNOWN_SEASON = "That season isn't one of the league's seasons.";
const UNKNOWN_TEAM = "That team isn't in this league.";
const UNKNOWN_PLAYER = "That player isn't in this league.";
const ONLY_ADDED_SEASONS = 'Only seasons added here can be removed.';
const SEASON_HAS_WINNERS = "Remove this season's winners before removing the season.";
const GENERIC_FAILURE = 'Something went wrong. Please try again.';

interface WinnerTarget {
  season: string;
  teamColumns: { team_id: string | null; opponent_team_id: string | null; team_name: string };
}

/** The season and team a winner names, checked against the league's. */
function checkTarget(context: AwardContext, season: string, team: AwardTeamRef): ServiceResult<WinnerTarget> {
  if (!context.seasons.some((s) => s.season === season)) return serviceError('invalid', UNKNOWN_SEASON);
  const option = context.teams.find((t) => teamRefKey(t.ref) === teamRefKey(team));
  if (!option) return serviceError('invalid', UNKNOWN_TEAM);
  return serviceOk({
    season,
    teamColumns: {
      team_id: team.kind === 'team' ? team.teamId : null,
      opponent_team_id: team.kind === 'opponent' ? team.opponentTeamId : null,
      team_name: option.name,
    },
  });
}

async function championAwardId(db: SupabaseClient, leagueId: string, actorUserId: string): Promise<ServiceResult<string>> {
  const { data, error } = await db
    .from('league_awards')
    .select('id')
    .eq('league_id', leagueId)
    .eq('is_champion', true)
    .maybeSingle();
  if (error) return awardWriteFailure(error, actorUserId, { leagueId, step: 'championAwardId' });
  if (!data) {
    reportError(AWARDS_ERROR_AREA, new Error('League has no champion award'), { userId: actorUserId, details: { leagueId } });
    return serviceError('failed', GENERIC_FAILURE);
  }
  return serviceOk((data as { id: string }).id);
}

export async function setLeagueChampion(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
): Promise<ServiceResult<{ id: string }>> {
  const parsed = setLeagueChampionInputSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, season, team, note, expectedUpdatedAt } = parsed.data;
  const access = await authorizeAwardsWrite(db, actorUserId, leagueId);
  if (!access.ok) return access;
  const context = await loadAwardContext(db, leagueId);
  if (!context.ok) return context;
  const target = checkTarget(context.data, season, team);
  if (!target.ok) return target;
  const awardId = await championAwardId(db, leagueId, actorUserId);
  if (!awardId.ok) return awardId;
  const details = { leagueId, season, step: 'setLeagueChampion' };

  if (expectedUpdatedAt === undefined) {
    // A plain insert: when another admin entered this season's champion first, the unique index refuses it.
    const { data, error } = await db
      .from('league_award_winners')
      .insert({
        league_id: leagueId,
        award_id: awardId.data,
        season,
        player_id: null,
        player_name: '',
        ...target.data.teamColumns,
        note,
        created_by: actorUserId,
      })
      .select('id')
      .single();
    if (error) {
      if (isUniqueViolation(error, 'league_award_winners_one_champion')) return serviceError('conflict', CHAMPION_RACE);
      return awardWriteFailure(error, actorUserId, details);
    }
    return serviceOk({ id: (data as { id: string }).id });
  }

  const { data, error } = await db
    .from('league_award_winners')
    .update({ ...target.data.teamColumns, note })
    .eq('award_id', awardId.data)
    .eq('season', season)
    .eq('updated_at', expectedUpdatedAt)
    .select('id');
  if (error) return awardWriteFailure(error, actorUserId, details);
  const rows = (data ?? []) as Array<{ id: string }>;
  if (rows.length === 0) return serviceError('conflict', STALE_EDIT);
  return serviceOk({ id: rows[0].id });
}

export async function clearLeagueChampion(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
): Promise<ServiceResult<null>> {
  const parsed = clearLeagueChampionInputSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, season, expectedUpdatedAt } = parsed.data;
  const access = await authorizeAwardsWrite(db, actorUserId, leagueId);
  if (!access.ok) return access;
  const awardId = await championAwardId(db, leagueId, actorUserId);
  if (!awardId.ok) return awardId;
  const { data, error } = await db
    .from('league_award_winners')
    .delete()
    .eq('award_id', awardId.data)
    .eq('season', season)
    .eq('updated_at', expectedUpdatedAt)
    .select('id');
  if (error) return awardWriteFailure(error, actorUserId, { leagueId, season, step: 'clearLeagueChampion' });
  if (((data ?? []) as unknown[]).length === 0) return serviceError('conflict', STALE_EDIT);
  return serviceOk(null);
}

export async function saveAwardWinner(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
): Promise<ServiceResult<{ id: string }>> {
  const parsed = saveAwardWinnerInputSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, awardId, id, season, playerId, team, note, expectedUpdatedAt } = parsed.data;
  const access = await authorizeAwardsWrite(db, actorUserId, leagueId);
  if (!access.ok) return access;

  const { data: awardData, error: awardError } = await db
    .from('league_awards')
    .select('id, recipient, is_champion')
    .eq('id', awardId)
    .eq('league_id', leagueId)
    .maybeSingle();
  if (awardError) return awardWriteFailure(awardError, actorUserId, { leagueId, awardId, step: 'saveAwardWinner.award' });
  const award = awardData as { id: string; recipient: 'player' | 'team'; is_champion: boolean } | null;
  if (!award) return serviceError('not_found', 'That award no longer exists. Reload the page.');
  if (award.is_champion) return serviceError('invalid', 'Enter the champion on the League Champion card.');
  if (award.recipient === 'team' && playerId !== null) {
    return serviceError('invalid', 'A team award goes to a team, not a player.');
  }
  if (award.recipient === 'player' && playerId === null) return serviceError('invalid', 'Choose a player.');

  const context = await loadAwardContext(db, leagueId);
  if (!context.ok) return context;
  const target = checkTarget(context.data, season, team);
  if (!target.ok) return target;
  const player = playerId ? context.data.players.get(playerId) : undefined;
  if (playerId && !player) return serviceError('invalid', UNKNOWN_PLAYER);

  const columns = {
    season,
    player_id: playerId,
    player_name: player?.name ?? '',
    ...target.data.teamColumns,
    note,
  };
  const details = { leagueId, awardId, season, winnerId: id ?? null, step: 'saveAwardWinner' };
  const duplicate = <T>(error: { code?: string; message?: string; details?: string }): ServiceResult<T> | null => {
    if (isUniqueViolation(error, 'league_award_winners_player_once')) {
      return serviceError('conflict', `That player already has this award for ${season}.`);
    }
    if (isUniqueViolation(error, 'league_award_winners_team_once')) {
      return serviceError('conflict', `That team already has this award for ${season}.`);
    }
    return null;
  };

  if (!id) {
    const { data, error } = await db
      .from('league_award_winners')
      .insert({ league_id: leagueId, award_id: awardId, ...columns, created_by: actorUserId })
      .select('id')
      .single();
    if (error) return duplicate(error) ?? awardWriteFailure(error, actorUserId, details);
    return serviceOk({ id: (data as { id: string }).id });
  }

  const { data, error } = await db
    .from('league_award_winners')
    .update(columns)
    .eq('id', id)
    .eq('award_id', awardId)
    .eq('league_id', leagueId)
    .eq('updated_at', expectedUpdatedAt as string)
    .select('id');
  if (error) return duplicate(error) ?? awardWriteFailure(error, actorUserId, details);
  if (((data ?? []) as unknown[]).length === 0) return serviceError('conflict', STALE_EDIT);
  return serviceOk({ id });
}

export async function removeAwardWinner(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
): Promise<ServiceResult<null>> {
  const parsed = removeAwardWinnerInputSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, id, expectedUpdatedAt } = parsed.data;
  const access = await authorizeAwardsWrite(db, actorUserId, leagueId);
  if (!access.ok) return access;
  const { data, error } = await db
    .from('league_award_winners')
    .delete()
    .eq('id', id)
    .eq('league_id', leagueId)
    .eq('updated_at', expectedUpdatedAt)
    .select('id');
  if (error) return awardWriteFailure(error, actorUserId, { leagueId, winnerId: id, step: 'removeAwardWinner' });
  if (((data ?? []) as unknown[]).length > 0) return serviceOk(null);

  // Nothing removed: gone already (fine), or changed since the page loaded.
  const { data: still, error: readError } = await db
    .from('league_award_winners')
    .select('id')
    .eq('id', id)
    .eq('league_id', leagueId)
    .maybeSingle();
  if (readError) return awardWriteFailure(readError, actorUserId, { leagueId, winnerId: id, step: 'removeAwardWinner.read' });
  return still ? serviceError('conflict', STALE_EDIT) : serviceOk(null);
}

function seasonTaken(season: string): string {
  return `The league already has a season called “${season}”.`;
}

export async function addAwardSeason(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
): Promise<ServiceResult<null>> {
  const parsed = addAwardSeasonInputSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, season } = parsed.data;
  const access = await authorizeAwardsWrite(db, actorUserId, leagueId);
  if (!access.ok) return access;
  const context = await loadAwardContext(db, leagueId);
  if (!context.ok) return context;
  const key = season.toLowerCase();
  if (context.data.seasons.some((s) => s.season.toLowerCase() === key)) return serviceError('conflict', seasonTaken(season));

  const { error } = await db
    .from('league_award_seasons')
    .insert({ league_id: leagueId, season, created_by: actorUserId })
    .select('id')
    .single();
  if (error) {
    if (isUniqueViolation(error, 'league_award_seasons_league_season_key')) return serviceError('conflict', seasonTaken(season));
    return awardWriteFailure(error, actorUserId, { leagueId, season, step: 'addAwardSeason' });
  }
  return serviceOk(null);
}

export async function removeAwardSeason(
  db: SupabaseClient,
  actorUserId: string,
  input: unknown,
): Promise<ServiceResult<null>> {
  const parsed = removeAwardSeasonInputSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { leagueId, season } = parsed.data;
  const access = await authorizeAwardsWrite(db, actorUserId, leagueId);
  if (!access.ok) return access;
  const details = { leagueId, season, step: 'removeAwardSeason' };

  const { data: added, error: addedError } = await db
    .from('league_award_seasons')
    .select('id, season')
    .eq('league_id', leagueId);
  if (addedError) return awardWriteFailure(addedError, actorUserId, details);
  const row = ((added ?? []) as Array<{ id: string; season: string }>).find(
    (s) => s.season.toLowerCase() === season.toLowerCase(),
  );
  if (!row) return serviceError('conflict', ONLY_ADDED_SEASONS);

  const { data: winners, error: winnersError } = await db
    .from('league_award_winners')
    .select('id')
    .eq('league_id', leagueId)
    .eq('season', row.season)
    .limit(1);
  if (winnersError) return awardWriteFailure(winnersError, actorUserId, details);
  if (((winners ?? []) as unknown[]).length > 0) return serviceError('conflict', SEASON_HAS_WINNERS);

  const { error } = await db.from('league_award_seasons').delete().eq('id', row.id).eq('league_id', leagueId);
  if (error) return awardWriteFailure(error, actorUserId, details);
  return serviceOk(null);
}
